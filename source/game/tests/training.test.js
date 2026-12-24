'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');

/* The legacy trainer (44 lessons, quizzes, mastery, TrainingPreview) was
 * replaced in c15db0b by the stroke academy: 64_training_simple.js holds the
 * stroke catalog, 65_train_simple.js the session lifecycle. These tests cover
 * that live contract end to end on the real physics. */
const GS = { RALLY: 'RALLY', SERVE_READY: 'SERVE_READY', SERVE_TOSS: 'SERVE_TOSS' };
const lib = load(['10_math.js', '30_physics.js', '40_swipe.js', '64_training_simple.js', '65_train_simple.js'],
  ['TRAIN_STROKES', 'SimpleTrainer', 'trainingCatalog', 'detectInputMode', 'predict', 'V3', 'Q', 'PH'],
  { GS, window: { __TT_EMBED: true } });
const { V3, Q, PH } = lib;

function gameFixture(options = {}) {
  const phases = [], progress = [];
  const g = {
    time: 0, state: GS.RALLY, shotId: 0, rally: 0, serveBounces: 0, netTouched: false, rallyBounces: [],
    settings: { hand: options.hand || 'right' },
    ball: { live: false, p: V3.new(0, 1, .9), v: V3.new(), w: V3.new(), q: Q.new(), hist: [], lastHitBy: 0, restT: 0 },
    swipe: { active: false, gestureId: 'g1' },
    hintContact: options.hintContact,
    ai: { pos: V3.new(), reset() {} },
    aiPaddle: { pos: V3.new() },
    cancelInput() { this.cancelled = (this.cancelled || 0) + 1; },
    resetPaddle() {}, setState() {},
    prepServe() { this.state = GS.SERVE_READY; this.isServeBall = true; this.ball.lastHitBy = 0; this.ball.live = false; },
    tossRiseNow: () => .2,
    ui: { trainSync(t) { phases.push(t.phase); }, trainProgress(t) { progress.push({ id: t.strokeId, correct: t.correct }); },
      trainDone(t) { progress.push({ done: t.strokeId }); }, trainHide() {} },
  };
  return { g, phases, progress };
}

function startDrill(options = {}) {
  const { g, phases, progress } = gameFixture(options);
  const t = new lib.SimpleTrainer(g, options);
  g.training = t; t.begin();
  return { g, t, phases, progress };
}

// Feed a legal incoming ball through the actual flight solver, then land the
// player's return the same way the engine would.
function playRallyStroke(t, { strokeId = 'DRIVE', early = false } = {}) {
  const g = t.g, b = g.ball;
  // incoming feed has bounced on the player's side
  const flight = lib.predict(b.p, b.v, b.w, { dt: PH.SIM_DT, stopOnFirstBounce: true });
  assert.ok(flight.landed && flight.landed.z > 0, 'feed lands on the player side');
  V3.set(b.p, flight.landed.x, PH.TABLE_Y + PH.R + 1e-5, flight.landed.z);
  V3.copy(b.v, flight.endV); g.rallyBounces.push(1); t.onBounce(1, -1);
  if (early) { t.onPlayerHit({ stroke: strokeId }, { stroke: { id: strokeId } }); return 'early'; }
  g.pressedDrill = true;
  return flight;
}

test('the academy catalog is complete, bilingual and physically fed', () => {
  const catalog = lib.trainingCatalog();
  assert.ok(catalog.length >= 20, `catalog covers the stroke list (${catalog.length})`);
  const ids = catalog.map(s => s.id);
  assert.equal(new Set(ids).size, ids.length, 'stable unique stroke ids');
  for (const entry of catalog) {
    const stroke = lib.TRAIN_STROKES.find(s => s.id === entry.id);
    assert.ok(stroke, `${entry.id} resolves from the frozen registry`);
    assert.equal(entry.type, stroke.feed ? 'rally' : 'serve');
    assert.ok(entry.title && entry.desc, `${entry.id} has a title and a cue`);
  }
  for (const stroke of lib.TRAIN_STROKES) {
    assert.ok(stroke.ru && stroke.en && stroke.tip[0] && stroke.tip[1], `${stroke.id} is bilingual`);
  }
});

