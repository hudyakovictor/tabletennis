/* Spin calibration pins (2026-12-26 iteration C).
 * Real table-tennis spin rates: a heavy loop is ~35-60 rev/s, a push
 * ~10-25, a drive ~10-25 — the game used to produce 160 rps loops (at the
 * 1080 rad/s model cap), 75 rps pushes and 85 rps drives. Each archetype
 * now carries a per-stroke spin ceiling (cap, rad/s) and retuned contact
 * angles; these bands pin the measured outgoing spin at full execution so
 * the regime cannot silently drift back. Also pins the MEDIUM loop fix:
 * the planner picked LOOP on ~30% of MEDIUM balls but swing executed 12%
 * (vmag ceiling), EASY must still never loop. */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, root } = require('./helpers.cjs');

const lib = load(['10_math.js', '12_match_rules.js', '30_physics.js', '38_paddle_motion.js',
  '40_swipe.js', '84_racket.js', '55_ai.js'],
  ['OpponentAI', 'PH', 'V3', 'predict', 'integrateBall', 'bounceTable', 'resolveRacketLaunch', 'racketForStroke',
   'refineRacket', 'Equipment', 'TAU', 'STROKE_CONFIG'],
  { window: { addEventListener() {} }, document: { addEventListener() {},
    body: { style: {}, classList: { toggle() {} } }, documentElement: { style: {} } } });
const { PH, V3, TAU, STROKE_CONFIG } = lib;

function decomp(l) {
  const v = l.v, w = l.w, h = Math.hypot(v.x, v.z) || 1;
  return {
    top: (w.x * v.z - w.z * v.x) / h / TAU,
    lat: Math.abs(w.y) / TAU,
    tot: V3.len(w) / TAU,
  };
}

const BALLS = {
  top:  { p: V3.new(.1, PH.TABLE_Y + .30, -.95), v: V3.new(.4, -.5, -6.5), w: V3.new(200, 0, 0) },
  flat: { p: V3.new(0, PH.TABLE_Y + .35, -1.15), v: V3.new(0, -.6, -9.0), w: V3.new(0, 0, 0) },
};
const SPD = { LOOP: 7, COUNTER: 7, DRIVE: 6.5, FLICK: 5, BANANA: 5.5, PUSH: 4.5, CHOP: 5,
  CHOP_BLOCK: 4, BLOCK: 3.5, DROP: 3.5, LOB: 5, SMASH: 9, HOOK: 6, FADE: 6, SIDE: 5 };

function aiSwing(level, arch, ballSpec, speed) {
  const ai = new lib.OpponentAI(level);
  ai.rng = () => .5;
  const ball = { p: V3.clone(ballSpec.p), v: V3.clone(ballSpec.v), w: V3.clone(ballSpec.w),
    live: true, lastHitBy: 1, golden: null };
  const game = { ball, time: 100, strokeTime: 10, shotId: 1, rally: 1, netTouched: false,
    isServeBall: false, rallyBounces: [-1], player: { pos: V3.new(0, 1, 1.4) } };
  ai.commit = { archId: arch, speed: speed ?? SPD[arch] ?? 6, aim: { x: .25, z: 1.0 }, t: 10 };
  ai.swingAt = 10;
  const r = ai.swing(game);
  if (!r || r.valid === false) return null;
  const l = lib.resolveRacketLaunch(ball, r);
  return l ? { id: r.stroke.id, ...decomp(l) } : null;
}

