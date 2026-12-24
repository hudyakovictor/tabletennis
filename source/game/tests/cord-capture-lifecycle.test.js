'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');
const { Game, GS, PH, V3, Q, setCaptureForgiveness, getCaptureForgiveness } = load(
  ['10_math.js', '12_match_rules.js', '30_physics.js', '40_swipe.js', '70_game.js'],
  ['Game', 'GS', 'PH', 'V3', 'Q', 'setCaptureForgiveness', 'getCaptureForgiveness'], { CAMERA_ORDER: ['BROADCAST'] });

/* Current contract (SimpleTrainer academy, c15db0b): the engine no longer
 * raises capture forgiveness per training stage — it suppresses the net-cord
 * boost whenever ANY training session is live, keeps the one-shot 1.5x boost
 * for non-training rallies, and resets forgiveness to 1 when a match starts. */

test('starting a match does not restore an old training capture setting in prepServe', () => {
  const g = Object.create(Game.prototype);
  Object.assign(g, {
    time: 5, _cordForgiveUntil: 5.9, _cordBaseForgive: 1.25,
    network: { isInMatch: false }, career: { active: false }, sessionKind: 'ranked',
    moments: { reset() {}, beginRally() {} }, followThrough: {}, anticipation: {},
    audio: { stopAudience() {}, init() {}, resume() {}, stopEffects() {}, resetRally() {} },
    settings: { camera: 'BROADCAST', difficulty: 1, adaptive: false },
    messages: [], slowmo: {}, ai: { reset() {}, setTrend() {}, setPressure() {}, setLevel() {} },
    analyst: { reset() {} }, director: { reset() {}, enabled: false },
    setSessionKind(k) { this.sessionKind = k; }, endReplay() {}, resetPaddle() {},
    trendFromHistory() { return 0; }, setSlowmoAllowed() {}, msg() {},
    // prepServe invokes the real cancellation helper before starting a point.
    prepServe() { this.clearCordCaptureBoost(); },
  });
  setCaptureForgiveness(1.875);
  try {
    g.startMatch();
    assert.equal(getCaptureForgiveness(), 1);
    assert.equal(g._cordForgiveUntil, 0);
  } finally { setCaptureForgiveness(1); }
});

for (const training of [
  { label: 'a live SimpleTrainer-shaped session', spy: true },
  { label: 'any truthy training session without an event hook', spy: false },
]) test(`real net-tape collisions never boost training capture: ${training.label}`, () => {
  const g = Object.create(Game.prototype), events = [];
  Object.assign(g, { time: 5, state: GS.RALLY, _cordForgiveUntil: 0, _cordBaseForgive: 1,
    ball: { live: true, p: V3.new(), v: V3.new(), w: V3.new(), q: Q.new(), lastHitBy: 1 },
    player: { lastHitT: 5 }, settings: { hint: true, showTrail: false }, rallyBounces: [],
    audio: { hitNet() {} }, moments: { addBounce() {} },
    msg() {}, emitParticles() {}, buzz() {}, tryPlayerHit() {}, setSlowmoAllowed() {} });
  g.training = training.spy
    ? { phase: 'live', recordEvent(type, data) { events.push({ type, ...data }); } }
    : { phase: 'live' };
  setCaptureForgiveness(1);
  try {
    for (let i = 0; i < 2; i++) {
      V3.set(g.ball.p, 0, PH.NET_TOP + .003, .005); V3.set(g.ball.v, 0, 0, -6); V3.zero(g.ball.w);
      g.ball.live = true; g.time += .1; g.stepPhysics(PH.SIM_DT);
      if (training.spy) {
        assert.equal(events.at(-1).type, 'net'); assert.equal(events.at(-1).tape, true, 'must exercise the actual tape collision branch');
      }
      assert.equal(g.netTouched, true); assert.equal(g._cordForgiveUntil, 0);
      assert.equal(getCaptureForgiveness(), 1, 'a training session never widens the capture zone');
    }
    g.ball.live = false; g.time += 2; g.stepPhysics(PH.SIM_DT);
    assert.equal(getCaptureForgiveness(), 1, 'no stale net-cord timer may restore extra assistance');
  } finally { setCaptureForgiveness(1); }
});

test('the non-training net-cord bonus still applies once and restores its original baseline', () => {
  const g = Object.create(Game.prototype);
  Object.assign(g, { time: 5, state: GS.RALLY, training: null,
    ball: { live: true, p: V3.new(), v: V3.new(), w: V3.new(), q: Q.new(), lastHitBy: -1 },
    player: { lastHitT: 5 }, settings: { showTrail: false }, rallyBounces: [],
    audio: { hitNet() {} }, moments: { addBounce() {} }, msg() {}, emitParticles() {}, buzz() {}, tryPlayerHit() {} });
  setCaptureForgiveness(1);
  try {
    for (let i = 0; i < 2; i++) {
      V3.set(g.ball.p, 0, PH.NET_TOP + .003, .005); V3.set(g.ball.v, 0, 0, -6); V3.zero(g.ball.w);
      g.time += .1; g.stepPhysics(PH.SIM_DT);
      assert.equal(g.netTouched, true); assert.equal(getCaptureForgiveness(), 1.5); assert.equal(g._cordBaseForgive, 1);
    }
    g.ball.live = false; g.time = g._cordForgiveUntil + .01; g.stepPhysics(PH.SIM_DT);
    assert.equal(getCaptureForgiveness(), 1); assert.equal(g._cordForgiveUntil, 0);
  } finally { setCaptureForgiveness(1); }
});
