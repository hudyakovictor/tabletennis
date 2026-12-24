'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');
const { predict, V3, PH } = load(['10_math.js', '30_physics.js'], ['predict', 'V3', 'PH']);

/* The legacy trainer had a separate trainingPath() diagram API; the current
 * academy samples trajectories through predict() itself (opts.path). The
 * invariant the old test guarded — the drawn diagram ends exactly where the
 * physics ends — now lives in predict's own sampling, so assert it there. */
for (const velocity of [[0, -2, 1], [.3, -1.8, 1.1], [-.3, -1.8, 1.1]]) {
  test(`sampled trajectory path ends at the actual physics end: ${velocity}`, () => {
    const path = [];
    const out = predict(V3.new(0, PH.TABLE_Y + .4, .5), V3.new(...velocity), V3.new(),
      { dt: PH.SIM_DT, stopOnFirstBounce: true, path });
    assert.equal(out.bounces, 1);
    assert.ok(path.length >= 3, 'the sampled diagram records points');
    const last = path.slice(path.length - 3);
    assert.ok(Math.hypot(last[0] - out.end.x, last[1] - out.end.y, last[2] - out.end.z) < 1e-9,
      `diagram ends at ${last}, physics ends at ${JSON.stringify(out.end)}`);
  });
}
