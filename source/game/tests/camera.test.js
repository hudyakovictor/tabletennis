/* The camera contract. Every assertion here is a promise the game makes to
 * the player; the numbers are screen fractions, not device pixels, because
 * the whole point of the rewrite is that a preset looks the same on a phone
 * as it does on a monitor.
 *
 *   1. ONE composition rule: the near edge of the playing surface sits on
 *      the preset's `nearY`, the reading band starts at PLAY_BAND_Y, and the
 *      opponent's contact envelope stays above CAMERA_HEADROOM.
 *   2. The player can TRIM the view — lens zoom (wheel) and pitch
 *      (right-drag) — inside a clamped, quantised band. The composition
 *      guarantee survives: every trimmed rig re-grounds the near edge on
 *      `nearY`, and the eye never dollies off its fitted stance. The old
 *      free-form `height` control stays dead.
 *   3. The pointer map is the exact inverse of the projection the renderer
 *      uses, so the blade is drawn under the cursor. Measured, not assumed:
 *      project(unproject(screen)) must come back to the same pixel.
 *   4. The reach box never leaves the frame and always covers the table.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');

const NAMES = ['cameraRigFor', 'rigViewProj', 'tabletopBounds', 'tableScreenBounds',
  'opponentScreenTop', 'CAMERA_ORDER', 'CAMERA_PRESETS', 'CAMERA_HEADROOM', 'PLAY_RECT',
  'PLAY_BAND_Y', 'PADDLE_LIMITS', 'PADDLE_STANCE_Z', 'PADDLE_HOME', 'reachFor',
  'paddleTargetFromPointer', 'projectPoint', 'unprojectToPlane', 'clampPaddleToFrustum',
  'paddleVisibleOk', 'lensFovDeg', 'horizontalFovDeg', 'rigMargin', 'tableFrameShift',
  'tableTopScreenY', 'PH', 'M4', 'paddleLimitsFor', 'depthForPointer', 'quantizeDepth',
  'CAM_ADJUST', 'pointerBladeSolve', 'REACH_SHELL'];
const lib = load(['10_math.js', '30_physics.js', '57_camera.js'], NAMES);

const VIEWPORTS = [
  [1920, 1080], [1366, 768], [1280, 760], [1024, 768], [844, 390],
  [820, 1180], [768, 1024], [414, 896], [390, 844], [360, 640],
];

const norm = (r) => JSON.stringify({
  eye: r.eye, look: r.look, fov: r.fov, shiftY: r.shiftY, mode: r.mode,
});

for (const [w, h] of VIEWPORTS) {
  const a = w / h;
  test(`framing ${w}x${h}: same composition on every preset`, () => {
    for (const mode of lib.CAMERA_ORDER) {
      const P = lib.CAMERA_PRESETS[mode];
      const rig = lib.cameraRigFor(mode, null, a);
      const vp = lib.rigViewProj(rig, a);
      const table = lib.tabletopBounds(vp);
      const frame = lib.tableScreenBounds(vp);
      const opp = lib.opponentScreenTop(vp);

      assert.ok([table.top, table.bottom, table.left, table.right].every(Number.isFinite), mode);
      // the near edge is where the composition says it is, to 1/300 of a screen
      assert.ok(Math.abs(table.bottom - P.nearY) < 0.004,
        `${mode}: near edge ${table.bottom.toFixed(4)} != ${P.nearY}`);
      // the table starts below the scoreboard
      assert.ok(table.top >= P.topMin - 0.004, `${mode}: table top ${table.top.toFixed(3)}`);
      // the whole playing surface, including the legs, is inside the frame
      assert.ok(frame.left >= 0 && frame.right <= 1, `${mode}: table cropped sideways ${JSON.stringify(frame)}`);
      assert.ok(frame.bottom <= 0.92, `${mode}: table runs into the reading band`);
      // the opponent's contact envelope is readable
      assert.ok(opp >= lib.CAMERA_HEADROOM - 0.004, `${mode}: opponent clipped at ${opp.toFixed(3)}`);
      // the reading band is authored, not derived from the table
      assert.equal(lib.PLAY_BAND_Y, 0.872);
      assert.ok(lib.PLAY_BAND_Y > frame.bottom + 0.02, `${mode}: band overlaps the table`);
      // the eye is above the table and looks down at the authored pitch
      const d = Math.hypot(rig.eye.y - rig.look.y, rig.eye.z - rig.look.z);
      const pitch = Math.atan2(rig.eye.y - rig.look.y, Math.abs(rig.eye.z - rig.look.z)) * 180 / Math.PI;
      assert.ok(Math.abs(pitch - P.pitch) < 0.01, `${mode}: pitch ${pitch.toFixed(2)}`);
      assert.ok(rig.eye.y > rig.look.y + 0.5, `${mode}: eye is not above the table`);
    }
  });
}

test('a neutral trim is the authored rig, the dead height control stays dead, and the ball only steers the look point', () => {
  for (const a of [16 / 9, 1.5, 0.75, 390 / 844]) {
    for (const mode of lib.CAMERA_ORDER) {
      const base = norm(lib.cameraRigFor(mode, null, a));
      const baseRig = snap(lib.cameraRigFor(mode, null, a));
      // no trim, an empty trim and an identity trim are all the same rig
      for (const controls of [undefined, {}, { zoom: 1 }, { pitch: 0 }, { zoom: 1, pitch: 0 },
        { zoom: NaN, pitch: NaN }, { zoom: undefined, pitch: undefined }]) {
        const rig = lib.cameraRigFor(mode, null, a, undefined, controls);
        assert.equal(norm(rig), base, `${mode} @ ${a}: a neutral camera trim moved the view`);
      }
      // the removed free-form height control must keep doing nothing at all
      for (const controls of [{ height: 2.5 }, { height: -1 }, { zoom: 1, height: 2.5, pitch: 0 }]) {
        const rig = lib.cameraRigFor(mode, null, a, undefined, controls);
        assert.equal(norm(rig), base, `${mode} @ ${a}: the dead height control moved the view`);
      }
      // a ball object without a live position never steers the view: the rig
      // is only re-grounded, and the recomputed shiftY matches the fit within
      // rounding — the eye, the aim and the lens stay exactly authored
      const ghost = lib.cameraRigFor(mode, { x: 1.2, y: 2.4, z: -1 }, a);
      assert.equal(ghost.eye.x, baseRig.eye.x); assert.equal(ghost.eye.y, baseRig.eye.y);
      assert.equal(ghost.look.x, baseRig.look.x); assert.equal(ghost.look.z, baseRig.look.z);
      assert.equal(ghost.fov, baseRig.fov);
      assert.ok(Math.abs(ghost.shiftY - baseRig.shiftY) < 1e-3,
        `${mode} @ ${a}: ghost-ball re-ground drifted ${(ghost.shiftY - baseRig.shiftY).toFixed(6)}`);
      // a live ball DOES steer the rig — subtle follow keeps fast shots
      // readable. Follow is a pure translation (OD-2): the eye slides with
      // the look by the same delta, so the aim direction never yaws; the
      // lens may only widen to keep the frame inside its cap, and the near
      // edge stays grounded.
      const live = lib.cameraRigFor(mode, { p: { x: 1.2, y: 2.4, z: -1 } }, a);
      const P = lib.CAMERA_PRESETS[mode];
      assert.equal(live.eye.y, baseRig.eye.y); assert.equal(live.eye.z, baseRig.eye.z);
      assert.equal(live.eye.x - baseRig.eye.x, live.look.x - baseRig.look.x,
        `${mode}: follow must translate eye and look by the same delta`);
      assert.ok(live.fov >= baseRig.fov - 1e-9, `${mode}: follow only widens the lens, never narrows it`);
      assert.ok(live.fov <= 84, `${mode}: the lens stays inside its hard cap`);
      assert.ok(live.look.x > baseRig.look.x, `${mode}: the aim drifts toward the ball`);
      assert.ok(Math.abs(live.look.x - baseRig.look.x) <= 1.1 && Math.abs(live.look.z - baseRig.look.z) <= 2.2,
        `${mode}: the drift stays inside the authored cap`);
      const lvb = lib.tabletopBounds(lib.rigViewProj(live, a));
      assert.ok(Math.abs(lvb.bottom - P.nearY) < 0.004, `${mode}: follow keeps the near edge grounded`);
    }
  }
});

/* cameraRigFor without an `out` writes a shared scratch object, so a rig to
 * compare against later has to be snapped into plain numbers first. */
