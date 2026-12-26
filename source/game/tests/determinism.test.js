'use strict';
/* =====================================================================
 *  DETERMINISM GATE (A6/D7)
 *
 *  Two runs of the SAME seed with IDENTICAL inputs must produce bitwise
 *  identical state snapshots. The harness drives the real engine the same
 *  way the watchdog does: live integrator at 600 Hz, real table/net/tape
 *  bounces, real OpponentAI (think → commit → swing → resolveRacketLaunch),
 *  and real input commands drained from InputCommandQueue — the replay v2
 *  contract — at their simulation timestamps.
 *
 *  What makes this non-trivial: bounce noise (simGauss in 30_physics), AI
 *  errors and tactics (55_ai), serve toss scatter and glance edges all read
 *  ONE seeded stream; particles, camera shake and audio must NOT consume it.
 * ===================================================================== */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');

const ENGINE = load([
  '10_math.js', '12_match_rules.js', '30_physics.js', '37_stroke_motion_data.js',
  '38_paddle_motion.js', '40_swipe.js', '43_input_telemetry.js', '55_ai.js', '57_camera.js',
], [
  'V3', 'PH', 'OpponentAI', 'AI_LEVELS', 'predict', 'integrateBall', 'tableContact',
  'bounceTable', 'netContactStep', 'clipTape', 'bounceNet', 'paddleContactPose',
  'resolveRacketLaunch', 'strokeIdentityMatches', 'paddleLimitsFor', 'keepPaddleAboveTable',
  'setSimSeed', 'clearSimSeed', 'simRand', 'simRnd', 'simSym', 'simGauss', 'gauss', 'InputCommandQueue', 'loadInputCommandQueue',
  'clearSolveLaunchWarmCache',
]);
const {
  V3, PH, OpponentAI, predict, integrateBall, tableContact, bounceTable,
  netContactStep, clipTape, bounceNet, paddleContactPose, resolveRacketLaunch,
  strokeIdentityMatches, paddleLimitsFor, keepPaddleAboveTable,
  setSimSeed, clearSimSeed, simRand, simRnd, simSym, simGauss, gauss, InputCommandQueue, loadInputCommandQueue,
  clearSolveLaunchWarmCache,
} = ENGINE;

const DT = 1 / 600, FRAME = 1 / 60;
const tableHit = {}, netHit = {};

/* Scripted input: the SAME command stream feeds both runs. Times are global
 * sim seconds; each impulse nudges the ball — inputs affect the sim, so a
 * replay difference must show up in the snapshots. */
const IMPULSES = [];
for (let i = 0; i < 40; i++) IMPULSES.push([0.35 + i * 0.55, (i % 2 ? 1 : -1) * 0.15]);

function freshBall() {
  /* Seeded spawn probe: like the watchdog, only playable balls accepted. */
  const probe = {};
  for (let k = 0; k < 64; k++) {
    const b = {
      p: V3.new(simRnd(-0.7, 0.7), simRnd(1.05, 1.5), simRnd(1.0, 1.7)),
      v: V3.new(simSym(1.2), simRnd(-0.6, 1.0), -simRnd(5.5, 11)),
      w: V3.new(simSym(180), simSym(40), simSym(40)),
      live: true, lastHitBy: 1, speed: 0,
    };
    predict(V3.clone(b.p), V3.clone(b.v), V3.clone(b.w), { dt: 1 / 240, maxT: 2.4, out: probe });
    if (probe.landed && probe.landed.z < -0.1 && Math.abs(probe.landed.x) < PH.T_HALF_WID &&
        probe.landed.z > -(PH.T_HALF_LEN + 0.05)) return b;
  }
  return null;
}

function makeStub(ai) {
  return { time: 0, strokeTime: 0, shotId: 1, rally: 5, netTouched: false,
    state: 'RALLY', isServeBall: false, rallyBounces: [], ai,
    player: { pos: { x: 0, y: 1.05, z: 1.55 } }, settings: { hand: 'right' },
    stats: { aiShots: 0 }, ball: null };
}

function boundBlade(ai) {
  const lim = ENGINE.paddleLimitsFor(ai.pos.z);
  ai.pos.x = Math.max(-lim.x, Math.min(lim.x, ai.pos.x));
  ai.pos.y = Math.max(PH.TABLE_Y + lim.yLo, Math.min(PH.TABLE_Y + lim.yHi, ai.pos.y));
  ENGINE.keepPaddleAboveTable(ai.pos, ai.faceNormal, ai.roll, PH.TABLE_Y, PH.T_HALF_WID, PH.T_HALF_LEN);
}

