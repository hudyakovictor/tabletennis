/* =====================================================================
   METAGAME LINK — конвергенция рогалик-карьеры движка с наградами оболочки.

   Движок шлёт события карьеры (кубок, перк, итог забега) через postMessage
   вместе со свежим снимком состояния забега. Здесь они превращаются в
   единственный источник начислений: кубок → монеты + сезонный XP, перк →
   сезонный XP, итог забега → история карьеры в профиле. Каждое начисление
   получает квитанцию (rewardReceipts), поэтому повтор события или откат
   сейва не может выдать награду второй раз — ноль фальшивого прогресса.

   Матчи забега при этом остаются обычными матчами: они идут через экран
   матча и двигают рейтинг, задания дня, XP уровня и сезонный XP так же,
   как рейтинг-матчи (инвариант «один матч — минимум три системы»).
   ===================================================================== */
const CAREER_CUP_COINS = [120, 150, 180, 210, 240, 270, 300, 340, 380, 420, 480, 600];
const CAREER_CUP_PASS_XP = 50;
const CAREER_PERK_PASS_XP = 10;
const CAREER_RUNS_MAX = 30;

const CareerLink = {
  seasonN() {
    return typeof globalThis.TTSeason !== 'undefined' && globalThis.TTSeason.seasonNumber
      ? globalThis.TTSeason.seasonNumber() : null;
  },
  /* Квитанция привязана к сезону: календарь сервера авторитетен, кубок нового
   * сезона — новое событие, а не повтор старого. */
  cupReceipt(seasonN, tournament, runId) { return `career:cup:${seasonN}:${tournament}:${runId || 'legacy'}`; },
  perkReceipt(seasonN, tournament, runId, perkId) { return `career:perk:${seasonN}:${tournament}:${runId || 'legacy'}:${perkId}`; },

  /** Точка входа: GameHost вызывает для каждого сообщения type === 'career'. */
  handle(m) {
    const ev = m && m.event;
    if (m && m.snapshot) this.syncRun(m.snapshot);
    if (ev && ev.type === 'cup') return this.cup(ev, m && m.snapshot);
    if (ev && ev.type === 'perk') return this.perk(ev);
    if (ev && ev.type === 'run' && ev.phase === 'end') return this.runEnd(ev);
    return null;
  },

  /** Зеркало забега для экрана карьеры: рендерится из факта, не из догадки. */
  syncRun(snapshot) {
    if (!snapshot || !snapshot.active) {
      if (S.careerRun) { S.careerRun = null; save(); if (Router.cur === 'career') Router.repaint(); }
      return;
    }
    const same = S.careerRun && S.careerRun.runId === snapshot.runId &&
      S.careerRun.state === snapshot.state && S.careerRun.round === snapshot.round &&
      (S.careerRun.pendingPerks || null) === (snapshot.pendingPerks ? snapshot.pendingPerks.map((p) => p.id).join(',') : null);
    if (same) return;
    S.careerRun = snapshot;
    save();
    if (Router.cur === 'career') Router.repaint();
  },

  /** Кубок турнира: монеты по лестнице сложностей + сезонный XP, одна транзакция. */
  cup(ev, snapshot) {
    const seasonN = this.seasonN();
    if (seasonN == null) return { ok: false, why: 'season' };
    const tid = Number.isSafeInteger(ev.tournament) ? ev.tournament : 0;
    const coins = CAREER_CUP_COINS[Math.min(tid, CAREER_CUP_COINS.length - 1)];
    const res = Rewards._grant([this.cupReceipt(seasonN, tid, ev.runId)],
      [{ k: 'coins', n: coins }, { k: 'pass', n: CAREER_CUP_PASS_XP }]);
    if (res.ok) {
      // Имя турнира приходит из снимка движка: словарь турниров живёт там.
      const name = snapshot && snapshot.tournament && snapshot.tournament.id === tid && snapshot.tournament.name;
      toast(t('career.cupToast', { name: name || t('career.tournament'), coins, xp: CAREER_CUP_PASS_XP }), 'cup');
      Sfx.win(); haptic('success');
    } else if (res.why !== 'claimed') {
      // Повторное событие уже оплачено; остальное — реальная проблема, не глушим.
      console.warn('career cup reward failed', res.why);
    }
    return res;
  },

  /** Перк забега: небольшой сезонный XP — прогресс сезона видит каждый шаг забега. */
  perk(ev) {
    const seasonN = this.seasonN();
    if (seasonN == null) return { ok: false, why: 'season' };
    if (!ev.id || typeof ev.id !== 'string') return { ok: false, why: 'unavailable' };
    const tid = Number.isSafeInteger(ev.tournament) ? ev.tournament : 0;
    return Rewards._grant([this.perkReceipt(seasonN, tid, ev.runId, ev.id)],
      [{ k: 'pass', n: CAREER_PERK_PASS_XP }]);
  },

  /** Итог забега — в историю карьеры профиля (последние N забегов). */
  runEnd(ev) {
    const s = ev.summary;
    if (!s || typeof s !== 'object') return null;
    S.runs = (Array.isArray(S.runs) ? S.runs : []).concat([{
      at: Date.now(), reason: s.reason, tournamentsCleared: s.tournamentsCleared || 0,
      wins: s.wins || 0, losses: s.losses || 0, perks: Array.isArray(s.perks) ? s.perks : [],
      points: s.points || 0,
    }]).slice(-CAREER_RUNS_MAX);
    save();
    return S.runs[S.runs.length - 1];
  },

  /** Начисления последнего забега — для карточки «Карьера» в профиле. */
  history() { return Array.isArray(S.runs) ? S.runs.slice(-5).reverse() : []; },
  cupsImported() { return S.legacy && Number.isSafeInteger(S.legacy.cups) ? S.legacy.cups : 0; },
};

if (typeof GameHost !== 'undefined' && GameHost.on) {
  GameHost.on((m) => { if (m && m.__tt === 1 && m.type === 'career') CareerLink.handle(m); });
}
