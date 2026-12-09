const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');

const lib = load(['10_math.js', '30_physics.js', '40_swipe.js', '64_training_simple.js', '65_train_simple.js'],
  ['TRAIN_STROKES', 'SimpleTrainer', 'trainingCatalog', 'SwipeTracker', 'classifyBaseStroke', 'classifyStroke',
    'isRealStroke', 'tapStrokeMetrics', 'paddleForehand', 'predict', 'V3', 'Q', 'PH'], { GS: { RALLY: 1 } });
const effort = m => Math.max(m.releaseSpeed, .78 * m.peakSpeed) / 4.2;

// Independent pre-overhaul advertising fixtures. Neither their recipes nor
// their context is obtained from the current curriculum or classifier config.
const LEGACY = [
  ['DRIVE', 'forward', 'medium', 'medium'], ['BLOCK', 'tap', 'short', 'soft'],
  ['LOOP', 'up', 'long', 'fast'], ['PUSH', 'down', 'short', 'medium'],
  ['FLICK', 'up', 'short', 'fast'], ['COUNTER', 'up', 'long', 'fast'],
  ['SMASH', 'forward', 'long', 'fast'], ['DROP', 'down', 'short', 'soft'],
  ['HOOK', 'curveLeft', 'long', 'medium'], ['FADE', 'curveRight', 'long', 'medium'],
  ['SIDE', 'side', 'long', 'medium'], ['CHOP', 'down', 'long', 'fast'],
  ['LOB', 'up', 'long', 'soft'], ['SERVE_TOP', 'up', 'medium', 'medium'],
  ['SERVE_BACK', 'down', 'medium', 'medium'], ['SERVE_SIDE', 'curveLeft', 'medium', 'medium'],
  ['SERVE_FAST', 'forward', 'long', 'fast'],
].map(([id, kind, length, pace]) => Object.freeze({ id, kind, length, pace,
  context: Object.freeze({ isServe: id.startsWith('SERVE_'),
    ball: Object.freeze({ y: id === 'SMASH' ? 1.4 : .95, z: .92 }),
    incomingTop: id === 'COUNTER' ? 285 : 35, ballSpeed: id === 'BLOCK' ? 9 : 4 }) }));
Object.freeze(LEGACY);

function legacyGesture(row) {
  const span = { short: .10, medium: .16, long: .28 }[row.length];
  let points;
  if (row.kind === 'tap') points = [[0, 0]];
  else if (row.kind.startsWith('curve')) {
    const sign = row.kind === 'curveLeft' ? 1 : -1;
    points = Array.from({ length: 17 }, (_, i) => {
      const t = i / 16, u = 1 - t;
      return [sign * span * (.55 * (u * u * u + t * t * t) - 1.2 * u * t + .1625),
        -span * (.5 * u * u * u + 1.5 * u * u * t - 1.5 * u * t * t - .5 * t * t * t)];
    });
  } else {
    const [x, y] = row.kind === 'up' ? [0, -1] : row.kind === 'down' ? [.18, 1] : row.kind === 'side' ? [1, 0] : [1, -.20];
    const start = row.length === 'short' ? .8 : .6;
    points = [[-x * span * start, -y * span * start], [0, 0], [x * span * (1 - start), y * span * (1 - start)]];
  }
  const distance = points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0);
  const speed = row.id === 'SERVE_FAST' ? 4.6 : { soft: .8, medium: 1.9, fast: 2.9 }[row.pace];
  return { kind: row.kind, points, duration: row.kind === 'tap' ? 180 : Math.round(distance / speed * 1000), contactIndex: 0 };
}

function trace(gesture, serving = false, mirror = 1) {
  const sw = new lib.SwipeTracker(), ps = gesture.points;
  const length = ps.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - ps[i][0], p[1] - ps[i][1]), 0);
  let time = 0, prefix;
  sw.down(.5 + mirror * ps[0][0], .5 + ps[0][1], time);
  for (let i = 1; i < ps.length; i++) {
    time += Math.hypot(ps[i][0] - ps[i - 1][0], ps[i][1] - ps[i - 1][1]) / length * gesture.duration / 1000;
    sw.move(.5 + mirror * ps[i][0], .5 + ps[i][1], time);
    if (i === gesture.contactIndex) prefix = { ...sw.m };
  }
  if (gesture.kind === 'tap') prefix = lib.tapStrokeMetrics(sw.m, .5, .5, serving);
  return { full: gesture.kind === 'tap' ? prefix : { ...sw.m }, prefix, sw };
}

