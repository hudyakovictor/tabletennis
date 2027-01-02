'use strict';
/* =====================================================================
 *  DEEP STRIKE ZONE (v6) — the match is played from BEHIND the table.
 *
 *  Guards docs/DEEP-STRIKE-ZONE-v6.ru.md:
 *   1. the stance/depth constants do not drift (2.08 stance, 1.50 floor,
 *      2.75 far) — blade centre is never over the table;
 *   2. the strike corridor never offers a contact over the table;
 *   3. every planned AI rally shot ARRIVES ALIVE at the player's hitting
 *      plane (z=2.02: height TABLE_Y+[0.09..0.95], still travelling toward
 *      him, no second bounce before) — independently re-measured with
 *      predict, not via the AI's own verdict;
 *   4. AI serves arrive alive at the return plane (AI_ARRIVAL.servePlane);
 *   5. from the deep stance the player still reaches every table zone
 *      with his own strokes;
 *   6. the paddle home point sits in frame on desktop and portrait.
 * ===================================================================== */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');

const lib = load(
  ['10_math.js', '12_match_rules.js', '30_physics.js', '38_paddle_motion.js',
    '40_swipe.js', '55_ai.js', '57_camera.js', '84_racket.js'],
  ['PH', 'V3', 'STROKE_CONFIG', 'predict', 'resolveRacketLaunch', 'racketForStroke',
    'refineRacket', 'deriveStroke', 'solveStrikeCorridor', 'CONTACT_CORRIDOR_RULES',
    'OpponentAI', 'AI_ARRIVAL', 'PADDLE_STANCE_Z', 'PADDLE_LIMITS', 'PADDLE_HOME',
    'cameraRigFor', 'rigViewProj', 'projectPoint', 'SERVE_WARM', 'Equipment'],
);
const {
  PH, V3, predict, resolveRacketLaunch, racketForStroke, refineRacket, deriveStroke,
  solveStrikeCorridor, CONTACT_CORRIDOR_RULES, OpponentAI, AI_ARRIVAL,
  PADDLE_STANCE_Z, PADDLE_LIMITS, PADDLE_HOME, Equipment,
} = lib;
const TY = PH.TABLE_Y;

