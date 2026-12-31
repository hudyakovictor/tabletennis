const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { load } = require('../game/tests/helpers.cjs');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const stateSource = read('src/core/state.js'), audioSource = read('src/core/audio.js');
const hostSource = read('src/services/game_host.js'), settingsSource = read('src/screens/settings.js');
const i18nSource = read('src/core/i18n.js');
const calSource = read('game/tt/src/06_calibration.js'), embedSource = read('game/tt/src/92_embed.js');
const plain = value => JSON.parse(JSON.stringify(value));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function storage(raw) {
  const entries = new Map([['ttu-v2', JSON.stringify(raw ?? null)]]), writes = [];
  return { entries, writes, getItem: key => entries.get(key) ?? null,
    setItem(key, value) { writes.push({ key, value }); entries.set(key, value); }, removeItem: key => entries.delete(key) };
}
function classes() {
  const values = new Set();
  return { contains: key => values.has(key), add: key => values.add(key), remove: key => values.delete(key),
    toggle(key, on) { if (on === undefined) on = !values.has(key); on ? values.add(key) : values.delete(key); return on; } };
}
const GS = { MENU: 0, SERVE_READY: 1, SERVE_TOSS: 2, RALLY: 3, POINT: 4 };
const drills = load(['10_math.js', '30_physics.js', '40_swipe.js', '64_training_simple.js', '65_train_simple.js'],
  ['STROKES', 'ET', 'PH', 'V3', 'Q', 'SimpleTrainer', 'findStroke', 'trainingCatalog'], { GS });
const drill = (strokeId = 'DRIVE') => ({ mode: 'stroke', strokeId });
const masteredTraining = { version: 1, lastLesson: 'CONTACT', lessons: {
  CONTACT: { mastered: true, practiced: true, attempts: 7, correct: 6 },
  TOPSPIN: { mastered: true, practiced: true, attempts: 7, correct: 6 } } };

function hostFixture(raw = {}) {
  const sent = [], frames = [], listeners = [], motionListeners = [];
  const localStorage = storage({ v: 8, ...raw });
  const query = { matches: false, addEventListener(type, fn) { motionListeners.push(fn); } };
  const layer = { classList: classes(), appendChild() {} }, body = { classList: classes() };
  const document = { body, querySelectorAll: () => [], addEventListener() {},
    createElement() { const frame = { contentWindow: { postMessage(m) { sent.push(plain(m)); } }, setAttribute() {}, remove() {} }; frames.push(frame); return frame; } };
  const window = { addEventListener(type, fn) { if (type === 'message') listeners.push(fn); }, matchMedia: () => query };
  const context = vm.createContext({ window, document, localStorage, sessionStorage: storage(null),
    structuredClone, URLSearchParams, console, clamp, setTimeout: () => 1, clearTimeout() {},
    location: { search: '', href: 'http://localhost/', origin: 'http://localhost', protocol: 'http:' },
    I18n: { lang: 'ru' }, t: (key) => key, TGX: { w: null }, MODE: { id: 'ranked' }, Sfx: { sync() {} },
    GAME_HTML: '<head></head>', $: selector => selector === '#gamelayer' ? layer : null,
    Catalog: { equipPayload: () => ({ ...(context.api && context.api.S && context.api.S.equipped ? context.api.S.equipped : {}) }) },
    matchMedia: () => ({ matches: false, addEventListener() {} }) });
  vm.runInContext(stateSource + '\n' + calSource + '\n' + hostSource + '\n;globalThis.api = { S, GameHost, ZoneStats, applyGameCalibrations, calibrationState };', context);
  const api = context.api; api.GameHost.ensure();
  const message = (data, source = api.GameHost.frame.contentWindow) => listeners.forEach(fn => fn({ data: { __tt: 1, ...data }, source }));
  const registry = vm.runInContext('CALIBRATION_REGISTRY', context);
  const ready = (preferences = {}, trainingCatalog = plain(drills.trainingCatalog())) => message({ type: 'ready', rules: { captureRadius: .2 }, calibrationRegistry: plain(registry), calibrationPreferences: preferences, trainingCatalog });
  const snapshot = () => api.applyGameCalibrations({ settings: {}, sessionKind: api.GameHost.sessionKind, slowmo: { allowed: true } }, api.S.cal);
  return { ...api, sent, frames, ready, message, snapshot, body, query, motionListeners, localStorage };
}

test('ready sends current settings before mode, discards old hint/cal packets and waits for acknowledgement', () => {
  const f = hostFixture({ hint: false, cal: { flytime: 0 }, audioLevels: { master: 0, effects: .9, music: .25, ambient: .2 } });
  f.GameHost.send('match', { hint: false, target: 11 }); f.GameHost.send('hint', { on: false });
  f.GameHost.send('cal', { k: 'flytime', v: 20 }); f.S.hint = true;
  f.ready();
  const settings = f.sent.find(m => m.type === 'settings'), match = f.sent.find(m => m.type === 'match');
  assert.ok(f.sent.indexOf(settings) < f.sent.indexOf(match)); assert.equal(settings.hint, true);
  assert.equal(settings.audioLevels.master, 0); assert.equal(settings.calibrations.flytime, undefined);
  assert.equal(match.sessionKind, 'ranked'); assert.equal(Object.hasOwn(match, 'hint'), false);
  assert.equal(Object.hasOwn(f.GameHost.mode.data, 'hint'), false);
  assert.equal(f.sent.some(m => m.type === 'hint' || m.type === 'cal'), false);
  assert.equal(f.GameHost.calibrationRegistry.length, 17); assert.equal(f.GameHost.calibrationReady, false); assert.equal(f.GameHost.calibration, null);
  f.message({ type: 'settings', requestId: settings.requestId, calibration: plain(f.snapshot()) });
  assert.equal(f.GameHost.calibrationReady, true); assert.equal(f.GameHost.calibration.requested.flytime, 0);
  assert.equal(f.GameHost.calibration.effective.flytime, .5);
});

test('ready and iframe reload resync current owned racket selection before mode, not stale equipment packets', () => {
  const f = hostFixture({ v: 9, owned: ['r-pan', 'r-void'], equipped: { racket: 'r-pan', rubber: 'r-void', trail: 't-gold', table: 'tb-neon' } });
  f.GameHost.send('equip', { equipped: { racket: 'r-standard', table: 'tb-neon' } });
  f.GameHost.send('train', drill()); f.ready();
  const packets = f.sent.filter(m => m.type === 'equip');
  assert.equal(packets.length, 1); assert.deepEqual(packets[0].equipped, { racket: 'r-pan' });
  assert.ok(f.sent.indexOf(packets[0]) < f.sent.findIndex(m => m.type === 'train'));
  assert.deepEqual(plain(f.S.owned), ['r-standard', 'r-pan']);
  f.S.equipped.racket = 'r-standard'; f.GameHost.reload();
  f.GameHost.send('equip', { equipped: { racket: 'r-pan', trail: 't-gold' } });
  const second = f.GameHost.send('train', drill('SERVE_TOP')); f.ready();
  assert.deepEqual(f.sent.findLast(m => m.type === 'equip').equipped, { racket: 'r-standard' });
  assert.ok(f.sent.findLastIndex(m => m.type === 'equip') < f.sent.findIndex(m => m.type === 'train' && m.requestId === second));
  const unowned = hostFixture({ v: 9, owned: ['r-void'], equipped: { racket: 'r-pan', table: 'tb-neon' } });
  unowned.GameHost.send('equip', { equipped: { racket: 'r-pan' } }); unowned.ready();
  assert.deepEqual(unowned.sent.findLast(m => m.type === 'equip').equipped, { racket: 'r-standard' });
  assert.deepEqual(plain(unowned.S.owned), ['r-standard']);
});

test('stale calibration acknowledgements cannot overwrite a newer request', () => {
  const f = hostFixture(); f.ready();
  f.GameHost.send('cal', { k: 'flytime', v: 0 }); const oldId = f.GameHost.calibrationRequestId;
  f.S.cal.flytime = 100; f.GameHost.send('cal', { k: 'flytime', v: 100 }); const currentId = f.GameHost.calibrationRequestId;
  f.message({ type: 'calibration', requestId: oldId, calibration: plain(f.snapshot()) });
  assert.equal(f.GameHost.calibrationReady, false); assert.equal(f.GameHost.calibration, null);
  f.message({ type: 'calibration', requestId: currentId, calibration: plain(f.snapshot()) });
  assert.equal(f.GameHost.calibrationReady, true); assert.equal(f.GameHost.calibration.requested.flytime, 1);
});

test('ready imports only real stored engine keys once, with explicit shell values including zero taking precedence', () => {
  const f = hostFixture({ cal: { flytime: 0 } });
  f.ready({ flytime: 90, camHeight: 10, camZoom: 0, spinGain: 73.25, arcSens: null, unknown: 100 });
  assert.deepEqual(plain(f.S.cal), { flytime: 0, camHeight: 10, camZoom: 0, spinGain: 73.25 });
  assert.deepEqual(f.sent.find(m => m.type === 'settings').calibrations, { camHeight: 10, camZoom: 0 });
  f.GameHost.reload(); f.ready({ tableGlow: 100 }); assert.equal(Object.hasOwn(f.S.cal, 'tableGlow'), false);
  const fresh = hostFixture(); fresh.ready(); assert.deepEqual(plain(fresh.S.cal), {});
});

test('zone signatures use the actual acknowledged capture radius, not the ready-time baseline', () => {
  const f = hostFixture(); f.ready(); const state = plain(f.snapshot()); state.capture.radius = .286;
  f.message({ type: 'calibration', requestId: f.GameHost.calibrationRequestId, calibration: state });
  assert.equal(f.ZoneStats.sigNow('touch').split('/')[3], '0.29');
});

