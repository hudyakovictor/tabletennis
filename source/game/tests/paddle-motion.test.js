const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');
const lib = load(['10_math.js', '30_physics.js', '38_paddle_motion.js', '40_swipe.js', '56_rig.js'],
  ['PaddleStrokeMotion', 'PaddleReadClock', 'PaddleTrick', 'PaddleRig', 'paddlePoseQuaternion', 'paddleGripProfile', 'paddleContactRange',
    'paddleForehand', 'stepPaddleAngle', 'paddleAngleDelta', 'paddleBottomExtent', 'keepPaddleAboveTable',
    'paddleTableClearance', 'paddleContactPose',
    'faceFromWrist', 'paddleFaceAngles', 'playerWristPose', 'deriveStroke', 'refineRacket', 'classifyStroke',
    'strokeFrame', 'resolvedRacketFrame', 'SwipeTracker', 'impactRacket', 'predict', 'PH', 'V3', 'Q', 'M4', 'DEG']);
const { V3, DEG, faceFromWrist, PaddleStrokeMotion } = lib;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('bounded CSS-pixel circle detection accepts both directions and ignores jitter, straight lines and thin loops', () => {
  for (const direction of [-1, 1]) for (const radius of [28, 55, 110]) {
    const trick = new lib.PaddleTrick(); let recognized = 0;
    // A real straight approach must not poison the following intentional circle.
    for (let i = 0; i < 12; i++) trick.observe(250 - (11 - i) * 4, 200 - radius, i * .012, i * .012);
    for (let i = 0; i <= 40; i++) {
      const angle = -Math.PI / 2 + direction * Math.PI * 2 * i / 40, now = .15 + i * .012;
      const found = trick.observe(250 + radius * Math.cos(angle), 200 + radius * Math.sin(angle), now, now);
      if (found) { assert.equal(found, direction); assert.equal(trick.start(found, now), true); recognized++; }
    }
    assert.equal(recognized, 1, `${radius}/${direction}`);
    assert.equal(trick.active, true); assert.ok(trick.points.length <= 192);
  }
  for (const [rx, ry] of [[4, 4], [55, 8], [140, 35]]) {
    const trick = new lib.PaddleTrick();
    for (let i = 0; i <= 80; i++) {
      const angle = Math.PI * 2 * i / 80;
      assert.equal(trick.observe(300 + rx * Math.cos(angle), 200 + ry * Math.sin(angle), i * .01, i * .01), 0);
    }
  }
  const jitter = new lib.PaddleTrick(); let seed = 21;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 4000; i++) {
    assert.equal(jitter.observe(300 + (random() - .5) * 12, 200 + (random() - .5) * 12, i * .001, i * .001), 0);
    assert.ok(jitter.points.length <= 192);
  }
});