function lcg(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

/* ------------------------------------------------------------------ 1 */
test('v6 constants: deep stance, blade floor behind the end line, far reach', () => {
  assert.equal(PADDLE_STANCE_Z, 2.08, 'player stance 2.08 m from centre line');
  assert.ok(PADDLE_STANCE_Z - PH.T_HALF_LEN >= 0.65,
    `stance only ${(PADDLE_STANCE_Z - PH.T_HALF_LEN).toFixed(2)} m behind the end line (pro stance >= 0.65)`);
  assert.equal(PADDLE_LIMITS.zNear, 1.50);
  assert.equal(PADDLE_LIMITS.zStepIn, 1.50);
  assert.equal(PADDLE_LIMITS.zFar, 2.75);
  assert.ok(PADDLE_LIMITS.zNear > PH.T_HALF_LEN, 'blade centre floor is behind the end line, never over the table');
  const R = CONTACT_CORRIDOR_RULES;
  assert.equal(R.minStepInZ, 1.50);
  assert.equal(R.maxReachZ, 2.75);
  assert.equal(R.stanceZ, PADDLE_STANCE_Z, 'corridor anchors derive from the same stance');
  assert.equal(PADDLE_HOME.z, PADDLE_STANCE_Z, 'paddle home sits at the deep stance');
  assert.equal(AI_ARRIVAL.plane, 2.02);
  assert.equal(AI_ARRIVAL.servePlane, 1.45);
});

/* ------------------------------------------------------------------ 2 */
test('corridor never offers a contact over the table', () => {
  const pad = () => ({ pos: V3.new(0, TY + 0.35, PADDLE_STANCE_Z), normal: V3.new(0, 0, -1), prevPos: V3.new() });
  const balls = {
    topspinDrive: { p: V3.new(0.1, TY + 0.35, -0.9), v: V3.new(0.5, 1.0, 7), w: V3.new(150, 0, 0) },
    chop: { p: V3.new(0.3, TY + 0.32, -0.9), v: V3.new(-0.4, 0.8, 5), w: V3.new(-220, 0, 0) },
    flatFast: { p: V3.new(-0.3, TY + 0.28, -0.9), v: V3.new(-0.6, 0.2, 9), w: V3.new(40, 0, 0) },
    backspinServe: { p: V3.new(0.15, TY + 0.3, -1.2), v: V3.new(0.2, 0.8, 5.5), w: V3.new(-200, 0, 0) },
  };
  for (const [name, b] of Object.entries(balls)) {
    const ball = { p: V3.clone(b.p), v: V3.clone(b.v), w: V3.clone(b.w), live: true, lastHitBy: -1 };
    const c = solveStrikeCorridor(ball, pad(), [], predict, { tableY: TY });
    assert.ok(c.valid, `${name}: expected a corridor`);
    assert.ok(c.primary.z >= CONTACT_CORRIDOR_RULES.minStepInZ - 0.06,
      `${name}: primary contact at z=${c.primary.z.toFixed(2)} is over the table / inside the floor`);
    if (c.footZ != null) assert.ok(c.footZ >= CONTACT_CORRIDOR_RULES.minStepInZ - 1e-9,
      `${name}: suggested foot depth ${c.footZ.toFixed(2)} < floor`);
    for (const a of c.anchors) assert.ok(a.z > PH.T_HALF_LEN,
      `${name}: anchor at z=${a.z.toFixed(2)} is over the table`);
  }
});

/* Independent arrival measurement at the contract plane (dt = SIM_DT,
 * the game's own step — deliberately NOT the AI's 1/300 verdict path). */
function arrivalAtPlane(launch, planeZ, dir, isServe, lob) {
  const o = predict(launch.p, launch.v, launch.w, {
    dt: PH.SIM_DT, maxT: 2.6, stopAfterBounces: isServe ? 3 : 2,
    stopZ: planeZ, stopDir: dir, out: {},
  });
  if (!o.reach) return { ok: false, why: 'no-reach' };
  const dead = isServe ? o.b3 : o.b2;
  if (dead && dead.t < o.reachT - 1e-9) return { ok: false, why: 'second-bounce-first' };
  const h = o.reach.y - TY;
  const minY = isServe ? AI_ARRIVAL.serveMinY : AI_ARRIVAL.minY;
  const maxY = isServe ? AI_ARRIVAL.serveMaxY : (lob ? AI_ARRIVAL.lobMaxY : AI_ARRIVAL.maxY);
  const vz = o.reach.vz * dir;
  const minVz = isServe ? AI_ARRIVAL.serveMinVz : AI_ARRIVAL.minVz;
  const ok = h >= minY - 0.01 && h <= maxY && vz >= minVz - 0.15 && Math.abs(o.reach.x) <= 1.35;
  return { ok, h, vz, why: ok ? 'ok' : `h=${h.toFixed(2)} vz=${vz.toFixed(2)}` };
}

/* ------------------------------------------------------------------ 3 */
test('AI planned rally shots arrive alive at the deep hitting plane (all levels)', () => {
  const ARCHS = ['LOOP', 'DRIVE', 'COUNTER', 'PUSH', 'CHOP', 'BLOCK', 'SMASH'];
  const padCorr = () => ({ pos: V3.new(0, TY + 0.35, PADDLE_STANCE_Z), normal: V3.new(0, 0, -1), prevPos: V3.new() });
  for (let level = 0; level < 4; level++) {
    let attempts = 0, valid = 0, arrived = 0;
    const misses = [];
    for (const arch of ARCHS) {
      for (let trial = 0; trial < 6; trial++) {
        attempts++;
        const ai = new OpponentAI(level);
        ai.rng = lcg(1234 + level * 999 + trial * 77 + arch.length);
        ai.pace = 0.3 + trial * 0.1;
        ai.tactic = { id: 'X', pace: 1, risk: .5, depth: .8, wide: .5 };
        const homeZ = -(PH.T_HALF_LEN + 0.25 + ai.L.standOff);
        const ball = {
          p: V3.new((trial - 3) * 0.08, TY + 0.32, homeZ + (arch === 'LOOP' ? 0.25 : 0.05)),
          v: V3.new(0.2, -0.3, 6 + trial),
          w: V3.new(arch === 'PUSH' || arch === 'CHOP' ? -140 : 150, 0, 0),
          live: true, lastHitBy: 1,
        };
        const game = {
          ball, aiPaddle: { normal: ai.faceNormal, roll: ai.roll },
          player: { pos: V3.new(0, TY + 0.28, PADDLE_STANCE_Z) },
          equip: { forSide: () => ({}) },
          getEffortBudget: () => ({ effortScale: 1 }), strokeTime: 0, time: 0, rallyBounces: [-1], shotId: 1,
        };
        const plan = { archId: arch, speed: V3.len(ball.v), aim: { x: (trial % 3 - 1) * 0.3, z: 1.05 } };
        /* replicate the production swing pipeline */
        const ctx = ai._strokeContext(game);
        let racket = racketForStroke(arch, ctx, ai._swingOptions(plan));
        racket = ai._scaleRacket({ ...racket, aiControlled: true }, ai._vmagCapFor(arch));
        racket = refineRacket(ball.p, ball.v, ball.w, racket, ai.L.skill, racket.quality);
        racket = ai._ensureLegal(game, racket, plan);
        if (!racket || racket.valid === false) continue;   // honest whiff/error, not a shipped dead ball
        const launch = resolveRacketLaunch(ball, racket);
        if (!launch) continue;
        valid++;
        const arr = arrivalAtPlane(launch, AI_ARRIVAL.plane, 1, false, racket.stroke.id === 'LOB');
        if (arr.ok) arrived++; else misses.push(`${arch}#${trial}:${arr.why}`);
        /* the same flight must offer the player a legal deep corridor */
        const incoming = { p: V3.clone(launch.p), v: V3.clone(launch.v), w: V3.clone(launch.w), live: true, lastHitBy: -1 };
        const c = solveStrikeCorridor(incoming, padCorr(), [], predict, { tableY: TY });
        assert.ok(c.valid, `L${level} ${arch}#${trial}: shipped ball has no player corridor`);
        assert.ok(c.primary.z > PH.T_HALF_LEN, `L${level} ${arch}#${trial}: corridor contact over the table`);
      }
    }
    assert.ok(valid / attempts >= 0.80,
      `L${level}: only ${valid}/${attempts} planned swings produced a legal ball`);
    assert.ok(arrived / valid >= 0.95,
      `L${level}: ${valid - arrived}/${valid} shipped balls die before the hitting plane (${misses.join('; ')})`);
  }
});

/* ------------------------------------------------------------------ 4 */
test('AI serves arrive alive at the return plane', () => {
  const SERVES = { SERVE_TOP: .10, SERVE_BACK: .40, SERVE_SIDE: .65, SERVE_FAST: .80, SERVE_NO_SPIN: .95 };
  let attempts = 0, valid = 0, arrived = 0;
  const misses = [];
  let seed = 777000;
  for (let level = 0; level < 4; level++) {
    for (const [id, draw] of Object.entries(SERVES)) {
      for (let s = 0; s < 3; s++) {
        attempts++;
        const rng = lcg(seed++);
        const ai = new OpponentAI(level);
        ai.side = -1; ai.setHandicap(1);
        const draws = [draw, .35 + rng() * .3, .3 + rng() * .4, rng() < .5 ? .1 : .9, rng() < .5 ? .1 : .9];
        ai.rng = () => (draws.length ? draws.shift() : rng());
        const ball = {
          p: V3.new((rng() * 2 - 1) * .2, TY + lib.STROKE_CONFIG.serve.toss.aiContactHeight, -(PH.T_HALF_LEN + .2)),
          v: V3.new((rng() * 2 - 1) * .05, -2.43, (rng() * 2 - 1) * .05), w: V3.new(), live: true, lastHitBy: 0,
        };
        const game = { ball, time: 0, strokeTime: 0, equip: { forSide: () => ({}) } };
        lib.SERVE_WARM.clear();
        const racket = ai.serve(game);
        if (!racket || !racket.valid) continue;
        const launch = resolveRacketLaunch(ball, racket);
        if (!launch) continue;
        valid++;
        const arr = arrivalAtPlane(launch, AI_ARRIVAL.servePlane, 1, true, false); // AI side=-1 serves toward +z
        if (arr.ok) arrived++; else misses.push(`${id}/L${level}:${arr.why}`);
      }
    }
  }
  assert.ok(valid / attempts >= 0.85, `only ${valid}/${attempts} serves solved`);
  assert.equal(arrived, valid, `${valid - arrived} valid serves die before the return plane (${misses.join('; ')})`);
});

/* ------------------------------------------------------------------ 5 */
test('player reaches every table zone from the deep stance', () => {
  function playerShot({ x, id, BZ, speed = 2.5, spin = 120, inSpeed = 5 }) {
    const ball = {
      p: V3.new(x, TY + 0.34, BZ), v: V3.new(0, -1, inSpeed), w: V3.new(spin, 0, 0),
    };
    const raw = deriveStroke(
      { x: .74, y: .6, sx: .8, sy: .6, right: -Math.sign(x) || 1, up: (id === 'PUSH' || id === 'CHOP') ? -1 : 1,
        speed, releaseSpeed: speed, peakSpeed: speed, dist: .06, pathLen: .06, curl: 0, smooth: 1, straightness: 1, samples: 8 },
      { side: 1, playerControlled: true, grip: 'shakehand', forehand: x >= 0, isServe: false, strokeId: id,
        ball: ball.p, ballVelocity: ball.v, ballSpin: ball.w, ballSpeed: V3.len(ball.v), movePitch: -.15 });
    raw.quality = 1;
    raw.aim = { x: (-Math.sign(x) || 0) * .65, z: -1.05 };
    lib.SERVE_WARM.clear();
    const racket = refineRacket(ball.p, ball.v, ball.w, raw, .85, 1);
    const launch = resolveRacketLaunch(ball, racket);
    return { racket, launch };
  }
  for (const BZ of [PADDLE_LIMITS.zStepIn, PADDLE_STANCE_Z, 2.20]) {
    for (const x of [-0.65, 0, 0.65]) {
      for (const id of ['DRIVE', 'PUSH', 'CHOP']) {
        const { racket, launch } = playerShot({ x, id, BZ });
        assert.ok(launch && racket.valid !== false, `${id} x=${x} BZ=${BZ}: no valid launch from deep contact`);
        assert.ok(V3.len(launch.v) <= 22, `${id} x=${x} BZ=${BZ}: freak ball speed ${V3.len(launch.v).toFixed(1)}`);
        const f = predict(launch.p, launch.v, launch.w, { dt: PH.SIM_DT, maxT: 3, stopAfterBounces: 1, out: {} });
        assert.ok(!f.hitNet, `${id} x=${x} BZ=${BZ}: hits the net`);
        assert.ok(f.landed && f.landed.z < 0 && Math.abs(f.landed.z) <= PH.T_HALF_LEN + 0.05 &&
          Math.abs(f.landed.x) <= PH.T_HALF_WID + 0.05,
          `${id} x=${x} BZ=${BZ}: lands ${f.landed ? `x${f.landed.x.toFixed(2)} z${f.landed.z.toFixed(2)}` : 'nowhere'}`);
      }
    }
  }
  /* LOOP is the flagship deep shot: must work from the stance at centre */
  const { racket, launch } = playerShot({ x: 0, id: 'LOOP', BZ: PADDLE_STANCE_Z });
  assert.ok(launch && racket.valid !== false, 'LOOP from the deep stance produces no valid launch');
  const f = predict(launch.p, launch.v, launch.w, { dt: PH.SIM_DT, maxT: 3, stopAfterBounces: 1, out: {} });
  assert.ok(f.landed && f.landed.z < 0 && !f.hitNet, 'LOOP from the deep stance does not land');
});

/* ------------------------------------------------------------------ 6 */
test('paddle home is in frame on desktop and portrait', () => {
  for (const [w, h] of [[1920, 1080], [1280, 760], [390, 844]]) {
    const a = w / h;
    const rig = lib.cameraRigFor('BROADCAST', null, a);
    const vp = lib.rigViewProj(rig, a);
    const s = lib.projectPoint(vp, PADDLE_HOME, {});
    assert.ok(s.ok, `${w}x${h}: paddle home off-screen`);
    assert.ok(s.x > 0.35 && s.x < 0.65, `${w}x${h}: home x=${s.x.toFixed(3)} off-centre`);
    assert.ok(s.y > 0.60 && s.y < 0.85, `${w}x${h}: home y=${s.y.toFixed(3)} outside the play band`);
  }
});

/* ------------------------------------------------------------------ 7 */
/* Player serve solvability from the DEEP stance (the regression behind
 * "the serve often hits its own edge / goes out"): the v6 stance pushed
 * serve contact to z≈2.04, where stage 1 of solveServeStroke sees no
 * bounce at any azimuth ('none' ×7, cost 40) and stranded aBest at the
 * first grid index −0.78 — a window with no legal serve in it. Measured
 * before the fix: 37/60 legal from z=2.04 vs 54/60 from z=1.74. Guards
 * the tie-break toward the gesture azimuth and the blind-stage-2 sweep. */
test('player serves solve legally from the deep stance (blind stage-1 regression)', () => {
  const serveGame = (BZ, arch, aimZ, vmag) => {
    const ball = { p: V3.new(-.1, TY + .30, BZ), v: V3.new(0, -2.0, 0), w: V3.new(), live: true, lastHitBy: 0 };
    const ctx = {
      side: 1, grip: 'shakehand', hand: 'right', forehand: true, isServe: true,
      playerControlled: true, ball: { x: ball.p.x, y: ball.p.y, z: ball.p.z },
      ballVelocity: ball.v, ballSpeed: 2.0, ballSpin: V3.new(),
      aim: { x: 0, z: aimZ }, powerScale: 1, moveYaw: 0, movePitch: 0,
      equip: new Equipment().forSide(1),
    };
    const base = racketForStroke(arch, ctx, { aim: { x: 0, z: aimZ }, vmag, quality: .85, direction: 1 });
    lib.SERVE_WARM.clear();
    const racket = refineRacket(ball.p, ball.v, ball.w, { ...base, playerControlled: true }, .85, .85);
    const launch = resolveRacketLaunch(ball, racket);
    if (!launch) return null;
    const f = predict(launch.p, launch.v, launch.w,
      { dt: PH.SIM_DT, maxT: 2.2, stopAfterBounces: 2, out: {} });
    const ok = !f.hitNet && f.landed && f.landed.z > 0 && f.landed.z <= PH.T_HALF_LEN
      && f.b2 && f.b2.z < 0 && f.b2.z >= -PH.T_HALF_LEN
      && Math.abs(f.b2.x) <= PH.T_HALF_WID && Math.abs(f.landed.x) <= PH.T_HALF_WID;
    return ok ? f : null;
  };
  let total = 0, legal = 0;
  const failing = [];
  for (const arch of ['SERVE_TOP', 'SERVE_BACK', 'SERVE_SIDE', 'SERVE_FAST', 'SERVE_NO_SPIN'])
    for (const aimZ of [-0.8, -1.05, -1.25])
      for (const vmag of [6, 8, 10]) {
        total++;
        if (serveGame(PADDLE_STANCE_Z - 0.04, arch, aimZ, vmag)) legal++;
        else failing.push(`${arch} aim${aimZ} v${vmag}`);
      }
  assert.ok(legal / total >= 0.85,
    `player serves from z=${(PADDLE_STANCE_Z - 0.04).toFixed(2)}: only ${legal}/${total} legal (${failing.join('; ')})`);
});