test('GPU recovery replays current preferences before the saved mode and preserves requested inspector state', () => {
  const f = hostFixture({ cal: { flytime: 0 } }); f.ready(); f.GameHost.send('match', { sessionKind: 'practice', hint: true });
  f.GameHost.inspector = { requested: true, effective: true }; f.S.hint = false; f.S.audioLevels.master = 0;
  f.sent.length = 0; f.GameHost.recover({ inMatch: true, score: [3, 4], server: -1 });
  assert.equal(f.GameHost.calibrationReady, false); assert.equal(f.GameHost.calibrationRegistry.length, 0); assert.equal(f.frames.length, 2);
  f.ready();
  const settings = f.sent.find(m => m.type === 'settings'), match = f.sent.find(m => m.type === 'match'), inspector = f.sent.find(m => m.type === 'slowmo');
  assert.ok(f.sent.indexOf(settings) < f.sent.indexOf(match)); assert.ok(f.sent.indexOf(match) < f.sent.indexOf(inspector));
  assert.equal(settings.hint, false); assert.equal(settings.audioLevels.master, 0); assert.equal(settings.calibrations.flytime, undefined);
  assert.equal(match.sessionKind, 'practice'); assert.equal(Object.hasOwn(match, 'hint'), false); assert.deepEqual(match.resume.score, [3, 4]);
  assert.equal(inspector.on, true);
});

function matchHudSnapshot(seq = 1) {
  return { schema: 1, matchId: 'match-test', seq, rallyId: 2, visible: true, free: false, staminaEnabled: true,
    phase: 'RALLY', score: [7, 7], target: 11, server: 1, rally: 3, paused: false, matchPoint: 0,
    players: [{ side: 1, energy: 48, capacity: 70, fatigue: 30, limited: true },
      { side: -1, energy: 56, capacity: 80, fatigue: 20, limited: false }],
    contacts: [null, null], whiffs: [null, null], event: null, result: null };
}

test('a snapshot with a malformed cue or advice is refused, a valid or absent one passes', () => {
  const f = hostFixture(); f.ready(); f.GameHost.send('match', { sessionKind: 'ranked' });
  let seq = 2;
  const accept = (over = {}) => f.GameHost.acceptMatchSnapshot(
    { ...matchHudSnapshot(seq), ...over }, f.GameHost.hudRequestId);
  assert.equal(accept({ cue: { level: 'nuclear' } }), false, 'unknown cue levels do not cross the bridge');
  assert.equal(accept({ advice: 42 }), false, 'advice must be a string');
  // Refusals never consume the sequence; each accepted snapshot must advance it.
  assert.equal(accept({ cue: { level: 'streak', streak: 3 }, advice: 'ok' }), true); seq++;
  assert.equal(accept({ cue: null, advice: null }), true); seq++;
  assert.equal(accept({}), true, 'the fields stay optional: older engines keep working');
});

test('match snapshots reject a different frame, stale sequence, old request and malformed resources', () => {
  const f = hostFixture(); f.ready(); f.GameHost.send('match', { sessionKind: 'ranked' });
  const received = []; f.GameHost.on(m => { if (m.type === 'hud') received.push(m); });
  const hud = (snapshot, hudRequestId = f.GameHost.hudRequestId, source) => f.message({ type: 'hud', snapshot, hudRequestId }, source);
  hud(matchHudSnapshot(), undefined, {}); assert.equal(received.length, 0);
  hud(matchHudSnapshot()); assert.equal(received.length, 1);
  hud(matchHudSnapshot()); hud(matchHudSnapshot(0)); hud(matchHudSnapshot(2), f.GameHost.hudRequestId - 1);
  assert.equal(received.length, 1);
  const invalid = matchHudSnapshot(2); invalid.players[0].energy = 90;
  hud(invalid); assert.equal(received.length, 1);
  const fresh = matchHudSnapshot(2); hud(fresh); fresh.players[0].energy = 0;
  assert.equal(f.GameHost.matchSnapshot.players[0].energy, 48, 'cache is detached from incoming data');
  assert.equal(received.length, 2);
  f.GameHost.send('quit'); hud(matchHudSnapshot(3)); assert.equal(received.length, 2);
  f.GameHost.send('match', { sessionKind: 'practice' });
  const next = matchHudSnapshot(); next.matchId = 'next-match'; hud(next);
  assert.equal(f.GameHost.matchSnapshot.matchId, 'next-match');
});

test('the engine is the stroke palette source and invalid catalog entries are discarded', () => {
  const f = hostFixture(); f.message({ type: 'ready', strokeCatalog: [
    { id: 'LOOP', col: '#44aaff' }, { id: 'SERVE_TOP', col: '#44aaff' },
    { id: 'LOOP', col: '#ffffff' }, { id: 'BAD', col: 'url(javascript:bad)' }, { id: '__proto__', col: '#ffffff' }
  ] });
  assert.deepEqual(plain(f.GameHost.strokeCatalog), [{ id: 'LOOP', col: '#44aaff' }, { id: 'SERVE_TOP', col: '#44aaff' }]);
});

test('GPU recovery and an explicit iframe reload carry the full checkpoint, never just score', () => {
  const f = hostFixture(); f.ready(); f.GameHost.send('match', { sessionKind: 'ranked' });
  const checkpoint = { schema: 1, matchId: 'recovered', score: [7, 7], server: -1,
    players: [{ energy: 23, fatigue: 30, regenDelayRemaining: .31, low: true },
      { energy: 49, fatigue: 18, regenDelayRemaining: .09, low: false }], recoveredPointId: 13 };
  f.GameHost.frame.contentWindow.__game = { captureMatchResume: () => checkpoint };
  f.GameHost.send('pause'); f.GameHost.reload(); f.ready();
  assert.deepEqual(f.sent.findLast(m => m.type === 'match').resume, checkpoint);
  assert.equal(f.sent.at(-1).type, 'pause');
  checkpoint.players[0].energy = 0;
  assert.equal(f.GameHost.matchResume.players[0].energy, 23);
  f.GameHost.recover({ inMatch: true, resume: f.GameHost.matchResume, score: [7, 7], server: -1 }); f.ready();
  assert.equal(f.sent.findLast(m => m.type === 'match').resume.players[0].energy, 23);
  assert.equal(f.sent.findLast(m => m.type === 'match').resume.players[0].regenDelayRemaining, .31);
});

test('shell OS listener keeps effective reduced motion active while requested rm stays independent', () => {
  const f = hostFixture({ rm: true }); f.ready(); f.query.matches = false; f.motionListeners[0]({ matches: false });
  assert.equal(f.body.classList.contains('rm'), true); assert.equal(f.S.rm, true);
  assert.equal(f.sent.at(-1).type, 'rm'); assert.equal(f.sent.at(-1).on, true);
  f.S.rm = false; f.query.matches = true; f.motionListeners[0]({ matches: true });
  assert.equal(f.body.classList.contains('rm'), true); assert.equal(f.S.rm, false); assert.equal(f.sent.at(-1).on, false);
});

function embedFixture() {
  const sent = [], listeners = [], networkHandlers = new Map(), glListeners = [], trainStarts = [], pauses = [];
  let updates = 0, resizes = 0, captureCancels = 0;
  const audio = { levels: { master: .8, effects: .9, music: .25, ambient: .2 }, muted: false, init() {}, resume() {},
    setMuted(on) { this.muted = on; }, setQuiet(on) { this.quiet = on; },
    setLevels(raw) { for (const key of Object.keys(this.levels)) if (Number.isFinite(raw[key])) this.levels[key] = clamp(raw[key], 0, 1); this.volume = this.levels.master; return { ...this.levels }; } };
  const ui = { inputMode: 'mouse', tick() {}, trainSync() {}, trainDone() {}, trainHide() {}, syncShotFeedback() {}, syncScore() {} };
  const g = { ui, audio, settings: { targetScore: 11, difficulty: 1, showTrail: true, quality: 'medium' }, sessionKind: 'free',
    time: 0, strokeTime: 0, timeScale: 1, state: 3, server: 1, score: [0, 0], shotId: 1, paused: false,
    hintContact: true, motionQuery: { matches: false }, slowmo: { allowed: true }, career: { active: false }, R: {},
    ball: { hist: [], live: true, lastHitBy: -1, p: drills.V3.new(), v: drills.V3.new(), w: drills.V3.new(), q: drills.Q.new() },
    ai: { pos: drills.V3.new(), reset() {} }, aiPaddle: { pos: drills.V3.new() }, rallyBounces: [1], scene: { mat: { table: { color: [0, 0, 0] } } },
    network: { state: 'LOBBY', isInMatch: false, on(type, fn) { networkHandlers.set(type, fn); }, leaveRoom() {}, disconnect() {} },
    swipe: {}, updateCamera() {}, update() { return ++updates; }, render() {}, resize() { resizes++; }, awardPoint() {},
    startMatch(diff) { this.settings.difficulty = diff; this.training?.quit(); this.slowmo.allowed = true; },
    setAiTrend() {}, trendFromHistory() {},
    setInspectSlowmo(on) { this.inspectSlowmo = on && this.slowmo.allowed; return this.inspectSlowmo; },
    cancelInput() {}, resetPaddle() {}, setState(s) { this.state = s; },
    prepServe() { this.ball.live = false; this.ball.lastHitBy = 0; this.setState(GS.SERVE_READY); },
    startTraining(m) { this.training?.quit(); trainStarts.push(plain(m)); this.training = new drills.SimpleTrainer(this, m); this.training.begin(); },
    setPaused(v) { pauses.push(v); this.paused = v; }, syncAudioQuiet() {} };
  const window = { __TT_EMBED: true, __game: g, parent: { postMessage(m) { sent.push(plain(m)); } }, addEventListener(type, fn) { if (type === 'message') listeners.push(fn); } };
  const document = { readyState: 'complete', visibilityState: 'visible', addEventListener() {}, documentElement: { classList: classes() },
    getElementById: id => id === 'gl' ? { addEventListener(type, fn) { if (type === 'webglcontextlost') glListeners.push(fn); } } : null };
  const context = vm.createContext({ window, document, clamp, ET: drills.ET, setTimeout: () => 1, clearTimeout() {}, PH: drills.PH, GS,
    MATCH_RULES: { version: 4, captureRadius: .2, contactSideTouchPx: 48, contactSideMousePx: 40, contactBackPx: 120, contactForwardPx: 150 },
    STROKES: drills.STROKES, findStroke: drills.findStroke, trainingCatalog: drills.trainingCatalog,
    createMissShotCapture: () => ({ setEnabled() {}, setHalf() {}, getHalf: () => 350, request: () => null, cancel() { captureCancels++; }, fail() {} }),
    V3: drills.V3, TAU: Math.PI * 2 });
  vm.runInContext(calSource + '\napplyGameCalibrations(window.__game, {});\n' + embedSource, context);
  const command = (type, data, source = window.parent) => listeners.forEach(fn => fn({ source, data: { __tt: 1, type, ...data } }));
  const loseContext = () => { let prevented = false; glListeners.forEach(fn => fn({ preventDefault() { prevented = true; } })); return prevented; };
  return { g, ui, audio, sent, command, loseContext, trainStarts, pauses,
    captureCancels: () => captureCancels, query: g.motionQuery, updates: () => updates, resizes: () => resizes, networkHandlers };
}