test('a 540-degree toss is time-based, lifts only the racket, keeps the quaternion continuous and finishes opposite', () => {
  const normal = V3.norm(V3.new(), V3.new(.2, -.3, -1));
  const paddle = { pos: V3.new(.2, 1.18, 1.8), normal, roll: .28,
    q: lib.paddlePoseQuaternion(normal, .28) };
  const before = JSON.stringify(paddle);
  for (const direction of [-1, 1]) {
    const outputs = [];
    for (const fps of [30, 60, 120, 144]) {
      const trick = new lib.PaddleTrick(); assert.equal(trick.start(direction, 2), true);
      let elapsed = 0, previousAngle = 0;
      while (elapsed < .36 - 1e-10) {
        elapsed = Math.min(.36, elapsed + 1 / fps);
        assert.equal(trick.advance(2 + elapsed), false);
        assert.ok(direction * (trick.angle - previousAngle) >= -1e-10);
        assert.ok(Math.abs(trick.angle - previousAngle) <= 20 * (1 / fps) + 1e-8);
        previousAngle = trick.angle;
      }
      const pose = trick.pose(paddle);
      near(pose.pos.y - paddle.pos.y, .18); near(trick.angle, direction * 1.5 * Math.PI);
      near(Math.hypot(pose.q.x, pose.q.y, pose.q.z, pose.q.w), 1, 1e-8);
      outputs.push(JSON.parse(JSON.stringify(pose)));
      const rendered = JSON.stringify(pose), state = JSON.stringify({ progress: trick.progress, angle: trick.angle });
      for (let i = 0; i < 100; i++) {
        assert.equal(JSON.stringify(trick.pose(paddle)), rendered);
        assert.equal(JSON.stringify(paddle), before);
        assert.equal(JSON.stringify({ progress: trick.progress, angle: trick.angle }), state, 'drawing never advances animation');
      }
      assert.equal(trick.advance(2.72), true); near(trick.angle, direction * 3 * Math.PI);
      assert.equal(trick.pose(paddle), null); assert.equal(trick.advance(3), false);
      assert.equal(trick.start(direction, 2.9), false, 'one gesture cannot immediately retrigger');
      assert.equal(trick.start(direction, 3.33), true);
      trick.cancel(); assert.equal(trick.active, false); assert.equal(trick.points.length, 0);
    }
    for (const output of outputs.slice(1)) {
      for (const axis of ['x', 'y', 'z']) near(output.pos[axis], outputs[0].pos[axis]);
      for (const axis of ['x', 'y', 'z', 'w']) near(output.q[axis], outputs[0].q[axis], 1e-8);
    }
  }
});

test('real material below the tabletop is rejected even when its center is four cm above it', () => {
  const normal = V3.new(0, 0, -1), inside = V3.new(0, lib.PH.TABLE_Y + .04, .9);
  assert.ok(lib.paddleTableClearance(inside, normal, .28) < -.10);
  assert.ok(lib.keepPaddleAboveTable(inside, normal, .28, lib.PH.TABLE_Y, lib.PH.T_HALF_WID, lib.PH.T_HALF_LEN) > .10);
  assert.ok(lib.paddleTableClearance(inside, normal, .28) >= .0059);
  const behind = V3.new(0, lib.PH.TABLE_Y - .04, lib.PH.T_HALF_LEN + .18);
  assert.equal(lib.paddleTableClearance(behind, normal, .28), Infinity);
  assert.equal(lib.keepPaddleAboveTable(behind, normal, .28, lib.PH.TABLE_Y, lib.PH.T_HALF_WID, lib.PH.T_HALF_LEN), 0);
});

test('a low contact anchors one actual rubber surface for both grips, hands and active faces', () => {
  for (const grip of ['shakehand', 'penhold']) for (const hand of ['right', 'left']) for (const forehand of [true, false]) {
    const ball = V3.new(hand === 'right' ? .3 : -.3, lib.PH.TABLE_Y + .08, .85);
    const normal = V3.norm(V3.new(), V3.new(.1, -.2, -1));
    const pose = lib.paddleContactPose(ball, { normal }, { grip, hand, forehand });
    assert.ok(pose); assert.ok(pose.clearance >= -.0011);
    assert.equal(pose.activeFace, forehand ? 1 : -1);
    const m = lib.M4.compose(lib.M4.create(), pose.pos, pose.q, V3.new(1, 1, 1)), p = pose.localPoint;
    const surface = V3.new(m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12],
      m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13], m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14]);
    near(V3.dist(surface, ball), lib.PH.R, 1e-6); near(V3.dist(surface, pose.point), 0, 1e-6);
  }
});

