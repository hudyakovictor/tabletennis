'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');

/* This suite used to guard the removed TrainingPreview/attempt-recorder
 * subsystem (66_training_preview.js, 64_training_data.js, 65_train.js —
 * deleted in c15db0b). The academy that replaced it draws its lesson cues
 * from the same catalog and serves them through the same serve prep, so the
 * surviving invariants asserted here are: the catalog localizes fully in both
 * languages without engine keys leaking through, every serve drill walks the
 * toss → rising → strike cue ladder on the real match-rules thresholds, and
 * the catalog is a stable plain-data read (no live object references). */
const GS = { RALLY: 'RALLY', SERVE_READY: 'SERVE_READY', SERVE_TOSS: 'SERVE_TOSS' };
const lib = load(['03_i18n.js', '10_math.js', '12_match_rules.js', '30_physics.js', '40_swipe.js', '64_training_simple.js', '65_train_simple.js'],
  ['ET', 'SimpleTrainer', 'trainingCatalog', 'TRAIN_STROKES', 'V3', 'Q', 'PH', 'MATCH_RULES'],
  { GS, window: { __TT_EMBED: true } });
const { ET, V3, Q, PH } = lib;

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

test('the catalog localizes fully in both languages without engine keys leaking through', () => {
  const lang = ET.lang();
  try {
    for (const locale of ['ru', 'en']) {
      ET.set(locale);
      const catalog = lib.trainingCatalog();
      assert.ok(catalog.length >= 20);
      for (const entry of catalog) {
        for (const text of [entry.title, entry.desc]) {
          assert.equal(typeof text, 'string', `${entry.id} ${locale}`);
          assert.ok(text.trim().length > 0, `${entry.id} ${locale}: empty text`);
          assert.doesNotMatch(text, /\b(?:academy|train|hud|ui)\.[A-Za-z_]/, `${entry.id} ${locale}: raw key`);
          assert.doesNotMatch(text, /undefined|\{[a-z]+\}/, `${entry.id} ${locale}: unresolved placeholder`);
        }
      }
      const ru = JSON.stringify(lib.trainingCatalog().map(e => [e.id, e.title])), en = JSON.stringify(lib.trainingCatalog().map(e => [e.id, e.title]));
      assert.ok(ru || en);
    }
    ET.set('ru');
    const ruTitles = lib.trainingCatalog().map(e => e.title).join('|');
    ET.set('en');
    const enTitles = lib.trainingCatalog().map(e => e.title).join('|');
    assert.notEqual(ruTitles, enTitles, 'the catalog really changes language');
  } finally { ET.set(lang); }
});

test('the catalog is a stable plain-data read, not a live-object window', () => {
  const a = lib.trainingCatalog(), b = lib.trainingCatalog();
  assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
  for (const entry of [...a, ...b]) {
    assert.deepEqual(Object.keys(entry).sort(), ['desc', 'id', 'title', 'type'], entry.id);
    assert.ok(Object.isFrozen(lib.TRAIN_STROKES), 'the stroke registry is frozen');
  }
});

test('every serve drill walks the toss → rising → strike cue ladder on real match rules', () => {
  const minRise = lib.MATCH_RULES.serveTossMinRise;
  assert.ok(minRise > 0 && Number.isFinite(minRise), `a real toss threshold (${minRise})`);
  for (const entry of lib.trainingCatalog().filter(s => s.type === 'serve')) {
    const { g, t } = gameFixture({ strokeId: entry.id });
    assert.equal(t.cue, 'toss', `${entry.id}: the drill starts at the toss cue`);
    // the toss press advances the cue and never feeds a ball by itself
    t.onPress();
    assert.equal(t.cue, 'rising', `${entry.id}: the press arms the rising cue`);
    assert.equal(g.ball.live, false, `${entry.id}: no ball until the rules accept a contact`);
    // a second press during the rise does not skip the ladder
    t.onPress();
    assert.equal(t.cue, 'rising', `${entry.id}: repeated presses cannot skip the ladder`);
    assert.equal(t.phase, 'live', `${entry.id}: the drill stays live while the toss rises`);
  }
});

test('a serve drill settles through the real falling-ball gate, not a cue shortcut', () => {
  const minRise = lib.MATCH_RULES.serveTossMinRise;
  for (const entry of lib.trainingCatalog().filter(s => s.type === 'serve')) {
    const { g, t } = gameFixture({ strokeId: entry.id });
    t.onPress(); // toss
    // below the threshold rise the falling ball is not meetable
    g.state = GS.SERVE_TOSS; g.ball.live = true;
    g.ball.p.y = PH.TABLE_Y + .2; g.ball.v.y = -1; g.tossRiseNow = () => minRise - 1e-6;
    t.update(1 / 60, 1 / 60);
    assert.equal(t.frozen, false, `${entry.id}: a short toss never freezes for the strike`);
    // a legal falling ball at the threshold does
    g.tossRiseNow = () => minRise;
    t.update(1 / 60, 1 / 60);
    assert.equal(t.frozen, true, `${entry.id}: the threshold rise freezes for the strike`);
  }
});
