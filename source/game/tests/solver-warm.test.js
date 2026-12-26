'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');
const lib = load(['10_math.js', '30_physics.js'],
  ['PH', 'V3', 'predict', 'solveLaunch', 'clearSolveLaunchWarmCache']);
const { PH, V3 } = lib;

function flight(opts) {
  const out = {};
  lib.predict(V3.new(0, 1.15, 1.4), V3.new(0.3, 0.8, -6.5), V3.new(-200, 0, 0),
    { dt: 1 / 240, maxT: 2.4, stopOnFirstBounce: true, ...opts, out });
  return out;
}

test('earlyOutEndLine does not change a legal landing', () => {
  const full = flight({});
  const early = flight({ earlyOutEndLine: true });
  assert.ok(full.landed && early.landed, 'both flights land');
  assert.equal(early.landed.x, full.landed.x);
  assert.equal(early.landed.z, full.landed.z);
  assert.equal(early.bounces, full.bounces);
});

test('earlyOutEndLine ends a certainly-long flight with no landing', () => {
  const launch = (opts) => {
    const out = {};
    lib.predict(V3.new(0, 1.1, 1.5), V3.new(0, 4.5, -13), V3.new(0, 0, 0),
      { dt: 1 / 240, maxT: 2.4, stopOnFirstBounce: true, ...opts, out });
    return out;
  };
  const full = launch({});
  const early = launch({ earlyOutEndLine: true });
  assert.equal(full.landed, null, 'the long ball never lands on the table');
  assert.equal(early.landed, null, 'early exit keeps the no-landing verdict');
  assert.ok(early.floor && Math.abs(early.floor.z) > PH.T_HALF_LEN,
    'the exit point is reported as the overshoot proxy');
  assert.ok(early.endT < full.endT, 'the early flight is shorter');
  if (early.planeCross) assert.deepEqual(early.planeCross, full.planeCross,
    'a recorded table-plane crossing is identical with and without the early exit');
  else assert.ok(early.floor, 'when the exit precedes the crossing, the floor proxy carries the overshoot');
});

test('earlyOutEndLine never fires before the first bounce behind the hitter', () => {
  // A deep lob from behind the end line travels inward: |z| starts beyond the
  // exit threshold but the ball moves toward the table, so it must be judged
  // by its real flight.
  const out = {};
  lib.predict(V3.new(0, 1.2, 2.1), V3.new(0, 3.2, -7), V3.new(-200, 0, 0),
    { dt: 1 / 240, maxT: 2.4, stopOnFirstBounce: true, earlyOutEndLine: true, out });
  assert.ok(out.landed, 'the lob lands normally');
  assert.ok(Math.abs(out.landed.z) <= PH.T_HALF_LEN, 'and lands on the table');
});

test('warm-started solveLaunch lands within tolerance of the cold solve', () => {
  lib.clearSolveLaunchWarmCache();
  const from = V3.new(0.2, 1.0, 1.6), spin = V3.new(-350, 60, 30);
  const target = { x: 0.35, z: -1.0 };
  const cold = lib.solveLaunch(from, target, V3.clone(spin), { speed: 8 });
  assert.ok(cold && cold.landed, 'cold solve lands');
  // A rally repeats near-identical solves: nearby target, same launch zone.
  const warm = lib.solveLaunch(from, { x: 0.38, z: -1.03 }, V3.clone(spin), { speed: 8.2 });
  assert.ok(warm && warm.landed, 'warm solve lands');
  const dist = Math.hypot(warm.landed.x - 0.38, warm.landed.z + 1.03);
  assert.ok(dist <= 0.09, `warm landing distance ${dist.toFixed(3)}`);
});

test('clearing the warm memo restores bit-identical cold solves', () => {
  const from = V3.new(-0.3, 1.05, 1.7), spin = V3.new(-500, -40, 80);
  const target = { x: -0.45, z: -0.85 };
  lib.clearSolveLaunchWarmCache();
  const a = lib.solveLaunch(from, target, V3.clone(spin), { speed: 10.5 });
  lib.clearSolveLaunchWarmCache();
  const b = lib.solveLaunch(from, target, V3.clone(spin), { speed: 10.5 });
  assert.deepEqual(
    { vx: b.vx, vy: b.vy, vz: b.vz, elev: b.elev, err: b.err },
    { vx: a.vx, vy: a.vy, vz: a.vz, elev: a.elev, err: a.err });
});

test('solveLaunch still rejects non-finite input after the memo existed', () => {
  lib.clearSolveLaunchWarmCache();
  lib.solveLaunch(V3.new(0, 1, 1.6), { x: 0, z: -1 }, V3.new(), { speed: 7 });
  assert.equal(lib.solveLaunch(V3.new(NaN, 1, 1.6), { x: 0, z: -1 }, V3.new(), { speed: 7 }), null);
  assert.equal(lib.solveLaunch(V3.new(0, 1, 1.6), { x: 0, z: NaN }, V3.new(), { speed: 7 }), null);
});