const snap = (r) => ({ eye: { ...r.eye }, look: { ...r.look }, fov: r.fov, shiftY: r.shiftY, pitchDeg: r.pitchDeg });

test('zoom narrows the lens but never dollies the eye off its fitted stance', () => {
  for (const a of [16 / 9, 390 / 844]) {
    for (const mode of lib.CAMERA_ORDER) {
      const P = lib.CAMERA_PRESETS[mode];
      const base = snap(lib.cameraRigFor(mode, null, a));
      for (const zoom of [0.7, 1.4]) {
        const rig = lib.cameraRigFor(mode, null, a, undefined, { zoom });
        // eye and look point untouched — only the lens changed
        assert.deepEqual({ ...rig.eye }, base.eye);
        assert.deepEqual({ ...rig.look }, base.look);
        if (zoom > 1) assert.ok(rig.fov < base.fov, `${mode}: zoom in must narrow the lens`);
        else assert.ok(rig.fov > base.fov, `${mode}: zoom out must widen the lens`);
        // and the near edge is re-grounded where the composition wants it
        const vpb = { vp: lib.M4.create(), proj: lib.M4.create(), view: lib.M4.create() };
        const b = lib.tabletopBounds(lib.rigViewProj(rig, a, vpb));
        assert.ok(Math.abs(b.bottom - P.nearY) < 0.004,
          `${mode} zoom ${zoom}: near edge ${b.bottom.toFixed(4)} != ${P.nearY}`);
      }
    }
  }
});

