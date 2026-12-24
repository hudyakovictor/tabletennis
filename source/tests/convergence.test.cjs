/* Инвариант конвергенции метагейма (Фронт 3): один матч двигает минимум
 * три системы (рейтинг, задания дня, сезонный XP, карьера), а награды
 * карьеры платятся из реальных событий движка с квитанциями — повтор
 * события не выдаёт награду второй раз. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname, '../src', name), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function fixture(raw = {}, mode = 'ranked') {
  let now = Date.parse('2026-10-20T12:00:00Z');
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
  const initial = { v: 11, name: 'Player', rating: 1000, xp: 100, xpMax: 1800, level: 1, coins: 1000, gems: 500,
    wins: 0, losses: 0, streak: 0, chests: [null, null, null, null], owned: ['r-standard'], equipped: { racket: 'r-standard' },
    passLvl: 0, passXp: 0, passSeason: 4, claimed: { f: [], p: [] }, ...raw };
  const entries = new Map([['ttu-v2', JSON.stringify(initial)]]);
  const Router = { screens: {}, busy: false, def(id, s) { this.screens[id] = s; }, go(id, options = {}) { this.routes.push({ id, data: options.data }); this.cur = id; }, routes: [], repaint() { this.repainted = (this.repainted || 0) + 1; } };
  const host = { subs: new Set(), on(fn) { this.subs.add(fn); return () => this.subs.delete(fn); }, send() {} };
  /* Достаточный DOM для StrokeIcons.create: наружу уходит только outerHTML-строка. */
  const anyNode = () => new Proxy(function stub() {}, {
    get: (t, k) => k === 'outerHTML' ? '<svg data-stub></svg>' : k === 'style' ? {} : anyNode(),
    apply: () => anyNode(), set: () => true,
  });
  const context = vm.createContext({
    Date: Clock, Intl, console, structuredClone, setTimeout, clearTimeout, window: { addEventListener() {} },
    document: { createElement: () => anyNode(), createElementNS: () => anyNode(), body: anyNode(), visibilityState: 'visible', addEventListener() {} },
    localStorage: { getItem: k => entries.get(k) ?? null, setItem: (k, v) => entries.set(k, v), removeItem: k => entries.delete(k) },
    Router, GameHost: host, MODE: { id: mode }, TARGET: { [mode]: 11 }, BATTLE: { opp: 0, t0: 0 },
    Art: new Proxy({}, { get: (_, k) => k === 'chestName' ? (kind => kind) : (() => '<svg></svg>') }),
    Sfx: new Proxy({}, { get: () => () => {} }), FX: new Proxy({}, { get: () => () => {} }),
    haptic() {}, flash() {}, toast() {}, sheet() {}, LevelUp: { show() {} }, Sheet: { cur: null, open() {}, close() {} },
    BG: { mood() {} }, TGX: { guard() {} }, PEOPLE: [{ s: 'Opponent' }],
    Progress: { match() {}, level() {} }, ZoneStats: { matchSummary: () => ({ n: 0, hit: 0, pct: 0, dots: [] }), logMatch() {} },
    effectiveReducedMotion: () => true, clamp: (v, a, b) => Math.min(b, Math.max(a, v)),
  });
  const files = ['core/state.js', 'core/util.js', 'core/i18n.js', 'locales/ru.js', 'locales/en.js', 'data/leagues.js', 'data/season.js',
    'services/economy.js', 'services/career.js', 'services/metagame.js', 'ui/stroke_icons.js', 'ui/match_hud.js', 'screens/match.js', 'screens/result.js'];
  vm.runInContext(files.map(read).join('\n') + '\n;globalThis.api = { S, I18n, CareerLink, Rewards, Daily, Career, addSeasonXp, Router, GameHost, MatchHUD, saveNow, MODE };', context);
  const api = context.api;
  api.I18n.lang = 'en'; api.I18n.localizeDOM = () => true;
  const result = Router.screens.result;
  /* Настоящая сводка матча: render() читает её структуру, а не только поля. */
  const makeSummary = () => {
    const summary = api.MatchHUD.createSummary();
    let snapshot = { schema: 1, matchId: 'm1', seq: 1, rallyId: 1, phase: 'SERVE_READY', rally: 0, score: [0, 0], contacts: [null, null], event: { id: 1, type: 'serve', side: 1 } };
    summary.accept(snapshot);
    for (const [side, stroke, kmh, rps] of [[1, 'DRIVE', 40.5, 0], [-1, 'BLOCK', 30, 6]]) {
      const id = snapshot.event.id + 1, records = snapshot.contacts.slice();
      records[side === 1 ? 0 : 1] = { matchId: snapshot.matchId, rallyId: 1, eventId: id, side, stroke, kmh, rps };
      snapshot = { ...snapshot, seq: snapshot.seq + 1, phase: 'RALLY', rally: snapshot.rally + 1, contacts: records, event: { id, type: 'hit', side } };
      summary.accept(snapshot);
    }
    return summary;
  };
  const mount = d => {
    const el = { querySelector: () => anyNode(), querySelectorAll: () => [], addEventListener() {}, removeEventListener() {}, connected: true, animate: null };
    el.innerHTML = result.render(d); result.mount(el);
    result.dispose();   // синхронные начисления уже применены; анимационный хвост тесту не нужен
    return el;
  };
  /* Экран матча живой: finish() ведёт карьерные счётчики и задания дня,
   * итог применяется уже на экране результата. */
  const mountMatch = () => {
    const match = Router.screens.match;
    match.el = { querySelector: () => anyNode(), querySelectorAll: () => [], addEventListener() {}, removeEventListener() {} };
    match.alive = true; match.timers = []; match.identities = ['Player', 'Opponent'];
    match.presentation = api.MatchHUD.createSummary(); match.hudSnapshot = { opponentRating: 1400 };
    match.hud = { update() {}, dispose() {} };
    match.st = { p: 0, o: 0, server: 0, over: false, hits: 0, perfect: 0, smash: 0, maxRally: 0, myServes: 0,
      live: true, spin: 0, oppHits: 0, rallyHits: 0, servePts: 0, serveWon: 0, seq: [] };
    match.off = host.on(m => match.onMsg(m));
    return match;
  };
  return { ...api, mount, mountMatch, makeSummary, entries, stored: () => { api.saveNow(); return JSON.parse(entries.get('ttu-v2')); } };
}

