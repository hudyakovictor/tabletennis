/* ---------- состояние (переживает перезапуск, если доступно хранилище) ---------- */
/* Схема сейва версионируется (S.v): каждое изменение формы DEFAULT_STATE —
   новая версия + шаг в MIGRATIONS. Перед миграцией пишется бэкап
   (ttu-v2.bak), битый сейв не роняет игру: откат к бэкапу или честный старт.
   Запись — дебаунс 250 мс: save() дёргают слайдеры и анимации кошелька на
   каждый тик, синхронный JSON+localStorage в хот-пате = микрофризы.
   Критичные места (покупка, конец матча) вызывают saveNow(). Флаш также
   происходит при сворачивании приложения (visibilitychange/pagehide). */
/* Новый игрок — НОВЫЙ игрок: никакого вшитого «ветерана 2140». Рейтинг с
   нуля бывает только 1000, рекорд 0/0, серия и лучший розыгрыш — нулевые,
   уровень 1. Всё остальное зарабатывается матчами (см. сложность формы в
   screens/match.js). */
const SAVE_KEY = 'ttu-v2';
const SAVE_VERSION = 11;
const DEFAULT_STATE = {
  v: SAVE_VERSION, lang: null,
  name: 'Anton Spin', nick: '@anton_tt', club: 'Spin Lab',
  coins: 1840, gems: 46, level: 1, xp: 0, xpMax: 1800,
  rating: 1000, wins: 0, losses: 0, streak: 0, bestRally: 0,
  form: [],
  /* История рейтинга для графика в профиле: [{t, r}], 30 дней. */
  hist: [],
  passLvl: 0, passXp: 0, passSeason: 4, premium: false, claimed: { f: [], p: [] },
  rewardReceipts: [],
  chests: [
    { id: 'c1', kind: 'silver', state: 'ready' },
    { id: 'c2', kind: 'gold', state: 'unlocking', endsAt: Date.now() + (2 * 3600 + 14 * 60) * 1000 },
    { id: 'c3', kind: 'epic', state: 'locked' },
    null
  ],
  owned: ['r-standard'], equipped: { racket: 'r-standard' },
  sfx: true, music: true, vibro: true, rm: false, quality: 'mid', camPreset: 'BROADCAST', textScale: 'normal', assist: true, tutorial: true, hint: true, tutorialDone: false,
  audioLevels: { master: .8, effects: .9, music: .25, ambient: .2 },
  cal: {}, // Sparse raw preferences; the engine registry supplies all calibration defaults.
  training: { version: 1, lessons: {}, lastLesson: null },
  /* Уровень бота: выбор игрока (0 EASY … 3 WTF), а не лига. Живёт в
     профиле и переживает перезапуск. Ступенька по умолчанию — СРЕДНИЙ. */
  diff: 1,
  missShots: false, missShotHalf: 350,  // automatic first-press gallery crop in CSS px
  /* Конвергенция метагейма: зеркало рогалик-забега (экран карьеры), история
     забегов и разово импортированные заслуги легаси-слоя движка. */
  careerRun: null, runs: [], legacy: null
};
/* Шаги миграции: MIGRATIONS[v] переводит сейв версии v в v+1 (мутирует черновик). */
const MIGRATIONS = {
  /* v1 (без поля v, ключ ttu-v2) → v2: язык интерфейса + отпечаток фейк-ветерана.
     Миграция одним отпечатком: вшитый «ветеран» (2140 / 124-61 / ур. 12) — это
     стартовые данные старой сборки, а не заслуги игрока. Нетронутый фейк
     становится честным новичком; реально отыгранный профиль не трогаем. */
  1: (s) => {
    if (s.rating === 2140 && s.wins === 124 && s.losses === 61 && s.level === 12 && s.xp === 1240) {
      Object.assign(s, { rating: 1000, wins: 0, losses: 0, streak: 0, bestRally: 0, level: 1, xp: 0 });
    }
    if (s.lang === undefined) s.lang = null;
  },
  // Previous gallery versions used ±20 or ±100, too narrow to show the
  // ball and the admission area together. Upgrade existing saves once;
  // choices made after this migration remain unchanged on later reloads.
  2: (s) => { s.missShotHalf = 350; },
  /* v3 → v4: уровень бота выбирает игрок (4 ступеньки: EASY/MEDIUM/HARD/WTF).
     Старые сейвы получают СРЕДНИЙ — тот же темп, что и прежний «ПРО-на-единицу». */
  3: (s) => { if (!Number.isFinite(s.diff)) s.diff = 1; },
  /* v4 → v5: история рейтинга. Старые сейвы получают пустую — график честно
     покажет, что истории нет, а не нарисует выдуманную кривую. */
  4: (s) => { if (!Array.isArray(s.hist)) s.hist = []; },
  /* v5 → v6: сезон привязан к номеру. Старые сейвы получают Сезон 4 — тот же,
     что был хардкодом, поэтому их прогресс пропуска не сбрасывается до ролловера. */
  5: (s) => { if (!Number.isFinite(s.passSeason)) s.passSeason = 4; },
  // A legacy tutorial flag is not proof of mastering the new curriculum.
  6: (s) => { s.training = repairTrainingState(s.training); },
  7: (s) => { s.cal = repairCalibrationPreferences(s.cal); s.audioLevels = repairAudioLevels(s.audioLevels, s.volume); },
  8: (s) => { s.rewardReceipts = repairRewardReceipts(s.rewardReceipts); },
  /* v9 → v10: переход на цельную ракетку (racket) вместо отдельных rubber/blade/trail.
     Удаляем старые товары и слот table; оставляем только бесплатную стандартную
     ракетку и купленную сковородку (если была). Прочие балансы и прогресс сохраняем. */
  9: repairEquipmentState,
  /* v10 → v11: конвергенция метагейма. Легаси-слой движка (topspin.arena.save.v1)
     консервируется без расширения: его кубки, дивизион и статистика — реальные
     заслуги игрока, они переезжают в сейв оболочки один раз (повтор невозможен:
     у мигрировавшего сейва уже стоит версия 11). Бэкап .bak пишется до миграции
     самим Store.load. Забеги рогалика — новые поля, стартуют пустыми. */
  10: repairLegacyMeta
};
function repairLegacyMeta(s) {
  if (s.legacy === undefined) s.legacy = null;
  if (!Array.isArray(s.runs)) s.runs = [];
  if (s.careerRun === undefined) s.careerRun = null;
  if (s.legacy) return s;
  const raw = Store.read('topspin.arena.save.v1');
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return s;
  const career = raw.career && typeof raw.career === 'object' ? raw.career : {};
  const stats = raw.stats && typeof raw.stats === 'object' ? raw.stats : {};
  const cl = (v) => Number.isSafeInteger(v) && v >= 0 ? Math.min(v, 1e9) : 0;
  const legacy = { cups: cl(career.cups), div: cl(career.div), points: cl(career.points),
    matches: cl(stats.matches), wins: cl(stats.wins), importedAt: Date.now() };
  // Пустой легаси-профиль не создаёт видимость заслуг: импортируем только факт.
  if (!legacy.cups && !legacy.matches) return s;
  s.legacy = legacy;
  return s;
}
function repairEquipmentState(s) {
  // State loads before Catalog. Retire only known goods, not other earned IDs.
  const retired = new Set(['r-coral', 'r-void', 'r-teal', 'b-ink', 't-gold', 't-coral', 'tb-neon', 'f-season', 'season-bundle']);
  s.owned = [...new Set((Array.isArray(s.owned) ? s.owned : []).filter(id => typeof id === 'string' && id.trim() && !retired.has(id)))];
  if (!s.owned.includes('r-standard')) s.owned.unshift('r-standard');
  /* Выбранная ракетка обязана быть купленной/выданной (owned после фильтра
     retired). Конкретный список не хардкодим: каталог грузится позже сейва,
     а движок дополнительно валидирует id комплектующих и сам откатывается
     к базовой ракетке на любом битом входе. */
  const selected = s.equipped && typeof s.equipped === 'object' && !Array.isArray(s.equipped) ? s.equipped.racket : null;
  s.equipped = { racket: typeof selected === 'string' && s.owned.includes(selected) ? selected : 'r-standard' };
}
function repairRewardReceipts(raw) {
  return [...new Set((Array.isArray(raw) ? raw : []).filter(id => typeof id === 'string' && id.trim() && id.length <= 192))];
}
function repairAudioLevels(raw, legacyVolume) {
  const out = { ...DEFAULT_STATE.audioLevels };
  const levels = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  for (const key of Object.keys(out)) {
    const value = Object.prototype.hasOwnProperty.call(levels, key) && Number.isFinite(levels[key]) ? levels[key] : key === 'master' ? legacyVolume : undefined;
    if (Number.isFinite(value)) out[key] = Math.max(0, Math.min(1, value));
  }
  return out;
}
function repairCalibrationPreferences(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const key of Object.keys(raw).slice(0, 100)) {
    if (!/^[a-zA-Z][a-zA-Z0-9]{0,47}$/.test(key) || ['constructor', 'prototype'].includes(key) || !Number.isFinite(raw[key])) continue;
    out[key] = Math.max(0, Math.min(100, raw[key]));
  }
  return out;
}
function repairTrainingState(raw) {
  const out = { version: 1, lessons: {}, lastLesson: null };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  if (typeof raw.lastLesson === 'string' && /^[A-Z][A-Z0-9_]{0,47}$/.test(raw.lastLesson)) out.lastLesson = raw.lastLesson;
  if (raw.lessons && typeof raw.lessons === 'object' && !Array.isArray(raw.lessons)) {
    for (const id of Object.keys(raw.lessons).slice(0, 100)) {
      const row = raw.lessons[id];
      if (!/^[A-Z][A-Z0-9_]{0,47}$/.test(id) || !row || typeof row !== 'object' || Array.isArray(row)) continue;
      const number = value => Number.isFinite(value) ? Math.max(0, Math.min(100000, Math.floor(value))) : 0;
      const attempts = number(row.attempts);
      out.lessons[id] = { mastered: row.mastered === true, practiced: row.practiced === true,
        attempts, correct: Math.min(attempts, number(row.correct)) };
    }
  }
  return out;
}
function applyTrainingProgress(state, message, catalog) {
  if (!message || message.mode !== 'course' || !catalog || catalog.version !== 1 || !Array.isArray(catalog.lessons)) return false;
  const lesson = catalog.lessons.find(s => s.id === message.id);
  if (!lesson || !Number.isInteger(message.attempts) || !Number.isInteger(message.correct) ||
      message.attempts < message.correct || message.correct < 3 || message.attempts > 100000) return false;
  const mastery = message.stage === 'check' && message.attempts === 4 && message.validated === true &&
    message.practicePassed === true && message.quizPassed === true;
  const practice = message.stage === 'practice' && message.practicePassed === true;
  if (!mastery && !practice) return false;
  const progress = repairTrainingState(state.training), old = progress.lessons[message.id] || {};
  const incoming = repairTrainingState(message.profile).lessons[message.id] || {};
  progress.lessons[message.id] = { practiced: old.practiced === true || practice || mastery,
    mastered: old.mastered === true || mastery, attempts: Math.max(old.attempts || 0, incoming.attempts || message.attempts),
    correct: Math.max(old.correct || 0, incoming.correct || message.correct) };
  progress.lastLesson = message.id; state.training = progress;
  return true;
}
function trainingMastery(state, catalog) {
  const lessons = catalog && Array.isArray(catalog.lessons) ? catalog.lessons : [];
  const skills = new Set(); let mastered = 0;
  for (const lesson of lessons) if (state.training && state.training.lessons &&
      Object.prototype.hasOwnProperty.call(state.training.lessons, lesson.id) && state.training.lessons[lesson.id] && state.training.lessons[lesson.id].mastered === true) {
    mastered++; (lesson.skills || []).forEach(id => skills.add(id));
  }
  const totalSkills = catalog && Array.isArray(catalog.skills) ? catalog.skills : [];
  return { mastered, total: lessons.length, coverage: totalSkills.length ? Math.round(totalSkills.filter(s => skills.has(s.id)).length / totalSkills.length * 100) : 0,
    courseComplete: lessons.length > 0 && mastered === lessons.length };
}
function awardTrainingCompletion(state, catalog) {
  if (!trainingMastery(state, catalog).courseComplete) return false;
  state.tutorialDone = true;
  if (state.tutorialRewarded) return false;
  // Credit and the one-time flag share the same save, before any animation.
  state.coins += 200; state.gems += 5; state.tutorialRewarded = true;
  return true;
}
const Store = {
  ok: (() => { try { const k = '__t'; localStorage.setItem(k, '1'); localStorage.removeItem(k); return true; } catch (e) { return false; } })(),
  read(key) { if (!this.ok) return null; try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; } },
  write(key, s) { if (!this.ok) return false; try { localStorage.setItem(key, JSON.stringify(s)); return true; } catch (e) { return false; } },
  load() {
    let raw = this.read(SAVE_KEY);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) raw = this.read(SAVE_KEY + '.bak');   // битый основной → бэкап
    // The old embedded engine really stored these preferences, independently of the shell.
    const legacyProfile = this.read('topspin.arena.save.v1');
    const legacySettings = legacyProfile && legacyProfile.settings && typeof legacyProfile.settings === 'object' ? legacyProfile.settings : {};
    const legacyQuality = legacySettings.quality === 'medium' ? 'mid' : ['high', 'low'].includes(legacySettings.quality) ? legacySettings.quality : null;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      if (!Number.isFinite(legacySettings.volume) && typeof legacySettings.sound !== 'boolean' && !legacySettings.audioLevels &&
          typeof legacySettings.haptics !== 'boolean' && !Number.isFinite(legacySettings.difficulty) && !legacyQuality) return null;
      const fresh = structuredClone(DEFAULT_STATE);
      fresh.audioLevels = repairAudioLevels(legacySettings.audioLevels, legacySettings.volume);
      if (legacySettings.sound === false) fresh.sfx = false;
      if (typeof legacySettings.haptics === 'boolean') fresh.vibro = legacySettings.haptics;
      if (Number.isFinite(legacySettings.difficulty)) fresh.diff = Math.max(0, Math.min(3, Math.round(legacySettings.difficulty)));
      if (legacyQuality) fresh.quality = legacyQuality;
      repairLegacyMeta(fresh);      // заслуги легаси-профиля переезжают и в свежий сейв
      return fresh;
    }
    const from = Number.isFinite(raw.v) ? raw.v : 1;
    if (from > SAVE_VERSION) { repairEquipmentState(raw); return raw; }         // сохраняем новую схему, кроме удалённой экипировки
    if (from < SAVE_VERSION) this.write(SAVE_KEY + '.bak', raw);                // бэкап до миграции
    const draft = Object.assign(structuredClone(DEFAULT_STATE), raw);
    const importingAudio = from < 8 && !Object.prototype.hasOwnProperty.call(raw, 'audioLevels');
    draft.audioLevels = repairAudioLevels(raw.audioLevels || (importingAudio ? legacySettings.audioLevels : null),
      Number.isFinite(raw.volume) ? raw.volume : importingAudio ? legacySettings.volume : undefined);
    if (importingAudio && legacySettings.sound === false) draft.sfx = false;
    if (from < 8 && !Object.prototype.hasOwnProperty.call(raw, 'vibro') && typeof legacySettings.haptics === 'boolean') draft.vibro = legacySettings.haptics;
    if (from < 8 && !Object.prototype.hasOwnProperty.call(raw, 'diff') && Number.isFinite(legacySettings.difficulty)) draft.diff = legacySettings.difficulty;
    if (from < 8 && !Object.prototype.hasOwnProperty.call(raw, 'quality') && legacyQuality) draft.quality = legacyQuality;
    for (let v = from; v < SAVE_VERSION; v++) { if (MIGRATIONS[v]) MIGRATIONS[v](draft); }
    draft.v = SAVE_VERSION;
    /* форма важнее значений: недостающие ветки добираем из дефолтов */
    if (!Array.isArray(draft.form)) draft.form = [];
    if (!Array.isArray(draft.hist)) draft.hist = [];
    if (!draft.claimed || typeof draft.claimed !== 'object') draft.claimed = structuredClone(DEFAULT_STATE.claimed);
    if (!Array.isArray(draft.claimed.f)) draft.claimed.f = [];
    if (!Array.isArray(draft.claimed.p)) draft.claimed.p = [];
    repairEquipmentState(draft);
    if (!Array.isArray(draft.chests)) draft.chests = structuredClone(DEFAULT_STATE.chests);
    draft.training = repairTrainingState(draft.training);
    draft.rewardReceipts = repairRewardReceipts(draft.rewardReceipts);
    draft.cal = repairCalibrationPreferences(draft.cal);
    for (const key of ['sfx', 'vibro', 'rm', 'hint', 'missShots']) if (typeof draft[key] !== 'boolean') draft[key] = DEFAULT_STATE[key];
    if (!['high', 'mid', 'low'].includes(draft.quality)) draft.quality = DEFAULT_STATE.quality;
    if (!['BROADCAST', 'DYNAMIC', 'LOW'].includes(draft.camPreset)) draft.camPreset = DEFAULT_STATE.camPreset;
    if (!['normal', 'large', 'xl'].includes(draft.textScale)) draft.textScale = DEFAULT_STATE.textScale;
    draft.diff = Number.isFinite(draft.diff) ? Math.max(0, Math.min(3, Math.round(draft.diff))) : DEFAULT_STATE.diff;
    return draft;
  },
  save(s) { return this.write(SAVE_KEY, s); }
};
const S = Store.load() || structuredClone(DEFAULT_STATE);
const motionPreferenceQuery = (() => {
  try { return typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null; }
  catch (e) { return null; }
})();
function effectiveReducedMotion() { return S.rm === true || !!(motionPreferenceQuery && motionPreferenceQuery.matches); }
let _saveT = 0;
const saveNow = () => { if (_saveT) { clearTimeout(_saveT); _saveT = 0; } return Store.save(S); };
/* save() — отложить запись; повторные вызовы сливаются в одну */
const save = () => { if (_saveT) return; _saveT = setTimeout(saveNow, 250); };
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveNow(); });
  window.addEventListener('pagehide', saveNow);
}