for (const grip of ['shakehand', 'penhold']) for (const hand of ['right', 'left']) {
  test(`${grip}/${hand}: exact physical contact, correct stroke-specific follow, complete recovery`, () => {
    for (const stroke of ['DRIVE', 'LOOP', 'CHOP', 'PUSH', 'BLOCK', 'SERVE_TOP']) {
      for (const forehand of [true, false]) {
        const profile = lib.paddleGripProfile(grip, stroke, forehand);
        const ready = { yaw: 0, pitch: -profile.ready * DEG, roll: hand === 'left' ? -.3 : .3 };
        const pitch = -profile.contact * DEG, yaw = hand === 'left' ? .2 : -.2;
        const normal = faceFromWrist(V3.new(), yaw, pitch, 1);
        const motion = new PaddleStrokeMotion();
        motion.contact(normal, ready.roll, stroke, grip, hand, forehand);
        const start = motion.sample(1 / 30, ready);
        near(start.pitch, pitch); near(start.yaw, yaw);
        assert.equal(start.stage, 'contact');
        const hold = motion.sample(.02, ready);
        near(hold.pitch, pitch); assert.equal(hold.stage, 'contact');
        const follow = motion.sample(.005 + profile.followTime * .7, ready);
        assert.equal(follow.stage, 'follow');
        if (profile.follow > profile.contact) assert.ok(follow.pitch < pitch);
        else if (profile.follow < profile.contact) assert.ok(follow.pitch > pitch);
        assert.ok(Math.abs(follow.roll - ready.roll) <= Math.abs(profile.roll));
        let output;
        for (let i = 0; i < 100; i++) output = motion.sample(1 / 120, ready);
        assert.equal(output, null); assert.equal(motion.stage, 'ready'); assert.equal(motion.active, false);
      }
    }
  });
}

test('motion at equal timestamps is identical at 30, 60, 120 and 144 FPS', () => {
  for (const grip of ['shakehand', 'penhold']) for (const stroke of ['LOOP', 'CHOP', 'BLOCK']) {
    const ready = { yaw: .1, pitch: -.15, roll: .28 };
    const outputs = [];
    for (const fps of [30, 60, 120, 144]) {
      const m = new PaddleStrokeMotion();
      m.contact(faceFromWrist(V3.new(), -.25, .3, 1), .4, stroke, grip, 'right');
      m.sample(0, ready);
      let elapsed = 0, value;
      // Stop at exactly .2 seconds, including a fractional final frame.
      while (elapsed < .2 - 1e-10) {
        const dt = Math.min(1 / fps, .2 - elapsed);
        value = m.sample(dt, ready); elapsed += dt;
      }
      outputs.push(value);
    }
    for (const output of outputs.slice(1)) {
      for (const axis of ['yaw', 'pitch', 'roll']) near(output[axis], outputs[0][axis], 1e-8);
      assert.equal(output.stage, outputs[0].stage);
    }
  }
});

test('contact remains visible without follow-through and a new stroke interrupts recovery', () => {
  const m = new PaddleStrokeMotion(), ready = { yaw: 0, pitch: -.2, roll: .3 };
  m.contact(faceFromWrist(V3.new(), 0, .4, 1), .3, 'CHOP', 'shakehand', 'right', true, false);
  near(m.sample(.05, ready).pitch, .4);
  const recovery = m.sample(.06, ready);
  assert.equal(recovery.stage, 'recover'); assert.ok(recovery.pitch <= .4);
  assert.equal(m.sample(.01, ready, true), null);
  assert.equal(m.stage, 'ready');
});

test('bounded angular response is FPS-independent and never exceeds its speed budget', () => {
  for (const [start, end, speed] of [[0, 1.4, 6], [3.19, -3.19, 10], [-1, .2, 12]]) {
    const outputs = [];
    for (const fps of [30, 60, 120, 144]) {
      let angle = start, elapsed = 0;
      while (elapsed < .25 - 1e-10) {
        const dt = Math.min(1 / fps, .25 - elapsed);
        const next = lib.stepPaddleAngle(angle, end, 17, dt, speed, true);
        assert.ok(Math.abs(next - angle) <= speed * dt + 1e-9);
        angle = next; elapsed += dt;
      }
      outputs.push(angle);
    }
    for (const output of outputs.slice(1)) near(output, outputs[0], 1e-8);
  }
  const pen = lib.stepPaddleAngle(3.19, -3.19, 17, .05, 10, true);
  assert.ok(Math.abs(pen - 3.19) < .15, 'mirroring penhold must not make a full rotation');
  assert.equal(lib.stepPaddleAngle(.3, NaN, 17, .1), .3);
  assert.equal(lib.stepPaddleAngle(.3, 1, 17, NaN), .3);
});