/** One full run: several rallies, every frame snapshotted exactly. */
function run(seed, levelIndex = 1, balls = 6) {
  setSimSeed(seed);
  /* The solveLaunch warm memo is session state: a cold solve and a warm
   * (within-tolerance) solve may legitimately choose different elevations.
   * A production replay starts from a fresh page load with an empty memo,
   * so each measured run starts cold too — same as the calibration tools.
   * Without this, iteration-C spin caps (which cluster spin keys on cap
   * boundaries) made run B diverge from run A despite identical inputs. */
  clearSolveLaunchWarmCache();
  const queue = new InputCommandQueue();
  for (const [t, vx] of IMPULSES) queue.push('impulse', t, { vx });

  const frames = [];
  let substep = 0;                       // global sim time across rallies
  for (let n = 0; n < balls; n++) {
    const ball = freshBall();
    if (!ball) break;
    const ai = new OpponentAI(levelIndex);   // ai.rng = null → seeded match stream
    const stub = makeStub(ai);
    stub.ball = ball;
    let t = 0;
    let accFrame = 0;
    for (let i = 0; i < 600 * 4 && ball.live; i++) {
      /* inputs first: the fixed step drains its commands, then advances */
      for (const cmd of queue.drainUpTo(substep * DT)) {
        if (cmd.type === 'impulse' && ball.live) ball.v.x += cmd.payload.vx;
      }
      const p0 = V3.clone(ball.p);
      integrateBall(ball.p, ball.v, ball.w, DT);
      t += DT; substep++;
      ball.speed = V3.len(ball.v);

      const touch = ball.v.y < 0 && tableContact(p0.x, p0.y, p0.z, ball.p.x, ball.p.y, ball.p.z, tableHit);
      if (touch) {
        V3.copy(ball.p, touch); ball.p.y += 1e-5;
        bounceTable(ball.p, ball.v, ball.w);
        stub.rallyBounces.push(Math.sign(ball.p.z) || 1);
        const side = Math.sign(ball.p.z) || 1;
        if (side === ball.lastHitBy || stub.rallyBounces.filter(s => s === -ball.lastHitBy).length >= 2) {
          ball.live = false; break;
        }
      }
      const netKind = netContactStep(p0.x, p0.y, p0.z, ball.p.x, ball.p.y, ball.p.z, netHit);
      if (netKind) {
        if (netKind === 2) clipTape(ball.p, ball.v, ball.w);
        else bounceNet(ball.p, ball.v, ball.w, Math.sign(p0.z) || 1);
        stub.netTouched = true;
      }

      accFrame += DT;
      if (accFrame >= FRAME) {
        accFrame -= FRAME;
        stub.time += FRAME; stub.strokeTime += FRAME;
        ai.think(stub, FRAME);
        boundBlade(ai);
        /* the bot strikes only where the ball actually is, like tryAiHit */
        if (ball.p.z < 0.2 && V3.dist(ball.p, stub.ai.pos) <= 0.42 &&
            stub.rallyBounces.some(side => side < 0) && !(ball.v.z > 0.02 && ball.p.z > ai.pos.z + 0.08)) {
          const racket = ai.swing(stub);
          if (racket) {
            const pose = paddleContactPose(ball.p, racket, { hand: 'right', grip: 'shakehand',
              forehand: racket.forehand, roll: ai.roll });
            const launch = resolveRacketLaunch(ball, racket);
            if (pose && launch && strokeIdentityMatches(racket, launch)) {
              V3.copy(ball.v, launch.v); V3.copy(ball.w, launch.w);
              ball.lastHitBy = -1;
              stub.rallyBounces.length = 0;
            }
          }
        }
        frames.push([t, ball.p.x, ball.p.y, ball.p.z, ball.v.x, ball.v.y, ball.v.z,
          ball.w.x, ball.w.y, ball.w.z, ai.pos.x, ai.pos.y, ai.pos.z]);
      }
    }
  }
  clearSimSeed();
  return frames;
}

const serialize = (frames) => JSON.stringify(frames);
const allFinite = (frames) => frames.every(f => f.every(Number.isFinite));

