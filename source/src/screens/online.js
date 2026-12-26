/* =====================================================================
   ONLINE — матч с другом. Сетевой частью движет движок (команды net и
   события net), оболочка показывает статус, код комнаты, пинг и приглашение.
   Адрес реле берётся из адреса страницы (GameHost.relayUrl), поэтому ссылка
   для друга — просто адрес игры + ?room=КОД.
   ===================================================================== */
const Net = { st: 'idle', room: '', side: 0, ping: 0, err: '', code: '', over: null, hud: null };
/* Код комнаты — строго 5 символов A-Z0-9 (так валидирует реле). Пропускать
 * в разметку что-то другое нельзя: ссылка ?room= приходит извне. */
const netCode = (v) => {
  const c = String(v || '').trim().toUpperCase();
  return /^[A-Z0-9]{5}$/.test(c) ? c : '';
};
const netEsc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/* Шаринг в чат Telegram: внутри Mini App — нативный t.me/share (открывает
 * выбор чата), снаружи — системный share-лист. false значит «показать
 * фолбэк с копированием ссылки». Текст и ссылка раздельно: t.me/share
 * подставляет их в черновик сообщения. */
const netShare = (text, url) => {
  const w = TGX.w;
  if (w && typeof w.openTelegramLink === 'function') {
    try { w.openTelegramLink('https://t.me/share/url?url=' + encodeURIComponent(url) + (text ? '&text=' + encodeURIComponent(text) : '')); return true; }
    catch (e) { /* нативный шаринг недоступен — пробуем веб-пути */ }
  }
  if (navigator.share) { navigator.share({ text, url }).then(() => {}, () => {}); return true; }
  return false;
};

