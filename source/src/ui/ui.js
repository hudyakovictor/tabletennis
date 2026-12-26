/* =====================================================================
   UI — общие блоки: верхний HUD, кнопки-ярлыки, 3D-наклон карточек,
   «держи, чтобы купить», сегмент-табы со скользящей плашкой.
   ===================================================================== */
const UI = {
  cleanups: new WeakMap(),
  own(el, cleanup) {
    const root = el.closest('.screen,.sheet-wrap') || el;
    const list = this.cleanups.get(root) || []; this.cleanups.set(root, list);
    let active = true;
    const dispose = () => { if (!active) return; active = false; cleanup(); };
    list.push(dispose); return dispose;
  },
  dispose(el) {
    const list = this.cleanups.get(el) || []; this.cleanups.delete(el);
    list.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
  },
  localize(el) { $$('[data-l10n]', el).forEach((node) => { node.innerHTML = t(node.dataset.l10n); }); },
  refreshHud(el) {
    $$('[data-label]', el).forEach(node => node.setAttribute('aria-label', t(node.dataset.label)));
    $$('[data-cur] .v', el).forEach((node) => { node.textContent = fmt(S[node.closest('[data-cur]').dataset.cur]); });
  },
  /* Это локальная лента доступных игровых наград, а не обещание системных
     push-уведомлений: автономная игра не имеет сервера push-подписки. */
  notices() {
    const items = [];
    if (Date.now() >= (S.freeAt || 0)) items.push({ icon: 'gift', title: t('hub.dailyGift'), detail: t('hub.giftReady'), action: 'gifts' });
    const chests = (Array.isArray(S.chests) ? S.chests : []).filter((c) => c && c.state === 'ready').length;
    if (chests) items.push({ icon: 'lock', title: t('notices.chests'), detail: t('notices.chestsDetail', { n: chests }), action: 'gifts' });
    const quests = Daily.ready();
    if (quests) items.push({ icon: 'quest', title: t('hub.questsTitle'), detail: t('notices.questsDetail', { n: quests }), action: 'quests' });
    return items;
  },
  refreshNotifications() {
    const count = this.notices().length;
    $$('.notice-count').forEach((badge) => { badge.hidden = !count; badge.textContent = count || ''; });
  },
  sheetHeading(key) {
    return `<div class="sheet-heading"><h2 class="h1">${t(key)}</h2><button class="shell-link" data-sheet-close aria-label="${t('notices.close')}">${Art.icon('x', { fill: 'none' })}</button></div>`;
  },
  openRewards() {
    ClubRewards.settleChests();
    const items = this.notices();
    const rows = items.map(item => `<button class="notice-row" data-notice="${item.action}">
        <span class="notice-icon">${Art.icon(item.icon, { c: 'currentColor', fill: 'none' })}</span>
        <span class="notice-copy"><b>${item.title}</b><small>${item.detail}</small></span>
        <span class="notice-arrow" aria-hidden="true">›</span></button>`).join('');
    // Timed and empty slots and unfinished quests are still useful with no claimable reward.
    const more = [['gifts', 'hub.giftsTitle'], ['quests', 'hub.questsTitle']].filter(([action]) => !items.some(item => item.action === action));
    Sheet.open(`<div class="notice-head"><div><span class="notice-kicker">${t('desk.club')}</span><h2 class="h1">${t('desk.rewards')}</h2></div>
        <button class="notice-close" data-notice-close aria-label="${t('notices.close')}">${Art.icon('x', { c: 'currentColor', fill: 'none' })}</button></div>
      <div class="notice-list">${rows || `<p class="notice-empty">${t('notices.empty')}</p>`}</div>
      <div class="club-directory">${more.map(([id, key]) => `<button data-reward-section="${id}">${t(key)}<span aria-hidden="true">›</span></button>`).join('')}</div>`, {
      cls: 'reward-sheet', onOpen: (wrap) => wrap.addEventListener('click', (e) => {
        if (e.target.closest('[data-notice-close]')) { Sheet.close(); return; }
        const row = e.target.closest('[data-notice],[data-reward-section]'); if (!row) return;
        if ((row.dataset.notice || row.dataset.rewardSection) === 'gifts') ClubRewards.giftsSheet(); else ClubRewards.questSheet();
      })
    });
    this.refreshNotifications();
  },
  equipRacket(id) {
    const item = Catalog.byId(id);
    if (!item || item.kind !== 'racket' || !S.owned.includes(id)) return false;
    if (S.equipped.racket !== id) {
      S.equipped.racket = id; saveNow();
      if (GameHost.ready) GameHost.send('equip', { equipped: Catalog.equipPayload() });
      haptic('select'); toast(t('shop.equipped', { name: itemName(item) }), 'check');
    }
    return true;
  },
  hud({ title, wallet = false, settings = false } = {}) {
    const button = (action, icon, key) => `<button class="shell-link" data-act="${action}" data-label="${key}" aria-label="${t(key)}" data-press>${Art.icon(icon, { fill: 'none' })}</button>`;
    return `<header class="hud shell-head"><nav class="shell-bar">
      ${button('back', 'back', 'common.back')}
      ${title ? `<b class="shell-title" data-l10n="${title}" aria-current="page">${t(title)}</b>` : ''}
      <span class="shell-spacer"></span>
      ${wallet ? this.wallet() : ''}${settings ? button('settings', 'gear', 'nav.settings') : ''}
    </nav></header>`;
  },
  wallet() {
    return ['coins','gems'].map(k => `<span class="shell-balance" data-cur="${k}" title="${t('cur.' + k + 'Word')}"><span class="ci" aria-hidden="true">${k === 'coins' ? Art.coin(18) : Art.gem(18)}</span><span class="sr-only" data-l10n="cur.${k}Word">${t('cur.' + k + 'Word')}</span><span class="v num">${fmt(S[k])}</span></span>`).join('');
  },
  bindHud(el) {
    const click = (e) => {
      const a = e.target.closest('[data-act]'); if (!a) return;
      const k = a.dataset.act;
      if (k === 'back') Router.back();
      if (k === 'profile') Router.go('profile');
      if (k === 'settings') openSettings();
      if (k === 'rewards') this.openRewards();
    };
    el.addEventListener('click', click);
    return this.own(el, () => el.removeEventListener('click', click));
  },

  /* 3D-наклон карточки: указатель или гироскоп, со светом-бликом */
  tilt(el, max = 10) {
    if (!el || (typeof effectiveReducedMotion === 'function' ? effectiveReducedMotion() : S.rm)) return () => {};
    el.style.transformStyle = 'preserve-3d';
    let raf = 0, tx = 0, ty = 0, cx = 0, cy = 0;
    const tick = () => { cx = lerp(cx, tx, .15); cy = lerp(cy, ty, .15); el.style.transform = `perspective(700px) rotateX(${cy}deg) rotateY(${cx}deg)`; el.style.setProperty('--mx', (50 + cx * 4) + '%'); el.style.setProperty('--my', (50 - cy * 4) + '%'); if (Math.abs(cx - tx) + Math.abs(cy - ty) > .05) raf = requestAnimationFrame(tick); else raf = 0; };
    const go = () => { if (!raf) raf = requestAnimationFrame(tick); };
    const move = (e) => { const r = el.getBoundingClientRect(); tx = ((e.clientX - r.left) / r.width - .5) * 2 * max; ty = -((e.clientY - r.top) / r.height - .5) * 2 * max; go(); };
    const reset = () => { tx = 0; ty = 0; go(); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerleave', reset); el.addEventListener('pointerup', reset);
    return this.own(el, () => { cancelAnimationFrame(raf); el.removeEventListener('pointermove', move); el.removeEventListener('pointerleave', reset); el.removeEventListener('pointerup', reset); });
  },

  /* держи, чтобы подтвердить (защита от случайной покупки) */
  hold(btn, ms, onDone) {
    let t0 = 0, raf = 0, timer = 0, done = false, active = true, holding = false; const fill = btn.querySelector('.hold-fill');
    const frame = (now) => {
      if (!active || !holding || !btn.isConnected || btn.disabled) { stop(); return; }
      const p = clamp((now - t0) / ms, 0, 1); fill.style.transform = `scaleX(${p})`;
      if (Math.floor(p * 10) !== Math.floor((p - .016) * 10)) { Sfx.hold(p); haptic('select'); }
      if (p >= 1) { done = true; holding = false; raf = 0; btn.classList.remove('holding'); if (onDone() === false) { done = false; stop(); } return; }
      raf = requestAnimationFrame(frame);
    };
    const start = (e) => { if (!active || done || holding || btn.disabled || (e.type === 'pointerdown' && e.button !== 0)) return; clearTimeout(timer); fill.style.transition = ''; t0 = performance.now(); holding = true; btn.classList.add('holding'); raf = requestAnimationFrame(frame); };
    const stop = () => { cancelAnimationFrame(raf); raf = 0; holding = false; if (!done) { fill.style.transition = 'transform .3s'; fill.style.transform = 'scaleX(0)'; clearTimeout(timer); timer = setTimeout(() => (fill.style.transition = ''), 300); btn.classList.remove('holding'); } };
    const down = (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!e.repeat) start(e); } };
    const up = (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); stop(); } };
    btn.addEventListener('pointerdown', start); btn.addEventListener('pointerup', stop); btn.addEventListener('pointerleave', stop); btn.addEventListener('pointercancel', stop);
    btn.addEventListener('keydown', down); btn.addEventListener('keyup', up); btn.addEventListener('blur', stop);
    return this.own(btn, () => {
      active = false; cancelAnimationFrame(raf); clearTimeout(timer); btn.classList.remove('holding'); fill.style.transition = ''; fill.style.transform = 'scaleX(0)';
      btn.removeEventListener('pointerdown', start); btn.removeEventListener('pointerup', stop); btn.removeEventListener('pointerleave', stop); btn.removeEventListener('pointercancel', stop);
      btn.removeEventListener('keydown', down); btn.removeEventListener('keyup', up); btn.removeEventListener('blur', stop);
    });
  },

  seg(el, onChange) {
    const pill = el.querySelector('.pill'); const btns = $$('button', el);
    const place = (b) => { pill.style.left = b.offsetLeft + 'px'; pill.style.width = b.offsetWidth + 'px'; };
    btns.forEach((b) => b.setAttribute('aria-pressed', String(b.classList.contains('on'))));
    const raf = requestAnimationFrame(() => place(el.querySelector('button.on') || btns[0]));
    const click = (e) => { const b = e.target.closest('button'); if (!b || b.classList.contains('on')) return; btns.forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }); place(b); Sfx.tab(); haptic('select'); onChange && onChange(b.dataset.v); };
    el.addEventListener('click', click);
    return this.own(el, () => { cancelAnimationFrame(raf); el.removeEventListener('click', click); });
  },

  /* сплит-текст для побуквенной анимации */
  split(s, cls = 'ch') { return [...s].map((c, i) => `<span class="${cls}" style="--i:${i}">${c === ' ' ? '&nbsp;' : c}</span>`).join(''); }
};

/* таймер-строка */
function fmtLeft(ms) { return I18n.left(ms); }
