/* Ball trail + halo readability (iteration 4): at the far baseline a phone
 * sees a ~6 px ball and a 2 px trail string. The ribbon is now wider with a
 * fatter taper, and the FX pass draws a dim screen-floored halo — these
 * tests pin the geometry so a later "cleanup" cannot silently thin them. */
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

test('trail ribbon keeps a readable width even flying straight at the camera', () => {
  assert.ok(lib.TRAIL_WIDTH >= 0.019, `half-width ${lib.TRAIL_WIDTH} m is back to hairline territory`);
  const { g, mesh } = trailFixture();
  g.buildTrail();
  assert.ok(mesh.nv >= 40, 'ribbon vertices built');
  // Half-width at the newest point (ball end) should be ~TRAIL_WIDTH, and
  // the tail must not taper to zero (the old linear taper made the far
  // half of the trail invisible on phones).
  const widths = [];
  for (let i = 0; i < mesh.nv; i += 2) {
    const dx = mesh.pos[i * 3] - mesh.pos[(i + 1) * 3];
    const dy = mesh.pos[i * 3 + 1] - mesh.pos[(i + 1) * 3 + 1];
    const dz = mesh.pos[i * 3 + 2] - mesh.pos[(i + 1) * 3 + 2];
    widths.push(Math.hypot(dx, dy, dz) / 2);
  }
  const head = widths[widths.length - 1], tail = widths[0];
  assert.ok(Math.abs(head - lib.TRAIL_WIDTH) < 0.002, `head half-width ${head}`);
  assert.ok(tail > lib.TRAIL_WIDTH * 0.10, `tail tapered away to ${tail} m`);
  assert.ok(widths.every(w => Number.isFinite(w)), 'ribbon widths finite');
  // The old head-on failure was not width but TWIST: the side vector flipped
  // between segments and the ribbon shredded into dotted fragments. The
  // blended axis must stay coherent along the whole ribbon.
  for (let i = 0; i + 2 < widths.length; i++) {
    const a = i * 2, b = (i + 1) * 2;
    let dot = 0;
    for (let axis = 0; axis < 3; axis++) {
      const sa = mesh.pos[a * 3 + axis] - mesh.pos[(a + 1) * 3 + axis];
      const sb = mesh.pos[b * 3 + axis] - mesh.pos[(b + 1) * 3 + axis];
      dot += sa * sb;
    }
    const la = Math.hypot(...[0, 1, 2].map(axis => mesh.pos[a * 3 + axis] - mesh.pos[(a + 1) * 3 + axis]));
    const lb = Math.hypot(...[0, 1, 2].map(axis => mesh.pos[b * 3 + axis] - mesh.pos[(b + 1) * 3 + axis]));
    assert.ok(dot / (la * lb) > 0.5, `ribbon twisted at segment ${i} (dot ${(dot / (la * lb)).toFixed(2)})`);
  }
});

test('the ball halo is drawn in FX with a screen-space floor and motion gate', () => {
  const src = fs.readFileSync(path.join(root, 'tt/src/65_game_render.js'), 'utf8');
  assert.match(src, /Ball halo/, 'halo block present');
  assert.match(src, /game\.ball\.live && !game\.reducedMotion/, 'halo gated on live ball + motion');
  assert.match(src, /20 \* mpp, 34 \* mpp/, 'halo size clamped to 20-34 device px (contact-flash convention)');
  assert.match(src, /emissive: \[0\.28, 0\.32, 0\.38\]/, 'halo stays dimmer than contact flashes');
});

test('arena light is baked into the court mat, crowd and tabletop textures', () => {
  const set = fs.readFileSync(path.join(root, 'tt/src/63_arena_set.js'), 'utf8');
  assert.match(set, /Baked rig light/, 'mat pool baked');
  assert.match(set, /Shirt-colour patches/, 'crowd sections present');
  assert.match(set, /mat: \{ color: \[\.66, \.74, \.82\]/, 'mat material lifted out of near-black');
  const scene = fs.readFileSync(path.join(root, 'tt/src/60_scene.js'), 'utf8');
  assert.match(scene, /g\.scale\(1, 2\.8\)/, 'tabletop sheen elongated along the length');
});