test('forehand/backhand hysteresis rejects touch noise and mirrors exactly', () => {
  for (const hand of ['right', 'left']) {
    const h = hand === 'left' ? -1 : 1;
    let previous = true;
    for (const x of [-.07, -.10, -.06, -.12, -.09]) previous = lib.paddleForehand(x * h, hand, previous);
    assert.equal(previous, true);
    previous = lib.paddleForehand(-.14 * h, hand, previous);
    assert.equal(previous, false);
    for (const x of [-.07, -.09, -.04]) previous = lib.paddleForehand(x * h, hand, previous);
    assert.equal(previous, false);
    assert.equal(lib.paddleForehand(-.02 * h, hand, previous), true);
  }
});

test('penhold backhand has its own wrist travel without mirroring topspin sign', () => {
  const fh = lib.paddleGripProfile('penhold', 'LOOP', true);
  const bh = lib.paddleGripProfile('penhold', 'LOOP', false);
  assert.ok(bh.roll > fh.roll);
  assert.ok(bh.follow > fh.follow);
  assert.ok(fh.contact > 0 && bh.contact > 0);
  assert.equal(lib.paddleGripProfile('shakehand', 'COUNTER').family, 'LOOP');
  assert.equal(lib.paddleGripProfile('penhold', 'SERVE_SIDE').family, 'SERVE');
});

test('intercept reads run near 30 Hz on every display and refresh immediately on a new shot', () => {
  for (const fps of [30, 60, 120, 144]) {
    const clock = new lib.PaddleReadClock();
    let reads = 0;
    for (let i = 0; i < fps * 2; i++) if (clock.advance(1 / fps, true, 7)) reads++;
    assert.ok(reads >= 59 && reads <= 61, `${fps} FPS produced ${reads} reads`);
    assert.ok(clock.age < 1 / 30 + 1 / fps);
    assert.equal(clock.advance(1 / fps, true, 8), true);
    assert.equal(clock.age, 0);
    assert.equal(clock.advance(1 / fps, false, 8), false);
    assert.equal(clock.advance(1 / fps, true, 8), true);
  }
});

test('analytical table clearance agrees with the actual blade, rubbers and handle transforms', () => {
  const rig = new lib.PaddleRig();
  const S = { mesh: { blade: 'blade', rubber: 'rubber', handle: 'handle' }, mat: {} };
  for (const grip of ['shakehand', 'penhold']) for (const hand of ['right', 'left']) {
    for (const x of [-.7, 0, .7]) for (const pitch of [-.8, 0, .6]) {
      const pose = lib.playerWristPose({ x, y: .82, z: .9 }, V3.new(), hand, { grip });
      const normal = faceFromWrist(V3.new(), .3, pitch, 1), calls = [];
      rig.draw({ draw(mesh, matrix) { calls.push({ mesh, matrix: Array.from(matrix) }); } }, S,
        { pos: V3.new(), normal, roll: pose.roll, absoluteRoll: true, hand });
      let bottom = Infinity; const vertices = [];
      for (const c of calls) {
        const m = c.matrix;
        const y = (px, py, pz) => {
          const v = [m[0] * px + m[4] * py + m[8] * pz + m[12],
            m[1] * px + m[5] * py + m[9] * pz + m[13], m[2] * px + m[6] * py + m[10] * pz + m[14]];
          vertices.push(v); return v[1];
        };
        if (c.mesh === 'handle') {
          for (const a of [-.015, .015]) for (const b of [-.05, .05]) for (const z of [-.011, .011]) bottom = Math.min(bottom, y(a, b, z));
        } else {
          const [rx, ry, thick] = c.mesh === 'blade' ? [.077, .082, .007] : [.072, .077, .0015];
          for (let i = 0; i < 360; i++) for (const z of [-thick, thick]) bottom = Math.min(bottom, y(rx * Math.cos(i * DEG), ry * Math.sin(i * DEG), z));
        }
      }
      near(lib.paddleBottomExtent(normal, pose.roll), -bottom, 4e-6);
      const pos = V3.new(x, .6, .9);
      lib.keepPaddleAboveTable(pos, normal, pose.roll, .76, .7625, 1.37);
      if (x === 0) assert.ok(pos.y + bottom >= .7659);
      // Only material inside the tabletop footprint must clear its surface.
      for (const v of vertices) if (Math.abs(x + v[0]) <= .7625 && Math.abs(.9 + v[2]) <= 1.37)
        assert.ok(pos.y + v[1] >= .7657, 'rendered material inside the table remains clear');
      assert.ok(lib.paddleTableClearance(pos, normal, pose.roll, .76, .7625, 1.37) >= .0059);
    }
  }
  const outside = V3.new(1.5, .6, 2);
  assert.equal(lib.keepPaddleAboveTable(outside, V3.new(0, 0, -1), 0, .76, .7625, 1.37), 0);
  assert.equal(outside.y, .6);
});