test('all 17 frozen legacy advertising gestures keep their original contextual classification', () => {
  assert.equal(LEGACY.length, 17);
  for (const row of LEGACY) {
    const { full } = trace(legacyGesture(row), row.context.isServe);
    assert.equal(lib.isRealStroke(full, row.context.isServe), true, row.id);
    assert.equal(lib.classifyBaseStroke(full, row.context, effort(full)).id, row.id, `frozen base ${row.id}`);
    assert.equal(lib.classifyStroke(full, row.context, effort(full)).id, row.id, `legacy ${row.id}`);
  }
});

const extra = {
  BANANA: { kind: 'curve', points: [[-.085,.030],[-.048,.038],[-.012,.020],[0,0],[.004,-.018]], duration: 46, contactIndex: 3 },
  CHOP_BLOCK: { kind: 'down', points: [[-.012,-.078],[0,0],[.003,.019]], duration: 47, contactIndex: 1 },
  SERVE_NO_SPIN: { kind: 'tap', points: [[0,0]], duration: 80, contactIndex: 0 },
};

test('every selectable stroke is classifiable on its actual training feed, including mirrored backhand feeds', () => {
  for (const hand of ['right', 'left']) for (const stroke of lib.trainingCatalog()) {
    const legacy = LEGACY.find(s => s.id === stroke.id);
    const gesture = legacy ? legacyGesture(legacy) : extra[stroke.id];
    assert.ok(gesture, `a known player input for ${stroke.id}`);
    const ctx = { isServe: stroke.type === 'serve' };
    if (!ctx.isServe) {
      const V = lib.V3, g = { settings: { hand }, shotId: 0, rallyBounces: [], cancelInput() {}, resetPaddle() {}, setState() {},
        ai: { pos: V.new(), reset() {} }, aiPaddle: { pos: V.new() }, ball: { p: V.new(), v: V.new(), w: V.new(), q: lib.Q.new(), hist: [] } };
      const t = new lib.SimpleTrainer(g, { strokeId: stroke.id }); t.begin();
      assert.equal(t.phase, 'live', stroke.id);
      const flight = lib.predict(g.ball.p, g.ball.v, g.ball.w, { dt: lib.PH.SIM_DT, stopAtPlane: true, stopZ: t.stroke.feed.meet || 1.12, stopDir: 1 });
      assert.ok(!flight.hitNet && flight.landed?.z > 0 && flight.reach && !flight.b2, stroke.id);
      Object.assign(ctx, { ball: flight.reach, forehand: lib.paddleForehand(flight.reach.x, hand), incomingTop: flight.endW.x, ballSpeed: V.len(flight.endV) });
    }
    const { full } = trace(gesture, ctx.isServe);
    assert.equal(lib.isRealStroke(full, ctx.isServe), true, stroke.id);
    assert.equal(lib.classifyStroke(full, ctx, effort(full)).id, stroke.id, `${hand} ${stroke.id}`);
  }
});

test('extended physical strokes classify in both directions, mixed serves are not fictitious extra strokes', () => {
  for (const [id, gesture] of Object.entries(extra)) {
    for (const mirror of [-1, 1]) {
      const ctx = { isServe: id.startsWith('SERVE_'), forehand: false, side: 1,
        ball: { x: -.35 * mirror, y: .95, z: .92 }, incomingTop: 285, ballSpeed: 9 };
      const { prefix, full } = trace(gesture, ctx.isServe, mirror);
      for (const metrics of [prefix, full]) assert.equal(lib.classifyStroke(metrics, ctx, effort(metrics)).id, id);
      if (id === 'BANANA') assert.ok(['HOOK', 'FADE'].includes(lib.classifyBaseStroke(prefix, ctx, effort(prefix)).id));
      if (id === 'CHOP_BLOCK') assert.equal(lib.classifyBaseStroke(prefix, ctx, effort(prefix)).id, 'PUSH');
    }
  }
  for (const id of ['SERVE_SIDE_TOP', 'SERVE_SIDE_BACK']) assert.equal(lib.trainingCatalog().some(s => s.id === id), false);
});