test('zoom is clamped to its band, never trusted', () => {
  const a = 16 / 9, mode = 'BROADCAST';
  const tooFar = norm(lib.cameraRigFor(mode, null, a, undefined, { zoom: 0.02 }));
  const tooClose = norm(lib.cameraRigFor(mode, null, a, undefined, { zoom: 99 }));
  assert.equal(tooFar, norm(lib.cameraRigFor(mode, null, a, undefined, { zoom: lib.CAM_ADJUST.zoomMin })));
  assert.equal(tooClose, norm(lib.cameraRigFor(mode, null, a, undefined, { zoom: lib.CAM_ADJUST.zoomMax })));
  // the lens never degenerates and never becomes a fisheye
  for (const zoom of [lib.CAM_ADJUST.zoomMin, 1, lib.CAM_ADJUST.zoomMax]) {
    const rig = lib.cameraRigFor(mode, null, a, undefined, { zoom });
    assert.ok(rig.fov >= 12 && rig.fov <= 84, `fov ${rig.fov} out of bounds at zoom ${zoom}`);
  }
});

test('retained zoom and pitch cannot crop the table or opponent on desktop or mobile', () => {
  for (const [w, h] of VIEWPORTS) for (const mode of lib.CAMERA_ORDER) {
    for (const adjust of [{ zoom: 1.2, pitch: 8 }, { zoom: 1.8, pitch: 16 }, { zoom: 1.8, pitch: -16 }, { zoom: 1, pitch: 16 }]) {
      const a = w / h, P = lib.CAMERA_PRESETS[mode];
      const rig = lib.cameraRigFor(mode, null, a, undefined, adjust);
      const vp = lib.rigViewProj(rig, a), table = lib.tabletopBounds(vp), frame = lib.tableScreenBounds(vp);
      const context = `${mode} ${w}x${h} ${JSON.stringify(adjust)}`;
      assert.ok(Math.abs(table.bottom - P.nearY) < .004, context);
      assert.ok(table.top >= P.topMin - .004, `${context}: far end cropped`);
      assert.ok(lib.opponentScreenTop(vp) >= lib.CAMERA_HEADROOM - .004, `${context}: opponent cropped`);
      assert.ok(frame.left >= 0 && frame.right <= 1, `${context}: sides cropped`);
    }
  }
});

test('pitch trim rotates the eye around the look point inside an absolute band', () => {
  const a = 1280 / 760;
  const dist = (r) => Math.hypot(r.eye.x - r.look.x, r.eye.y - r.look.y, r.eye.z - r.look.z);
  for (const mode of lib.CAMERA_ORDER) {
    const P = lib.CAMERA_PRESETS[mode];
    const base = snap(lib.cameraRigFor(mode, null, a));
    const up = snap(lib.cameraRigFor(mode, null, a, undefined, { pitch: 10 }));
    const down = snap(lib.cameraRigFor(mode, null, a, undefined, { pitch: -10 }));
    // constant orbit distance, definite vertical move
    assert.ok(Math.abs(dist(up) - dist(base)) < 1e-9, `${mode}: trim changed the orbit radius`);
    assert.ok(up.eye.y > base.eye.y, `${mode}: +pitch must raise the eye`);
    assert.ok(down.eye.y < base.eye.y, `${mode}: −pitch must lower the eye`);
    assert.ok(up.pitchDeg <= lib.CAM_ADJUST.pitchAbsMax + 1e-9);
    assert.ok(down.pitchDeg >= lib.CAM_ADJUST.pitchAbsMin - 1e-9);
    // near edge re-grounded after the rotation (fresh rig, no shared scratch)
    const vp = lib.rigViewProj(lib.cameraRigFor(mode, null, a, undefined, { pitch: 10 }), a,
      { vp: lib.M4.create(), proj: lib.M4.create(), view: lib.M4.create() });
    const b = lib.tabletopBounds(vp);
    assert.ok(Math.abs(b.bottom - P.nearY) < 0.004, `${mode} pitch +10: near edge ${b.bottom.toFixed(4)}`);
  }
  // beyond the ±16° trim the PER-TRIM clamp bites first…
  const off = lib.cameraRigFor('BROADCAST', null, a, undefined, { pitch: 40 });
  assert.ok(Math.abs(off.pitchDeg - (lib.CAMERA_PRESETS.BROADCAST.pitch + lib.CAM_ADJUST.pitchMax)) < 1e-9,
    `trim clamp at ${off.pitchDeg}`);
  // …and the ABSOLUTE band is the last word even for a low authored preset:
  // LOW starts at 15°, so the full −16° trim would leave the eye at −1°
  const floor = lib.cameraRigFor('LOW', null, a, undefined, { pitch: -16 });
  assert.ok(Math.abs(floor.pitchDeg - lib.CAM_ADJUST.pitchAbsMin) < 1e-9,
    `absolute pitch floor at ${floor.pitchDeg}`);
});