// Record the production bridge envelope, ordering and evidence. Only table
// callbacks are driven here; academy-browser.cjs drives the whole WebGL game.
function landDrill(g) {
  const t = g.training;
  t.onPress(); if (t.stroke.feed) t.onBounce(1, -1);
  g.ball.live = true; g.ball.lastHitBy = 1; g.shotId++; g.ball.v.z = -4;
  t.onPlayerHit({}, { stroke: drills.STROKES[t.strokeId] });
  if (!t.stroke.feed) t.onBounce(1, 1);
  g.ball.p.z = -.62; t.onBounce(-1, 1);
}
function drillPackets(requestId, strokeId = 'DRIVE') {
  const f = embedFixture(); f.command('train', { ...drill(strokeId), requestId });
  const t = f.g.training, first = f.sent.find(m => m.type === 'train'); landDrill(f.g);
  f.command('trainAction', { action: 'finish', actionId: 1, requestId, sessionId: t.sessionId });
  const packets = f.sent.filter(m => ['train', 'trainingProgress', 'trainDone', 'trainActionAck'].includes(m.type));
  return { first, flight: packets.find(m => m.phase === 'live' && m.cue === 'flight'),
    progress: packets.find(m => m.type === 'trainingProgress'), result: packets.find(m => m.type === 'train' && m.phase === 'result'),
    done: packets.find(m => m.type === 'train' && m.phase === 'done'), end: packets.find(m => m.type === 'trainDone'), ack: packets.at(-1) };
}

test('the common confirmed-contact record publishes one legacy hit and whiffs do not publish hits', () => {
  const f = embedFixture(); f.command('match', { hudRequestId: 8 });
  const snapshot = matchHudSnapshot();
  snapshot.contacts[0] = { matchId: snapshot.matchId, rallyId: 2, eventId: 5, swingId: 3, side: 1,
    stroke: 'BLOCK', kmh: 27.8, rps: 21, quality: .30, sweet: .72, energy: 48, capacity: 70, limited: true, x: .24, y: .62 };
  snapshot.event = { id: 5, type: 'hit', side: 1 };
  f.g.onMatchHud(snapshot); f.g.onMatchHud(snapshot);
  const hits = f.sent.filter(m => m.type === 'hit');
  assert.equal(hits.length, 1); assert.equal(hits[0].sweet, .72); assert.equal(hits[0].stroke, 'BLOCK');
  assert.equal(hits[0].kmh, 28); assert.equal(hits[0].x, .24);
  assert.equal(f.sent.findLast(m => m.type === 'hud').hudRequestId, 8);
  snapshot.seq++; snapshot.event = { id: 6, type: 'whiff', side: -1 }; f.g.onMatchHud(snapshot);
  assert.equal(f.sent.filter(m => m.type === 'hit').length, 1);
  snapshot.contacts[1] = { ...snapshot.contacts[0], eventId: 7, side: -1, stroke: 'LOOP', sweet: 0 };
  snapshot.event = { id: 7, type: 'hit', side: -1 }; f.g.onMatchHud(snapshot);
  assert.equal(f.sent.filter(m => m.type === 'hit').length, 2);
  assert.equal(f.sent.findLast(m => m.type === 'hit').by, -1);
});

test('embed recovery passes the checkpoint atomically without another prepServe or score rewrite', () => {
  const f = embedFixture(), calls = [], resume = { schema: 1, matchId: 'same-match', score: [7, 7], server: -1 };
  f.g.startMatch = (diff, state) => { calls.push({ diff, state }); f.g.score = [8, 7]; return true; };
  f.g.prepServe = () => { throw Error('duplicate preparation after atomic restore'); };
  f.command('match', { diff: 2, resume });
  assert.deepEqual(plain(calls), [{ diff: 2, state: resume }]);
  assert.deepEqual(f.g.score, [8, 7], 'bridge cannot overwrite restored Game data');
  f.g.startMatch = () => false; f.command('match', { diff: 2, resume: { corrupt: true } });
  assert.equal(f.g.paused, true); assert.equal(f.sent.findLast(m => m.type === 'error').code, 'invalid_match_resume');
});

test('embed ready publishes the registry and cal/settings/slowmo/status do not wake a sleeping arena', () => {
  const f = embedFixture(); assert.equal(f.sent.find(m => m.type === 'ready').calibrationRegistry.length, 17);
  f.command('sleep'); f.command('cal', { k: 'flytime', v: 0, requestId: 1 });
  f.command('settings', { sound: true, audioLevels: { master: 0 }, quality: 'mid', requestId: 2 });
  f.command('settings', { audioLevels: { effects: 0 }, quality: 'mid' });
  f.command('settings', { quality: '__proto__' }); f.command('quality', { q: '__proto__' });
  assert.equal(f.resizes(), 1); assert.equal(f.g.settings.quality, 'medium');
  f.command('slowmo', { on: true }); f.command('net', { cmd: 'status' }); f.g.update(.016);
  assert.equal(f.updates(), 0); assert.equal(f.sent.some(m => m.type === 'awake'), false);
  assert.equal(f.g._cal.flytime, 0); assert.equal(f.audio.levels.master, 0); assert.equal(f.audio.muted, false);
  f.command('wake'); f.g.update(.016); assert.equal(f.updates(), 1); assert.equal(f.sent.filter(m => m.type === 'awake').length, 1);
});

test('embed ranked policy preserves requests, ignores obsolete match hint and acknowledges rejected inspector', () => {
  const f = embedFixture();
  f.command('settings', { calibrations: { flytime: 0, captureK: 100 }, hint: false, audioLevels: { master: 0 }, requestId: 1 });
  f.command('match', { sessionKind: 'ranked', hint: true, diff: 1 }); f.command('slowmo', { on: true });
  const ack = f.sent.findLast(m => m.type === 'slowmo');
  assert.equal(f.g._cal.flytime, 0); assert.equal(f.g._cal.captureK, 1); assert.equal(f.g._calEffective.flytime, .5); assert.equal(f.g._calEffective.captureK, .5);
  assert.equal(f.g.hintRequested, false); assert.equal(f.g.hintContact, false); assert.equal(f.g.settings.hint, false); assert.equal(f.audio.levels.master, 0);
  assert.equal(ack.requested, true); assert.equal(ack.allowed, false); assert.equal(ack.on, false);
  for (let i = 0; i < 4; i++) f.g.awardPoint(-1);
  assert.equal(f.g.hintContact, false); assert.equal(f.sent.some(m => m.type === 'autoHint' && m.on), false);
});

test('practice keeps requested calibration, competitive play locks it and returning to a drill restores it', () => {
  const f = embedFixture(); f.command('cal', { values: { flytime: 0, captureK: 100 } });
  const check = (kind, capture) => { const state = f.sent.findLast(m => m.type === 'calibration').calibration;
    assert.equal(state.sessionKind, kind); assert.equal(state.pace, 1); assert.equal(f.g._capCalK, capture);
    assert.equal(f.g._cal.flytime, 0); assert.equal(f.g._cal.captureK, 1); };
  f.command('train', { ...drill(), sessionKind: 'check', requestId: 3 }); check('practice', 1.3);
  f.command('match', { sessionKind: 'ranked' }); check('ranked', 1);
  f.command('train', { ...drill('SERVE_NO_SPIN'), requestId: 4 }); check('practice', 1.3);
});

test('embed stores requested motionOff and propagates OS OR user motion to Game and UI', () => {
  const f = embedFixture(); f.query.matches = true; f.command('rm', { on: false });
  assert.equal(f.g.motionOff, false); assert.equal(f.g.reducedMotion, true); assert.equal(f.ui.reducedMotion, true);
  f.query.matches = false; f.command('rm', { on: true });
  assert.equal(f.g.motionOff, true); assert.equal(f.g.reducedMotion, true); assert.equal(f.ui.reducedMotion, true);
});

test('engine attempt signatures use the same actual capture radius as host comparisons', () => {
  const f = embedFixture(); f.command('cal', { k: 'captureK', v: 100 });
  f.g.onPressZone({ pointerType: 'touch', accepted: true, pointerX: 1, pointerY: 1, x: 1, y: 1, pressX: .1, pressY: .1, vw: 390, vh: 844 }, { t: .1 }, false);
  f.g.awardPoint(-1);
  assert.equal(f.sent.findLast(m => m.type === 'attempt').sig, '48/120/150/0.26');
});