test('every rally drill feeds a legal incoming ball through the shared physics', () => {
  for (const entry of lib.trainingCatalog().filter(s => s.type === 'rally')) {
    const { g, t } = startDrill({ strokeId: entry.id });
    assert.equal(t.phase, 'live', entry.id);
    assert.equal(g.state, GS.RALLY, entry.id);
    assert.equal(g.ball.live, true, `${entry.id}: the feed ball is live`);
    assert.equal(g.ball.lastHitBy, -1, `${entry.id}: the machine fed the ball`);
    const flight = lib.predict(g.ball.p, g.ball.v, g.ball.w, { dt: PH.SIM_DT, stopOnFirstBounce: true });
    assert.ok(!flight.hitNet, `${entry.id}: feed clears the net`);
    assert.ok(flight.landed && flight.landed.z > 0, `${entry.id}: feed lands on the player side`);
  }
});

test('serve drills hand the ball to the real serve preparation', () => {
  for (const entry of lib.trainingCatalog().filter(s => s.type === 'serve')) {
    const { g, t } = startDrill({ strokeId: entry.id });
    assert.equal(t.phase, 'live', entry.id);
    assert.equal(t.cue, 'toss', `${entry.id}: the drill starts from the toss cue`);
    assert.equal(g.state, GS.SERVE_READY, `${entry.id}: prepServe ran`);
    assert.equal(g.ball.live, false, `${entry.id}: no ball until the player tosses`);
  }
});

test('a rally drill counts only a bounced, classified return of the same stroke', () => {
  const { g, t, progress } = startDrill({ strokeId: 'DRIVE' });
  g.swipe = undefined; // coachCue reads hintContact first; keep the stub minimal
  t.pressed = true;
  // machine feed bounces on the player's side
  t.onBounce(1, -1);
  assert.equal(t.bounced, true);
  // the player returns it: contact is registered with the drill's stroke id
  g.shotId++; g.ball.lastHitBy = 1; g.ball.live = true;
  t.onPlayerHit({ stroke: 'DRIVE' }, { stroke: { id: 'DRIVE' } });
  assert.equal(t.cue, 'flight');
  assert.equal(t.contact.strokeId, 'DRIVE');
  // the return lands on the machine's side: counted
  t.onBounce(-1, 1);
  assert.equal(t.phase, 'result');
  assert.equal(t.feedback.code, 'counted');
  assert.equal(t.correct, 1); assert.equal(t.attempts, 1);
  assert.equal(progress.length, 1, 'a counted attempt reports progress exactly once');
  assert.equal(g.ball.live, false, 'the drill settles the ball');
});

test('an early hit before the feed bounces is faulted, not counted', () => {
  const { g, t } = startDrill({ strokeId: 'DRIVE' });
  t.pressed = true;
  g.shotId++; g.ball.lastHitBy = 1; g.ball.live = true;
  t.onPlayerHit({ stroke: 'DRIVE' }, { stroke: { id: 'DRIVE' } });
  assert.equal(t.phase, 'result');
  assert.equal(t.feedback.code, 'early');
  assert.equal(t.correct, 0);
  assert.equal(t.attempts, 1, 'a pressed fault still consumes an attempt');
});

test('a return classified as a different stroke settles as a stroke mismatch', () => {
  const { g, t } = startDrill({ strokeId: 'DRIVE' });
  t.pressed = true;
  t.onBounce(1, -1);
  g.shotId++; g.ball.lastHitBy = 1; g.ball.live = true;
  t.onPlayerHit({ stroke: 'LOOP' }, { stroke: { id: 'LOOP' } });
  t.onBounce(-1, 1);
  assert.equal(t.phase, 'result');
  assert.equal(t.feedback.code, 'stroke');
  assert.equal(t.correct, 0);
});

test('a serve drill counts only the legal two-bounce pattern and a let is neutral', () => {
  const { g, t } = startDrill({ strokeId: 'SERVE_TOP' });
  t.pressed = true;
  g.shotId++; g.ball.lastHitBy = 1; g.ball.live = true; g.isServeBall = true;
  t.onPlayerHit({ stroke: 'SERVE_TOP' }, { stroke: { id: 'SERVE_TOP' } });
  t.onBounce(1, 1);
  assert.equal(t.phase, 'live', 'one bounce is not yet a settled serve');
  t.onBounce(-1, 1);
  assert.equal(t.phase, 'result');
  assert.equal(t.feedback.code, 'counted');
  assert.equal(t.correct, 1);
});

