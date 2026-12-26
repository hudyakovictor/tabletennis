'use strict';
/* Teachability windows (audit №57/58/61, iteration 2026-12-26):
 * the classifier must answer the stroke the player's gesture MEANS.
 * Three windows were retuned and this matrix pins them:
 *   - DRIVE on a ball 15–20 cm over the net is a DRIVE, not a SMASH
 *     (smashHeightMin 0.14 -> 0.20);
 *   - a real downward swipe from a normal stance (depth 1.1–1.6 m) is a
 *     CHOP, not a PUSH (the deep-chop window);
 *   - a firm forward serve flick is a SERVE_FAST (serveFastSpeedThreshold
 *     0.92 -> 0.72).
 * The gestures below are the player's own shapes, traced through the real
 * SwipeTracker, exactly like the training suite does. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');

const lib = load(['10_math.js', '30_physics.js', '40_swipe.js'],
  ['V3', 'PH', 'STROKE_CONFIG', 'SwipeTracker', 'classifyBaseStroke', 'classifyStroke']);

const effort = (m) => Math.max(m.releaseSpeed, 0.78 * m.peakSpeed) / 4.2;

/** Trace a polyline (screen-space offsets from the press point) at `speed`
 *  units per second through the real SwipeTracker. */
function trace(points, speed) {
  const sw = new lib.SwipeTracker();
  const len = points.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0);
  let time = 0;
  sw.down(0.5, 0.5, time);
  for (let i = 1; i < points.length; i++) {
    time += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]) / len * (len / speed);
    sw.move(0.5 + points[i][0], 0.5 + points[i][1], time);
  }
  return { ...sw.m };
}

test('a drive on a ball just over the net stays a drive, not a smash', () => {
  const gesture = trace([[-0.10, 0.02], [0, 0], [0.14, -0.03]], 2.0);
  for (const hAboveNet of [0.15, 0.19]) {
    const id = lib.classifyBaseStroke(gesture, {
      ball: { y: lib.PH.TABLE_Y + lib.PH.NET_H + hAboveNet, z: 1.2 },
      ballSpeed: 5, incomingTop: 40,
    }, effort(gesture));
    assert.equal(id.id, 'DRIVE', `drive on a ball ${hAboveNet} m over the net`);
  }
  /* The finishing window survives for genuinely high balls. */
  const fast = trace([[-0.17, 0.034], [0, 0], [0.11, -0.022]], 2.9);
  const smash = lib.classifyBaseStroke(fast, {
    ball: { y: lib.PH.TABLE_Y + lib.PH.NET_H + 0.40, z: 1.1 },
    ballSpeed: 5, incomingTop: 40,
  }, effort(fast));
  assert.equal(smash.id, 'SMASH');
});

test('a real chop swipe from a normal stance is a chop, not a push', () => {
  for (const [span, speed] of [[0.24, 1.9], [0.28, 2.2], [0.32, 2.6]]) {
    const gesture = trace([[0, 0], [0, span * 0.5], [0, span]], speed);
    const id = lib.classifyBaseStroke(gesture, {
      ball: { y: lib.PH.TABLE_Y + 0.30, z: 1.4 },
      ballSpeed: 5, incomingTop: 40,
    }, effort(gesture));
    assert.equal(id.id, 'CHOP', `downward swipe span ${span} speed ${speed} at depth 1.4`);
  }
  /* A short downward swipe close to the player is still a push: the deep
   * window must not steal it. */
  const touch = trace([[0, 0], [0, 0.05], [0, 0.10]], 2.1);
  const push = lib.classifyBaseStroke(touch, {
    ball: { y: lib.PH.TABLE_Y + 0.35, z: 0.9 },
    ballSpeed: 4, incomingTop: 30,
  }, effort(touch));
  assert.equal(push.id, 'PUSH');
});

test('a firm forward serve flick reaches the fast-serve window', () => {
  for (const speed of [3.1, 3.6]) {
    const gesture = trace([[-0.18, 0.03], [0, 0], [0.25, -0.04]], speed);
    const id = lib.classifyBaseStroke(gesture, {
      isServe: true, ball: { y: lib.PH.TABLE_Y + 0.45, z: 1.4 },
    }, effort(gesture));
    assert.equal(id.id, 'SERVE_FAST', `serve flick at ${speed} units/s`);
  }
  /* An upward serve gesture is still a topspin serve. */
  const top = trace([[0, 0.168], [0, 0], [0, -0.112]], 1.9);
  const id = lib.classifyBaseStroke(top, {
    isServe: true, ball: { y: lib.PH.TABLE_Y + 0.45, z: 1.4 },
  }, effort(top));
  assert.equal(id.id, 'SERVE_TOP');
});