function audioFixture(raw) {
  const sources = [], gains = [];
  const param = () => ({ value: 0, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = () => ({ connect() {}, disconnect() { this.disconnected = true; } });
  const source = () => { const s = { ...node(), frequency: param(), starts: [], stops: [], start(t) { this.starts.push(t); }, stop(t) { this.stops.push(t); } }; sources.push(s); return s; };
  class AudioContext {
    constructor() { this.currentTime = 1; this.sampleRate = 16; this.state = 'running'; this.destination = node(); }
    createGain() { const gain = { ...node(), gain: param() }; gains.push(gain); return gain; }
    createDynamicsCompressor() { return { ...node(), threshold: param(), ratio: param() }; }
    createBuffer() { return { getChannelData: () => new Float32Array(8) }; }
    createOscillator() { return source(); }
    createBufferSource() { return source(); }
    createBiquadFilter() { return { ...node(), frequency: param(), Q: param() }; }
  }
  const context = vm.createContext({ window: { AudioContext }, localStorage: storage({ v: 8, ...raw }), structuredClone, setTimeout: () => 1, clearTimeout() {} });
  vm.runInContext(stateSource + '\n' + audioSource + '\n;globalThis.api = { S, Sfx };', context);
  return { ...context.api, sources, gains };
}

test('shell mute cancels already queued effects immediately and unmute cannot revive them', () => {
  const f = audioFixture(); f.Sfx.win(); assert.equal(f.sources.length, 10);
  f.S.sfx = false; f.Sfx.sync(); assert.equal(f.gains[0].gain.value, 0);
  assert.ok(f.sources.every(source => source.stops.length === 2 && source.stops.at(-1) === undefined && source.disconnected && source.onended === null));
  f.Sfx.tap(); assert.equal(f.sources.length, 10);
  f.S.sfx = true; f.Sfx.sync(); assert.equal(f.sources.length, 10); assert.equal(f.gains[0].gain.value, .55 * .8 * .9);
  f.Sfx.tap(); assert.equal(f.sources.length, 11);
});

test('master/effects zero before or after unlock stays zero and prevents shell sound playback', () => {
  const f = audioFixture({ audioLevels: { master: 0, effects: .9, music: .25, ambient: .2 } });
  f.Sfx.unlock(); f.Sfx.tap(); assert.equal(f.gains[0].gain.value, 0); assert.equal(f.sources.length, 0);
  f.S.sfx = false; f.Sfx.sync(); f.S.sfx = true; f.Sfx.sync(); assert.equal(f.gains[0].gain.value, 0);
  f.S.audioLevels.master = .8; f.Sfx.win(); assert.equal(f.sources.length, 10);
  f.S.audioLevels.effects = 0; f.Sfx.sync(); assert.equal(f.gains[0].gain.value, 0); assert.ok(f.sources.every(source => source.stops.length === 2));
});

class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.dataset = {}; this.style = {}; this.attrs = {}; this.className = ''; this.events = {}; this.textContent = ''; }
  set value(value) { this._value = String(value); } get value() { return this._value || ''; }
  setAttribute(key, value) { this.attrs[key] = String(value); if (key.startsWith('data-')) this.dataset[key.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(value); }
  appendChild(child) { child.parentNode = this; this.children.push(child); return child; }
  append(...children) { children.forEach(child => this.appendChild(child)); }
  replaceChildren() { this.children.forEach(child => { child.parentNode = null; }); this.children = []; }
  matches(selector) {
    if (selector.startsWith('.')) return this.className.split(' ').includes(selector.slice(1));
    if (selector.startsWith('#')) return this.attrs.id === selector.slice(1);
    const match = selector.match(/^(\w+)?\[([^=\]]+)(?:=["']?([^"'\]]+)["']?)?\]$/);
    if (!match) return selector === this.tag;
    if (match[1] && match[1] !== this.tag) return false;
    const key = match[2].startsWith('data-') ? match[2].slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase()) : match[2];
    const attrs = match[2].startsWith('data-') ? this.dataset : this.attrs;
    return Object.hasOwn(attrs, key) && (match[3] === undefined || attrs[key] === match[3]);
  }
  querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  closest(selector) { for (let el = this; el; el = el.parentNode) if (el.matches(selector)) return el; return null; }
  addEventListener(type, fn) { (this.events[type] ||= []).push(fn); }
  dispatch(type, target) { (this.events[type] || []).forEach(fn => fn({ target })); }
  get isConnected() { return !!this.parentNode; }
  set innerHTML(html) {
    if (!html.startsWith('<div class="cal-t">')) throw new Error('Unexpected test markup');
    const title = new Element('div'); title.className = 'cal-t'; title.appendChild(new Element('b'));
    for (const key of ['data-cal-description', 'data-cal-effective']) { const note = new Element('small'); note.setAttribute(key, ''); title.appendChild(note); }
    const control = new Element('div'); control.className = 'cal-c'; control.appendChild(new Element('input'));
    const value = new Element('span'); value.className = 'cal-v num'; control.appendChild(value); this.append(title, control);
  }
}
function settingsFixture(raw = {}) {
  const root = new Element('div'), view = root.appendChild(new Element('div')), messages = [], audioEvents = [], subs = new Set(), segments = new Map();
  const add = (tag, attribute, value = '') => { const el = new Element(tag); el.setAttribute(attribute, value); return view.appendChild(el); };
  const audioList = add('div', 'data-audio-list'); audioList.className = 'cal-list'; audioList.textContent = 'audio must remain';
  for (const key of ['master', 'effects', 'music', 'ambient']) { add('input', 'data-audio', key); add('span', 'data-audiov', key); }
  for (const key of ['data-cal-list', 'data-cal-summary', 'data-motion-state', 'data-hint-state', 'data-audio-state', 'data-miss-stat', 'data-miss-storage', 'data-miss-error']) add('div', key);
  const reset = add('button', 'data-a', 'calReset'); add('select', 'data-miss-size'); add('button', 'data-a', 'missClear');
  for (const id of ['qseg', 'dseg', 'langseg']) add('div', 'id', id);
  const grid = add('div', 'data-grid'); grid.className = 'miss-grid';
  const query = { matches: false }, document = { addEventListener() {}, createElement: tag => new Element(tag), getElementById: id => view.querySelector('#' + id) };
  let api, cleanup, opens = 0, localizations = 0;
  const host = { frame: {}, ready: false, calibrationReady: false, calibrationRegistry: [], calibration: null, calibrationRequestId: 0, calibrationAckId: 0, debug: false,
    on(fn) { subs.add(fn); return () => subs.delete(fn); }, ensure() {},
    send(type, data) { if (type === 'cal') this.calibrationRequestId++; messages.push({ type, ...plain(data) }); },
    syncSettings() { audioEvents.push('host'); messages.push({ type: 'settings', audioLevels: plain(api.S.audioLevels) }); },
    setDebug(on) { return this.debug = on; } };
  const context = vm.createContext({ document, window: { matchMedia: () => query, addEventListener() {} }, localStorage: storage({ v: 8, ...raw }),
    structuredClone, setTimeout: () => 1, clearTimeout() {}, clamp, I18n: { lang: 'ru', LANGS: [], setLang() {} },
    GameHost: host, DEVMODE: false, Art: { icon: () => '' }, DIFFS: [{ id: 1, tk: 'diff.medium' }], diffOf: () => ({ sk: 'diff.hint' }),
    t: key => key, $: (selector, w) => w.querySelector(selector), UI: { sheetHeading:key => key, seg(el, callback) { if (el) segments.set(el.attrs.id, callback); } },
    Sfx: { soft() {}, sync() { audioEvents.push('sync'); } }, haptic() {}, toast() {},
    MissShots: { all: () => [], storage: 'local', captureError: null },
    Router: { refreshLocale() { localizations++; return true; } },
    Sheet: { open(html, { onOpen }) {
      if (cleanup) cleanup(); opens++;
      const list = view.querySelector('[data-cal-list]'); list.replaceChildren(); delete list.dataset.keys;
      cleanup = onOpen(view);
    } } });
  vm.runInContext(stateSource + '\n' + calSource + '\n' + settingsSource + '\n;globalThis.api = { S, openSettings, refreshSettingsCalibration, applyGameCalibrations, calibrationState, CALIBRATION_REGISTRY };', context);
  api = context.api;
  const g = { settings: {}, sessionKind: 'free', slowmo: { allowed: true } };
  host.calibrationRegistry = api.CALIBRATION_REGISTRY; host.calibration = api.applyGameCalibrations(g, api.S.cal);
  return { ...api, g, host, view, reset, query, messages, audioEvents, subs, audioList, segments,
    close: () => cleanup && cleanup(), opens: () => opens, localizations: () => localizations,
    useActualI18n() { vm.runInContext(i18nSource + '\nI18n.add("ru", {}); I18n.add("en", {});', context); } };
}

test('settings never presents calibrations as applied before ready/ack and rebuilds after recovery', () => {
  const f = settingsFixture(); f.refreshSettingsCalibration(f.view);
  assert.equal(f.view.querySelectorAll('input[data-cal]').length, 0); assert.equal(f.reset.disabled, true);
  f.host.ready = true; f.refreshSettingsCalibration(f.view); assert.equal(f.view.querySelectorAll('input[data-cal]').length, 0);
  f.host.calibrationReady = true; f.refreshSettingsCalibration(f.view);
  assert.equal(f.view.querySelectorAll('input[data-cal]').length, 9); assert.equal(f.reset.disabled, false);
  const speed = f.view.querySelector('[data-calrow="camZoom"]');
  assert.equal(speed.querySelector('input').step, 'any'); assert.equal(+speed.querySelector('input').value, 50);
  assert.equal(speed.querySelector('.cal-v').textContent, '1.00x'); assert.equal(f.audioList.textContent, 'audio must remain');
  f.host.ready = false; f.host.calibrationReady = false; f.refreshSettingsCalibration(f.view);
  f.host.ready = true; f.host.calibrationReady = true; f.refreshSettingsCalibration(f.view);
  assert.equal(f.view.querySelectorAll('input[data-cal]').length, 9);
});