test('rally archetypes produce realistic outgoing spin at full execution (WTF)', () => {
  const BANDS = { // [min, max] rev/s on the named component
    LOOP: ['top', 38, 68], COUNTER: ['top', 28, 58], DRIVE: ['top', 10, 34],
    FLICK: ['top', 18, 42], PUSH: ['top', -32, -10], CHOP: ['top', -48, -22],
    /* v6: DROP removed from the AI's rally game (a drop lands 0.18-0.32 m
     * from the net and dies before the player's deep hitting plane — the
     * exact "bounces twice on my half" ball). The _ensureLegal arrival
     * contract rescues a forced DROP plan into PUSH/BLOCK, so the AI no
     * longer executes DROP as itself; DROP remains a player archetype and
     * its spin stays capped by the stroke config. */
    CHOP_BLOCK: ['top', -24, -6], LOB: ['top', 10, 34],
    SMASH: ['top', -2, 20], SIDE: ['lat', 18, 40],
  };
  for (const [arch, [comp, lo, hi]] of Object.entries(BANDS)) {
    const samples = [];
    for (const ball of Object.values(BALLS)) {
      const s = aiSwing(3, arch, ball);
      if (s && s.id === arch) samples.push(s[comp]);
    }
    assert.ok(samples.length >= 1, `${arch} never executed as itself at WTF`);
    for (const v of samples) {
      assert.ok(v >= lo && v <= hi, `${arch} ${comp} spin ${v.toFixed(1)} rps outside [${lo}, ${hi}]`);
    }
  }
  // blocks kill the incoming spin instead of returning it
  for (const ball of Object.values(BALLS)) {
    const s = aiSwing(3, 'BLOCK', ball);
    if (s && s.id === 'BLOCK') assert.ok(Math.abs(s.top) <= 20, `BLOCK returned ${s.top.toFixed(1)} rps topspin`);
  }
  // lateral family carries real sidespin without inventing topspin
  for (const arch of ['HOOK', 'FADE']) {
    const lat = aiSwing(3, arch, BALLS.flat);
    assert.ok(lat && lat.id === arch && lat.lat >= 10 && lat.lat <= 42,
      `${arch} lateral spin ${lat && lat.lat.toFixed(1)} rps out of band`);
  }
  const banana = aiSwing(3, 'BANANA', BALLS.flat);
  assert.ok(banana && banana.id === 'BANANA' && banana.top >= 5 && banana.lat >= 8,
    'BANANA must carry both topspin and sidespin');
  const side = aiSwing(3, 'SIDE', BALLS.flat);
  assert.ok(side && Math.abs(side.top) <= 10, 'SIDE must stay near-zero topspin');
});

test('serve archetypes produce realistic spin (player path, vmag 8)', () => {
  const serve = (arch) => {
    const ball = { p: V3.new(.1, PH.TABLE_Y + .25, 1.55), v: V3.new(0, -1.2, 0), w: V3.new(),
      live: true, lastHitBy: 0 };
    const ctx = { side: 1, grip: 'shakehand', hand: 'right', forehand: true, isServe: true,
      playerControlled: true, ball: { x: ball.p.x, y: ball.p.y, z: ball.p.z },
      ballVelocity: ball.v, ballSpeed: 1.2, ballSpin: V3.new(),
      aim: { x: 0, z: -.8 }, powerScale: 1, moveYaw: 0, movePitch: 0, equip: new lib.Equipment().forSide(1) };
    const racket = lib.racketForStroke(arch, ctx, { aim: { x: 0, z: -.8 }, vmag: 8, quality: .85, direction: 1 });
    const solved = lib.refineRacket(ball.p, ball.v, ball.w, { ...racket, playerControlled: true }, .85, .85);
    const l = lib.resolveRacketLaunch(ball, solved);
    return l ? decomp(l) : null;
  };
  const top = serve('SERVE_TOP'), back = serve('SERVE_BACK'),
    side = serve('SERVE_SIDE'), fast = serve('SERVE_FAST'), none = serve('SERVE_NO_SPIN');
  assert.ok(top && top.top >= 28 && top.top <= 58, `SERVE_TOP ${top && top.top.toFixed(1)} rps`);
  assert.ok(back && back.top <= -20 && back.top >= -55, `SERVE_BACK ${back && back.top.toFixed(1)} rps`);
  assert.ok(side && side.lat >= 8 && side.lat <= 38, `SERVE_SIDE lat ${side && side.lat.toFixed(1)} rps`);
  assert.ok(fast && Math.abs(fast.top) <= 20, `SERVE_FAST must be nearly flat, got ${fast && fast.top.toFixed(1)}`);
  assert.ok(none && none.tot < 1, 'SERVE_NO_SPIN must leave the ball unspun');
});

test('every spin archetype has a declared ceiling under the model cap', () => {
  for (const [id, a] of Object.entries(STROKE_CONFIG.archetypes)) {
    if (id === 'SERVE_NO_SPIN') continue;
    assert.ok(Number.isFinite(a.cap), `${id} must declare a spin cap`);
    assert.ok(a.cap <= STROKE_CONFIG.spin.cap, `${id} cap exceeds the global model cap`);
    assert.ok(a.cap / TAU <= 65, `${id} cap allows ${(a.cap / TAU).toFixed(0)} rps — unrealistic`);
  }
  assert.equal(STROKE_CONFIG.spin.cap, 1080, 'the model cap is the watchdog contract');
});