test('the pointer map stays exact under any trim', () => {
  const a = 1280 / 760;
  for (const mode of lib.CAMERA_ORDER) {
    for (const adjust of [{ zoom: 1.5 }, { zoom: 0.75 }, { pitch: 12 }, { pitch: -14 }, { zoom: 1.3, pitch: 8 }]) {
      const rig = lib.cameraRigFor(mode, null, a, undefined, adjust);
      const vp = lib.rigViewProj(rig, a);
      const z = lib.PADDLE_STANCE_Z;
      const box = lib.reachFor(rig, a, z);
      let worst = 0, worstAt = null;
      for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) {
        const px = box.sx0 + (box.sx1 - box.sx0) * i / 12;
        const py = box.sy0 + (box.sy1 - box.sy0) * j / 12;
        const t = lib.paddleTargetFromPointer(px, py, 0, 1, {}, { rig, aspect: a, z });
        const s = lib.projectPoint(vp, { x: t.tx, y: t.ty, z: t.tz }, {});
        assert.ok(s.ok, `${mode} ${JSON.stringify(adjust)}: blade projected behind the camera`);
        const e = Math.hypot(s.x - px, s.y - py);
        if (e > worst) { worst = e; worstAt = [px.toFixed(3), py.toFixed(3)]; }
      }
      assert.ok(worst < 1e-3, `${mode} ${JSON.stringify(adjust)}: blade off the cursor by ${worst} at ${worstAt}`);
    }
  }
});

test('reach boxes are cached per trim: a pitched rig never reuses a flat box', () => {
  const a = 16 / 9, z = lib.PADDLE_STANCE_Z;
  /* `out` makes these rigs own objects: the shared scratch rig would be
   * overwritten by the next cameraRigFor call and alias every variable. */
  const mkRig = (adjust) => lib.cameraRigFor('BROADCAST', null, a,
    { eye: { x: 0, y: 0, z: 0 }, look: { x: 0, y: 0, z: 0 } }, adjust);
  const bFlat = lib.reachFor(mkRig({ zoom: 1.2, pitch: 0 }), a, z);
  assert.equal(lib.reachFor(mkRig({ zoom: 1.2, pitch: 0 }), a, z), bFlat,
    'an identical trim must hit the cache');
  const bWide = lib.reachFor(mkRig({ zoom: 0.8, pitch: 0 }), a, z);
  assert.notEqual(bWide, bFlat, 'a different zoom must not see the zoomed box object');
  const bPitched = lib.reachFor(mkRig({ zoom: 1.2, pitch: 8 }), a, z);
  assert.notEqual(bPitched, bFlat, 'a pitched rig must not see the flat box object');
  assert.ok(bPitched.sy0 !== bFlat.sy0 || bPitched.sy1 !== bFlat.sy1 || bPitched.yLo !== bFlat.yLo,
    'the reach of a pitched camera must actually differ');
});

test('a preset looks the same on every device of the same aspect', () => {
  // 1366x768 and 1920x1080 are both 16:9; a user resizing a window or opening
  // fullscreen must not see the table grow or shrink.
  const a = 1920 / 1080, b = 1366 / 768;
  for (const mode of lib.CAMERA_ORDER) {
    const r1 = lib.cameraRigFor(mode, null, a), r2 = lib.cameraRigFor(mode, null, b);
    const t1 = { ...lib.tabletopBounds(lib.rigViewProj(r1, a)) };
    const t2 = { ...lib.tabletopBounds(lib.rigViewProj(r2, b)) };
    for (const k of ['top', 'bottom', 'left', 'right'])
      assert.ok(Math.abs(t1[k] - t2[k]) < 0.01, `${mode}: ${k} differs across 16:9 devices`);
  }
  // Portrait phones of different sizes (390x844, 414x896) are the same ratio
  // to within 1 %: their framing must agree to within 2 % of the screen.
  for (const mode of lib.CAMERA_ORDER) {
    const r1 = lib.cameraRigFor(mode, null, 390 / 844);
    const r2 = lib.cameraRigFor(mode, null, 414 / 896);
    const t1 = { ...lib.tabletopBounds(lib.rigViewProj(r1, 390 / 844)) };
    const t2 = { ...lib.tabletopBounds(lib.rigViewProj(r2, 414 / 896)) };
    assert.ok(Math.abs(t1.bottom - t2.bottom) < 0.02, `${mode}: phone framing drifts`);
    assert.ok(Math.abs((t1.right - t1.left) - (t2.right - t2.left)) < 0.02, `${mode}: phone width drifts`);
  }
});

