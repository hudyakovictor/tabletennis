Router.def('train', {
  full: true, mood: 'battle', game: true,
  render() {
    return `<div class="academy">
      <div class="academy-menu"><header class="academy-head safe-top"><div><span class="cap">${t('academy.studio')}</span><h1 class="h-display">${t('academy.title')}</h1></div>
        <button class="ib" data-act="exit" aria-label="${t('train.exit')}">${Art.icon('x')}</button></header>
        <div class="academy-scroll scroll"><div class="academy-content" aria-busy="true"></div></div>
      </div>
      <div class="mx tx live academy-live" hidden><section class="tc" aria-live="polite"><span class="tc-step"></span>
        <b class="tc-title"></b><p class="tc-text"></p></section>
        <div class="academy-tools pe"><button class="ib academy-tool" data-act="pause" aria-label="${t('match.pause')}">${Art.icon('pause')}</button>
          <button class="ib academy-tool" data-act="menu" aria-label="${t('academy.selectStroke')}">${Art.icon('home')}</button></div>
        <section class="academy-last-ball" hidden aria-labelledby="academy-last-label"><span class="cap" id="academy-last-label"></span>
          <p id="academy-last-reason"></p><small class="academy-reading"></small><p class="academy-retry-status" role="status"></p>
          <div class="academy-retry-actions"><button class="b3 green" data-act="retry" aria-describedby="academy-last-label academy-last-reason">${t('train.retry')}</button>
            <button data-act="finish">${t('academy.finish')}</button></div></section></div>
      <div class="academy-overlay" hidden><section class="pnl academy-dialog" role="dialog" aria-modal="true" aria-labelledby="academy-dialog-title" tabindex="-1"></section></div>
    </div>`;
  },
  mount(el, data) {
    this.el = el; this.alive = true; this.requestId = this.sessionId = this.pending = this.last = this.lastMiss = this.overlay = null;
    this.group = 'rally'; this.choices = { rally: 'DRIVE', serve: 'SERVE_NO_SPIN' }; this.resumeStroke = data?.strokeId; this.error = this.recovered = false;
    this.menu = el.querySelector('.academy-menu'); this.live = el.querySelector('.academy-live');
    this.note = el.querySelector('.academy-last-ball');
    this.cover = el.querySelector('.academy-overlay'); this.dialog = el.querySelector('.academy-dialog');
    this.click = e => {
      const b = e.target.closest('button'); if (!b || b.disabled || Sheet.cur) return;
      const { act, group, choice } = b.dataset;
      if (act === 'exit') { Router.go('hub'); return; }
      if (act === 'menu') { this.toMenu(); return; }
      if (act === 'pause') { this.pause(); return; }
      if (act === 'settings' && this.overlay === 'pause') { openSettings(); return; }
      if (['retry', 'resume', 'finish'].includes(act)) { this.action(act); return; }
      if (act === 'serve') { this.toMenu(); this.group = 'serve'; this.choices.serve = 'SERVE_NO_SPIN'; this.updateMenu(true); return; }
      if (this.requestId) return;
      if (act === 'open') this.openSession();
      if (group || choice) {
        if (group) this.group = group; else this.choices[this.group] = choice;
        this.updateMenu(true);
      }
    };
    this.keepFocus = e => { if (this.overlay === 'retry' && !e.target.closest('button')) e.preventDefault(); };
    this.keys = e => {
      if (Sheet.cur) return;
      if (e.key === 'Escape') { e.preventDefault(); this.onBack(); return; }
      if (this.overlay === 'retry' && e.repeat && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); return; }
      if (e.key !== 'Tab' || this.cover.hidden) return;
      const buttons = this.dialog.querySelectorAll('button:not(:disabled)');
      if (!buttons.length) { e.preventDefault(); return; }
      const first = buttons[0], last = buttons[buttons.length - 1];
      if (e.shiftKey && [this.dialog, first].includes(document.activeElement)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    el.addEventListener('click', this.click); el.addEventListener('keydown', this.keys); el.addEventListener('pointerdown', this.keepFocus);
    this.off = GameHost.on(m => this.onMsg(m));
    TGX.fullscreen(true); TGX.guard(false); GameHost.ensure(); GameHost.show(false); GameHost.send('quiet', { on: true });
    this.updateMenu();
  },
  esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]); },
  selected() { return GameHost.trainingCatalog?.find(s => s.id === this.choices[this.group]); },
  updateMenu(focus = false) {
    if (this.requestId) return;
    const C = GameHost.trainingCatalog, host = this.menu.querySelector('.academy-content');
    this.menu.hidden = false; this.live.hidden = true;
    const loading = !GameHost.ready && !C && !this.error;
    host.setAttribute('aria-busy', String(loading));
    if (!C?.length || this.error) {
      host.innerHTML = `<p class="academy-loading" role="status">${t(loading ? 'academy.loading' : 'academy.unavailable')}</p>`; return;
    }
    if (this.resumeStroke) {
      const last = C.find(s => s.id === this.resumeStroke); this.resumeStroke = null;
      if (last) { this.group = last.type; this.choices[last.type] = last.id; }
    }
    const list = C.filter(s => s.type === this.group), item = this.selected() || list[0];
    if (!item) return;
    this.choices[this.group] = item.id;
    const practiced = id => S.training?.lessons?.[id]?.practiced === true;
    const expanded = !focus && host.querySelector('.academy-library')?.open;
    const btns = ['rally', 'serve'].map(group => `<button data-group="${group}" aria-pressed="${group === this.group}">${t('academy.group.' + group)}</button>`).join('');
    host.innerHTML = `<div class="academy-lanes" role="group" aria-label="${t('academy.selectStroke')}">${btns}</div>
      <section class="pnl academy-selection" data-current-stroke="${item.id}"><div class="academy-kicker"><span class="cap">${t('academy.drill')}</span><span class="academy-index num">${String(C.indexOf(item) + 1).padStart(2, '0')} / ${C.length}</span></div>
        <div class="academy-technique"><span class="academy-drill-art" aria-hidden="true">${StrokeIcons.create(item.id).outerHTML}</span><div><h2>${this.esc(item.title)}</h2><p class="academy-goal">${this.esc(item.desc)}</p></div></div><p class="academy-rule">${t('academy.goal.' + item.type)}</p>
        <button class="b3 green block" data-act="open">${Art.icon('play')}${t('train.startPractice')}</button></section>
      <details class="academy-library" ${expanded ? 'open' : ''}><summary><b>${t('academy.selectStroke')}</b><small>${t('academy.logged', { n: C.filter(s => practiced(s.id)).length, total: C.length })}</small></summary>
      <div class="academy-picks" role="group" aria-label="${t('academy.selectStroke')}">${list.map(s => `<button class="academy-pick" data-choice="${s.id}" aria-pressed="${s.id === item.id}">
         ${StrokeIcons.create(s.id).outerHTML}<b>${this.esc(s.title)}</b>${practiced(s.id) ? `<span class="academy-stamp" aria-label="${t('train.ok')}">${Art.icon('check')}</span>` : ''}</button>`).join('')}</div></details>`;
    if (focus) { this.menu.querySelector('.academy-scroll').scrollTop = 0; host.querySelector('[data-act=open]').focus({ preventScroll: true }); }
  },
  openSession() {
    const item = this.selected(); if (!item) return;
    const id = GameHost.send('train', { mode: 'stroke', strokeId: item.id });
    if (!Number.isSafeInteger(id)) { this.error = true; this.updateMenu(); return; }
    this.requestId = id; this.menu.hidden = true; this.live.hidden = false; TGX.guard(true);
    GameHost.show(true); GameHost.send('mute', { on: !S.sfx }); GameHost.send('quiet', { on: false });
    this.panel('loading');
  },
  action(action) {
    if (this.pending || !this.sessionId || (action !== 'resume' && this.last?.phase !== 'result')) return;
    const id = GameHost.send('trainAction', { action, requestId: this.requestId, sessionId: this.sessionId });
    if (!Number.isSafeInteger(id)) return;
    this.pending = { id, action };
    const controls = this.overlay === 'retry' ? this.note : this.dialog;
    controls.querySelectorAll('button:not([data-act=menu])').forEach(b => { b.disabled = true; });
    if (controls === this.note) controls.querySelector('[role=status]').textContent = t('train.actionPending');
  },
  onMsg(m) {
    if (m.type === 'error' && !GameHost.ready) { this.updateMenu(); return; }
    if (m.type === 'ready' || m.type === 'trainingCatalog') {
      if (this.requestId && m.recovery?.type === 'train') {
        this.requestId = m.recovery.requestId; this.last = this.lastMiss = this.sessionId = this.pending = null; this.recovered = true; this.panel('loading');
      } else if (this.requestId) this.draw(); else this.updateMenu();
      return;
    }
    if (!this.requestId) return;
    if (m.type === 'paused' && m.v && !m.host && this.last?.phase === 'live') { this.pause(); return; }
    if (m.requestId !== this.requestId || this.sessionId && m.sessionId && m.sessionId !== this.sessionId) return;
    if (m.type === 'trainError') { this.toMenu(); this.error = true; this.updateMenu(); return; }
    if (m.type === 'train') {
      this.last = m; this.sessionId = m.sessionId;
      if (!this.pending) this.draw();
    } else if (m.type === 'trainDone') { this.pending = null; this.last = m; this.panel('summary'); }
    else if (m.type === 'trainActionAck' && this.pending?.id === m.actionId) {
      const action = this.pending.action;
      this.pending = null;
      if (m.accepted) { this.recovered = false; if (this.overlay === 'pause') this.panel(null); this.draw(); }
      else {
        this.panel(this.overlay);
        const controls = this.overlay === 'retry' ? this.note : this.dialog;
        controls.querySelector('[role=status]').textContent = t('train.actionRejected');
        controls.querySelector(`[data-act=${action}]`)?.focus({ preventScroll: true });
      }
    }
  },
  draw() {
    const m = this.last, item = this.selected(); if (!m || !item || this.pending) return;
    this.live.dataset.cue = m.cue;
    this.live.querySelector('.tc-step').textContent = t('academy.ballNo', { n: m.attemptNo });
    this.live.querySelector('.tc-title').textContent = item.title;
    const key = m.cue === 'strike' ? (item.type === 'serve' ? 'strikeServe' : 'strikeRally') : m.cue;
    this.live.querySelector('.tc-text').textContent = t('academy.cue.' + key) + (m.cue === 'strike' ? ' ' + item.desc : '');
    if (m.phase === 'result') this.lastMiss = m.feedback.code === 'counted' ? null : m;
    if (this.lastMiss) {
      const f = this.lastMiss.feedback, played = GameHost.trainingCatalog.find(s => s.id === f.strokeId);
      this.note.querySelector('.cap').textContent = t('academy.lastBall', { n: this.lastMiss.attemptNo, stroke: item.title });
      const reason = this.note.querySelector('#academy-last-reason'); reason.dataset.feedback = f.code;
      const code = f.code === 'miss' && item.type === 'serve' ? 'missServe' : f.code;
      reason.textContent = t('academy.feedback.' + code, { stroke: played?.title || f.strokeId, tip: item.desc });
      this.note.querySelector('.academy-reading').textContent = Number.isFinite(f.speed) && Number.isFinite(f.spin)
        ? t('academy.measured', { kmh: Math.round(f.speed), rps: Math.round(f.spin) }) : '';
    }
    if (m.phase === 'result') this.panel(this.lastMiss ? 'retry' : 'feedback');
    else if (m.phase === 'done') this.panel('summary');
    else if (this.overlay === 'pause' || this.recovered) this.panel('pause');
    else this.panel(null);
  },
  panel(kind) {
    const changed = this.overlay !== kind, retry = kind === 'retry';
    if (changed && (retry || this.overlay === 'retry') && GameHost.frame) GameHost.frame.inert = retry;
    this.overlay = kind; this.cover.hidden = !kind || retry; this.live.inert = !this.cover.hidden;
    this.live.toggleAttribute('data-await-retry', retry); this.note.hidden = !this.lastMiss || !this.cover.hidden;
    if (this.cover.hidden) {
      this.dialog.replaceChildren(); delete this.cover.dataset.panel;
      this.note.querySelector('[role=status]').textContent = '';
      if (retry) this.note.querySelectorAll('button').forEach(b => { b.disabled = false; });
      if (changed && this.requestId) (retry ? this.note.querySelector('[data-act=retry]') : GameHost.frame)?.focus({ preventScroll: true });
      return;
    }
    this.cover.dataset.panel = kind;
    const m = this.last, f = m?.feedback, item = this.selected();
    const button = (act, label, primary = false) => `<button class="b3 ${primary ? 'green' : 'dark'} block" data-act="${act}">${t(label)}</button>`;
    let title, body = '', actions, status = '';
    if (kind === 'loading') { title = t('train.loadingLesson'); actions = button('menu', 'academy.selectStroke'); }
    if (kind === 'pause') {
      title = t('match.pause'); body = `<p>${this.esc(item.desc)}</p>`; status = t(this.recovered ? 'academy.recovered' : 'train.pauseHint');
      actions = button('resume', 'common.resume', true) + button('menu', 'academy.selectStroke') + button('settings', 'nav.settings');
    }
    if (kind === 'feedback') {
      title = t('train.ok'); body = `<p class="academy-verdict" data-feedback="counted">${t('academy.feedback.counted')}</p>`;
      if (Number.isFinite(f.speed) && Number.isFinite(f.spin)) status = t('academy.measured', { kmh: Math.round(f.speed), rps: Math.round(f.spin) });
      actions = button('finish', 'academy.finish', true) + button('retry', 'train.retry');
    }
    if (kind === 'summary') {
      title = t('train.practiceComplete'); body = `<p class="academy-verdict">${t('academy.tally', { correct: m.correct, attempts: m.attempts })}</p>`;
      status = t(m.correct ? 'academy.recorded' : 'academy.notRecorded');
      actions = (item.type === 'rally' ? button('serve', 'academy.toServe', true) : '') + button('menu', 'academy.selectStroke', item.type === 'serve') + button('exit', 'train.exit');
    }
    this.dialog.innerHTML = `<header class="academy-dialog-head"><span class="cap">${this.esc(item?.title)}</span><h2 id="academy-dialog-title">${title}</h2></header>
      <div class="academy-dialog-scroll">${body}<p class="academy-action-status" role="status">${status}</p></div><footer class="academy-dialog-actions">${actions}</footer>`;
    if (changed) this.dialog.focus({ preventScroll: true });
  },
  pause() { if (this.last?.phase === 'live' && !this.pending) { GameHost.send('pause'); this.panel('pause'); } },
  toMenu() {
    if (this.requestId) GameHost.send('quit');
    this.requestId = this.sessionId = this.pending = this.last = this.lastMiss = null; this.recovered = this.error = false;
    this.panel(null); GameHost.show(false); GameHost.send('quiet', { on: true }); TGX.guard(false); this.updateMenu(true);
  },
  refreshLocale() { I18n.localizeDOM(this.el, this.render()); if (this.requestId) this.draw(); else this.updateMenu(); },
  onBack() { if (this.requestId) this.toMenu(); else Router.go('hub'); },
  leave() {
    this.alive = false; this.off(); this.el.removeEventListener('click', this.click); this.el.removeEventListener('keydown', this.keys); this.el.removeEventListener('pointerdown', this.keepFocus);
    if (this.overlay === 'retry' && GameHost.frame) GameHost.frame.inert = false;
    if (this.requestId) GameHost.send('quit'); this.requestId = this.sessionId = this.pending = null; GameHost.show(false); TGX.guard(false);
  },
});