test('refinement respects grip envelopes and its metadata rebuilds the actual impact frame', () => {
  for (const grip of ['shakehand', 'penhold']) for (const forehand of [true, false]) {
    const sw = new lib.SwipeTracker();
    sw.down(.5, .75, 0); sw.move(.52, .58, .05); sw.up(.55, .4, .1);
    const ball = V3.new(.1, .95, 1.55), vel = V3.new(0, -1, 5), spin = V3.new(250, 25, 0);
    const raw = lib.deriveStroke(sw.lastReleased, { side: 1, grip, forehand, ball: { y: ball.y, z: ball.z } });
    for (const assist of [0, .5, 1]) {
      const r = lib.refineRacket(ball, vel, spin, raw, assist, .85);
      const range = r.faceEnvelope || lib.paddleContactRange(grip, r.stroke.id, forehand, false);
      const pitch = Math.asin(r.normal.y) / DEG;
      assert.ok(pitch >= range[0] - 1e-6 && pitch <= range[1] + 1e-6);
      const v = V3.new(), n = V3.new();
      lib.strokeFrame(r, 0, 0, 1, v, n);
      assert.ok(V3.dist(n, r.normal) < 1e-8);
      assert.ok(V3.dist(v, r.vR) < 1e-8);
    }
  }
});

test('zero refinement preserves even a wide sidespin face azimuth', () => {
  const racket = { side: 1, elev: 20, azSwing: .5, azFace: 1.25, faceElev: -.2,
    contact: 40, vmag: 7, arch: {}, stroke: { id: 'HOOK' } };
  const v = V3.new(), n = V3.new();
  lib.strokeFrame(racket, 0, 0, 1, v, n);
  near(Math.atan2(n.x, -n.z), 1.25);
});

test('absolute roll is periodic, not clipped after repeated grip and hand changes', () => {
  const rig = new lib.PaddleRig(), normal = V3.norm(V3.new(), V3.new(.2, -.3, -1));
  let expected;
  for (const turns of [-20, -1, 0, 1, 20]) {
    const q = rig.paddleQuat(lib.Q.new(), normal, 'right', 0, .4 + turns * Math.PI * 2, true);
    const m = lib.M4.compose(lib.M4.create(), V3.new(), q, V3.new(1, 1, 1));
    if (!expected) expected = Array.from(m);
    for (let i = 0; i < 16; i++) near(m[i], expected[i], 1e-6);
  }
});


test('low/slow topspin opens adaptively while a strong high loop retains 30–50 degrees', () => {
  const normal = lib.paddleContactRange('shakehand', 'LOOP', true, false,
    { swingSpeed: 15, contactY: 1.2, incomingTop: 200 });
  near(normal[0], -50); near(normal[1], -30);
  const low = lib.paddleContactRange('shakehand', 'LOOP', true, false,
    { swingSpeed: 8, contactY: .88, incomingTop: -200 });
  near(low[0], -50); near(low[1], -15);
  const flick = lib.paddleContactRange('shakehand', 'FLICK');
  assert.ok(flick[1] > normal[1], 'short-table flick is not a full loop');
});