test('three presets are genuinely different views of the same frame', () => {
  const seen = new Set();
  for (const mode of lib.CAMERA_ORDER) {
    const P = lib.CAMERA_PRESETS[mode];
    assert.ok(P.pitch >= 15 && P.pitch <= 40, `${mode}: pitch ${P.pitch} is not a playable angle`);
    assert.ok(P.nearY > 0.5 && P.nearY < 0.72, `${mode}: near edge too high or too low`);
    seen.add(P.pitch);
  }
  assert.equal(seen.size, lib.CAMERA_ORDER.length, 'presets must differ in pitch');
  /* Every pair must draw the table somewhere measurably different — a preset
   * that reproduces another one is a menu entry pretending to be a choice.
   * The pitch difference is the cause; the corner distance is the effect a
   * player actually sees. */
  const a = 16 / 9;
  const corners = (mode) => {
    const vp = lib.rigViewProj(lib.cameraRigFor(mode, null, a), a);
    const out = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const p = lib.projectPoint(vp, { x: sx * lib.PH.T_HALF_WID, y: lib.PH.TABLE_Y, z: sz * lib.PH.T_HALF_LEN }, {});
      out.push(p.x, p.y);
    }
    return out;
  };
  for (let i = 0; i < lib.CAMERA_ORDER.length; i++) {
    for (let j = i + 1; j < lib.CAMERA_ORDER.length; j++) {
      const A = corners(lib.CAMERA_ORDER[i]), B = corners(lib.CAMERA_ORDER[j]);
      const diff = Math.max(...A.map((v, k) => Math.abs(v - B[k])));
      assert.ok(diff > 0.015, `${lib.CAMERA_ORDER[i]} and ${lib.CAMERA_ORDER[j]} look the same (${diff.toFixed(3)})`);
    }
  }
});

test('a portrait screen widens the lens instead of cropping the table', () => {
  for (const mode of lib.CAMERA_ORDER) {
    const P = lib.CAMERA_PRESETS[mode];
    const wide = lib.lensFovDeg(P.vfov, 16 / 9);
    const tall = lib.lensFovDeg(P.vfov, 390 / 844);
    assert.equal(wide, P.vfov, '16:9 must use the authored vertical angle');
    assert.ok(tall > wide, 'portrait must widen the vertical angle');
    assert.ok(tall <= 84.0001, 'the lens must not become a fish-eye');
  }
});

test('an admitted press owns the depth plane: forceZ keeps the blade on the pointer ray', () => {
  /* The screen oval and the physical envelope must live on the SAME depth
   * plane. `forceZ` moves the blade to the depth the press was stamped for
   * while keeping it under the finger (same ray, same pixel). */
  for (const [w, h] of VIEWPORTS) {
    const a = w / h;
    for (const mode of lib.CAMERA_ORDER) {
      const rig = lib.cameraRigFor(mode, null, a);
      const vp = lib.rigViewProj(rig, a);
      let forced = 0;
      /* v6 deep-strike zone: legal blade planes are behind the end line
       * (zStepIn = 1.50); the old over-table planes (0.82/1.10/1.45) are no
       * longer depths a press can own. */
      for (const z of [lib.PADDLE_LIMITS.zStepIn, lib.PADDLE_STANCE_Z - 0.33, lib.PADDLE_STANCE_Z - 0.08]) {
        const box = lib.reachFor(rig, a, z);
        for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
          const px = box.sx0 + (box.sx1 - box.sx0) * i / 4;
          const py = box.sy0 + (box.sy1 - box.sy0) * j / 4;
          const t = lib.pointerBladeSolve(rig, a, px, py, { forceZ: z });
          if (t.forcedZ !== true || t.pinned) continue;   // outside the soft hand shell
          forced++;
          assert.equal(t.tz, z, `${mode} ${w}x${h}: blade depth ${t.tz} != forced ${z}`);
          assert.equal(t.zByPointer, true);
          const s = lib.projectPoint(vp, { x: t.tx, y: t.ty, z: t.tz }, {});
          assert.ok(s.ok, `${mode} ${w}x${h}: forced blade is behind the camera`);
          const e = Math.hypot(s.x - px, s.y - py);
          assert.ok(e < 2e-3, `${mode} ${w}x${h} z=${z} (${px},${py}): blade off the cursor by ${e}`);
        }
      }
      assert.ok(forced >= 6, `${mode} ${w}x${h}: only ${forced} forced samples`);
    }
  }
});

test('lifting across the height boundary does not abruptly jump the blade toward the net', () => {
  for (const [w, h] of VIEWPORTS) for (const mode of lib.CAMERA_ORDER) {
    const aspect = w / h, rig = lib.cameraRigFor(mode, null, aspect);
    const vp = lib.rigViewProj(rig, aspect);
    const boundary = lib.projectPoint(vp, { x: 0, y: lib.PH.TABLE_Y + lib.REACH_SHELL.yHiHard,
      z: lib.PADDLE_STANCE_Z }, {});
    const before = lib.pointerBladeSolve(rig, aspect, .5, boundary.y + .00001);
    const after = lib.pointerBladeSolve(rig, aspect, .5, boundary.y - .00001);
    assert.ok(Math.abs(after.tz - before.tz) < .005, `${mode} ${w}x${h}: depth jumped ${before.tz} -> ${after.tz}`);
  }
});

test('reusing the pointer solve buffer does not retain a previous forced depth or pinned side', () => {
  const aspect = 1280 / 760, rig = lib.cameraRigFor('BROADCAST', null, aspect), out = {};
  lib.pointerBladeSolve(rig, aspect, .99, .5, { out, forceZ: lib.PADDLE_STANCE_Z - 0.35 });
  assert.equal(out.forcedZ, true);
  lib.pointerBladeSolve(rig, aspect, .5, .55, { out });
  assert.notEqual(out.forcedZ, true);
  assert.equal(out.pinned, 0);
});

