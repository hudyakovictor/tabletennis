Router.def('match', {
  full: true, mood: 'battle', game: true,
  render() {
    return `<div class="mx cine">
      <div class="mx-bars"><i></i><i></i></div>
      <div class="m-vig"></div>
      <div class="match-hud-slot"></div>
      <div class="match-actions pe">
        <button class="ib m-pause" data-act="pause" aria-label="${t('match.pause')}" title="${t('match.pause')}">${Art.icon('pause', { c: 'currentColor', fill: 'none', sw: 2.6 })}</button>
        <button class="ib m-slowmo" data-act="slowmo" aria-label="${t('match.slowmo')}" title="${t('match.slowmo')}" aria-pressed="false" hidden>${Art.icon('clock', { c: 'currentColor', fill: 'none', sw: 2 })}<span>${t('match.slowmo')}</span></button>
      </div>
      <button class="ib m-diag-shot pe" data-act="diag-mark" ${GameHost.debug ? '' : 'hidden'} aria-label="${t('debug.mark')}"><span aria-hidden="true">●</span> ${t('debug.mark')}</button>
      ${devBtn()}
    </div>`;
  },
  mount(el) {
    BATTLE.t0 = Date.now();
    TGX.fullscreen(true);                // застрять в иммерсиве можно и без жеста — хуже не станет
    TGX.guard(true);                     // не дать случайно закрыть приложение среди розыгрыша
    this.el = el; this.alive = true; this.timers = [];
    this.hudSnapshot = null; this.result = null;
    this.identities = [String(S.name ?? t('hud.near')), String(PEOPLE[BATTLE.opp]?.s ?? t('hud.far'))];
    this.presentation = MatchHUD.createSummary();
    this.hud = MatchHUD.mount(el.querySelector('.match-hud-slot'), this.hudOptions());
    const st = this.st = { p: 0, o: 0, server: 0, over: false, hits: 0, perfect: 0, smash: 0, maxRally: 0, myServes: 0, live: false, spin: 0, oppHits: 0, rallyHits: 0, servePts: 0, serveWon: 0, seq: [] };
    GameHost.ensure(); GameHost.show(true); GameHost.send('quiet', { on: true }); GameHost.send('mute', { on: !S.sfx });
    this.off = GameHost.on((m) => this.onMsg(m));
    el.querySelector('[data-act=pause]').addEventListener('click', () => this.pause());
    el.querySelector('[data-act=diag-mark]')?.addEventListener('click', diagnosticMarkFrame);
    /* The engine confirms the effective inspector state and mode restrictions. */
    const smBtn = el.querySelector('[data-act=slowmo]');
    smBtn.addEventListener('click', () => {
      if (smBtn.disabled || !GameHost.inspector?.allowed) return;
      smBtn.disabled = true;
      GameHost.send('slowmo', { on: !GameHost.inspector.effective }); haptic('select'); Sfx.soft();
    });
    const dv = el.querySelector('[data-act=dev]'); if (dv) dv.addEventListener('click', () => devZoneSheet());
    this.syncSlowmo();
    this.intro();
  },
  syncSlowmo() {
    const button = this.el && this.el.querySelector('.m-slowmo'); if (!button) return;
    const inspector = GameHost.inspector;
    button.disabled = !GameHost.calibrationReady || !inspector?.allowed;
    button.hidden = button.disabled;
    button.classList.toggle('on', !!inspector?.effective); button.setAttribute('aria-pressed', String(!!inspector?.effective));
  },
  hudOptions() {
    return { t, strokeCatalog: GameHost.strokeCatalog || [], names: this.identities,
      reducedMotion: effectiveReducedMotion(), serveCues: !!S.hint, pointCues: true, reason: REASON };
  },
  refreshLocale(el) {
    I18n.localizeDOM(el, this.render()); this.syncSlowmo();
    if (this.hudSnapshot) this.hud.update(this.hudSnapshot, this.hudOptions());
    const replay = el.querySelector('.mx-replay .rec');
    if (replay && this.result) {
      replay.innerHTML = `<i></i>${t('match.replay', { n: this.result.stats.maxRally })}`;
      el.querySelector('.mx-replay [data-a=skip]').textContent = t('result.summary');
    }
    return true;
  },
  later(fn, ms) { const t = setTimeout(() => this.alive && fn(), ms); this.timers.push(t); return t; },
  async intro() {
    const el = this.el, st = this.st, mx = el.querySelector('.mx');
    const valid = () => this.alive && this.st === st && !st.over;
    if (!effectiveReducedMotion()) {
      GameHost.send('prematch', { dur: .24 });
      await sleep(240); if (!valid()) return;
    }
    /* Вход в матч без зрелищных задержек: нет плашек, отсчёта и эффектов. */
    GameHost.send('match', { diff: clamp(Math.round(S.diff ?? 1), 0, 3), trend: aiTrend(), target: TARGET[MODE.id] || 11, hint: !!S.hint, free: MODE.id === 'free' });
    if (st.paused) GameHost.send('pause');
    GameHost.send('live');
    GameHost.send('quiet', { on: false });
    mx.classList.remove('bars', 'cine'); mx.classList.add('live'); st.live = true;
  },
  onMsg(m) {
    if (this.alive && (this.st.live || this.hudSnapshot) && !this.st.over && m.type === 'calibrationPending') this.presentation.recover();
    if (this.alive && ['ready', 'settings', 'calibration', 'slowmo', 'calibrationPending', 'sessionKind'].includes(m.type)) this.syncSlowmo();
    if (this.alive && m.type === 'hud') {
      if (this.st.over) return;
      this.presentation.accept(m.snapshot);
      this.hudSnapshot = m.snapshot;
      this.hud.update(m.snapshot, this.hudOptions());
      this.st.p = m.snapshot.score[0]; this.st.o = m.snapshot.score[1];
      return;
    }
    if (this.alive && this.hudSnapshot && ['ready', 'settings', 'motionPreference'].includes(m.type))
      this.hud.update(this.hudSnapshot, this.hudOptions());
    const el = this.el, st = this.st; if (!this.alive || st.over && m.type !== 'replayEnd' && m.type !== 'matchEnd') return;
    if (m.type === 'serve') {
      st.server = m.server;
      if (m.server > 0) st.myServes++;
    }
    if (m.type === 'hit') {
      if (m.by > 0) {
        st.hits++;
        if (SPIN_STROKES.has(m.stroke)) st.spin++; if (m.rally > 1) st.rallyHits++;
        /* В момент удара — НИКАКИХ эффектов поверх кадра: всплески, кольца и
         * стикеры ("ИДЕАЛЬНО!", км/ч) — визуальная плата ровно там, где глаз
         * держит мяч. Вердикт и подпись уже есть в самой игре (след мяча +
         * сообщение). Каламбур в руке (haptic) остаётся — он не тратит взгляд. */
        if (m.sweet >= .8) st.perfect++;
        if (m.stroke === 'SMASH' || m.kmh >= 70) st.smash++;
      }
      else st.oppHits++;
    }
    if (m.type === 'point') {
      st.maxRally = Math.max(st.maxRally, m.rally || 0);
      const win = m.who > 0; st.p = m.score[0]; st.o = m.score[1]; st.seq.push(win ? 1 : -1);
      if (st.server > 0) { st.servePts++; if (win) st.serveWon++; }
      // The engine owns point audio and relays its haptic; do not play a second verdict.
    }
    if (m.type === 'paused' && m.v && !m.host && !Sheet.cur && !st.over) this.pause(true);
    /* В свободной игре движок матч не завершает — но если придёт, показывать
       итог с нулевым счётом нельзя. */
    if (m.type === 'matchEnd' && MODE.id !== 'free') this.finish(m);
  },
  pause(fromGame) {
    if (this.st.over) return;
    this.st.paused = true;
    GameHost.send('pause');
    const free = MODE.id === 'free';
    Sheet.open(`<div class="match-break"><small>${t(free ? 'mode.free' : 'hub.singles')}</small><h2>${t('match.pause')}</h2>
      <p>${free ? t('match.freePause') : t('match.pauseScore', { p: this.st.p, o: this.st.o })}</p>
      <button class="break-primary" data-a="resume">${Art.icon('play')}${t('common.resume')}</button>
      <button data-a="settings">${Art.icon('gear')}${t('nav.settings')}</button>
      ${free ? `<button data-a="train">${Art.icon('target')}${t('match.training')}</button>` : ''}
      <button data-a="notifications">${Art.icon('bell')}${t('notices.title')}</button>
      <details><summary>${t('debug.title')}</summary><button data-a="screenshot">${t('debug.screenshot')}</button><button data-a="diagnostics">${t('debug.title')}</button></details>
      <button class="break-quit" data-a="quit">${free ? t('match.exitFree') : t('match.surrender')}</button></div>`, {
      onOpen: (w) => w.addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]'); if (!a) return;
        if (a.dataset.a === 'resume') Sheet.close();
        if (a.dataset.a === 'settings') openSettings();
        if (a.dataset.a === 'notifications') UI.openNotifications({ readOnly: true });
        if (a.dataset.a === 'screenshot') diagnosticsSheet({ focusScreenshot: true });
        if (a.dataset.a === 'diagnostics') diagnosticsSheet();
        if (a.dataset.a === 'train') { this.st.over = true; Sheet.close(true); Router.go('train', { data: { then: 'hub' } }); }
        if (a.dataset.a === 'quit') {
          if (free) { Sheet.close(true); this.exitFree(); }
          else confirmSheet(t('match.confirmQuit'), t('match.quitCost'), t('match.surrender'), () => this.finish({ won: false, quit: true, score: [this.st.p, this.st.o] }));
        }
      })
    });
    this.watchSheets();
  },
  /* Движок снимается с паузы, только когда закрылись ВСЕ листы. Лист настроек
     заменяет лист паузы — раньше это молча запускало розыгрыш под настройками. */
  watchSheets() {
    if (this._mo) { this._mo.disconnect(); this._mo = null; }
    const host = $('#sheets'); if (!host) return;
    this._mo = new MutationObserver(() => {
      if (!Sheet.cur && !this.st.over && this.alive) {
        this._mo.disconnect(); this._mo = null;
        this.st.paused = false;
        GameHost.send('mute', { on: !S.sfx }); GameHost.send('hint', { on: !!S.hint }); GameHost.send('resume');
      }
    });
    this._mo.observe(host, { childList: true });
  },
  async finish(m) {
    const st = this.st; if (st.done) return; st.over = true; st.done = true;
    TGX.guard(false);
    if (this._mo) { this._mo.disconnect(); this._mo = null; }
    const el = this.el, mx = el.querySelector('.mx'), valid = () => this.alive && this.st === st; const win = !!m.won;
    const res = { win, me: m.score ? m.score[0] : st.p, op: m.score ? m.score[1] : st.o, opp: BATTLE.opp,
      quit: !!m.quit, oppRating: this.hudSnapshot?.opponentRating, names: this.identities.slice(), presentation: this.presentation.freeze(m),
      /* Длительность и режим — факты для сервера: он проверяет правдоподобие
       * и сам считает рейтинг, а не верит присланному «я выиграл». */
      durationMs: Math.max(0, Date.now() - (BATTLE.t0 || Date.now())),
      mode: (MODE && MODE.id) || 'career',
      stats: { hits: st.hits, perfect: st.perfect, smash: st.smash, maxRally: Math.max(st.maxRally, m.bestRally || 0),
        acc: m.stats && m.stats.shots ? clamp(Math.round(100 - (m.stats.errors || 0) / Math.max(1, m.stats.shots) * 100), 0, 100) : 0 },
      coach: ZoneStats.matchSummary(BATTLE.t0 || 0, win) };
    res.seq = st.seq.slice();                                     // для графика «Ход матча»
    res.stats.maxSpeed = (m.stats && m.stats.maxSpeed) || 0;      // км/ч, идёт из движка
    res.stats.winners = (m.stats && m.stats.winners) || 0;        // чистые победные игрока
    this.result = res;
    if (!m.quit) { ZoneStats.logMatch(res.coach, win); res.unlocked = Career.record(st, win, res.coach);
      res.quests = Daily.tick(res, win);                          // миссии дня, закрытые ЭТИМ матчем
    }
    if (m.quit || effectiveReducedMotion()) { Router.go('result', { data: res }); return; }
    GameHost.send('outro');
    mx.classList.add('cine', 'bars'); mx.classList.remove('live');
    await sleep(220); if (!valid()) return;
    if (m.hasReplay) {
      const r = document.createElement('div'); r.className = 'mx-replay';
      r.innerHTML = `<span class="rec"><i></i>${t('match.replay', { n: res.stats.maxRally })}</span><button class="b3 dark sm pe" data-a="skip" data-l10n="result.summary">${t('result.summary')}</button>`; mx.appendChild(r);
      const done = new Promise((ok) => {
        const finish = this.replayResolve = () => { this.replayOff?.(); this.replayOff = null; this.replayResolve = null; ok(); };
        this.replayOff = GameHost.on((x) => { if (x.type === 'replayEnd') finish(); });
        r.querySelector('[data-a=skip]').addEventListener('click', () => { GameHost.send('skipReplay'); finish(); });
        this.later(finish, 16000);
      });
      GameHost.send('replay');
      await done; if (!valid()) return;
    }
    Router.go('result', { data: res });
  },
  /* Свободная игра заканчивается только выходом: ни итога, ни рейтинга, ни
     миссий — просто назад в хаб. */
  exitFree() {
    const st = this.st; if (st.done) return; st.over = true; st.done = true;
    TGX.guard(false);
    if (this._mo) { this._mo.disconnect(); this._mo = null; }
    toast(t('match.freeExitToast'), 'target');
    Router.go('hub');
  },
  leave() {
    this.alive = false; this.off && this.off(); this.timers.forEach(clearTimeout);
    this.hud?.dispose(); this.hud = null; this.hudSnapshot = null;
    this.presentation = null; this.result = null; this.identities = null;
    this.replayResolve?.(); this.replayOff?.(); this.replayOff = null; this.replayResolve = null;
    TGX.guard(false);
    if (this._mo) { this._mo.disconnect(); this._mo = null; }
    // fullscreen НЕ выключаем — весь путь (поиск → матч → итог) живёт в иммерсиве
    GameHost.send('slowmo', { on: false });
    GameHost.send('quit'); GameHost.show(false);
  },
  onBack() { if (!this.st.over) this.pause(); }
});

/* ---------------- ОБУЧЕНИЕ ----------------
   Наставник живёт в движке: первый мяч замирает в точке удара, кольцо
   показывает честный размер зоны, «призрачный палец» показывает свайп.
   Эта карточка — только текст и прогресс. */
