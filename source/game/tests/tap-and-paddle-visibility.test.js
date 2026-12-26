'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, root } = require('./helpers.cjs');

const lib = load(['10_math.js', '12_match_rules.js', '30_physics.js', '38_paddle_motion.js',
  '40_swipe.js', '42_shot_diagnostics.js', '56_rig.js', '57_camera.js', '84_racket.js', '70_game.js'],
  ['Game', 'GS', 'V3', 'PH', 'MATCH_RULES', 'CONTACT_CORRIDOR_RULES', 'STROKES', 'Equipment', 'tapStrokeMetrics', 'compactStrokeMetrics', 'deriveStroke'],
  { window: { addEventListener() {} }, document: { addEventListener() {},
    body: { style: {}, classList: { toggle() {} } }, documentElement: { style: {} } } });
const { V3, PH, GS } = lib;

function context(over = {}) {
  const ball = over.ball || { x: 0, y: PH.TABLE_Y + 0.35, z: 1.15 };
  const ballVelocity = over.ballVelocity || { x: 0, y: 0.6, z: 6 };
  return { side: 1, grip: 'shakehand', hand: 'right', forehand: true, isServe: false,
    playerControlled: true, ball, ballVelocity,
    ballSpeed: over.ballSpeed ?? Math.hypot(ballVelocity.x, ballVelocity.y, ballVelocity.z),
    ballSpin: over.ballSpin || V3.new(), incomingTop: over.incomingTop ?? 35,
    aim: { x: 0.2, z: -1.0 }, powerScale: 1, moveYaw: 0, movePitch: 0,
    equip: new lib.Equipment().forSide(1), ...over, ball,
    ballSpeed: over.ballSpeed ?? Math.hypot(ballVelocity.x, ballVelocity.y, ballVelocity.z) };
}

const tapMetrics = () =>
  lib.tapStrokeMetrics({ samples: 3, releaseSpeed: 0, peakSpeed: 0 }, .5, .5, false);

test('a pure rally tap answers by the incoming ball — touch family only, never a directional stroke', () => {
  // The tap itself has no swing direction, so the answer follows the ball:
  // BLOCK against pace and topspin, DROP on a slow low short ball. What it
  // must never do is invent a directional shot (SIDE/LOOP/SMASH/...).
  const expected = {
    'fast heavy topspin (block drill feed)': ['BLOCK', context({ ballSpeed: 10, incomingTop: 420, ball: { x: 0, y: 1.2, z: 1.1 } })],
    'slow low short ball': ['DROP', context({ ballSpeed: 3.8, incomingTop: -35, ball: { x: 0, y: PH.TABLE_Y + 0.15, z: 0.55 } })],
    'high ball': ['BLOCK', context({ ballSpeed: 6, incomingTop: 35, ball: { x: 0.3, y: 1.45, z: 0.8 } })],
    'deep ball off the end': ['BLOCK', context({ ballSpeed: 8, incomingTop: 120, ball: { x: -0.4, y: 1.05, z: 1.65 } })],
    'dead slow ball': ['BLOCK', context({ ballSpeed: 2.5, incomingTop: 0, ball: { x: 0, y: PH.TABLE_Y + 0.5, z: 1.3 } })],
    'slow low ball but heavy topspin coming': ['BLOCK', context({ ballSpeed: 9, incomingTop: 420, ball: { x: 0, y: PH.TABLE_Y + 0.15, z: 0.7 } })],
  };
  for (const [name, [want, ctx]] of Object.entries(expected)) {
    const racket = lib.deriveStroke(tapMetrics(), ctx);
    assert.equal(racket.stroke.id, want, name);
  }
});

test('a tap-sized sideways finger drift never becomes a lateral stroke', () => {
  // The measured complaint: a plain tap whose finger slid sideways at
  // lift-off (compact-flick band) answered SIDE. Lateral strokes need a
  // real full swipe; from a tap-sized gesture the answer falls back to the
  // touch family for the ball being met.
  const jitterSide = lib.compactStrokeMetrics(
    { samples: 5, dx: 0.09, dy: -0.004, dist: 0.09, pathLen: 0.1, peakSpeed: 1.1, releaseSpeed: 1.1, curl: 0 }, .5, .5);
  assert.equal(jitterSide.compactFlick, true);
  assert.ok(Math.abs(jitterSide.right) > 0.5 && Math.abs(jitterSide.up) < 0.2, 'jitter reads as a sideways gesture');
  const againstPace = lib.deriveStroke(jitterSide, context({ ballSpeed: 9, incomingTop: 300, ball: { x: 0, y: 1.1, z: 1.0 } }));
  assert.equal(againstPace.stroke.id, 'BLOCK');
  const onShortBall = lib.deriveStroke({ ...jitterSide }, context({ ballSpeed: 3.8, incomingTop: -35, ball: { x: 0, y: PH.TABLE_Y + 0.15, z: 0.55 } }));
  assert.equal(onShortBall.stroke.id, 'DROP');
});