test('36 grip/height/depth/gesture cases return legally under the actual 600 Hz physics', () => {
  let checked = 0, independentlySolved = 0;
  for (const grip of ['shakehand', 'penhold']) {
    for (const y of [.88, 1.05, 1.3]) for (const z of [1.2, 1.65]) for (const dy of [-.35, -.12, .25]) {
      const sw = new lib.SwipeTracker();
      sw.down(.5, .5, 0); sw.move(.52, .5 + dy / 2, .05); sw.up(.54, .5 + dy, .1);
      const p = V3.new(0, y, z), v = V3.new(0, -1, 6), w = V3.new(150, 0, 0);
      const raw = lib.deriveStroke(sw.lastReleased, { side: 1, grip, ball: { y, z }, ballSpin: w, ballSpeed: 6, movePitch: -.15 });
      const r = lib.refineRacket(p, v, w, raw, .85, .85);
      if (r.dWrist) independentlySolved++;
      assert.equal(r.valid, true, `${grip} ${y}/${z}/${dy}: solver failed`);
      lib.impactRacket(v, w, r.normal, r.vR, .85, r.rubber);
      V3.addScaled(p, p, r.normal, lib.PH.R * 1.05);
      const report = lib.predict(p, v, w, { dt: lib.PH.SIM_DT, maxT: 2.6, stopOnFirstBounce: true, out: {} });
      assert.ok(!report.hitNet && report.landed && report.landed.z < 0,
        `${grip} ${y}/${z}/${dy}: final physical trajectory is not legal`);
      const range = r.faceEnvelope;
      const pitch = Math.asin(r.normal.y) / DEG;
      if (range) assert.ok(pitch >= range[0] - 1e-6 && pitch <= range[1] + 1e-6);
      checked++;
    }
  }
  assert.equal(checked, 36);
  assert.ok(independentlySolved > 0, 'exercise the separate arm/wrist recovery, not just the old solver');
});

test('penhold handle stays up but follows the same lateral wrist direction as shakehand', () => {
  const rig = new lib.PaddleRig(), scene = { mesh: { blade: 'blade', rubber: 'rubber', handle: 'handle' }, mat: {} };
  for (const hand of ['right', 'left']) for (const x of [-.65, 0, .65]) {
    const handles = {};
    for (const grip of ['shakehand', 'penhold']) {
      const pose = lib.playerWristPose({ x, y: 1.1, z: 1.5 }, V3.new(), hand, { grip });
      const normal = faceFromWrist(V3.new(), pose.yaw, pose.pitch, 1);
      rig.draw({ draw(mesh, m) { if (mesh === 'handle') handles[grip] = { x: m[12], y: m[13] }; } }, scene,
        { pos: V3.new(), normal, roll: pose.roll, hand, absoluteRoll: true });
    }
    assert.ok(handles.penhold.y > 0, 'penhold handle must point up');
    assert.ok(handles.shakehand.y < 0, 'shakehand handle must point down');
    assert.equal(Math.sign(handles.penhold.x), Math.sign(handles.shakehand.x), '180-degree grip must not invert the lateral lean');
  }
});

test('penhold follow-through reverses local roll, not the physical contact face', () => {
  for (const hand of ['right', 'left']) for (const forehand of [true, false]) {
    const sign = hand === 'left' ? -1 : 1, normal = faceFromWrist(V3.new(), 0, -.3, 1);
    for (const grip of ['shakehand', 'penhold']) {
      const ready = { yaw: 0, pitch: -.3, roll: grip === 'penhold' ? sign * (Math.PI - .052) : sign * .28 };
      const motion = new PaddleStrokeMotion(); motion.contact(normal, ready.roll, 'LOOP', grip, hand, forehand);
      const first = motion.sample(0, ready); near(first.pitch, -.3); near(first.roll, ready.roll);
      const follow = motion.sample(.025 + motion.profile.followTime * .8, ready);
      assert.equal(Math.sign(follow.roll - ready.roll), sign * (grip === 'penhold' ? -1 : 1));
    }
  }
});

