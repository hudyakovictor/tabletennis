'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');
const { computePointCue, PureScene } = load(['10_math.js', '76_emotion.js'], ['computePointCue', 'PureScene']);

function game(score, extra = {}) {
  return { score: score.slice(), settings: { targetScore: 11 }, training: null, demoMode: false, freePlay: false,
    director: { streak: extra.streak || 0 }, ...extra };
}

test('plain point: short score with no streak and no decider is plain', () => {
  const cue = computePointCue(game([3, 2]));
  assert.equal(cue.level, 'plain');
  assert.equal(cue.matchPoint, undefined);
});

test('streak ×3+ arms the middle grade, streak of the opponent does not', () => {
  assert.equal(computePointCue(game([5, 2], { streak: 3 })).level, 'streak');
  assert.equal(computePointCue(game([5, 2], { streak: 7 })).level, 'streak');
  assert.equal(computePointCue(game([2, 5], { streak: -3 })).level, 'plain', 'an opponent streak is not the player drama');
  assert.equal(computePointCue(game([5, 2], { streak: 2 })).level, 'plain', '×2 is not yet a series');
});

test('deuce and match point are the decider grade, whatever the streak', () => {
  const deuce = computePointCue(game([10, 10]));
  assert.equal(deuce.level, 'decider');
  assert.equal(deuce.deuce, true);
  assert.equal(deuce.matchPoint, false);

  const mpFor = computePointCue(game([10, 8], { streak: 5 }));
  assert.equal(mpFor.level, 'decider');
  assert.equal(mpFor.matchPoint, true, 'match point outranks the streak');

  const mpAgainst = computePointCue(game([8, 10]));
  assert.equal(mpAgainst.level, 'decider');
  assert.equal(mpAgainst.matchPoint, true);
});

test('a decided match, training, demo and free play have no point cue', () => {
  assert.equal(computePointCue(game([11, 9])), null, 'the match is over — final scene, not a grade');
  assert.equal(computePointCue(game([12, 10])), null);
  assert.equal(computePointCue(game([3, 2], { training: {} })), null);
  assert.equal(computePointCue(game([3, 2], { demoMode: true })), null);
  assert.equal(computePointCue(game([3, 2], { freePlay: true })), null);
  assert.equal(computePointCue(null), null);
});

test('target score other than 11 is respected', () => {
  const cue = computePointCue(game([6, 4], { settings: { targetScore: 7 } }));
  assert.equal(cue.level, 'decider');
  assert.equal(cue.matchPoint, true);
});

test('PureScene plays the three grades with distinct lifetimes and stops cleanly', () => {
  const scene = new PureScene();
  assert.equal(scene.active, false);
  assert.equal(scene.update(0.016), 0, 'idle scene does not move the camera');

  scene.kick('plain');
  assert.equal(scene.active, true);
  assert.equal(scene.kind, 'plain');
  let life = 0, peak = 0;
  while (scene.active) { peak = Math.max(peak, scene.update(0.016)); life += 0.016; }
  assert.ok(life > 0.4 && life <= 0.6, 'plain kick is the shortest: ' + life);
  assert.ok(peak > 0 && peak <= 1);

  scene.kick('climax');
  assert.equal(scene.kind, 'climax');
  life = 0;
  while (scene.active) { scene.update(0.016); life += 0.016; }
  assert.ok(life > 0.8, 'decider breathes longer: ' + life);

  scene.kick('climax');
  scene.update(0.016);
  scene.kick('plain');                       // a newer point overrides the old kick
  assert.equal(scene.kind, 'plain');
  scene.kick('bogus');                       // unknown kinds are ignored, not crashes
  assert.equal(scene.kind, 'plain');
});

test('PureScene never moves the camera for reduced motion callers: update returns 0 after life', () => {
  const scene = new PureScene();
  scene.kick('climax');
  let t = 0;
  while (scene.active) { t += scene.update(0.016); }
  assert.equal(scene.active, false);
  assert.equal(scene.update(0.016), 0, 'after life the scene is idle again');
});