test('settings hides physics and simulation pace while retaining player preferences', () => {
  const f = settingsFixture({ cal: { flytime: 0, captureK: 100 } }); f.g.sessionKind = 'ranked';
  f.host.ready = f.host.calibrationReady = true; f.host.calibration = f.applyGameCalibrations(f.g, f.S.cal); f.refreshSettingsCalibration(f.view);
  for (const key of ['flytime', 'captureK', 'spinGain', 'padSpeed', 'slowmoDepth']) assert.equal(f.view.querySelector(`[data-calrow="${key}"]`), null);
  for (const key of ['camZoom', 'camHeight', 'trailLen', 'hintRadius']) assert.ok(f.view.querySelector(`[data-calrow="${key}"]`));
  assert.equal(f.S.cal.flytime, 0); assert.equal(f.S.cal.captureK, 100);
});

test('check-stage hint restrictions describe training hints, not the inspector', () => {
  const f = settingsFixture(); f.g.training = { stage: 'check' };
  f.host.ready = f.host.calibrationReady = true; f.host.calibration = f.applyGameCalibrations(f.g, {}); f.refreshSettingsCalibration(f.view);
  const row = f.view.querySelector('[data-calrow="hintRadius"]'), note = row.querySelector('[data-cal-effective]').textContent;
  assert.equal(row.querySelector('input').disabled, true); assert.match(note, /Учебные подсказки/); assert.doesNotMatch(note, /Инспектор/);
});

test('settings reset sends all registry defaults in one packet and never resets sound, inventory or mastery', () => {
  const f = settingsFixture({ cal: { flytime: 0, captureK: 100 }, audioLevels: { master: 0, effects: .2, music: 0, ambient: .1 },
    owned: ['r-earned'], coins: 721, tutorialRewarded: true,
    training: { version: 1, lessons: { TOPSPIN: { mastered: true, practiced: true, attempts: 7, correct: 6 } }, lastLesson: 'TOPSPIN' } });
  f.host.ready = f.host.calibrationReady = true; const before = plain(f.S); delete before.cal;
  f.openSettings(); f.view.dispatch('click', f.reset);
  const after = plain(f.S); delete after.cal; assert.deepEqual(after, before);
  assert.equal(f.messages.length, 1); assert.equal(f.messages[0].type, 'cal'); assert.equal(Object.keys(f.messages[0].values).length, 17);
  for (const entry of f.CALIBRATION_REGISTRY) assert.equal(f.messages[0].values[entry.key], entry.default);
  assert.match(f.view.querySelector('[data-calrow="camZoom"]').querySelector('[data-cal-effective]').textContent, /Ждём подтверждения/);
});

test('volume slider saves explicit zero, updates the old stored alias and synchronizes mute before host traffic', () => {
  const f = settingsFixture({ volume: .2 }); f.host.ready = f.host.calibrationReady = true; f.openSettings();
  const input = f.view.querySelector('input[data-audio="master"]'); input.value = '0'; f.view.dispatch('input', input);
  assert.equal(f.S.audioLevels.master, 0); assert.equal(f.S.volume, 0); assert.deepEqual(f.audioEvents.slice(-2), ['sync', 'host']);
  assert.equal(f.messages.at(-1).audioLevels.master, 0); assert.match(f.view.querySelector('[data-audio-state]').textContent, /0%/);
});

test('closing a settings sheet synchronously releases its host subscription without waiting for engine messages', () => {
  const f = settingsFixture(); f.openSettings(); assert.equal(f.subs.size, 1);
  f.close(); assert.equal(f.subs.size, 0);
});

test('current locale callback replaces the settings sheet without resuming or restarting a paused live session', () => {
  const f = settingsFixture({ cal: { flytime: 0 }, coins: 721 }); f.useActualI18n();
  f.host.ready = f.host.calibrationReady = f.host.paused = true; f.openSettings();
  const before = plain(f.S); delete before.lang; f.segments.get('langseg')('en');
  const after = plain(f.S); delete after.lang;
  assert.equal(f.S.lang, 'en'); assert.equal(f.host.paused, true); assert.equal(f.opens(), 2); assert.equal(f.localizations(), 1);
  assert.equal(f.subs.size, 1); assert.deepEqual(f.messages.map(m => m.type), ['locale']); assert.deepEqual(after, before);
});

test('reopening settings retains a saved but unacknowledged slider position and reports it as pending', () => {
  const f = settingsFixture(); f.host.ready = f.host.calibrationReady = true; f.openSettings();
  const input = f.view.querySelector('[data-calrow="camZoom"]').querySelector('input'); input.value = '0'; f.view.dispatch('input', input);
  f.openSettings(); const row = f.view.querySelector('[data-calrow="camZoom"]');
  assert.equal(row.querySelector('input').value, '0'); assert.match(row.querySelector('[data-cal-effective]').textContent, /Ждём подтверждения/);
  f.host.calibration = f.applyGameCalibrations(f.g, f.S.cal); f.host.calibrationAckId = f.host.calibrationRequestId;
  f.refreshSettingsCalibration(f.view, { requestId: f.host.calibrationRequestId });
  assert.equal(row.querySelector('.cal-v').textContent, '0.60x'); assert.equal(row.querySelector('[data-cal-effective]').hidden, true);
});

test('camera gesture preferences update the host and are sent on the next session', () => {
  const f = hostFixture(); f.ready();
  f.message({type: 'settings', requestId: f.GameHost.calibrationRequestId, calibration: plain(f.snapshot())});
  const state = plain(f.applyGameCalibrations({settings: {}, sessionKind: 'free', slowmo: {allowed: true}}, {camHeight: 75, camZoom: 80}));
  f.message({type: 'cameraCalibration', values: {camHeight: 75, camZoom: 80, captureK: 100}, calibration: state});
  assert.equal(f.S.cal.camHeight, 75); assert.equal(f.S.cal.camZoom, 80); assert.equal(f.S.cal.captureK, undefined);
  assert.equal(f.GameHost.calibration.raw.camZoom, 80);
  f.GameHost.syncSettings();
  const packet = f.sent.findLast(m => m.type === 'settings');
  assert.equal(packet.calibrations.camHeight, 75); assert.equal(packet.calibrations.camZoom, 80);
});

test('training owns request/action IDs and only one exact acknowledgement changes a paused session', () => {
  const f = hostFixture(); f.ready(); const h = f.GameHost, requestId = h.send('train', { ...drill(), requestId: 999 });
  const { first } = drillPackets(requestId), { sessionId } = first;
  assert.equal(requestId, 1); assert.equal(h.trainingIntent.sessionId, null);
  f.message(first, {}); for (const bad of [{ __tt: 0 }, { requestId: 0 }, { sessionId: null }, { strokeId: 'BLOCK' }]) f.message({ ...first, ...bad });
  assert.equal(h.trainSessionId, null); assert.equal(h.send('trainAction', { action:'resume' }), false);
  f.message(first); assert.equal(h.trainSessionId, sessionId); const received = [];
  assert.equal(h.send('pause', { requestId:requestId - 1, sessionId }), false); assert.equal(h.paused, false);
  h.on(m => { if (m.type === 'trainError') assert.fail('late start error reached the active drill'); });
  f.message({ type:'trainError', requestId }); f.message({ type:'trainError', requestId:requestId - 1 });
  h.on(m => { if (m.type === 'trainActionAck') received.push(m); }); h.send('pause');
  const actionId = h.send('trainAction', { action:'resume', actionId:999 });
  assert.equal(actionId, 1); assert.deepEqual(f.sent.at(-1), { __tt:1, type:'trainAction', action:'resume', requestId, sessionId, actionId });
  const ack = { type:'trainActionAck', actionId, requestId, sessionId, accepted:true };
  const count = f.sent.length;
  for (const action of ['resume', 'finish', 'retry', 'start', 'pacing']) assert.equal(h.send('trainAction', { action }), false);
  assert.equal(h.send('resume'), false); assert.equal(h.send('skipStep'), false); assert.equal(f.sent.length, count);
  f.message(ack, {}); for (const bad of [{ __tt:0 }, { actionId:0 }, { requestId:2 }, { sessionId:'retired' }, { accepted:1 }]) f.message({ ...ack, ...bad });
  assert.equal(received.length, 0); assert.equal(h.paused, true);
  f.message({ ...ack, accepted:false }); f.message(ack); assert.equal(received.length, 1); assert.equal(h.paused, true);
  for (const bad of [{ requestId:0 }, { sessionId:'retired' }]) assert.equal(h.send('trainAction', { action:'resume', ...bad }), false);
  assert.equal(h.send('trainAction', { action:'resume' }), 2); f.message(ack); assert.equal(h.paused, true);
  f.message({ ...ack, actionId:2 }); f.message({ ...ack, actionId:2 });
  assert.equal(received.length, 2); assert.equal(h.paused, false); assert.equal(f.sent.some(m => m.type === 'resume'), false);
});