test('pointer → blade is the exact inverse of the projection', () => {
  for (const [w, h] of VIEWPORTS) {
    const a = w / h;
    for (const mode of lib.CAMERA_ORDER) {
      const rig = lib.cameraRigFor(mode, null, a);
      const vp = lib.rigViewProj(rig, a);
      for (const z of [lib.PADDLE_LIMITS.zStepIn, lib.PADDLE_STANCE_Z, lib.PADDLE_LIMITS.zNear, lib.PADDLE_LIMITS.zFar]) {
        const box = lib.reachFor(rig, a, z);
        let worst = 0, worstAt = null;
        for (let i = 0; i <= 24; i++) for (let j = 0; j <= 24; j++) {
          const px = box.sx0 + (box.sx1 - box.sx0) * i / 24;
          const py = box.sy0 + (box.sy1 - box.sy0) * j / 24;
          const t = lib.paddleTargetFromPointer(px, py, 0, 1, {}, { rig, aspect: a, z });
          const s = lib.projectPoint(vp, { x: t.tx, y: t.ty, z: t.tz }, {});
          assert.ok(s.ok, 'projected blade is behind the camera');
          const e = Math.hypot(s.x - px, s.y - py);
          if (e > worst) { worst = e; worstAt = [px, py]; }
        }
        assert.ok(worst < 1e-3, `${mode} ${w}x${h} z=${z}: blade off the cursor by ${worst} at ${worstAt}`);
      }
    }
  }
});

test('every point a ball can occupy is inside the exact pointer area', () => {
  /* The promise that matters: wherever the ball can be, the player can put
   * the blade there, and the blade is drawn under the cursor. The ball never
   * leaves the table by more than a run-out, so the test projects that
   * envelope (not the glass) and demands it sits inside the reach box on
   * every screen. A 4:3 window has more glass at the sides than a bat can
   * cross; that strip is scenery, not a promise. */
  /* The playing surface plus a run-out at rally height: a ball above the
   * table, anywhere across its width, up to a comfortable loop. A ball that
   * is both far off the side AND high is not a shot this game produces. */
  const BALL_X = lib.PH.T_HALF_WID + 0.15;
  /* v6 deep-strike zone: the arrival contract guarantees rally balls cross
   * the stance plane at >= TABLE_Y + 0.09 (AI_ARRIVAL.minY in 55_ai.js), so
   * the envelope floor is that height, not the table surface itself. On
   * BROADCAST landscape that floor projects ~0.03 of screen height below
   * PLAY_RECT.bottom (the reading band is not play area); the blade centre
   * stops at the band edge and its face — plus the 0.35 m capture radius —
   * still covers the ball. The overshoot is bounded, asserted below. */
  const BALL_Y = [lib.PH.TABLE_Y + 0.09, lib.PH.TABLE_Y + 0.55];
  for (const [w, h] of VIEWPORTS) {
    const a = w / h;
    if (a < 1.2) continue;                 // portrait: see the test below
    for (const mode of lib.CAMERA_ORDER) {
      const rig = lib.cameraRigFor(mode, null, a);
      const vp = lib.rigViewProj(rig, a);
      const box = lib.reachFor(rig, a, lib.PADDLE_STANCE_Z);
      for (const sx of [-1, 1]) for (const y of BALL_Y) {
        const s = lib.projectPoint(vp, { x: sx * BALL_X, y, z: lib.PADDLE_STANCE_Z }, {});
        assert.ok(s.ok, `${mode} ${w}x${h}: ball envelope behind the camera`);
        assert.ok(s.x > box.sx0 - 0.005 && s.x < box.sx1 + 0.005,
          `${mode} ${w}x${h}: ball at x=${(sx * BALL_X).toFixed(2)} is outside the pointer area`);
        assert.ok(s.y > box.sy0 - 0.005 && s.y < box.sy1 + 0.04,
          `${mode} ${w}x${h}: ball at y=${y.toFixed(2)} is outside the pointer area`);
        if (y === BALL_Y[0]) assert.ok(box.yLo < lib.PH.TABLE_Y + 0.11,
          `${mode} ${w}x${h}: blade centre cannot descend to the arrival floor (yLo ${box.yLo.toFixed(3)})`);
      }
    }
  }
});

test('portrait keeps the full width and most of the height reachable', () => {
  for (const [w, h] of VIEWPORTS) {
    const a = w / h;
    if (a >= 1.2) continue;
    for (const mode of lib.CAMERA_ORDER) {
      const rig = lib.cameraRigFor(mode, null, a);
      const box = lib.reachFor(rig, a, lib.PADDLE_STANCE_Z);
      assert.ok(box.sx1 - box.sx0 > 0.86, `${mode} ${w}x${h}: reach only ${(box.sx1 - box.sx0).toFixed(2)} wide`);
      /* A portrait phone frames more empty floor under the table than the
       * bat can descend into. Three quarters of the play height stays exact;
       * the strip below is scenery, not input, and there is no cursor on a
       * touch screen to be fooled by it. */
      const span = lib.PLAY_RECT.bottom - lib.PLAY_RECT.top;
      assert.ok(box.sy1 - box.sy0 > span * 0.75,
        `${mode} ${w}x${h}: reach only ${((box.sy1 - box.sy0) / span).toFixed(2)} of the play height`);
    }
  }
});

