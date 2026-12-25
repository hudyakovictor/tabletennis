/* ---------------- КАРЬЕРА (рогалик) ----------------
   Экран — оболочка над движковой карьерой (25_career.js): состояние приходит
   снимком через postMessage, команды уходят обратно. Награды (кубок → монеты
   и сезонный XP, перк → сезонный XP) начисляет CareerLink из реальных событий
   забега; здесь они только показываются. Ноль выдуманных начислений. */
Router.def('career', {
  mood: 'arena',
  /* Снимок забега может прийти в любой момент (клик по сетке, конец матча):
     экран обязан уметь перерисоваться на месте, как profile. */
  live: true,
  /* Редкость перка живёт в словаре движка (green/blue/gold), витрина — в
   * словаре оболочки (common/rare/epic/leg): переводим на границе. */
  rarity: { green: 'common', blue: 'rare', gold: 'leg' },
  render() {
    const run = S.careerRun;
    const esc = value => String(value ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const head = `${UI.hud({ title: 'nav.career' })}<div class="scroll tour-calendar"><div class="tour-heading">${Art.icon('swords')}<h1 data-l10n="career.title">${t('career.title')}</h1></div>`;
    if (!run) {
      /* No run yet: the board still has to say who the player is, with the
       * record the club actually keeps, so the screen is a document rather
       * than a lone button on an empty page. */
      const c = (typeof Career !== 'undefined' && Career.c) || {};
      const stat = (k, v) => `<div><dt>${k}</dt><dd class="num">${fmt(v || 0)}</dd></div>`;
      return `${head}<p role="status" data-l10n="career.intro">${t('career.intro')}</p>
      <p class="dim" data-l10n="career.introRewards">${t('career.introRewards')}</p>
      ${S.legacy && S.legacy.cups ? `<p class="dim" data-l10n="career.legacyCups">${t('career.legacyCups', { n: S.legacy.cups })}</p>` : ''}
      <dl class="club-record rise" style="--d:2;grid-template-columns:repeat(2,1fr)">${stat(t('profile.matches'), c.m)}${stat(t('profile.wins'), c.w)}${stat(t('vs.streak'), c.best)}${stat(t('result.bestRally'), c.maxRally)}</dl>
      <button class="b3 green block" data-act="start" style="margin-top:14px">${Art.icon('play', { c: 'currentColor' })}${t('career.startRun')}</button></div>`;
    }
    const tInfo = run.tournament || {};
    const round = `${run.round || 0} / ${tInfo.rounds || 0}`;
    let body = '';
    if (run.state === 'TOURNAMENT_INTRO') {
      body = `<div class="pnl career-stage"><small data-l10n="career.tournament">${t('career.tournament')} · ${esc(round)}</small>
        <h2>${esc(tInfo.name)}</h2><span class="dim">${esc(tInfo.place)}</span>
        <button class="b3 green block" data-act="ready" style="margin-top:12px">${t('career.toDraw')}</button></div>`;
    } else if (run.state === 'OPPONENT_SELECT') {
      body = `<p role="status" data-l10n="career.pickOpponent">${t('career.pickOpponent')}</p>
        <ul class="career-bracket">${(run.opponents || []).map((o, i) => `<li><button data-act="select" data-idx="${i}">
          <b>${esc(o.name)}</b><span class="dim">${esc(o.style)} · ELO ${fmt(o.elo)}</span>${Art.icon('swords')}</button></li>`).join('')}</ul>
        <button class="b3 dark sm" data-act="stop" style="margin-top:10px">${t('career.abandonRun')}</button>`;
    } else if (run.state === 'PERK_SELECT') {
      body = `<p role="status" data-l10n="career.pickPerk">${t('career.pickPerk')}</p>
        <ul class="career-bracket">${(run.pendingPerks || []).map((p, i) => `<li><button data-act="perk" data-idx="${i}" class="perk ${this.rarity[p.rarity] || ''}">
          <small data-l10n="rarity.${this.rarity[p.rarity]}">${t('rarity.' + this.rarity[p.rarity])}</small><b>${esc(p.name)}</b><span class="dim">${esc(p.desc)}</span></button></li>`).join('')}</ul>`;
    } else if (run.state === 'MATCH') {
      body = `<p role="status" data-l10n="career.matchLive">${t('career.matchLive')}</p>
        <button class="b3 green block" data-act="watch">${Art.icon('paddle', { c: 'currentColor' })}${t('career.toMatch')}</button>`;
    } else if (run.state === 'TOURNAMENT_END') {
      body = `<div class="pnl career-stage cup"><small data-l10n="career.cupWon">${t('career.cupWon')}</small>
        <h2>${esc(tInfo.name)}</h2><span class="dim">${t('career.cupReward', { coins: '', xp: CAREER_CUP_PASS_XP }).trim()}</span>
        <button class="b3 green block" data-act="advance" style="margin-top:12px">${t('career.nextTournament')}</button></div>`;
    } else if (run.state === 'RUN_END') {
      body = `<p role="status" data-l10n="career.runOver">${t('career.runOver')}</p>
        <dl class="club-record"><div><dt>${t('career.cleared')}</dt><dd class="num">${fmt(run.tournamentsCleared ?? 0)}</dd></div>
          <div><dt>${t('profile.wins')}</dt><dd class="num">${fmt(run.totalWins || 0)}</dd></div>
          <div><dt>${t('career.perksTaken')}</dt><dd class="num">${fmt((run.perks || []).length)}</dd></div></dl>
        <button class="b3 green block" data-act="start" style="margin-top:12px">${t('career.newRun')}</button>`;
    } else {
      body = `<p role="status" data-l10n="career.loading">${t('career.loading')}</p>`;
    }
    const perks = (run.perks || []).map((p) => `<span class="career-perk ${this.rarity[p.rarity] || ''}" title="${esc(p.name)}">${esc(p.name)}</span>`).join('');
    return `${head}<div class="pnl career-now"><span class="cap">${t('career.runNow', { tournament: tInfo.name || '—' })}</span>
      <div class="career-line"><span>${t('career.round', { n: round })}</span><span>${t('career.wins', { n: run.totalWins || 0 })}</span></div>
      ${perks ? `<div class="career-perks">${perks}</div>` : ''}</div>${body}</div>`;
  },
  mount(el) {
    UI.bindHud(el);
    const send = (cmd, idx) => GameHost.send('career', { cmd, idx });
    const click = (e) => {
      const button = e.target.closest('[data-act]'); if (!button || Sheet.cur) return;
      const act = button.dataset.act;
      if (act === 'watch') { MODE = { id: 'career' }; Router.go('match'); return; }
      if (['start', 'ready', 'advance', 'stop'].includes(act)) { send(act); return; }
      const idx = Number(button.dataset.idx);
      if ((act === 'select' || act === 'perk') && Number.isInteger(idx)) {
        if (act === 'select') MODE = { id: 'career' };
        send(act, idx);
        if (act === 'select') Router.go('match');
      }
    };
    el.addEventListener('click', click);
    this.off = () => el.removeEventListener('click', click);
    /* The career board is a meta screen: it reads as a club document, not as a
     * view of the arena. Leaving the WebGL lobby visible here left a floating
     * table under the CTA on a short screen, so the engine keeps running for
     * its career commands but its picture stays behind the menu shader. */
    GameHost.ensure(); GameHost.show(false); GameHost.send('quiet', { on: true });
    /* Свежий снимок: движок отвечает state-событием, CareerLink перерисует экран. */
    GameHost.send('career', { cmd: 'ping' });
  },
  leave() { this.off && this.off(); this.off = null; },
  onBack() { Router.go('hub'); },
  refreshLocale(el) { UI.refreshHud(el); UI.localize(el); return true; }
});