test('retired requests, foreign events and replayed successes cannot update the current drill or its save', () => {
  const f = hostFixture({ coins:713, gems:9, training:masteredTraining }); f.ready(); const h = f.GameHost, received = [];
  h.on(m => { if (['train', 'trainingProgress', 'trainDone', 'trainActionAck'].includes(m.type)) received.push(m); });
  const old = drillPackets(h.send('train', drill())); f.message(old.first); h.send('trainAction', { action:'retry' });
  const run = drillPackets(h.send('train', drill())); assert.equal(run.first.requestId, old.first.requestId + 1);
  assert.equal(h.trainSnapshot, null); assert.equal(h._pendingTrainAction, null);
  const before = plain(f.S), count = received.length;
  Object.values(old).forEach(m => f.message(m)); Object.values(run).forEach(m => f.message(m, {}));
  f.message({ ...run.first, mode:'course' }); assert.equal(received.length, count); assert.deepEqual(plain(f.S), before);
  f.message(run.first); f.message({ ...run.flight, sessionId:old.first.sessionId }); f.message(run.progress);
  assert.deepEqual(plain(h.trainSnapshot), run.first); assert.deepEqual(plain(f.S), before);
  f.message(run.flight); const c = received.length;
  for (const bad of [{ __tt:0 }, { requestId:0 }, { sessionId:'old' }, { mode:'course' }, { strokeId:'LOOP' }, { attemptNo:2 }]) f.message({ ...run.progress, ...bad });
  assert.equal(received.length, c); assert.deepEqual(plain(f.S), before);
  f.message(run.progress); f.message(run.progress); f.message(run.result); f.message(run.flight); f.message(run.progress);
  assert.equal(h.trainSnapshot.phase, 'result'); assert.equal(received.filter(m => m.type === 'trainingProgress').length, 1);
  assert.equal(f.S.training.lessons.DRIVE.correct, 1); const writes = f.localStorage.writes.length;
  const actionId = h.send('trainAction', { action:'finish' }); f.message(run.done); f.message(run.end); f.message({ ...run.ack, actionId });
  const finished = received.length; Object.values(run).forEach(m => f.message(m));
  assert.equal(received.length, finished); assert.equal(f.localStorage.writes.length, writes);
  h.send('quit'); f.message(run.end); f.message(run.progress); assert.equal(h.trainingIntent, null);
  assert.equal(f.S.coins, before.coins); assert.equal(f.S.gems, before.gems); assert.equal(f.S.tutorialRewarded, before.tutorialRewarded);
});

test('rally and serve save one measured landing, preserve historical records and never grant course rewards', () => {
  for (const strokeId of ['DRIVE', 'SERVE_NO_SPIN']) for (const training of [undefined, masteredTraining]) {
    const f = hostFixture({ v: 10, coins: 713, gems: 9, xp: 251, level: 4, rating: 1420, passXp: 60,
      ...(training ? { training } : {}) }); f.ready();
    const before = plain(f.S), writes = f.localStorage.writes.length,
      mainWrites = f.localStorage.writes.filter(w => w.key === 'ttu-v2').length, received = [];
    f.GameHost.on(m => { if (m.type === 'trainDone') received.push(plain(m)); });
    const run = drillPackets(f.GameHost.send('train', drill(strokeId)), strokeId), ev = run.progress;
    f.message(run.first); f.message(ev); f.message(run.flight);
    for (const bad of [{ code:'stroke' }, { strokeId:'BLOCK' }, { shotId:0 }, { shotId:ev.feedback.shotId + 1 }, { speed:NaN },
      { spin:-1 }, { landing:{ x:0, z:.1 } }, { landing:{ x:Infinity, z:-.3 } }, { bounces:[1] }, { bounces:ev.feedback.bounces.map(String) }]) {
      f.message({ ...ev, feedback:{ ...ev.feedback, ...bad } });
    }
    f.message({ ...ev, attempts:2 }); f.message({ ...ev, correct:0 });
    assert.deepEqual(plain(f.S), before); assert.equal(f.localStorage.writes.length, writes);
    f.message({ ...ev, profile:masteredTraining }); f.message(run.result);
    f.GameHost.send('trainAction', { action:'finish' }); f.message(run.done);
    f.message({ ...run.end, mastered:44, coverage:100, profile:masteredTraining, courseComplete:true, rewarded:true }); f.message(run.end);
    assert.equal(received.length, 1); assert.equal(received[0].correct, 1); assert.equal(received[0].attempts, 1);
    for (const key of ['mastered', 'coverage', 'profile', 'courseComplete', 'rewarded']) assert.equal(Object.hasOwn(received[0], key), false);
    const updated = plain(f.S); const actual = updated.training; updated.training = before.training; assert.deepEqual(updated, before);
    assert.deepEqual(actual, { ...before.training, lastLesson:strokeId, lessons:{ ...before.training.lessons, [strokeId]:{ practiced:true, mastered:false, attempts:1, correct:1 } } });
    assert.deepEqual(JSON.parse(f.localStorage.entries.get('ttu-v2')).training, actual);
    /* Ротация .prev — вторая запись, но в другой ключ: сейв основного обязан быть ровно один. */
    assert.equal(f.localStorage.writes.filter(w => w.key === 'ttu-v2').length, mainWrites + 1);
  }
});

test('unsupported preview never opens, pauses or queues commands, even before the frame reports capabilities', () => {
  const f = hostFixture(), h = f.GameHost, previews = []; h.on(m => { if (m.type === 'preview') previews.push(m); });
  const blocked = () => {
    const before = [h.paused, h.q.length, f.sent.length];
    for (const source of ['example', 'attempt']) {
      assert.equal(h.canOpenPreview({ source }), false); assert.equal(h.openPreview({ source }), false);
      assert.equal(h.send('previewOpen', { source }), false);
    }
    assert.equal(h.send('previewCommand', { requestId:1, command:'seek' }), false); assert.equal(h.send('previewClose', { requestId:1 }), false);
    h.closePreview(); f.message({ type:'preview', requestId:1, active:true, paused:!h.paused }); assert.equal(previews.length, 0);
    assert.deepEqual([h.paused, h.q.length, f.sent.length], before); assert.equal(h.preview, null);
  };
  blocked(); f.ready(); blocked(); const run = drillPackets(h.send('train', drill())); f.message(run.first); blocked();
  h.send('pause'); f.message({ type:'paused', requestId:run.first.requestId, sessionId:'old', v:false }); blocked();
  assert.equal(h.paused, true); f.message(run.flight); f.message(run.progress); f.message(run.result); blocked();
  h.send('trainAction', { action:'finish' }); f.message(run.done); f.message(run.end); blocked();
  f.message({ type:'preview', active:false, paused:false }); assert.equal(h.paused, true);
});

test('paired engine and host count input and legal landings across retries without recounting old balls', () => {
  const f = hostFixture({ training:masteredTraining }), e = embedFixture(), h = f.GameHost; f.ready();
  let cursor = e.sent.length;
  const deliver = () => { while (cursor < e.sent.length) f.message(e.sent[cursor++]); };
  const command = (type, data) => { assert.notEqual(h.send(type, data), false); e.command(type, f.sent.at(-1)); deliver(); };
  command('train', drill()); const t = e.g.training;
  t.onPress(); t.onFault(-1, 'miss'); deliver(); assert.equal(h.trainSnapshot.attempts, 1); assert.deepEqual(plain(f.S.training), masteredTraining);
  command('trainAction', { action:'retry' }); assert.equal(h.trainSnapshot.attemptNo, 2); landDrill(e.g); deliver();
  const first = e.sent.find(m => m.type === 'trainingProgress'); assert.equal(h.trainSnapshot.phase, 'result');
  assert.deepEqual(plain(f.S.training.lessons.DRIVE), { practiced:true, mastered:false, attempts:2, correct:1 });
  command('trainAction', { action:'retry' }); f.message(first); f.message({ ...first, type:'train' });
  assert.equal(h.trainSnapshot.phase, 'live'); assert.equal(h.trainSnapshot.attemptNo, 3); assert.equal(f.S.training.lessons.DRIVE.correct, 1);
  landDrill(e.g); deliver(); command('trainAction', { action:'finish' });
  assert.equal(h.trainSnapshot.phase, 'done'); assert.equal(h.trainSnapshot.attempts, 3); assert.equal(h.trainSnapshot.correct, 2);
  assert.deepEqual(plain(f.S.training.lessons.DRIVE), { practiced:true, mastered:false, attempts:3, correct:2 });
  assert.deepEqual(JSON.parse(f.localStorage.entries.get('ttu-v2')).training, plain(f.S.training));
});

test('GPU recovery preserves only persisted evidence, restarts live drills paused and never reopens completed ones', () => {
  for (const phase of ['flight', 'result', 'done']) {
    const f = hostFixture({ training:masteredTraining }); f.ready(); const h = f.GameHost, received = []; h.on(m => received.push(m));
    const run = drillPackets(h.send('train', drill('SERVE_NO_SPIN')), 'SERVE_NO_SPIN'); f.message(run.first); f.message(run.flight);
    if (phase !== 'flight') { f.message(run.progress); f.message(run.result); }
    if (phase === 'done') { h.send('trainAction', { action:'finish' }); f.message(run.done); f.message(run.end); f.message(run.ack); }
    else { h.send('pause'); assert.ok(h.send('trainAction', { action:phase === 'result' ? 'retry' : 'resume' })); }
    const before = plain(f.S.training), oldFrame = h.frame.contentWindow; f.S.hint = false; f.S.audioLevels.master = 0;
    f.sent.length = 0; f.message({ type:'glLost', inMatch:false, training:phase, ...drill('SERVE_NO_SPIN') });
    assert.equal(f.frames.length, 2); assert.equal(h.ready, false); assert.equal(h.trainSnapshot, null); assert.equal(h._pendingTrainAction, null);
    assert.equal(h.preview, null); Object.values(run).forEach(m => f.message(m, oldFrame)); f.ready();
    const notice = received.findLast(m => m.type === 'ready').recovery, settings = f.sent.find(m => m.type === 'settings');
    assert.equal(settings.hint, false); assert.equal(settings.audioLevels.master, 0); assert.deepEqual(plain(f.S.training), before);
    const train = f.sent.find(m => m.type === 'train');
    if (phase === 'done') { assert.equal(train, undefined); assert.equal(notice, undefined); assert.equal(h.mode.type, 'attract'); continue; }
    const requestId = run.first.requestId + 1;
    assert.deepEqual(train, { __tt:1, type:'train', ...drill('SERVE_NO_SPIN'), sessionKind:'practice', requestId });
    assert.ok(f.sent.indexOf(settings) < f.sent.indexOf(train)); assert.ok(f.sent.indexOf(train) < f.sent.findIndex(m => m.type === 'pause'));
    assert.deepEqual(plain(notice), { type:'train', requestId }); assert.equal(h.paused, true); assert.equal(h.trainingIntent.sessionId, null);
    const next = drillPackets(requestId, 'SERVE_NO_SPIN'); f.message(next.first, oldFrame); assert.equal(h.trainSnapshot, null);
    f.message(next.first); f.message(run.ack); f.message(run.progress); assert.equal(h.paused, true); assert.deepEqual(plain(f.S.training), before);
    assert.equal(h.trainSnapshot.attemptNo, 1); assert.equal(h.trainSnapshot.attempts, 0); assert.equal(h.trainSnapshot.feedback, null);
    assert.ok(h.send('trainAction', { action:'resume' }) > run.ack.actionId);
  }
});