test('a step-in trades depth for height, never for accuracy', () => {
  /* Leaning in shrinks the band of screen rows the blade can occupy — that is
   * physics, not a bug. What must never happen is the blade sitting somewhere
   * the cursor is not. Two guarantees: inside the band the map is exact, and
   * the depth search pulls the blade back out for any row below it. */
  for (const [w, h] of VIEWPORTS) {
    const a = w / h;
    for (const mode of lib.CAMERA_ORDER) {
      const rig = lib.cameraRigFor(mode, null, a);
      const vp = lib.rigViewProj(rig, a);
      const z = lib.PADDLE_LIMITS.zStepIn;
      const box = lib.reachFor(rig, a, z);
      let worst = 0;
      for (let i = 0; i <= 16; i++) for (let j = 0; j <= 16; j++) {
        const px = box.sx0 + (box.sx1 - box.sx0) * i / 16;
        const py = box.sy0 + (box.sy1 - box.sy0) * j / 16;
        const t = lib.paddleTargetFromPointer(px, py, 0, 1, {}, { rig, aspect: a, z });
        const s = lib.projectPoint(vp, { x: t.tx, y: t.ty, z: t.tz }, {});
        worst = Math.max(worst, Math.hypot(s.x - px, s.y - py));
      }
      assert.ok(worst < 1e-3, `${mode} ${w}x${h}: blade ${worst} off the cursor while stepped in`);
      // the blade may not sink through the playing surface
      assert.ok(box.yLo >= lib.PH.TABLE_Y + 0.17,
        `${mode} ${w}x${h}: step-in box lets the blade through the table`);
      /* Any cursor row the standing blade can reach finds SOME exact depth.
       * A 4:3 tablet frames more glass above the player's reach than the play
       * rectangle assumes, so the sweep starts at the stance plane's own top:
       * that strip is scenery, and the depth search must not pretend. */
      const stance = lib.reachFor(rig, a, lib.PADDLE_STANCE_Z);
      for (const py of [stance.sy0 + 0.005, 0.45, 0.6, 0.75, stance.sy1 - 0.005]) {
        if (py < lib.PLAY_RECT.top || py > lib.PLAY_RECT.bottom) continue;
        const depth = lib.depthForPointer(rig, a, 0.5, py, z);
        const t = lib.paddleTargetFromPointer(0.5, py, 0, 1, {}, { rig, aspect: a, z: depth });
        const s = lib.projectPoint(vp, { x: t.tx, y: t.ty, z: t.tz }, {});
        /* A millimetre and a half is under two pixels at 1080p: the depth is
         * quantised to a centimetre, and the box edge moves with it. */
        assert.ok(Math.abs(s.y - py) < 1.5e-3,
          `${mode} ${w}x${h}: cursor row ${py} unreachable, blade at ${s.y.toFixed(3)} (depth ${depth})`);
      }
    }
  }
});

test('the blade never leaves the frame, even for a pointer outside it', () => {
  for (const [w, h] of VIEWPORTS) {
    const a = w / h;
    for (const mode of lib.CAMERA_ORDER) {
      const rig = lib.cameraRigFor(mode, null, a);
      const vp = lib.rigViewProj(rig, a);
      for (const [px, py] of [[-3, .5], [4, .5], [.5, -3], [.5, 4], [-1, -1], [2, 2], [NaN, NaN], [.5, .5]]) {
        const t = lib.paddleTargetFromPointer(px, py, 0, 1, {}, { rig, aspect: a, z: lib.PADDLE_STANCE_Z });
        assert.ok([t.tx, t.ty, t.tz].every(Number.isFinite), 'non-finite target');
        assert.ok(Math.abs(t.tx) <= lib.PADDLE_LIMITS.x + 1e-9, 'x outside the reach');
        assert.ok(t.ty >= lib.PH.TABLE_Y + lib.PADDLE_LIMITS.yLo - 1e-9, 'y below the reach');
        assert.ok(t.ty <= lib.PH.TABLE_Y + lib.PADDLE_LIMITS.yHi + 1e-9, 'y above the reach');
        assert.ok(t.tz >= lib.PADDLE_LIMITS.zStepIn - 1e-9 && t.tz <= lib.PADDLE_LIMITS.zFar + 1e-9, 'z outside the reach');
        // and the last-resort clamp keeps it visible too
        lib.clampPaddleToFrustum(vp, t, 0.0);
        assert.ok(lib.paddleVisibleOk(vp, t, 0.0), `${mode} ${w}x${h}: blade parked off screen`);
      }
    }
  }
});