test('a fast downward flick on a high ball stays a backspin shot, never a free smash', () => {
  const sw = new lib.SwipeTracker();
  sw.down(.5, .35, 0); sw.move(.5, .51, .06); sw.up(.5, .68, .12);
  const w = V3.new(0, 0, 0), v = V3.new(0, -1.6, 1.0);
  const contact = V3.new(0, 1.15, 1.30);
  const raw = lib.deriveStroke(sw.lastReleased, { side: 1, grip: 'shakehand', forehand: true,
    ball: { y: contact.y, z: contact.z }, ballSpin: w, ballSpeed: V3.len(v), movePitch: -.12 });
  assert.notEqual(raw.stroke.id, 'SMASH', 'downward hand must not be reclassified as a smash');
  const r = lib.refineRacket(contact, V3.clone(v), V3.clone(w), raw, .85, .85);
  const bv = V3.clone(v), bw = V3.clone(w);
  lib.impactRacket(bv, bw, r.normal, r.vR, .85, r.rubber || {});
  /* A 1.9 m/s ball off a slow, downward flick cannot come back faster than a
   * hard drive. Before the classification fix this returned at 25 m/s, i.e.
   * 90 km/h out of a hand that never swung forward. */
  assert.ok(V3.len(bv) < 16, `returned at ${V3.len(bv).toFixed(1)} m/s`);
});

test('trajectory assist never buys a shot with a superhuman bat speed', () => {
  const worst = [];
  for (const up of [-.9, -.45, 0, .45, .9]) for (const speed of [2, 3.4, 4.4]) {
    const sw = new lib.SwipeTracker();
    sw.down(.5, .55, 0); sw.move(.5 + up * .02, .55 - up * .12, .05);
    sw.up(.5 + up * .04, .55 - up * .24, .08 + 1 / speed * .1);
    const contact = V3.new(.1, 1.0, 1.35), v = V3.new(0, -.8, 6), w = V3.new(150, 0, 0);
    const raw = lib.deriveStroke(sw.lastReleased, { side: 1, grip: 'shakehand', forehand: true,
      ball: { y: contact.y, z: contact.z }, ballSpin: w, ballSpeed: 6, movePitch: -.12 });
    const r = lib.refineRacket(contact, v, w, raw, .85, .85);
    worst.push(V3.len(r.vR));
  }
  const max = Math.max(...worst);
  assert.ok(max <= 19.5 + 1e-6, `assisted bat speed reached ${max.toFixed(2)} m/s`);
});

test('a short upward hand against a fast ball is a block, not a lob', () => {
  const m = { right: 0, up: .8, dist: .10, curl: 0, speed: 2, peakSpeed: 2,
    releaseSpeed: 2, smooth: .9, straightness: .9, samples: 8, jerk: .1 };
  const ctx = (ballSpeed, dist = .10) => ({ ball: { y: 1.02, z: 1.44 }, incomingTop: 0, ballSpeed, dist });
  const at = (ballSpeed, dist = .10) => lib.classifyStroke({ ...m, dist }, ctx(ballSpeed), .2).id;
  assert.equal(at(14), 'BLOCK', 'no time to lob a 14 m/s ball');
  assert.equal(at(5), 'LOB', 'a slow ball still allows the lob');
  assert.equal(at(14, .30), 'LOB', 'a full lob swing stays a lob');
});

test('the face keeps its travel when the swing elevation is capped', () => {
  /* A lob swing sits at ~75°, 5° below the 80° frame ceiling. The assist may
   * still rotate the face further; before the fix it silently stopped at the
   * ceiling, so every lob aim above 0.09 rad was discarded. */
  const racket = { side: 1, grip: 'shakehand', forehand: true, elev: 75.06,
    azSwing: 0, contact: 1.03, faceElev: -25.91 * DEG, azFace: 0, vmag: 4.61,
    arch: {}, stroke: { id: 'LOB' }, faceEnvelope: null, isServe: false };
  const n = (dE) => { const s = V3.new(), nn = V3.new(); lib.strokeFrame(racket, dE, 0, 1, s, nn); return nn.y; };
  assert.ok(n(0.5) > n(0.05) + 0.2, `face stuck: ${n(0.05)} -> ${n(0.5)}`);
});