/* ------------------------------------------------------------------ */
test('two runs of the same seed with identical inputs are bitwise identical', () => {
  const a = run(0x2F6E2B1), b = run(0x2F6E2B1);
  assert.ok(a.length > 300, `run too short to prove anything (${a.length} frames)`);
  assert.ok(allFinite(a) && allFinite(b), 'snapshots must contain no NaN/Infinity');
  assert.equal(serialize(a), serialize(b), 'same seed + same inputs must replay bitwise');
});

test('a different seed changes the rally: the seeded stream really feeds the sim', () => {
  const a = run(0x2F6E2B1), b = run(0x0BE35EED);
  assert.notEqual(serialize(a), serialize(b), 'different seeds must diverge');
  /* The divergence must come from the RNG, not from ball spawn alone: state
   * deep inside the rallies (AI blade position, post-contact velocity) differs. */
  const n = Math.min(a.length, b.length);
  assert.ok(n > 300);
  let differing = 0;
  for (let i = 100; i < n; i++) {
    if (a[i][10] !== b[i][10] || a[i][4] !== b[i][4]) differing++;
  }
  assert.ok(differing > 10, `only ${differing} late frames differ — the stream is not feeding the sim`);
});

test('visual gauss() stays off the seeded stream: rendering must not consume sim entropy', () => {
  setSimSeed(42);
  const x1 = simRand();
  for (let i = 0; i < 100; i++) gauss();      // heavy visual-stream churn
  const x2 = simRand();
  setSimSeed(42);
  const y1 = simRand();
  const y2 = simRand();
  assert.equal(x1, y1);
  assert.equal(x2, y2, 'visual/aux consumers must not advance the simulation stream');
  clearSimSeed();
});

/* ------------------- InputCommandQueue (replay v2) ------------------ */
/* Comparisons go through JSON: values crossed the vm realm, so assert's
 * reference-prototype check would reject structurally equal arrays. */
test('input commands keep arrival order, drain by sim timestamp, and round-trip', () => {
  const q = new InputCommandQueue({ maxCommands: 4 });
  assert.equal(q.push('pointerdown', 1.0, { x: 0.1, y: 0.2 }).seq, 1);
  q.push('pointermove', 1.5, { x: 0.3, y: 0.2 });
  q.push('pointermove', 2.0, { x: 0.5, y: 0.2 });
  assert.equal(q.push('pointerdown', Number.NaN), null, 'a non-finite sim stamp is rejected');
  const drained = q.drainUpTo(1.5);
  assert.equal(JSON.stringify(drained.map(c => c.type)), JSON.stringify(['pointerdown', 'pointermove']));
  assert.equal(q.drainUpTo(1.5).length, 0, 'drain is destructive');
  const rest = q.drainUpTo(2.0);
  assert.equal(JSON.stringify(rest.map(c => c.type)), JSON.stringify(['pointermove']));

  /* ring capacity: the oldest yields, and it is counted, not hidden */
  q.push('pointerup', 2.5); q.push('pointerup', 3.0); q.push('pointerup', 3.5); q.push('pointerup', 4.0);
  q.push('pointerup', 4.5);                  // overflow: the oldest command yields
  assert.equal(q.stats().dropped, 1);
  assert.equal(JSON.stringify(q.drainUpTo(99).map(c => c.simTime)), JSON.stringify([3.0, 3.5, 4.0, 4.5]),
    'the oldest command yields to the ring, the rest keep arrival order');

  /* replay v2 round trip: the stream is the input contract */
  const q2 = new InputCommandQueue();
  q2.push('pointerdown', 0.5, { x: 0.2, y: 0.4 });
  q2.push('pointerup', 0.9, { x: 0.6, y: 0.8 });
  const lines = q2.toJSONL().trim().split('\n');
  const q3 = loadInputCommandQueue(lines);
  assert.equal(JSON.stringify(q3.peek().map(c => [c.type, c.simTime, c.payload])),
    JSON.stringify(q2.peek().map(c => [c.type, c.simTime, c.payload])));
  assert.equal(loadInputCommandQueue(['{broken']), null, 'a corrupt stream fails loudly');
});

test('a backwards sim timestamp starts a new epoch instead of misordering the stream', () => {
  const q = new InputCommandQueue();
  q.push('pointerdown', 5.0);
  q.push('pointerdown', 0.1);
  assert.equal(q.stats().epoch, 1);
  assert.equal(JSON.stringify(q.peek().map(c => c.simTime)), JSON.stringify([0.1]), 'the pre-reset stream does not survive into the new epoch');
});