const MATCH = win => ({ win, quit: false, me: win ? 11 : 7, op: win ? 7 : 11, opp: 0, oppRating: 1400,
  stats: { hits: 30, perfect: 2, maxRally: 6, acc: 80, winners: 5 }, presentation: null, durationMs: 5000, mode: 'ranked' });

test('a completed match moves at least three systems: rating, daily quests, season XP, level XP and career stats', async () => {
  for (const win of [true, false]) {
    const f = fixture();
    const before = { rating: f.S.rating, xp: f.S.xp, passXp: f.S.passXp, carM: f.S.car ? f.S.car.m : 0 };
    const match = f.mountMatch();
    Object.assign(match.st, { hits: 30, perfect: 2, smash: 3, maxRally: 6, spin: 4, rallyHits: 20, oppHits: 18, servePts: 8, serveWon: win ? 5 : 3 });
    await match.finish({ won: win, score: win ? [11, 7] : [7, 11], stats: { shots: 40, errors: 8, winners: 5, maxSpeed: 60 }, hasReplay: false });
    const d = f.Router.routes[f.Router.routes.length - 1].data;
    assert.equal(d.win, win); assert.equal(d.applied, undefined);
    f.mount(d);
    const moved = [];
    if (f.S.rating !== before.rating) moved.push('rating');
    if (f.S.xp !== before.xp) moved.push('levelXp');
    if (f.S.passXp > before.passXp) moved.push('seasonXp');
    if ((f.S.car ? f.S.car.m : 0) !== before.carM) moved.push('career');
    if (f.S.daily && Object.keys(f.S.daily.p || {}).length) moved.push('daily');
    assert.ok(moved.length >= 3, `win=${win}: moved only [${moved.join(', ')}]`);
    assert.ok(moved.includes('rating') && moved.includes('seasonXp') && moved.includes('daily') && moved.includes('career'),
      `win=${win}: missing systems [${moved.join(', ')}]`);
    assert.equal(f.S.passXp, win ? 40 : 15);
  }
});