test('banana refinement cannot steal forehand, high, deep, long, soft or non-curved strokes', () => {
  const gesture = extra.BANANA;
  const { prefix: m } = trace(gesture), ctx = { ball: { x: -.35, y: .95, z: .92 }, forehand: false, incomingTop: 35, ballSpeed: 4 };
  assert.equal(lib.classifyStroke(m, ctx, effort(m)).id, 'BANANA');
  for (const [metrics, context, power] of [
    [m, { ...ctx, forehand: true }, effort(m)], [m, { ...ctx, forehand: undefined }, effort(m)],
    [m, { ...ctx, ball: { ...ctx.ball, y: lib.PH.TABLE_Y + .280001 } }, effort(m)],
    [m, { ...ctx, ball: { ...ctx.ball, y: lib.PH.TABLE_Y + .28 } }, effort(m)],
    [m, { ...ctx, ball: { ...ctx.ball, x: lib.PH.T_HALF_WID + .01 } }, effort(m)],
    [m, { ...ctx, ball: { ...ctx.ball, z: 1.36 } }, effort(m)],
    [{ ...m, dist: .049 }, ctx, effort(m)], [{ ...m, dist: .121 }, ctx, effort(m)],
    [{ ...m, pathLen: .079 }, ctx, effort(m)], [{ ...m, pathLen: .171 }, ctx, effort(m)],
    [m, ctx, .449], [m, ctx, .851],
    [{ ...m, right: 1, up: 0, curl: 0, straightness: 1, pathLen: .10 }, ctx, .6],
    [{ ...m, right: 0, up: 1, curl: 0, straightness: 1, pathLen: .10 }, ctx, .6],
  ]) {
    const original = lib.classifyBaseStroke(metrics, context, power).id;
    assert.equal(lib.classifyStroke(metrics, context, power).id, original);
  }
});

test('chop block requires fast topspin together and never steals tap BLOCK, soft DROP or long CHOP', () => {
  const gesture = extra.CHOP_BLOCK;
  const { prefix: m } = trace(gesture), ctx = { ball: { x: 0, y: .95, z: .92 }, incomingTop: 285, ballSpeed: 9 };
  assert.equal(lib.classifyStroke(m, ctx, effort(m)).id, 'CHOP_BLOCK');
  for (const [metrics, context, power] of [
    [m, { ...ctx, incomingTop: 219.99 }, effort(m)], [m, { ...ctx, incomingTop: 220 }, effort(m)],
    [m, { ...ctx, ballSpeed: 6.99 }, effort(m)],
    [m, { ...ctx, incomingTop: -285 }, effort(m)],
    [m, { ...ctx, ball: { ...ctx.ball, y: lib.PH.TABLE_Y + .280001 } }, effort(m)],
    [m, { ...ctx, ball: { ...ctx.ball, y: lib.PH.TABLE_Y + .28 } }, effort(m)],
    [{ ...m, dist: .049 }, ctx, effort(m)], [{ ...m, dist: .121 }, ctx, effort(m)],
    [{ ...m, curl: .201 }, ctx, effort(m)], [m, ctx, .299], [m, ctx, .851],
    [{ ...m, tap: true, dist: 0, pathLen: 0 }, ctx, .19],
    [{ ...m, dist: .08 }, ctx, .15], [{ ...m, dist: .30, pathLen: .30 }, ctx, .8],
  ]) assert.equal(lib.classifyStroke(metrics, context, power).id, lib.classifyBaseStroke(metrics, context, power).id);
});

test('only a separately admitted serve-contact tap asks for no spin', () => {
  const m = lib.tapStrokeMetrics({ samples: 2 }, .5, .5, true), ctx = { isServe: true, ball: { y: 1.12, z: 1.55 } };
  assert.equal(lib.isRealStroke(m, true), true); assert.equal(lib.classifyStroke(m, ctx, effort(m)).id, 'SERVE_NO_SPIN');
  const firstPress = { ...m, serveTap: false };
  assert.equal(lib.isRealStroke(firstPress, true), false);
  assert.notEqual(lib.classifyStroke(firstPress, ctx, effort(firstPress)).id, 'SERVE_NO_SPIN');
  assert.equal(lib.isRealStroke({ ...m, tap: false, peakSpeed: 0 }, true), false, 'a stationary hold is not another contact');
});
