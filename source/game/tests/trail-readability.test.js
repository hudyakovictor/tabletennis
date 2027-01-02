/* Ball trail removed at owner request: these tests pin that the ribbon,
 * bounce imprints and spin crumbs stay gone. (An additive ball halo was
 * removed earlier for the same reason: the physical ball alone reads best.) */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, root } = require('./helpers.cjs');

const lib = load(['10_math.js', '12_match_rules.js', '25_career.js', '30_physics.js', '38_paddle_motion.js',
  '40_swipe.js', '55_ai.js', '56_rig.js', '57_camera.js', '84_racket.js', '70_game.js', '80_ui.js'],
  ['Game', 'GS', 'V3', 'TRAIL_WIDTH']);

function trailFixture() {
  const g = Object.create(lib.Game.prototype);
  // 24 history points flying straight at the camera (+z): the degenerate
  // case where the old ribbon collapsed to a hairline.
  const hist = [];
  for (let i = 0; i < 24; i++) hist.push(0, 1.1, -1.2 + i * 0.11);
  const mesh = { pos: new Float32Array(620 * 3), nrm: new Float32Array(620 * 3),
    uv: new Float32Array(620 * 2), idx: new Uint32Array(620 * 6), count: 0 };
  Object.assign(g, {
    settings: { showTrail: true }, reducedMotion: false,
    ball: { hist, live: true, lastHitBy: -1 },
    R: { camPos: { x: 0, y: 1.6, z: 3.4 }, uploadDyn(m, nv, ni) { m.count = ni; m.nv = nv; } },
    scene: { mesh: { trail: mesh } },
  });
  return { g, mesh };
}

test('ball trail is not drawn or recorded any more (removed at owner request)', () => {
  const src = fs.readFileSync(path.join(root, 'tt/src/65_game_render.js'), 'utf8');
  assert.doesNotMatch(src, /me\.trail/, 'trail ribbon draw stays removed');
  assert.doesNotMatch(src, /bounce marks/, 'bounce imprint draw stays removed');
  const { g } = trailFixture();
  let spawned = 0;
  g.particles = { spawn() { spawned++; } };
  g._trailCrumb(g.ball);
  assert.equal(spawned, 0, 'spin crumbs are no longer spawned');
});

test('no additive glow is drawn around the ball (halo removed at owner request)', () => {
  const src = fs.readFileSync(path.join(root, 'tt/src/65_game_render.js'), 'utf8');
  assert.doesNotMatch(src, /Ball halo/, 'halo block stays removed');
  assert.doesNotMatch(src, /emissive: \[0\.28, 0\.32, 0\.38\]/, 'halo emissive gone');
});

test('arena light is baked into the court mat, crowd and tabletop textures', () => {
  const set = fs.readFileSync(path.join(root, 'tt/src/63_arena_set.js'), 'utf8');
  assert.match(set, /Baked rig light/, 'mat pool baked');
  assert.match(set, /Shirt-colour patches/, 'crowd sections present');
  assert.match(set, /mat: \{ color: \[\.66, \.74, \.82\]/, 'mat material lifted out of near-black');
  const scene = fs.readFileSync(path.join(root, 'tt/src/60_scene.js'), 'utf8');
  assert.match(scene, /g\.scale\(1, 2\.8\)/, 'tabletop sheen elongated along the length');
});