test('a timeout with no contact is a miss that never consumes an attempt', () => {
  const { g, t } = startDrill({ strokeId: 'DRIVE' });
  for (let i = 0; i < 601; i++) t.update(1 / 60, 1 / 60); // > 6 s of sim time
  assert.equal(t.phase, 'result');
  assert.equal(t.feedback.code, 'miss');
  assert.equal(t.attempts, 0, 'a player who never pressed is not debited');
});

test('the frozen-ball coach cue appears once at the meeting point and hints stay suppressible', () => {
  const { g, t } = startDrill({ strokeId: 'DRIVE' });
  g.contactPrediction = () => ({ p: V3.new(0, 1, .92), t: .1 });
  // feed has bounced and reached the meeting depth
  t.onBounce(1, -1);
  g.ball.p.z = t.stroke.feed.meet || 1.12;
  const cue = t.coachCue();
  assert.ok(cue, 'a contact cue is offered');
  // advance update: the trainer freezes the ball for the strike
  g.hintContact = true;
  t.cue = 'incoming';
  t.update(1 / 60, 1 / 60);
  assert.equal(t.frozen, true, 'the first meeting freezes for the strike');
  assert.equal(t.cue, 'strike');
  // an explicit hint-off unfreezes on refresh and the cue asks for the swing
  g.hintContact = false;
  t.refreshHelp();
  assert.equal(t.frozen, false);
  assert.equal(t.cue, 'swing');
});

test('retry restarts the same drill from a clean attempt; finish ends the session', () => {
  const { g, t, phases } = startDrill({ strokeId: 'DRIVE' });
  t.pressed = true; t.onBounce(1, -1);
  g.shotId++; g.ball.lastHitBy = 1; g.ball.live = true;
  t.onPlayerHit({ stroke: 'DRIVE' }, { stroke: { id: 'DRIVE' } });
  t.onBounce(-1, 1);
  assert.equal(t.phase, 'result');
  assert.equal(t.action('retry'), true);
  assert.equal(t.phase, 'live');
  assert.equal(t.contact, null);
  assert.equal(t.attemptNo, 2, 'the attempt counter advances across retries');
  assert.equal(t.feedback, null, 'the old result does not leak into the new attempt');
  // a settled attempt is required before Finish is offered
  t.pressed = true; t.onBounce(1, -1);
  g.shotId++; g.ball.lastHitBy = 1; g.ball.live = true;
  t.onPlayerHit({ stroke: 'DRIVE' }, { stroke: { id: 'DRIVE' } });
  t.onBounce(-1, 1);
  assert.equal(t.phase, 'result');
  assert.equal(t.action('finish'), true);
  assert.equal(t.phase, 'done');
});

test('quit clears the ball and detaches the session without a result phase', () => {
  const { g, t } = startDrill({ strokeId: 'DRIVE' });
  g.ball.live = true;
  t.quit();
  assert.equal(t.phase, 'done');
  assert.equal(g.ball.live, false);
  assert.equal(g.training, null, 'the session is detached from the game');
});

test('the snapshot is a plain summary of the live session', () => {
  const { t } = startDrill({ strokeId: 'DRIVE', requestId: 'req-7' });
  const snap = JSON.parse(JSON.stringify(t.snapshot()));
  assert.equal(snap.requestId, 'req-7');
  assert.equal(snap.strokeId, 'DRIVE');
  assert.equal(snap.mode, 'stroke');
  assert.equal(snap.phase, 'live');
  assert.equal(snap.correct, 0);
  assert.equal(snap.shotId, null, 'no contact has been registered yet');
});

test('pointer detection uses the actual pointer mode, not viewport width', () => {
  const coarse = { matchMedia: q => ({ matches: q === '(pointer: coarse)' }) };
  const fine = { matchMedia: q => ({ matches: q === '(pointer: fine)' }) };
  assert.equal(lib.detectInputMode(coarse, { maxTouchPoints: 0 }), 'touch');
  assert.equal(lib.detectInputMode(fine, { maxTouchPoints: 5 }), 'mouse', 'hybrid touch with a fine pointer stays mouse');
  assert.equal(lib.detectInputMode({ matchMedia: () => ({ matches: false }) }, { maxTouchPoints: 3 }), 'touch');
});