test('queued training replacement discards retired actions and a superseded GPU recovery notice before ready', () => {
  const f = hostFixture(); const oldId = f.GameHost.send('train', drill());
  assert.equal(f.GameHost.send('trainAction', { action:'resume', sessionId:'old' }), false); assert.equal(f.GameHost.send('skipStep'), false);
  assert.equal(f.GameHost.send('previewOpen', { source: 'example', trainRequestId: oldId, sessionId: 'old' }), false);
  assert.equal(f.GameHost.preview, null);
  const requestId = f.GameHost.send('train', drill('LOOP')); f.ready();
  assert.deepEqual(f.sent.filter(m => m.type === 'train').map(m => m.requestId), [requestId]);
  assert.equal(f.sent.some(m => ['trainAction', 'skipStep', 'previewOpen'].includes(m.type)), false);
  assert.equal(f.GameHost._pendingTrainAction, null);
  f.message(drillPackets(requestId, 'LOOP').first);
  const readyMessages = []; f.GameHost.on(m => { if (m.type === 'ready') readyMessages.push(plain(m)); });
  f.GameHost.recover({ inMatch: false });
  const recoveredId = f.GameHost.trainRequestId; assert.equal(f.GameHost._trainRecoveryNotice.requestId, recoveredId);
  const newestId = f.GameHost.send('train', drill('SERVE_NO_SPIN')); f.ready();
  assert.equal(newestId, recoveredId + 1); assert.equal(readyMessages.at(-1).recovery, undefined);
  assert.deepEqual(f.sent.filter(m => m.type === 'train').map(m => m.requestId), [requestId, newestId]);
  assert.equal(f.GameHost.trainingIntent.sessionId, null); assert.deepEqual(plain(f.GameHost.trainingIntent.data), drill('SERVE_NO_SPIN'));
  assert.equal(f.sent.some(m => m.type === 'pause'), false, 'a retired recovery pause cannot affect its replacement');
});

test('a late GPU journal flush cannot replace a frame that was already reloaded', async () => {
  const f = hostFixture(); f.ready(); let finish;
  const run = drillPackets(f.GameHost.send('train', drill())); f.message(run.first); f.message(run.flight); f.GameHost.send('pause');
  const writes = f.localStorage.writes.length;
  f.GameHost.debug = true; f.GameHost.frame.contentWindow.__game = { debugArchive: { flush: () => new Promise(resolve => { finish = resolve; }) } };
  f.message({ type: 'glLost', inMatch: false }); assert.equal(f.GameHost._glRecoveryPending, true);
  f.message(run.progress); f.message(run.result); f.message({ ...run.first, type:'paused', v:false });
  assert.equal(f.GameHost.trainSnapshot.phase, 'live'); assert.equal(f.GameHost.paused, true);
  assert.equal(f.GameHost.send('trainAction', { action:'resume' }), false); assert.equal(f.localStorage.writes.length, writes);
  f.GameHost.reload(); finish(true); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.frames.length, 2); assert.equal(f.GameHost._glRecoveryPending, false);
});

test('embed rejects wrong sources, requests, sessions and stale or repeated action IDs without waking or changing pause', () => {
  const f = embedFixture(); f.command('train', { ...drill(), requestId:10 }, {}); f.command('train', { ...drill(), requestId:10, __tt:0 });
  assert.equal(f.trainStarts.length, 0); f.command('train', { ...drill(), requestId:10 });
  const t = f.g.training, calls = [], actual = t.action.bind(t); t.action = action => { calls.push(action); return actual(action); };
  f.command('pause'); f.command('sleep');
  const command = { action: 'resume', requestId:10, sessionId:t.sessionId, actionId:1 };
  const count = f.sent.length; f.command('trainAction', command, {}); f.command('trainAction', { ...command, __tt: 0 });
  assert.equal(f.sent.length, count);
  for (const actionId of [undefined, null, 0, -1, 1.5, '1', Infinity]) f.command('trainAction', { ...command, actionId });
  f.command('trainAction', { ...command, requestId: 9 }); f.command('trainAction', { ...command, actionId: 2, sessionId: 'old' });
  assert.equal(calls.length, 0); assert.equal(f.g.paused, true); assert.equal(f.g._ttSleeping, true);
  assert.ok(f.sent.filter(m => m.type === 'trainActionAck').every(m => m.accepted === false));
  f.command('trainAction', { ...command, actionId:3 });
  assert.equal(calls.length, 1); assert.equal(f.g.paused, false); assert.equal(f.g._ttSleeping, false);
  assert.deepEqual(f.sent.at(-1), { __tt: 1, type: 'trainActionAck', actionId: 3, requestId: 10, sessionId: t.sessionId, accepted: true });
  assert.deepEqual(f.sent.findLast(m => m.type === 'paused'), { __tt: 1, type: 'paused', v: false, host: true, requestId: 10, sessionId: t.sessionId });
  f.command('pause'); f.command('sleep'); f.command('trainAction', command); f.command('trainAction', { ...command, actionId:3 });
  assert.equal(calls.length, 1); f.command('trainAction', { ...command, actionId:4, action:'retry' });
  assert.equal(f.g.paused, true); assert.equal(f.g._ttSleeping, true); assert.equal(f.sent.at(-1).accepted, false);
  t.onFault(-1, 'miss'); f.command('trainAction', { ...command, actionId:5, action:'finish' });
  assert.equal(t.phase, 'done'); t.action = () => { throw Error('completed training cannot be changed'); };
  let actionId = 5;
  for (const action of ['finish', 'retry', 'restart', 'continue', 'resume']) {
    f.command('trainAction', { ...command, actionId: actionId++, action }); assert.equal(f.sent.at(-1).accepted, false);
  }
  f.command('skipStep', { ...command, actionId: actionId++ }); assert.equal(f.sent.at(-1).accepted, false);
  assert.equal(f.g.paused, true); assert.equal(f.g._ttSleeping, true);
  f.command('train', { ...drill('BLOCK'), requestId:11 }); const next = f.g.training;
  f.command('pause', { requestId:10, sessionId:t.sessionId }); f.command('pause', { requestId:11, sessionId:t.sessionId }); assert.equal(f.g.paused, false);
  f.command('pause'); f.command('sleep'); f.command('train', { ...drill(), requestId:10 }); f.command('train', { ...drill(), requestId:11 });
  assert.equal(f.trainStarts.length, 2); assert.equal(f.g.training, next); assert.equal(f.g._ttSleeping, true);
  next.action = () => { throw Error('old identity reached the new Trainer'); };
  f.command('trainAction', { ...command, actionId: actionId++ });
  f.command('trainAction', { ...command, actionId: actionId++, requestId: 11 });
  assert.equal(f.sent.at(-1).accepted, false); assert.equal(f.g.paused, true); assert.equal(f.g._ttSleeping, true);
});

test('only a boolean accepted live resume or result retry wakes the frame; finish/skip/invalid actions never do', () => {
  const f = embedFixture(); f.command('train', { ...drill(), requestId:7 }); const t = f.g.training;
  let actionId = 0; const action = (name, type = 'trainAction') => { f.command(type, { action:name, requestId:7, sessionId:t.sessionId, actionId:++actionId }); return f.sent.at(-1).accepted; };
  f.command('pause'); f.command('sleep'); const first = plain(t.snapshot());
  for (const invalid of ['start', 'answer', 'pacing', 'restart', 'continue', 'unknown', 'retry', 'finish']) assert.equal(action(invalid), false);
  assert.equal(action('resume', 'skipStep'), false); f.command('resume'); assert.equal(f.g._ttSleeping, true); assert.equal(f.g.paused, true); assert.deepEqual(plain(t.snapshot()), first);
  const real = t.action; t.action = () => 1; assert.equal(action('resume'), false); assert.equal(f.g.paused, true); t.action = real;
  assert.equal(action('resume'), true); assert.equal(f.g.paused, false); assert.equal(f.g._ttSleeping, false);
  t.onFault(-1, 'miss'); f.command('pause'); f.command('sleep'); assert.equal(action('resume'), false);
  assert.equal(action('retry'), true); assert.equal(t.attemptNo, 2); assert.equal(f.g.paused, false); assert.equal(f.g._ttSleeping, false);
  t.onFault(-1, 'miss'); f.command('pause'); f.command('sleep'); assert.equal(action('finish'), true);
  assert.equal(t.phase, 'done'); assert.equal(f.g.paused, true); assert.equal(f.g._ttSleeping, true); assert.equal(action('retry'), false);
  f.command('match'); f.command('pause'); f.command('resume'); assert.equal(f.g.paused, false, 'ordinary match resume stays available');
});

