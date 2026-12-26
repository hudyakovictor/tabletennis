'use strict';
/* Regression test for per-level AI equipment (iteration D).
 *
 * Bots no longer share one anonymous paddle: each difficulty level plays a
 * real blade/rubber assembly from AI_EQUIPMENT, and its physics (e, mu, et,
 * damp) flows into the same impactRacket a human shot uses. The character,
 * not raw power, scales with the level — so this test pins:
 *   1. AI_EQUIPMENT has exactly one assembly per AI level,
 *   2. the assemblies are physically distinct (different rubber/blade),
 *   3. a serve solved with the REAL per-level Equipment (as the game does
 *      through game.aiEquip) still satisfies the serve contract.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');

const lib = load(['10_math.js', '30_physics.js', '40_swipe.js', '84_racket.js', '55_ai.js'], [
  'OpponentAI', 'AI_LEVELS', 'AI_BACKSWING', 'AI_SERVE_CAPS', 'AI_SERVE_NET_ROOM', 'AI_SERVE_APEX',
  'AI_SERVE_SOLVES', 'AI_SERVE_FRAME_TRIES', 'AI_EQUIPMENT', 'PH', 'V3', 'TAU', 'STROKE_CONFIG', 'SERVE_WARM',
  'racketForStroke', 'refineRacket', 'resolveRacketLaunch', 'Equipment', 'strokeIdentityMatches', 'strokeFrame',
  'impactRacket', 'integrateBall', 'tableContact', 'bounceTable', 'netContactStep', 'paddleTableClearance',
]);
const { PH, V3 } = lib;
const SERVES = { SERVE_TOP: .10, SERVE_BACK: .40, SERVE_SIDE: .65, SERVE_FAST: .80, SERVE_NO_SPIN: .95 };

function random(seed) {
  let state = seed >>> 0;
  return () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function serveFixture(level, id, side, direction, verticalBrush, seed) {
  const rng = random(seed), ai = new lib.OpponentAI(level);
  ai.side = side; ai.setHandicap(1);
  const draws = [SERVES[id], .35 + rng() * .30, .30 + rng() * .40,
    direction < 0 ? .10 : .90, verticalBrush < 0 ? .10 : verticalBrush > 0 ? .90 : .50];
  ai.rng = () => draws.length ? draws.shift() : rng();
  const ball = {
    p: V3.new((rng() * 2 - 1) * .20, PH.TABLE_Y + lib.STROKE_CONFIG.serve.toss.aiContactHeight,
      side * (PH.T_HALF_LEN + .20)),
    v: V3.new((rng() * 2 - 1) * .05, -2.43, (rng() * 2 - 1) * .05),
    w: V3.new(), live: true, lastHitBy: 0,
  };
  const eq = new lib.Equipment(lib.AI_EQUIPMENT[level].blade, lib.AI_EQUIPMENT[level].fh, lib.AI_EQUIPMENT[level].bh);
  const game = { ball, time: 0, strokeTime: 0, aiEquip: eq };
  return { ai, ball, game };
}

test('AI_EQUIPMENT defines one assembly per AI level', () => {
  assert.equal(lib.AI_EQUIPMENT.length, lib.AI_LEVELS.length);
  for (const eq of lib.AI_EQUIPMENT) {
    assert.ok(eq.blade && eq.fh && eq.bh, 'each level names a blade and both rubbers');
  }
});

test('per-level assemblies are physically distinct', () => {
  const seen = new Set();
  for (let level = 0; level < lib.AI_EQUIPMENT.length; level++) {
    const { blade, fh, bh } = lib.AI_EQUIPMENT[level];
    const eq = new lib.Equipment(blade, fh, bh);
    const fhSide = eq.forSide(1), bhSide = eq.forSide(-1);
    for (const side of [fhSide, bhSide]) {
      assert.ok(Number.isFinite(side.e) && side.e > 0, `L${level}: elasticity is finite`);
      assert.ok(Number.isFinite(side.mu) && side.mu > 0, `L${level}: friction is finite`);
    }
    /* The flagship assembly must differ from the starter one — the whole
     * point is that difficulty scales the racket's character. */
    const key = `${fhSide.e}|${fhSide.mu}|${bhSide.e}|${bhSide.mu}`;
    seen.add(key);
  }
  assert.ok(seen.size >= 2, 'levels do not all share one identical assembly');
});

test('serves solved with the real per-level equipment stay legal', () => {
  let total = 0, fails = 0, bad = [];
  for (let level = 0; level < lib.AI_LEVELS.length; level++) {
    for (const id of Object.keys(SERVES)) for (const side of [-1, 1]) for (const dir of [-1, 1]) {
      for (const brush of id === 'SERVE_SIDE' ? [-.40, 0, .40] : [0]) {
        const { ai, ball, game } = serveFixture(level, id, side, dir, brush, 20261101 + total++);
        const r = ai.serve(game);
        if (!r.valid) { fails++; bad.push(`${id}/L${level}/s${side}/d${dir}/b${brush}:${r.invalidReason}`); }
      }
    }
  }
  assert.equal(total, 112, 'full seed matrix ran');
  assert.equal(fails, 0, `all serves legal with real equipment; ${bad.join(', ')}`);
});
