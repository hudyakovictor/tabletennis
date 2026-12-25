/* Server dates and rewards are authoritative. Keep the last validated calendar
 * offline, including the completed season; never reopen season 4 after a rollover. */
const HARD_SEASON = { n: 4, days: 26, start: Date.UTC(2026, 9, 15), end: Date.UTC(2026, 10, 10) };
const SEASON_CACHE_KEY = 'ttu-seasons';
let _serverSeasons = null, _calendarAt = 0, _publicCalendar = null;

function setServerSeason(data) {
  if (!data || !Array.isArray(data.events)) return false;
  const at = Date.parse(data.serverTimeUtc);
  if (!Number.isFinite(at) || at < _calendarAt) return false;
  const seasons = [];
  for (const e of data.events) {
    if (!e || e.type !== 'season' || !e.config || !e.config.season || !['active', 'scheduled', 'finished'].includes(e.status)) continue;
    const n = e.config.season.n, start = Date.parse(e.startsAt), end = Date.parse(e.endsAt), pass = e.config.pass;
    if (!Number.isSafeInteger(n) || n <= 0 || !Number.isFinite(start) || !Number.isFinite(end) || start >= end || !Array.isArray(pass) || !pass.length || pass.length > 100) return false;
    const reward = (r) => {
      if (!r || !Number.isSafeInteger(r.n) || r.n <= 0) return null;
      if (r.k === 'coins' || r.k === 'gems' || (r.k === 'chest' && r.n === 1 && ['silver', 'gold', 'epic'].includes(r.kind))) return { ...r };
      // Compatibility belongs to persisted calendars, not direct item grants.
      const legacy = r.k === 'card' && r.n === 1 && (r.itemId !== undefined
        ? ['r-coral', 'r-void', 'r-teal', 'b-ink', 't-gold', 't-coral', 'tb-neon', 'f-season'].includes(r.itemId)
        : typeof r.col === 'string' && ['#ff4b3e', '#9f6bff', '#14c8b4'].includes(r.col.toLowerCase()));
      const item = typeof Catalog !== 'undefined' && Catalog.rewardItem(legacy ? { k: 'card', n: 1, itemId: 'r-pan' } : r);
      return item ? { k: 'card', n: 1, itemId: item.id } : null;
    };
    const normalized = pass.map((r, i) => r && r.s === n && r.l === i + 1 ? { ...r, f: reward(r.f), p: reward(r.p) } : null);
    if (!normalized.every((r) => r && r.f && r.p)) return false;
    seasons.push({ n, start, end, days: (end - start) / 864e5, pass: normalized, closed: e.status === 'finished' });
  }
  _serverSeasons = seasons.sort((a, b) => b.start - a.start || b.n - a.n);
  _calendarAt = at;
  _publicCalendar = data;
  if (typeof Store !== 'undefined') Store.write(SEASON_CACHE_KEY, data);
  return true;
}

/* Офлайн-календарь. Хардкод одного сезона — плохой фолбэк для игры без
 * сервера: на 25.12.2026 он показывал «сезон завершён» во всех экранах, и
 * пропуск, рейтинг и награды становились мёртвым контентом. Сезоны идут
 * непрерывной лентой той же длины от того же якоря; номер продолжает
 * серверную нумерацию, а сетка наград строится из тех же ступеней.
 * Сервер, когда он есть, по-прежнему авторитетен: его календарь заменяет
 * этот ряд целиком. */
const OFFLINE_SEASON_DAYS = HARD_SEASON.days;
function offlineSeason(now = Date.now()) {
  const step = OFFLINE_SEASON_DAYS * 864e5;
  const k = Math.floor((now - HARD_SEASON.start) / step);
  const start = HARD_SEASON.start + k * step;
  const n = HARD_SEASON.n + k;
  return { n, start, end: start + step, days: OFFLINE_SEASON_DAYS, pass: PASS_FOR(n), closed: false, offline: true };
}