test('unavailable preview and late replay controls are inert on the engine during live, settled and finished drills', () => {
  const f = embedFixture(); f.command('train', { ...drill(), requestId:20 }); const t = f.g.training, sessionId = t.sessionId;
  f.command('pause'); f.command('sleep');
  const check = () => { const initial = plain(t.snapshot()), sent = f.sent.length, cancels = f.captureCancels();
    for (const source of ['attempt', 'example']) for (const type of ['previewOpen', 'previewCommand', 'previewClose']) {
      f.command(type, { requestId:1, trainRequestId:20, sessionId, source, attemptId:1, command:'seek', value:.5 });
    }
    assert.deepEqual(plain(t.snapshot()), initial); assert.equal(f.g.paused, true); assert.equal(f.g._ttSleeping, true);
    assert.equal(f.sent.length, sent); assert.equal(f.captureCancels(), cancels);
  };
  check(); t.onFault(-1, 'miss'); check(); f.command('trainAction', { actionId:1, action:'finish', requestId:20, sessionId }); check();
  f.command('train', { ...drill('BLOCK'), requestId:21 }); assert.notEqual(f.g.training.sessionId, sessionId);
  const first = f.sent.findLast(m => m.type === 'train'); assert.equal(first.strokeId, 'BLOCK'); assert.equal(first.phase, 'live'); assert.equal(first.requestId, 21);
  f.command('previewClose', { requestId:1, trainRequestId:20, sessionId }); assert.equal(f.g.paused, false);
});

test('embed context loss disposes the live attempt and no late input, action, train or wake can revive it', () => {
  const f = embedFixture(); f.command('train', { ...drill(), requestId:30 }); const t = f.g.training;
  t.onPress(); const cancels = f.captureCancels(); assert.equal(f.loseContext(), true);
  assert.equal(t.phase, 'done'); assert.equal(t.frozen, false); assert.equal(f.g.training, null); assert.equal(f.g.ball.live, false);
  assert.ok(f.captureCancels() > cancels); assert.equal(f.g._ttContextLost, true); assert.equal(f.g._ttSleeping, true);
  const loss = f.sent.findLast(m => m.type === 'glLost');
  assert.equal(loss.requestId, 30); assert.equal(loss.sessionId, t.sessionId); assert.equal(loss.inMatch, false); assert.equal(loss.training, 'live');
  t.onBounce(-1, 1); t.onFault(-1, 'miss');
  f.command('trainAction', { requestId: 30, sessionId: t.sessionId, actionId: 1, action: 'resume' }); assert.equal(f.sent.at(-1).accepted, false);
  f.command('skipStep', { requestId: 30, sessionId: t.sessionId, actionId: 2 }); assert.equal(f.sent.at(-1).accepted, false);
  f.command('wake'); f.command('resume'); f.command('train', { ...drill(), requestId:31 }); f.command('previewOpen', { requestId: 2, source: 'example' });
  f.g.update(.016); assert.equal(f.updates(), 0); assert.equal(f.trainStarts.length, 1); assert.equal(f.g.training, null); assert.equal(f.g._ttSleeping, true);
  f.loseContext(); assert.equal(f.sent.filter(m => m.type === 'glLost').length, 1); assert.equal(f.sent.some(m => ['trainDone','trainingProgress'].includes(m.type)), false);
});

test('invalid starts report their own request error without consuming the active identity, resuming or acquiring a ball', () => {
  const f = embedFixture(); f.command('train', { ...drill(), requestId:9 }); const t = f.g.training;
  f.command('pause'); f.command('sleep'); const before = plain(t.snapshot()), offset = f.sent.length;
  for (const data of [{ ...drill('UNKNOWN') }, { ...drill(), mode:'course' }, { mode:'stroke' }, { mode:'accuracy', strokeId:'DRIVE' }]) {
    f.command('train', { ...data, requestId:12 }); assert.equal(f.sent.at(-1).type, 'trainError'); assert.equal(f.sent.at(-1).requestId, 12);
  }
  assert.deepEqual(plain(t.snapshot()), before); assert.equal(f.trainStarts.length, 1); assert.equal(f.g.paused, true); assert.equal(f.g._ttSleeping, true);
  assert.equal(f.sent.slice(offset).some(m => ['trainDone', 'trainingProgress', 'awake', 'paused'].includes(m.type)), false);
  f.command('trainAction', { requestId:9, sessionId:t.sessionId, actionId:1, action:'resume' }); assert.equal(f.sent.at(-1).accepted, true);
  f.command('train', { ...drill('BLOCK'), requestId:10 }); assert.equal(f.trainStarts.length, 2); assert.equal(f.g.training.strokeId, 'BLOCK');
});

test('queued training intent owns its wire envelope and cannot serialize or restore a supplied profile, recording or completion', () => {
  const f = hostFixture(); const h = f.GameHost, options = { ...drill(), type:'match', __tt:0, requestId:999, sessionId:'retired',
    resume:{ correct:15 }, attempts:20, profile:masteredTraining, attemptReplay:{ available:true }, courseComplete:true };
  const requestId = h.send('train', options), expected = { __tt:1, type:'train', ...drill(), sessionKind:'practice', requestId };
  options.strokeId = 'LOOP'; options.profile = null; assert.deepEqual(plain(h.trainingIntent.data), drill());
  assert.notEqual(h.trainingIntent.data, h.mode.data); assert.deepEqual(plain(h.mode.data), expected);
  f.ready(); assert.deepEqual(f.sent.findLast(m => m.type === 'train'), expected); const run = drillPackets(requestId); f.message(run.first);
  assert.equal(h.trainingIntent.sessionId, run.first.sessionId); assert.equal(h.send('train', { mode:'accuracy', strokeId:'DRIVE' }), false);
  assert.equal(h.send('train', drill('UNKNOWN')), false); assert.deepEqual(plain(h.trainingIntent.data), drill());
  const oldFrame = h.frame.contentWindow; h.reload(); f.message(run.progress, oldFrame); f.message(run.first);
  assert.equal(h.trainSnapshot, null); assert.equal(h.trainingIntent, null); assert.equal(f.S.training.lessons.DRIVE, undefined);
});

test('completed drills are read-only; malformed counters and premature completion cannot close a live session', () => {
  const f = hostFixture(); f.ready(); const h = f.GameHost, run = drillPackets(h.send('train', drill()));
  const before = plain(f.S.training); f.message(run.first);
  for (const bad of [{ attempts:NaN }, { attempts:undefined }, { attempts:'1' }, { attempts:1.5 }, { correct:-1 }, { correct:2 }, { attemptNo:0 }]) {
    f.message({ ...run.result, ...bad }); f.message({ ...run.progress, ...bad });
  }
  f.message(run.end); f.message(run.done); f.message(run.end); assert.equal(h.trainSnapshot.phase, 'live'); assert.deepEqual(plain(f.S.training), before);
  f.message(run.flight); f.message(run.progress); f.message(run.result); f.message(run.end); assert.equal(h._trainDone, false);
  h.send('trainAction', { action:'finish' }); f.message(run.done); f.message(run.end); f.message(run.ack); assert.equal(h._trainDone, true);
  const finished = plain(h.trainSnapshot), writes = f.localStorage.writes.length;
  for (const action of ['resume','retry','finish','restart','start']) assert.equal(h.send('trainAction', { action }), false);
  for (const source of ['attempt','example']) assert.equal(h.openPreview({ source }), false);
  Object.values(run).forEach(m => f.message(m)); assert.deepEqual(plain(h.trainSnapshot), finished); assert.equal(f.localStorage.writes.length, writes);
});

test('camera preset defaults to BROADCAST, sanitizes invalid values and syncs to the engine', () => {
  const f = hostFixture({ v: 10, camPreset: 'BOGUS' });
  assert.equal(f.S.camPreset, 'BROADCAST');
  f.S.camPreset = 'LOW';
  f.ready();
  const settings = f.sent.findLast(m => m.type === 'settings');
  assert.equal(settings.camPreset, 'LOW');
  f.S.camPreset = 'INVALID';
  f.GameHost.syncSettings();
  assert.equal(f.sent.findLast(m => m.type === 'settings').camPreset, 'BROADCAST');
});

test('textScale defaults to normal, sanitizes invalid values and updates document.body.dataset.textScale', () => {
  const f = hostFixture({ v: 10, textScale: 'huge' });
  f.body.dataset = {};
  assert.equal(f.S.textScale, 'normal');
  f.S.textScale = 'xl';
  f.GameHost.syncSettings();
  assert.equal(f.body.dataset.textScale, 'xl');
  f.S.textScale = 'invalid';
  f.GameHost.syncSettings();
  assert.equal(f.body.dataset.textScale, 'normal');
});

test('ZoneStats.logMatch persists optional score/mode/opp metadata and stays backward-compatible with legacy entries', () => {
  const f = hostFixture();
  f.ZoneStats.logMatch({ pct: 75, n: 10, key: 'good' }, true, { me: 11, op: 7, mode: 'ranked', opp: 'Bot PRO' });
  f.ZoneStats.logMatch({ pct: 50, n: 6, key: 'side' }, false);
  const rows = plain(f.ZoneStats.matches());
  assert.equal(rows.length, 2);
  assert.equal(rows[0].win, true);
  assert.equal(rows[0].me, 11);
  assert.equal(rows[0].op, 7);
  assert.equal(rows[0].mode, 'ranked');
  assert.equal(rows[0].opp, 'Bot PRO');
  assert.equal(rows[1].win, false);
  assert.equal(rows[1].me, undefined);
  assert.equal(rows[1].opp, undefined);
});