test('a serve tap keeps its own neutral stroke, and a compact flick stays directional', () => {
  const serveTap = lib.tapStrokeMetrics({ samples: 3 }, .5, .5, true);
  const serve = lib.deriveStroke(serveTap, context({ isServe: true, ball: { x: 0, y: 1.12, z: 1.55 } }));
  assert.equal(serve.stroke.id, 'SERVE_NO_SPIN');

  const flick = lib.compactStrokeMetrics(
    { samples: 5, dx: 0.005, dy: -0.1, dist: 0.1, pathLen: 0.1, peakSpeed: 2, releaseSpeed: 2, curl: 0 }, .5, .5);
  assert.equal(flick.tap, true);
  assert.equal(flick.compactFlick, true);
  const hit = lib.deriveStroke(flick, context({ ball: { x: 0, y: PH.TABLE_Y + 0.2, z: 0.9 } }));
  assert.equal(hit.stroke.id, 'FLICK', 'a genuine compact flick is not flattened into BLOCK');
});

test('touch tap slop admits natural finger drift as a tap, mouse keeps its tight slop', () => {
  assert.equal(lib.MATCH_RULES.tapSlopMousePx, 10);
  assert.equal(lib.MATCH_RULES.tapSlopTouchPx, 22);
  assert.equal(lib.MATCH_RULES.tapSlopTouchPx, lib.CONTACT_CORRIDOR_RULES.compactFlickMinPx,
    'the compact-flick band starts exactly where the tap band ends');
  const src = fs.readFileSync(path.join(root, 'tt/src/67_player_input.js'), 'utf8');
  assert.match(src, /MATCH_RULES\.tapSlopMousePx : MATCH_RULES\.tapSlopTouchPx/);
  const game = fs.readFileSync(path.join(root, 'tt/src/70_game.js'), 'utf8');
  assert.match(game, /MATCH_RULES\.tapSlopMousePx : MATCH_RULES\.tapSlopTouchPx/,
    'diagnostics read the same single source');
});

function paddleStub(over = {}) {
  const g = Object.create(lib.Game.prototype);
  Object.assign(g, {
    settings: { showPlayerPaddle: true },
    pointerFine: false, state: GS.RALLY, replayer: { on: false },
    preview: { active: false }, training: null,
  }, over);
  return g;
}

test('own bat: hidden on touch in live match play, shown in replays and on desktop', () => {
  for (const state of [GS.RALLY, GS.SERVE_READY, GS.SERVE_TOSS, GS.POINT]) {
    assert.equal(paddleStub({ state }).playerPaddleDrawn(), false, `touch live ${state}`);
    assert.equal(paddleStub({ state, replayer: { on: true } }).playerPaddleDrawn(), true, `touch replay ${state}`);
    assert.equal(paddleStub({ state, pointerFine: true }).playerPaddleDrawn(), true, `desktop live ${state}`);
  }
  assert.equal(paddleStub({ training: {} }).playerPaddleDrawn(), true, 'academy keeps the bat');
  assert.equal(paddleStub({ preview: { active: true } }).playerPaddleDrawn(), true, 'training preview keeps the bat');
  assert.equal(paddleStub({ state: GS.MENU }).playerPaddleDrawn(), true, 'menus keep the bat');
  assert.equal(paddleStub({ state: GS.MATCH_END }).playerPaddleDrawn(), true, 'result state keeps the bat');
  const off = { showPlayerPaddle: false };
  assert.equal(paddleStub({ settings: off }).playerPaddleDrawn(), false, 'setting off hides live');
  assert.equal(paddleStub({ settings: off, pointerFine: true }).playerPaddleDrawn(), false, 'setting off hides on desktop too');
  assert.equal(paddleStub({ settings: off, replayer: { on: true } }).playerPaddleDrawn(), false, 'setting off wins in replay');
});

test('the dynamic renderer gates the player bat on playerPaddleDrawn, shadow pass included', () => {
  const src = fs.readFileSync(path.join(root, 'tt/src/65_game_render.js'), 'utf8');
  assert.match(src, /if \(game\.playerPaddleDrawn\(\)\) \{/);
  assert.equal((src.match(/playerPaddleDrawn/g) || []).length, 1, 'one gate before the bat draw (both passes share it)');
});