function currentSeason(now = Date.now()) {
  if (_serverSeasons !== null) {
    return _serverSeasons.find((s) => s.start <= now && now < s.end && !s.closed)
      || _serverSeasons.find((s) => s.start <= now)
      || { ...HARD_SEASON, closed: true };
  }
  return offlineSeason(now);
}
function seasonNumber(now = Date.now()) { return currentSeason(now).n; }

const seasonEnd = (now = Date.now()) => currentSeason(now).end;
/* Сезонный XP: единый ролловер для всех начислений (матч, кубок, перк) —
 * каждые 100 XP открывают следующую ступень пропуска, выше длины календаря
 * уровня нет. Работает на любом объекте с полями passXp/passLvl. */
function addSeasonXp(state, n) {
  state.passXp = (Number.isSafeInteger(state.passXp) ? state.passXp : 0) + n;
  if (!Number.isSafeInteger(state.passLvl)) state.passLvl = 0;
  const passLen = currentPass().length;
  while (state.passXp >= 100 && state.passLvl < passLen) { state.passXp -= 100; state.passLvl++; }
  return state;
}
const seasonLeft = (now = Date.now()) => seasonOver(now) ? 0 : Math.max(0, seasonEnd(now) - now);
const seasonOver = (now = Date.now()) => {
  const s = currentSeason(now);
  return !!s.closed || now < s.start || now >= s.end;
};
const seasonLeftText = (now = Date.now()) => {
  const ms = seasonLeft(now);
  if (seasonOver(now)) return t('season.over');
  const d = Math.floor(ms / 864e5);
  if (d) return t('season.dh', { d, h: Math.floor(ms % 864e5 / 36e5) });
  return t('season.hm', { h: Math.floor(ms / 36e5), m: Math.max(1, Math.floor(ms % 36e5 / 6e4)) });
};
const seasonLeftShort = (now = Date.now()) => {
  const ms = seasonLeft(now);
  if (seasonOver(now)) return t('season.overShort');
  const d = Math.floor(ms / 864e5);
  return d ? t('season.dShort', { d }) : t('season.hShort', { h: Math.max(1, Math.floor(ms / 36e5)) });
};
const passTier = (l, seasonN) => {
  const f = l % 5 === 0 ? { k: 'chest', kind: 'silver', n: 1 } : l % 2 ? { k: 'coins', n: 50 + l * 10 } : { k: 'gems', n: 2 + (l >> 1) };
  const p = l % 5 === 0 ? { k: 'chest', kind: l % 10 === 0 ? 'epic' : 'gold', n: 1 } : l % 3 === 0 ? { k: 'card', n: 1, itemId: 'r-pan' } : { k: 'gems', n: 5 + l };
  return { s: seasonN, l, f, p };
};
const PASS = [...Array(20)].map((_, i) => passTier(i + 1, HARD_SEASON.n));
const PASS_FOR = (seasonN) => [...Array(20)].map((_, i) => passTier(i + 1, seasonN));

function currentPass(now = Date.now()) {
  const s = currentSeason(now);
  return s.pass || PASS_FOR(s.n);
}

function rolloverNeeded(savePassSeason, now = Date.now()) {
  if (savePassSeason == null || !Number.isFinite(Number(savePassSeason))) return false;
  if (seasonOver(now)) return false;
  return seasonNumber(now) > Number(savePassSeason);
}

function nextSeasonBoundary(now = Date.now()) {
  if (_serverSeasons === null) return offlineSeason(now).end;
  return Math.min(..._serverSeasons.flatMap((s) => [s.start, s.end]).filter((at) => at > now));
}

if (typeof Store !== 'undefined') setServerSeason(Store.read(SEASON_CACHE_KEY));
globalThis.TTSeason = { get calendar() { return _publicCalendar; }, setServerSeason, currentSeason, offlineSeason, seasonNumber, seasonEnd, seasonLeft, seasonOver, seasonLeftText, seasonLeftShort, PASS, currentPass, rolloverNeeded, nextSeasonBoundary, HARD_SEASON };
