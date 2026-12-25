Router.def('tournaments', {
  mood: 'arena',
  render() {
    return `${UI.hud({ title: 'nav.tournaments' })}<div class="scroll tour-calendar">
      <div class="tour-heading">${Art.icon('cup')}<h1 data-l10n="tour.calendar">${t('tour.calendar')}</h1></div>
      <p data-tour-status role="status"></p><ul data-tour-list></ul>
      ${Api.enabled ? `<button class="b3 dark sm" data-refresh data-l10n="tour.refresh">${t('tour.refresh')}</button>` : ''}</div>`;
  },
  paint(el) {
    const calendar = TTSeason.calendar, now = Date.now(), pending = el.hasAttribute('data-loading');
    const date = new Intl.DateTimeFormat(I18n.lang, { day: 'numeric', month: 'short', year: 'numeric' });
    const list = el.querySelector('[data-tour-list]'); list.replaceChildren();
    const groups = { active: [], scheduled: [], finished: [] };
    for (const e of calendar?.events || []) {
      if (e?.type !== 'tournament' || typeof e.title !== 'string' || !e.title.trim() || !['active','scheduled','finished'].includes(e.status)) continue;
      const start = Date.parse(e.startsAt), end = Date.parse(e.endsAt);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
      const state = e.status === 'finished' || end <= now ? 'finished' : now < start ? 'scheduled' : 'active';
      groups[state].push({ title: e.title, start, end });
    }
    for (const [state, events] of Object.entries(groups)) {
      events.sort((a, b) => state === 'finished' ? b.end - a.end : a.start - b.start);
      for (const event of events) {
        const row = document.createElement('li'); row.dataset.state = state;
        const status = document.createElement('small'), name = document.createElement('b'), dates = document.createElement('span');
        status.textContent = t('tour.' + state); name.textContent = event.title;
        dates.textContent = date.formatRange(event.start, event.end);
        row.append(status, name, dates); list.appendChild(row);
      }
    }
    if (!list.childElementCount) {
      /* An empty calendar is not a dead end. The calendar is published by the
       * series server; the club's own ladder is the career run, which plays
       * fully offline. Say so and put the two real next steps on screen. */
      const tile = document.createElement('li'); tile.className = 'tour-empty';
      const glyph = document.createElement('span'); glyph.className = 'tour-empty-glyph'; glyph.setAttribute('aria-hidden', 'true');
      glyph.innerHTML = Art.icon('cup');
      const title = document.createElement('h2'); title.textContent = t(pending ? 'tour.loadingTitle' : 'tour.emptyTitle');
      const body = document.createElement('p'); body.textContent = t(pending ? 'tour.loadingBody' : (calendar ? 'tour.emptyBody' : 'tour.offlineBody'));
      const career = document.createElement('button'); career.className = 'b3 green block'; career.dataset.tourCareer = ''; career.textContent = t('tour.toCareer');
      const quick = document.createElement('button'); quick.className = 'b3 dark sm block'; quick.dataset.tourQuick = ''; quick.textContent = t('tour.quickMatch');
      tile.append(glyph, title, body, career, quick); list.appendChild(tile);
    }
    el.querySelector('[data-tour-status]').textContent = !calendar ? (pending ? '' : t('tour.offlineNote'))
      : (list.childElementCount && !list.querySelector('.tour-empty') ? t('tour.asOf', { date: date.format(Date.parse(calendar.serverTimeUtc)) }) : t('tour.empty'));
    const refresh = el.querySelector('[data-refresh]'); if (refresh) refresh.disabled = pending;
  },
  mount(el) {
    UI.bindHud(el);
    const update = async () => {
      if (!Api.enabled || el.hasAttribute('data-loading')) { this.paint(el); return; }
      el.setAttribute('data-loading', ''); this.paint(el);
      await Progress.applySeasonRollover().catch(() => {});
      el.removeAttribute('data-loading'); if (el.isConnected) this.paint(el);
    };
    const refresh = el.querySelector('[data-refresh]'); refresh?.addEventListener('click', update);
    const act = (e) => {
      if (e.target.closest('[data-tour-career]')) { haptic('medium'); Sfx.soft(); Router.go('career'); return; }
      if (e.target.closest('[data-tour-quick]')) {
        MODE = MODES[0];
        BATTLE = { opp: pick(MM_POOL[leagueOf(S.rating).id] || MM_POOL.bronze) };
        Sfx.soft(); Router.go('match');
      }
    };
    el.addEventListener('click', act);
    update();
    return () => { refresh?.removeEventListener('click', update); el.removeEventListener('click', act); };
  },
  refreshLocale(el) { UI.refreshHud(el); UI.localize(el); this.paint(el); }
});