test('a surrendered match pays no season XP and leaves daily quests for the hub screen', async () => {
  const f = fixture();
  const match = f.mountMatch();
  await match.finish({ won: false, quit: true, score: [9, 2], stats: { shots: 30, errors: 8, winners: 2, maxSpeed: 50 }, hasReplay: false });
  const d = f.Router.routes[f.Router.routes.length - 1].data;
  f.mount(d);
  assert.equal(f.S.passXp, 0);
  assert.ok(!f.S.daily || Object.keys(f.S.daily.p || {}).length === 0, 'daily progress untouched by surrender');
  assert.ok(f.S.rating <= 1000);
});

test('a career cup pays coins and season XP once — a replayed event is inert', () => {
  const f = fixture();
  const cup = { type: 'career', event: { type: 'cup', tournament: 2, runId: 'run1' }, snapshot: { active: false } };
  const coinsBefore = f.S.coins;
  const res = f.CareerLink.handle(cup);
  assert.equal(res.ok, true);
  assert.equal(f.S.coins, coinsBefore + 180);
  assert.equal(f.S.passXp, 50);
  assert.ok(f.S.rewardReceipts.includes(f.CareerLink.cupReceipt(f.S.passSeason, 2, 'run1')));
  const replay = f.CareerLink.handle(cup);
  assert.equal(replay.ok, false); assert.equal(replay.why, 'claimed');
  assert.equal(f.S.coins, coinsBefore + 180); assert.equal(f.S.passXp, 50);
  assert.equal(f.stored().rewardReceipts.length, f.S.rewardReceipts.length, 'receipt is durable');
});

test('a perk pays season XP with its own receipt; a run end is recorded in history', () => {
  const f = fixture();
  const res = f.CareerLink.handle({ type: 'career', event: { type: 'perk', id: 'heavy_spin', tournament: 0, runId: 'run1' }, snapshot: null });
  assert.equal(res.ok, true); assert.equal(f.S.passXp, 10);
  assert.equal(f.CareerLink.handle({ type: 'career', event: { type: 'perk', id: 'heavy_spin', tournament: 0, runId: 'run1' }, snapshot: null }).why, 'claimed');
  assert.equal(f.S.passXp, 10, 'perk cannot be paid twice');
  for (let i = 0; i < 35; i++) f.CareerLink.handle({ type: 'career', event: { type: 'run', phase: 'end', summary: { reason: 'loss', tournamentsCleared: i, wins: i, losses: 1, perks: ['heavy_spin'], points: 10 * i } }, snapshot: null });
  assert.equal(f.S.runs.length, 30, 'run history is capped');
  assert.equal(f.S.runs[29].tournamentsCleared, 34, 'the latest run is kept');
});

test('run snapshots mirror into the save and clear when the run is gone', () => {
  const f = fixture();
  f.CareerLink.handle({ type: 'career', snapshot: { active: true, runId: 'r1', state: 'OPPONENT_SELECT', round: 1, pendingPerks: null, opponents: [] } });
  assert.equal(f.S.careerRun.runId, 'r1'); assert.equal(f.S.careerRun.state, 'OPPONENT_SELECT');
  assert.equal(f.stored().careerRun.runId, 'r1', 'mirror is persisted');
  f.CareerLink.handle({ type: 'career', snapshot: { active: false } });
  assert.equal(f.S.careerRun, null);
});

test('season XP rolls over pass levels exactly at 100 and stops at the calendar length', () => {
  const f = fixture({ passLvl: 3, passXp: 90 });
  f.addSeasonXp(f.S, 20);
  assert.equal(f.S.passLvl, 4); assert.equal(f.S.passXp, 10);
  f.S.passLvl = 19; f.S.passXp = 250;
  f.addSeasonXp(f.S, 0);
  assert.equal(f.S.passLvl, 20);
  assert.equal(f.S.passXp, 150, 'XP beyond the last level is kept but opens nothing');
});