Router.def('online', {
  full: true, mood: 'arena',
  render() {
    return `${UI.hud({ title: 'desk.friendRoom' })}<div class="scroll net" id="netBody"></div>`;
  },
  mount(el, data) {
    UI.bindHud(el);
    this.el = el; this.alive = true;
    this.off = GameHost.on((m) => {
      if (m.type === 'net') this.onNet(m);
      else if (m.type === 'onlineHud') this.onHud(m.snapshot);
      else if (m.type === 'matchEnd' && Net.st === 'match') this.onOver(m);
    });
    GameHost.ensure();
    Net.code = netCode(data?.room);
    this.paint();
    /* пинг считает движок (ping/pong раз в 2 с), здесь только спрашиваем статус */
    this.iv = setInterval(() => { if (this.alive && GameHost.ready) GameHost.send('net', { cmd: 'status' }); }, 2000);
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const k = b.dataset.act;
      haptic('medium'); Sfx.soft();
      if (k === 'create') { Net.st = 'connecting'; Net.err = ''; Net.hud = null; this.paint(); GameHost.send('net', { cmd: 'create' }); }
      if (k === 'join') {
        const code = netCode((el.querySelector('#netIn') || {}).value);
        if (!code) { Net.err = t('net.badCode'); this.paint(); return; }
        Net.st = 'connecting'; Net.code = code; Net.hud = null; this.paint(); GameHost.send('net', { cmd: 'join', code });
      }
      if (k === 'invite') this.invite(b);
      if (k === 'share') this.share(b);
      if (k === 'again') { Net.over = null; Net.hud = null; Net.st = 'idle'; Net.room = ''; Net.code = ''; GameHost.send('net', { cmd: 'leave' }); this.paint(); }
      if (k === 'leave') { Net.st = 'idle'; Net.room = ''; Net.code = ''; Net.err = ''; Net.hud = null; GameHost.send('net', { cmd: 'leave' }); this.paint(); }
      if (k === 'exit') this.quitMatch();
    });
    /* глубокая ссылка с кодом: друг не должен вводить его руками */
    if (Net.code) { Net.st = 'connecting'; this.paint(); GameHost.send('net', { cmd: 'join', code: Net.code }); }
  },
  onNet(m) {
    // Status polls can arrive after matchEnd; keep the result visible until
    // the player explicitly chooses a new room or exits.
    if (!this.alive || Net.over) return;
    if (m.msg) Net.err = String(m.msg);
    const room = netCode(m.room);
    if (room) { Net.room = room; Net.code = room; }
    if (Number.isFinite(m.latency)) Net.ping = m.latency;
    if (m.side === 1 || m.side === -1) Net.side = m.side;
    if (m.st) Net.st = m.st;
    this.el.classList.toggle('net-playing', Net.st === 'match');
    if (Net.st === 'match') { GameHost.show(true); TGX.guard(true); }
    else GameHost.show(false);
    this.paint();
  },
  onOver(m) {
    Net.over = { won: !!m.won, score: netEsc((m.score || []).join(':')) };
    Net.st = 'over';
    GameHost.send('outro'); GameHost.show(false); TGX.guard(false);
    this.el.classList.remove('net-playing'); this.paint();
  },
  onHud(snapshot) {
    if (!this.alive || Net.over || !snapshot || snapshot.schema !== 1 || !snapshot.matchId ||
        !Array.isArray(snapshot.score) || snapshot.score.length !== 2 ||
        !snapshot.score.every(n => Number.isSafeInteger(n) && n >= 0) || !Number.isSafeInteger(snapshot.seq)) return;
    if (Net.hud?.matchId === snapshot.matchId && Net.hud.seq >= snapshot.seq) return;
    Net.hud = snapshot;
    if (Net.st === 'match') this.paint();
  },
  quitMatch() {
    GameHost.send('net', { cmd: 'leave' });
    GameHost.send('attract');
    GameHost.show(false);
    TGX.guard(false);
    Net.st = 'idle'; Net.room = ''; Net.code = ''; Net.err = ''; Net.over = null; Net.hud = null;
    Router.go('hub');
  },
  invite(btn) {
    const link = location.href.split('?')[0].split('#')[0] + '?room=' + Net.code;
    if (netShare('', link)) return;
    const show = () => { btn.textContent = t('net.copied'); setTimeout(() => this.paint(), 1200); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(show, () => prompt(t('net.linkPh'), link));
    else prompt(t('net.linkPh'), link);
  },
  share(btn) {
    const link = location.href.split('?')[0].split('#')[0];
    const text = t('net.shareText', { score: Net.over.score });
    if (netShare(text, link)) return;
    const full = text + ' ' + link;
    const show = () => { btn.textContent = t('net.copied'); setTimeout(() => this.paint(), 1200); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(full).then(show, () => prompt(t('net.linkPh'), full));
    else prompt(t('net.linkPh'), full);
  },
  paint() {
    if (!this.alive || !this.el) return;
    const body = this.el.querySelector('#netBody'); if (!body) return;
    const relay = GameHost.relayUrl();
    const head = (chip) => `<div class="pg-head rise" style="--d:0"><div class="h1">${t('net.title')}</div>${chip}</div>`;

    if (Net.st === 'match') {
      if (!this.hud) {
        body.innerHTML = `<div class="match-hud-slot net-hud-slot"></div><div class="net-live">
          <span class="net-meta"></span><span class="net-ping num"></span>
          <button class="net-exit pe" data-act="exit" aria-label="${t('common.exit')}" title="${t('common.exit')}">${Art.icon('x', { c: 'currentColor', fill: 'none', sw: 2.2 })}</button></div>`;
        this.hud = MatchHUD.mount(body.querySelector('.net-hud-slot'));
      }
      body.querySelector('.net-meta').textContent = `${t('net.roomCap')} ${Net.code} · ${t(Net.side === 1 ? 'net.host' : 'net.guest')}`;
      body.querySelector('.net-ping').textContent = `${Net.ping || '—'} ${t('net.ms')}`;
      if (Net.hud) this.hud.update(Net.hud, { t, names: [S.name, t('hud.far')], reducedMotion: effectiveReducedMotion() });
      return;
    }
    if (this.hud) { this.hud.dispose(); this.hud = null; }
    if (Net.over) {
      body.innerHTML = head(`<span class="chip">${t('net.score')} <b class="num">${Net.over.score}</b></span>`) +
        `<div class="pnl net-card rise" style="--d:1">
          <div class="net-note">${t(Net.over.won ? 'net.won' : 'net.lost')}</div>
          <button class="b3 gold" data-act="share" data-l10n="net.share">${t('net.share')}</button>
          <button class="b3 dark" data-act="again">${t('net.again')}</button>
          <button class="b3 dark" data-act="exit">${t('common.exit')}</button></div>`;
      return;
    }
    const wait = Net.st === 'assigned' || Net.st === 'waiting';
    const open = Net.st === 'idle' || Net.st === 'error' || Net.st === 'closed' || Net.st === 'peerleft' || Net.st === 'lobby';
    const note = Net.st === 'error' && Net.err ? Net.err : t('net.st.' + Net.st);
    const ping = `${Net.ping || '—'} ${t('net.ms')}`;
    // A status poll must not replace the focused input or dismiss the mobile keyboard.
    if (open) {
      if (body.dataset.lang !== I18n.lang || !body.querySelector('#netIn')) {
        const code = body.querySelector('#netIn')?.value || '';
        body.innerHTML = `<section class="room-entry"><span class="room-emblem" aria-hidden="true">${Art.icon('users')}</span><h1>${t('desk.roomTitle')}</h1><p class="net-note" role="status"></p>
          <button class="arena-confirm" data-act="create">${Art.icon('plus')}${t('net.create')}</button>
          <div class="room-join"><label for="netIn">${t('net.codePh')}</label><div><input id="netIn" class="net-in num" maxlength="5" autocapitalize="characters" autocomplete="off" spellcheck="false"><button data-act="join">${t('net.join')}</button></div></div>
          <details><summary>${t('desk.connection')}</summary><p>${t('net.relay')} · ${netEsc(relay ? relay.replace(/^wss?:\/\//, '') : t('net.relayNone'))}</p></details></section>
          <div class="pnl inset net-relay rise" style="--d:2"><span>${Art.icon('info', { c: '#9BE8FF' })}</span>
            <p>${t('net.relay')} <b class="num">${netEsc(relay ? relay.replace(/^wss?:\/\//, '') : t('net.relayNone'))}</b></p></div>
          <ol class="room-steps rise" style="--d:3">
            <li><b class="num">1</b><span>${t('net.step1')}</span></li>
            <li><b class="num">2</b><span>${t('net.step2')}</span></li>
            <li><b class="num">3</b><span>${t('net.step3')}</span></li></ol>`;
        body.querySelector('#netIn').value = code; body.dataset.lang = I18n.lang;
      }
      body.querySelector('.net-note').textContent = note; return;
    }
    body.dataset.lang = I18n.lang;
    body.innerHTML = head(`<span data-latency class="chip ${wait ? 'gold' : ''}">${ping}</span>`) +
      `<div class="pnl net-card rise" style="--d:1">
        <div class="cap">${t('net.roomCap')}</div>
        <div class="net-code num">${Net.code || '— · — · — · — · —'}</div>
         <div class="net-note">${netEsc(note)}</div>
        ${wait ? `<button class="b3 gold" data-act="invite">${t('net.invite')}</button>
          <button class="b3 dark" data-act="leave">${t('net.leave')}</button>` : ''}
      </div>
      <div class="pnl inset net-relay rise" style="--d:2"><span>${Art.icon('info', { c: '#9BE8FF' })}</span>
        <p>${t('net.relay')} <b class="num">${netEsc(relay ? relay.replace(/^wss?:\/\//, '') : t('net.relayNone'))}</b></p></div>`;
  },
  refreshLocale(el) { UI.localize(el.querySelector('.shell-head')); UI.refreshHud(el); this.paint(); },
  leave() { this.alive = false; clearInterval(this.iv); if (this.off) this.off(); this.hud?.dispose(); this.hud = null; GameHost.show(false); TGX.guard(false); },
  onBack() {
    this.quitMatch();
  }
});
