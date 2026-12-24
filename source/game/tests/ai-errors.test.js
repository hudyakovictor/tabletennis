/* This suite used to pin the AI execution-error ladder: errBase/errPress rate
 * rolls, net/long flavours, pressure and handicap widening. Since c15db0b the
 * bot plays honestly — applyExecutionError is a documented pass-through
 * ("Искусственные ошибки бота убраны — бот играет честно") and the AI's
 * difficulty now lives entirely in the solve quality (L.skill, caps, reaction),
 * covered by ai-levels.test.js and gameplay-regressions.test.js.
 *
 * What is still worth pinning here is the pass-through contract itself:
 *   1. The solved racket is returned untouched at every level — same
 *      reference, no aiError stamp, no stat movement.
 *   2. The call never consumes the level's seeded RNG stream, for rallies,
 *      technical serves, invalid solves or null inputs.
 *   3. A legal solved racket still flies legally through the real launch +
 *      predict pipeline — the honest bot's output is the game's input.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');

const lib = load(['10_math.js', '30_physics.js', '40_swipe.js', '55_ai.js'],
  ['OpponentAI', 'AI_LEVELS', 'PH', 'V3', 'resolveRacketLaunch', 'predict']);
const { PH, V3 } = lib;

function fixtureGame() {
  return { ball: { p: V3.new(0.15, PH.TABLE_Y + 0.30, -0.90), v: V3.new(0, -0.5, -5.5), w: V3.new(0, 0, 30) } };
}
function goodRacket() {
  // a solved-looking racket: measured through impactRacket+predict to clear
  // the net and land mid-court (z ≈ 0.88) on this fixture ball
  const n = V3.new(0, 0.12, 1);
  const l = V3.len(n);
  return { side: -1, normal: V3.new(n.x / l, n.y / l, n.z / l),
    vR: V3.new(0, 0.4, 1.0), quality: 0.9, valid: true };
}
function flightLegal(rk, game, isServe) {
  const launch = lib.resolveRacketLaunch(game.ball, rk);
  assert.ok(launch, 'the tested racket must actually contact the ball');
  const o = lib.predict(launch.p, launch.v, launch.w, { dt: PH.SIM_DT, maxT: 2.4, stopAfterBounces: 2, out: {} });
  if (o.diverged) return false;
  if (isServe) return !o.hitNet && o.landed && o.landed.z >= 0 &&
    o.b2 && o.b2.z >= 0 && o.b2.z <= PH.T_HALF_LEN + 0.005 && Math.abs(o.b2.x) <= PH.T_HALF_WID + 0.005;
  return !o.hitNet && o.landed && o.landed.z >= 0 &&
    o.landed.z <= PH.T_HALF_LEN + 0.005 && Math.abs(o.landed.x) <= PH.T_HALF_WID + 0.005;
}
/* The vm sandbox has its OWN Math realm, so stubbing Math.random outside
 * never reaches the code under test — OpponentAI takes the injector instead. */
function rig(ai, fail) { ai.rng = fail ? () => { assert.fail('pass-through must not consume the level RNG'); } : () => 0.5; }

test('the fixture is honest: the unperturbed racket is a legal ball', () => {
  const g = fixtureGame();
  assert.equal(flightLegal(goodRacket(), g, false), true, 'base racket must land in');
});

test('the solved racket passes through untouched at every level, rallies and serves', () => {
  const g = fixtureGame();
  for (let level = 0; level < lib.AI_LEVELS.length; level++) {
    for (const isServe of [false, true]) {
      const ai = new lib.OpponentAI(level);
      rig(ai, true); // any RNG draw would fail the test
      ai.pressure = 1; ai.handicap = 0.70; ai.aggrStreak = 8; ai._lastShort = true;
      const racket = goodRacket(), before = JSON.stringify(racket), stats = JSON.stringify(ai.stats);
      const out = ai.applyExecutionError(g, racket, isServe);
      assert.equal(out, racket, `level ${level}${isServe ? ' serve' : ' rally'}: same reference`);
      assert.equal(JSON.stringify(out), before, `level ${level}${isServe ? ' serve' : ' rally'}: no field mutated`);
      assert.equal(out.aiError, undefined, `level ${level}${isServe ? ' serve' : ' rally'}: no error stamp`);
      assert.equal(JSON.stringify(ai.stats), stats, `level ${level}${isServe ? ' serve' : ' rally'}: stats untouched`);
      // The flight check needs a serve-shaped racket for serve contexts; that
      // legality is the solver's contract (ai-levels covers it). Here the
      // rally ball is asserted to fly legally through the honest pipeline.
      if (!isServe) assert.equal(flightLegal(out, g, isServe), true, `level ${level} rally: the honest ball flies legally`);
    }
  }
});

test('invalid solves and null inputs pass through unchanged without touching counters', () => {
  const g = fixtureGame();
  for (let level = 0; level < lib.AI_LEVELS.length; level++) {
    const ai = new lib.OpponentAI(level);
    rig(ai, true);
    const before = JSON.stringify(ai.stats);
    assert.equal(ai.applyExecutionError(g, { ...goodRacket(), valid: false }, false).valid, false);
    assert.equal(ai.applyExecutionError(null, null, false), null);
    assert.equal(JSON.stringify(ai.stats), before, `level ${level}: bypass changed no counter`);
  }
});

test('the honest contract does not depend on stale level knobs', () => {
  // errBase/errPress remain declared on AI_LEVELS (ai-levels.test.js pins the
  // level windows), but no knob value changes this call's pass-through.
  const g = fixtureGame();
  const rookie = new lib.OpponentAI(0), wtf = new lib.OpponentAI(3);
  assert.ok(rookie.L.errBase > 0 && wtf.L.errBase > 0, 'the legacy knobs are still declared');
  rig(rookie, true); rig(wtf, true);
  const a = goodRacket(), b = goodRacket();
  assert.equal(rookie.applyExecutionError(g, a, false), a);
  assert.equal(wtf.applyExecutionError(g, b, false), b);
});

test('balance change: technical serves never draw execution error RNG or change counters', () => {
  const g = fixtureGame();
  for (let level = 0; level < lib.AI_LEVELS.length; level++) {
    const ai = new lib.OpponentAI(level);
    ai.pressure = 1; ai.handicap = 0.70; ai.aggrStreak = 8;
    ai.rng = () => { assert.fail('serve error bypass must not consume RNG'); };
    const before = JSON.stringify(ai.stats);
    const racket = goodRacket();
    assert.equal(ai.applyExecutionError(g, racket, true), racket);
    assert.equal(ai.applyExecutionError(g, { ...racket, valid: false }, true).valid, false);
    assert.equal(ai.applyExecutionError(null, null, true), null);
    assert.equal(JSON.stringify(ai.stats), before, 'bypass must not change any counter');
  }
});