test('the reach covers the table so every ball on the table can be met', () => {
  for (const [w, h] of VIEWPORTS) {
    const a = w / h;
    for (const mode of lib.CAMERA_ORDER) {
      const rig = lib.cameraRigFor(mode, null, a);
      const box = lib.reachFor(rig, a, lib.PADDLE_STANCE_Z);
      // side to side: at least three quarters of the table's half width
      assert.ok(box.xMax > 0.60, `${mode} ${w}x${h}: reach only ${box.xMax.toFixed(2)} m`);
      // and the height band covers a ball from the v6 arrival floor
      // (TABLE_Y + 0.09, measured box.yLo ≈ +0.102 on BROADCAST 16:9) to a loop
      assert.ok(box.yLo < lib.PH.TABLE_Y + 0.11, `${mode}: cannot reach low`);
      assert.ok(box.yHi > lib.PH.TABLE_Y + 0.42, `${mode}: cannot reach a loop`);
      // the screen rectangle the box projects to is inside the play rectangle
      assert.ok(box.sx0 >= lib.PLAY_RECT.left - 0.02 && box.sx1 <= lib.PLAY_RECT.right + 0.02,
        `${mode}: reach rect sideways ${box.sx0.toFixed(3)}..${box.sx1.toFixed(3)}`);
      assert.ok(box.sy0 >= lib.PLAY_RECT.top - 0.02 && box.sy1 <= lib.PLAY_RECT.bottom + 0.02,
        `${mode}: reach rect vertically ${box.sy0.toFixed(3)}..${box.sy1.toFixed(3)}`);
    }
  }
});

test('legacy helpers still describe the fitted rig', () => {
  const a = 16 / 9;
  const rig = lib.cameraRigFor('BROADCAST', null, a);
  assert.equal(lib.tableFrameShift(rig), rig.shiftY);
  assert.ok(lib.rigMargin(rig, a) > -0.02);
  assert.ok(Number.isFinite(lib.tableTopScreenY('BROADCAST', a)));
  assert.ok(lib.horizontalFovDeg(lib.CAMERA_PRESETS.BROADCAST.vfov, a) > 50);
});

test('the authored view stands ~30 cm closer and the frame still fits', () => {
  for (const [w, h] of VIEWPORTS) {
    const a = w / h;
    for (const mode of lib.CAMERA_ORDER) {
      const P = lib.CAMERA_PRESETS[mode];
      const rig = lib.cameraRigFor(mode, null, a);
      const vp = lib.rigViewProj(rig, a);
      const table = lib.tabletopBounds(vp);
      // composition contract survives the pull-in
      assert.ok(Math.abs(table.bottom - P.nearY) < 0.004, `${mode} ${w}x${h}: near edge at ${table.bottom.toFixed(4)}`);
      assert.ok(table.top >= P.topMin - 0.004, `${mode} ${w}x${h}: top under the scoreboard ${table.top.toFixed(3)}`);
      assert.ok(table.left >= 0 && table.right <= 1, `${mode} ${w}x${h}: cropped sideways`);
      // and the eye never stands closer than 0.95 m behind the bat plane
      const d = Math.hypot(rig.eye.y - rig.look.y, rig.eye.z - rig.look.z);
      const floor = (lib.PADDLE_STANCE_Z + 0.95) / Math.cos(P.pitch * Math.PI / 180);
      assert.ok(d >= floor - 1e-3, `${mode} ${w}x${h}: eye ${d.toFixed(3)} closer than the pull floor ${floor.toFixed(3)}`);
    }
  }
});

test('ball follow is a pure translation: the aim never yaws with the ball', () => {
  // The broadcast promise after OD-2: following the ball slides the frame on
  // a rail, it never turns the camera. The yaw of look − eye must be exactly
  // the same with the ball centred and driven hard to either side.
  const yaw = (r) => Math.atan2(r.look.x - r.eye.x, r.look.z - r.eye.z);
  for (const mode of lib.CAMERA_ORDER) for (const [w, h] of VIEWPORTS) {
    const a = w / h;
    const centre = snap(lib.cameraRigFor(mode, { p: { x: 0, y: lib.PH.TABLE_Y, z: 0 } }, a));
    const right = snap(lib.cameraRigFor(mode, { p: { x: 0.75, y: lib.PH.TABLE_Y, z: 0 } }, a));
    const left = snap(lib.cameraRigFor(mode, { p: { x: -0.75, y: lib.PH.TABLE_Y, z: 0 } }, a));
    assert.ok(Math.abs(yaw(right) - yaw(centre)) < 1e-9, `${mode} ${w}x${h}: follow yawed right`);
    assert.ok(Math.abs(yaw(left) - yaw(centre)) < 1e-9, `${mode} ${w}x${h}: follow yawed left`);
    // And the frame really translates: eye and look move by the same delta.
    const slide = right.look.x - centre.look.x;
    assert.ok(slide > 0.05, `${mode} ${w}x${h}: follow did not track the ball (${slide})`);
    assert.ok(Math.abs((right.eye.x - centre.eye.x) - slide) < 1e-9, `${mode} ${w}x${h}: eye did not translate with the look`);
  }
});

