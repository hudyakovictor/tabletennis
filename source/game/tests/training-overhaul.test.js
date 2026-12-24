'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');

/* This file used to guard the legacy trainer's adaptive assistance, seeded
 * variation queues, diagrams and attempt recorder — all removed with the
 * curriculum rewrite in c15db0b. What survives here are the invariants that
 * still apply to the current SimpleTrainer academy: it never consumes
 * simulation randomness, duplicate engine callbacks cannot double-count an
 * attempt, unknown actions are inert in every phase, and mirrored feeds stay
 * legal for the left hand. */
const GS = { RALLY: 'RALLY', SERVE_READY: 'SERVE_READY', SERVE_TOSS: 'SERVE_TOSS' };
let randomCalls = 0;
const math = Object.create(Math);
math.random = () => { randomCalls++; throw new Error('training consumed simulation randomness'); };
const lib = load(['10_math.js', '30_physics.js', '40_swipe.js', '64_training_simple.js', '65_train_simple.js'],
  ['SimpleTrainer', 'trainingCatalog', 'predict', 'V3', 'Q', 'PH'],
  { GS, window: { __TT_EMBED: true }, Math: math });
const { V3, Q, PH } = lib;

function gameFixture(options = {}) {
  const g = {
    time: 0, state: GS.RALLY, shotId: 0, rally: 0, serveBounces: 0, netTouched: false, rallyBounces: [],
    settings: { hand: options.hand || 'right' },
    ball: { live: false, p: V3.new(0, 1, .9), v: V3.new(), w: V3.new(), q: Q.new(), hist: [], lastHitBy: 0, restT: 0 },
    swipe: { active: false, gestureId: 'g1' },
    ai: { pos: V3.new(), reset() {} }, aiPaddle: { pos: V3.new() },
    cancelInput() {}, resetPaddle() {}, setState() {},
    prepServe() { this.state = GS.SERVE_READY; this.isServeBall = true; this.ball.lastHitBy = 0; this.ball.live = false; },
    tossRiseNow: () => .2,
    ui: { trainSync() {}, trainProgress() {}, trainDone() {}, trainHide() {} },
  };
  const t = new lib.SimpleTrainer(g, options);
  g.training = t; t.begin();
  return { g, t };
}

function countedRallyAttempt(g, t) {
  t.pressed = true;
  t.onBounce(1, -1);
  g.shotId++; g.ball.lastHitBy = 1; g.ball.live = true;
  t.onPlayerHit({ stroke: t.strokeId }, { stroke: { id: t.strokeId } });
  t.onBounce(-1, 1);
  assert.equal(t.phase, 'result');
}

test('the drill lifecycle never consumes simulation randomness and refeds identically', () => {
  const before = randomCalls;
  const { g, t } = gameFixture({ strokeId: 'DRIVE' });
  // V3 vectors are typed arrays: snapshot through JSON for a structural compare
  const feed = JSON.parse(JSON.stringify({ p: g.ball.p, v: g.ball.v, w: g.ball.w }));
  countedRallyAttempt(g, t);
  assert.equal(t.action('retry'), true);
  assert.equal(g.ball.live, true, 'the retry refeds the ball');
  assert.equal(g.ball.lastHitBy, -1, 'the machine feeds again after a retry');
  const refed = JSON.parse(JSON.stringify({ p: g.ball.p, v: g.ball.v, w: g.ball.w }));
  assert.deepEqual(refed, feed, 'the retry relaunches the identical feed ball');
  assert.equal(randomCalls, before, 'feeding and settling are deterministic solver work');
});

test('duplicate contact and bounce callbacks cannot advance or corrupt a settled attempt', () => {
  const { g, t } = gameFixture({ strokeId: 'DRIVE' });
  countedRallyAttempt(g, t);
  const settled = { phase: t.phase, code: t.feedback.code, correct: t.correct, attempts: t.attempts };
  // engine-side retries: onPlayerHit re-fire, bounces re-fire, extra faults
  t.onPlayerHit({ stroke: t.strokeId }, { stroke: { id: t.strokeId } });
  t.onBounce(-1, 1); t.onBounce(1, -1);
  t.onFault(-1, 'miss'); t.onFault(1, 'LET');
  assert.deepEqual({ phase: t.phase, code: t.feedback.code, correct: t.correct, attempts: t.attempts }, settled);
  // duplicate callbacks during a live attempt are equally inert
  assert.equal(t.action('retry'), true);
  t.onBounce(1, -1);
  t.onBounce(1, -1);
  assert.equal(t.bounced, true, 'a repeated machine bounce is idempotent');
  t.pressed = true;
  g.shotId++; g.ball.lastHitBy = 1; g.ball.live = true;
  t.onPlayerHit({ stroke: t.strokeId }, { stroke: { id: t.strokeId } });
  const mid = { cue: t.cue, attempts: t.attempts, correct: t.correct };
  t.onPlayerHit({ stroke: t.strokeId }, { stroke: { id: t.strokeId } });
  assert.deepEqual({ cue: t.cue, attempts: t.attempts, correct: t.correct }, mid, 'a second contact callback cannot re-register');
  t.onBounce(-1, 1);
  assert.equal(t.feedback.code, 'counted');
  // counters are cumulative per session: the first settle made 1, this makes 2
  assert.equal(t.correct, 2); assert.equal(t.attempts, 2);
});

test('unknown or out-of-phase actions are inert and never mutate the session', () => {
  const { g, t } = gameFixture({ strokeId: 'DRIVE' });
  const state = () => JSON.stringify({ phase: t.phase, cue: t.cue, attempts: t.attempts, correct: t.correct, ballLive: g.ball.live });
  const before = state();
  for (const action of ['resume', 'start', 'continue', 'answer', 'pacing', 'restart', 'nonsense']) {
    assert.ok(!t.action(action), `${action} reports falsy outside its phase`);
    assert.ok(!t.action(action, 'flow'), `${action} with payload reports falsy outside its phase`);
    assert.equal(state(), before, `${action} mutated nothing`);
  }
  countedRallyAttempt(g, t);
  for (const action of ['resume', 'start', 'continue', 'answer', 'retry', 'retry', 'finish']) {
    // only the FIRST finish/retry moves the phase; repeats are inert
    const snapshot = state();
    t.action(action);
    if (action === 'retry' || action === 'finish') break;
    assert.equal(state(), snapshot, `${action} after settle mutated nothing`);
  }
});

test('mirrored left-hand feeds stay legal through the shared physics', () => {
  for (const entry of lib.trainingCatalog().filter(s => s.type === 'rally')) {
    for (const hand of ['right', 'left']) {
      const { g, t } = gameFixture({ strokeId: entry.id, hand });
      assert.equal(t.phase, 'live', `${entry.id}/${hand}`);
      assert.equal(g.settings.hand, hand);
      const flight = lib.predict(g.ball.p, g.ball.v, g.ball.w, { dt: PH.SIM_DT, stopOnFirstBounce: true });
      assert.ok(!flight.hitNet, `${entry.id}/${hand}: feed clears the net`);
      assert.ok(flight.landed && flight.landed.z > 0, `${entry.id}/${hand}: feed lands on the player side`);
    }
  }
});