test('MEDIUM executes committed loops; EASY still never loops', () => {
  /* Collect real planner LOOP commits end-to-end (computePlan -> pickStroke
   * -> pickTarget), then replay the identical contact state through swing()
   * at MEDIUM and at EASY. Deterministic seeds; bounded search. */
  const { integrateBall, bounceTable } = lib;
  const stepBall = (ball, dt) => {
    const n = Math.max(1, Math.round(dt / PH.SIM_DT)), h = dt / n;
    for (let i = 0; i < n; i++) {
      const py = ball.p.y;
      integrateBall(ball.p, ball.v, ball.w, h);
      if (ball.v.y < 0 && ball.p.y - PH.R <= PH.TABLE_Y && py - PH.R > PH.TABLE_Y &&
          Math.abs(ball.p.x) <= PH.T_HALF_WID + PH.R && Math.abs(ball.p.z) <= PH.T_HALF_LEN + PH.R) {
        bounceTable(ball.p, ball.v, ball.w);
        ball.p.y = PH.TABLE_Y + PH.R + 1e-5;
      }
    }
  };
  const rng = (seed) => { let s = seed; return () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); };
  const genBall = (r) => {
    const x0 = (r() - .5) * 1.2, y0 = PH.TABLE_Y + .25 + r() * .35, z0 = 1.15 + r() * .5;
    const bx = (r() - .5) * 1.3, bz = -.35 - r() * .85, T = .34 + r() * .22;
    return { p: V3.new(x0, y0, z0),
      v: V3.new((bx - x0) / T, (PH.TABLE_Y - y0) / T + .5 * 9.81 * T, (bz - z0) / T),
      w: V3.new(r() * 380 - 80, (r() - .5) * 60, 0), live: true, lastHitBy: 1, golden: null };
  };
  const cases = [];
  const r = rng(20261226);
  for (let n = 0; n < 400 && cases.length < 3; n++) {
    const ai = new lib.OpponentAI(1);
    ai.rng = rng(77 + n * 7);
    ai.tactic = ai.rollTactic();
    const ball = genBall(r);
    const pre = lib.predict(ball.p, ball.v, ball.w, { dt: PH.SIM_DT, maxT: 2.6 });
    if (!pre.landed || pre.hitNet || pre.landed.z > 0) continue;
    stepBall(ball, pre.landed.t + .03 + r() * .12);
    const game = { ball, time: 10, strokeTime: 10, shotId: 1, rally: 1, netTouched: false,
      isServeBall: false, rallyBounces: [-1], player: { pos: V3.new(0, PH.TABLE_Y, 1.3) },
      aiPaddle: { normal: ai.faceNormal, roll: ai.roll } };
    let plan = null;
    try { plan = ai.computePlan(game); } catch (e) { plan = null; }
    if (!plan) continue;
    let arch = 'DRIVE';
    try { arch = ai.pickStroke(game, plan); plan.aim = ai.pickTarget(game, plan, arch); plan.archId = arch; } catch (e) {}
    if (arch !== 'LOOP') continue;
    const lead = plan.t - 10;
    if (!(lead > 0.005)) continue;
    stepBall(ball, lead);
    cases.push({
      contact: { p: V3.clone(ball.p), v: V3.clone(ball.v), w: V3.clone(ball.w) },
      plan: { archId: 'LOOP', speed: plan.speed, aim: { ...plan.aim }, t: 10 },
    });
  }
  assert.equal(cases.length, 3, 'planner must offer LOOP commits at MEDIUM');
  const swingLoop = (level) => cases.map(({ contact, plan }) => {
    const ai = new lib.OpponentAI(level);
    ai.rng = () => .5;
    const ball = { p: V3.clone(contact.p), v: V3.clone(contact.v), w: V3.clone(contact.w),
      live: true, lastHitBy: 1, golden: null };
    const game = { ball, time: 10, strokeTime: 10, shotId: 1, rally: 1, netTouched: false,
      isServeBall: false, rallyBounces: [-1], player: { pos: V3.new(0, PH.TABLE_Y, 1.3) } };
    ai.commit = { ...plan, aim: { ...plan.aim } };
    ai.swingAt = 10;
    const racket = ai.swing(game);
    return racket && racket.valid !== false ? racket.stroke.id : 'FAULT';
  });
  const medium = swingLoop(1), easy = swingLoop(0);
  assert.ok(medium.filter((id) => id === 'LOOP').length >= 2,
    `MEDIUM must loop on planner-picked loop balls, got ${medium.join(',')}`);
  assert.equal(easy.filter((id) => id === 'LOOP').length, 0,
    'EASY is a pusher by design and must never loop');
  // the relief is declared level data, mirrored by the watchdog contract
  assert.ok(new lib.OpponentAI(1).L.loopVmagMax >= 10,
    'MEDIUM must declare loopVmagMax relief');
  const wd = fs.readFileSync(path.join(root, 'tt/src/46_physics_watchdog.js'), 'utf8');
  assert.match(wd, /loopVmagMax/, 'watchdog speedLimit must mirror the loop relief');
  const swipe = fs.readFileSync(path.join(root, 'tt/src/40_swipe.js'), 'utf8');
  assert.match(swipe, /assist >= \.50/, 'envelope recovery gate must admit MEDIUM skill');
});