test('a block may open its face for a ball the spin does not lift', () => {
  const flat = lib.paddleContactRange('shakehand', 'BLOCK', true, false, { incomingTop: 0 });
  const top = lib.paddleContactRange('shakehand', 'BLOCK', true, false, { incomingTop: 300 });
  assert.ok(flat[1] >= 15, `flat-ball block face capped at ${flat[1]}°`);
  assert.equal(top[1], 0, 'topspin keeps the classic closed block');
});

test('player keeps one active rubber at contact and during follow for either hand and grip', () => {
  for (const grip of ['shakehand', 'penhold']) for (const hand of ['left', 'right']) for (const forehand of [true, false]) {
    const ball = V3.new(0, lib.PH.TABLE_Y + .3, 1.6), normal = V3.norm(V3.new(), V3.new(.1, -.2, -1));
    const pose = lib.paddleContactPose(ball, {normal}, {grip, hand, forehand, activeFace: 1, roll: .3});
    assert.ok(pose); assert.equal(pose.activeFace, 1);
    const motion = new PaddleStrokeMotion();
    motion.contact(normal, .3, 'DRIVE', grip, hand, forehand, true, {pose, racket: {normal, vR: V3.new(0,0,-2)}, side: 1});
    const out = motion.sample(0, {yaw: 0, pitch: 0, roll: .3});
    assert.equal(out.activeFace, 1);
  }
});

test('ready wrist leans about 45 degrees in opposite directions at the table edges', () => {
  for (const hand of ['left', 'right']) {
    const roll = x => lib.playerWristPose(V3.new(x, 1.18, 1.78), V3.new(), hand, {grip: 'shakehand'}).roll;
    assert.ok(roll(-.8) < -.65 && roll(-.8) > -1, `${hand} left ${roll(-.8)}`);
    assert.ok(roll(.8) > .65 && roll(.8) < 1, `${hand} right ${roll(.8)}`);
    const base = hand === 'left' ? -Math.PI : Math.PI;
    const pen = x => lib.playerWristPose(V3.new(x, 1.18, 1.78), V3.new(), hand, {grip: 'penhold'}).roll - base;
    assert.ok(pen(-.8) > .65 && pen(-.8) < 1, `${hand} penhold left ${pen(-.8)}`);
    assert.ok(pen(.8) < -.65 && pen(.8) > -1, `${hand} penhold right ${pen(.8)}`);
  }
});

test('lateral movement rolls the blade into the motion, on both grips and faces', () => {
  /* World-space lean: shakehand roll is signed toward the screen right;
   * the penhold flip mirrors the value so the WORLD lean stays identical.
   * Movement is world-space too (the term sits outside the `h` mirror),
   * so the lean grows with vx for shakehand and falls for penhold — the
   * blade top tips toward the direction of travel on both grips. */
  for (const grip of ['shakehand', 'penhold']) for (const forehand of [true, false]) {
    const roll = (vx) => lib.playerWristPose(
      V3.new(0, 1.18, 1.78), V3.new(vx, 0, 0), 'right', { grip, forehand }).roll;
    const up = roll(5) - roll(0), down = roll(0) - roll(-5);
    if (grip === 'shakehand') {
      assert.ok(up > 0.05 && down > 0.05,
        `${grip} ${forehand ? 'forehand' : 'backhand'}: movement roll ${up.toFixed(3)}/${down.toFixed(3)}`);
    } else {
      assert.ok(up < -0.05 && down < -0.05,
        `${grip} ${forehand ? 'forehand' : 'backhand'}: mirrored movement roll ${up.toFixed(3)}/${down.toFixed(3)}`);
    }
    assert.ok(Math.abs(Math.abs(up) - Math.abs(down)) < 1e-9, 'vx term must be symmetric');
  }
});

