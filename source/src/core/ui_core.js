/* ---------- кнопки: нажатие = звук + хаптика + сжатие ---------- */
document.addEventListener('pointerdown', (e) => {
  Sfx.unlock();
  const b = e.target.closest('.b3,.ib,[data-press]');
  if (b) { b.classList.add('pressed'); haptic('light'); }
}, { passive: true });
const unpress = () => $$('.pressed').forEach((b) => b.classList.remove('pressed'));
document.addEventListener('pointerup', unpress, { passive: true });
document.addEventListener('pointercancel', unpress, { passive: true });
document.addEventListener('click', (e) => {
  const b = e.target.closest('.b3,.ib,[data-press]');
  if (b && !b.hasAttribute('data-silent')) Sfx.tap();
}, true);

/* ---------- числовой тикер с «подпрыгиванием» ---------- */
function tickNumber(el, from, to, dur = 900, { prefix = '', suffix = '', onTick } = {}) {
  if (!el) return Promise.resolve();
  return new Promise((res) => {
    const t0 = performance.now(); let last = from, tickK = 0;
    const step = (now) => {
      if (!el.isConnected) { res(); return; }
      const t = clamp((now - t0) / dur, 0, 1); const v = Math.round(lerp(from, to, easeOut(t)));
      if (v !== last) { el.textContent = prefix + fmt(v) + suffix; last = v; if (onTick && (tickK = (tickK || 0) + 1) % 3 === 0) onTick(v); }
      if (t < 1) requestAnimationFrame(step); else res();
    };
    requestAnimationFrame(step);
  });
}
function bump(el, cls = 'bump') { if (!el) return; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }

/* ---------- toast ---------- */
function toast(html, icon = 'star') {
  const t = document.createElement('div'); t.className = 'toast';
  t.innerHTML = `<span class="ti">${Art.icon(icon)}</span><span>${html}</span>`;
  $('#toasts').appendChild(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 260); }, 2200);
}

/* ---------- полноэкранная вспышка ---------- */
function flash(color = '#fff', peak = .55, dur = 380) {
  const f = $('#flash'); f.style.background = color;
  f.animate([{ opacity: peak }, { opacity: 0 }], { duration: dur, easing: 'cubic-bezier(.16,1,.3,1)' });
}

/* ---------- bottom sheet ---------- */
const Sheet = {
  cur: null, session: null,
  open(html, { onOpen, onClose, cls = '' } = {}) {
    const focus = this.session ? this.session.focus : document.activeElement;
    this.close(true, 'replace');
    const w = document.createElement('div'); w.className = 'sheet-wrap';
    w.innerHTML = `<div class="scrim"></div><div class="sheet ${cls}"><div class="grab"></div><div class="sbody">${html}</div></div>`;
    $('#sheets').appendChild(w); this.cur = w;
    const session = this.session = { focus, onClose, cleanups: [], frames: [], inert: [] };
    const on = (target, event, fn, options) => { target.addEventListener(event, fn, options); session.cleanups.push(() => target.removeEventListener(event, fn, options)); };
    if (effectiveReducedMotion()) w.classList.add('open');
    else session.frames.push(requestAnimationFrame(() => session.frames.push(requestAnimationFrame(() => { if (this.cur === w) w.classList.add('open'); }))));
    on(w.querySelector('.scrim'), 'click', () => { if (this.cur === w) this.close(); });
    on(w, 'click', e => { if (this.cur === w && e.target.closest('[data-sheet-close]')) this.close(); });
    // свайп вниз для закрытия
    const sh = w.querySelector('.sheet'); let y0 = null, dy = 0;
    on(sh, 'pointerdown', (e) => { if (e.target.closest('button,input,select,textarea,a') || (e.target.closest('.sbody') && w.querySelector('.sbody').scrollTop > 0)) return; y0 = e.clientY; dy = 0; sh.style.transition = 'none'; });
    on(sh, 'pointermove', (e) => { if (y0 === null) return; dy = Math.max(0, e.clientY - y0); sh.style.transform = `translateY(${dy}px)`; });
    const end = () => { if (y0 === null) return; y0 = null; sh.style.transition = ''; sh.style.transform = ''; if (dy > 110) this.close(); };
    on(sh, 'pointerup', end); on(sh, 'pointercancel', end);
    sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true'); sh.tabIndex = -1;
    const heading = sh.querySelector('.h1,h1,h2'); if (heading) sh.setAttribute('aria-label', heading.textContent);
    for (const el of [$('#screens'), $('#gamelayer')].filter(Boolean)) { session.inert.push([el, el.inert]); el.inert = true; }
    const focusable = () => $$('button,input,select,textarea,a[href],[tabindex]', sh).filter((el) => !el.matches(':disabled') && el.tabIndex >= 0 && !el.closest('[hidden],[inert]') && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
    const focusFirst = () => (focusable()[0] || sh).focus({ preventScroll: true });
    on(document, 'keydown', (e) => {
      if (this.cur !== w) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); this.close(); return; }
      if (e.key !== 'Tab') return;
      e.stopImmediatePropagation();
      const list = focusable(), first = list[0], last = list[list.length - 1], active = document.activeElement;
      if (!first) { e.preventDefault(); sh.focus(); }
      else if (!sh.contains(active) || (e.shiftKey ? active === first || active === sh : active === last)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
    }, true);
    on(document, 'focusin', (e) => { if (this.cur === w && !sh.contains(e.target)) focusFirst(); });
    Sfx.swoosh(); haptic('soft');
    Router.syncBack();
    try { const cleanup = onOpen && onOpen(w); if (typeof cleanup === 'function') session.cleanups.push(cleanup); } catch (e) { console.error(e); }
    if (this.cur === w) focusFirst();
    return w;
  },
  close(instant, reason = 'close') {
    const w = this.cur, session = this.session; if (!w) return; this.cur = null; this.session = null;
    session.frames.forEach(cancelAnimationFrame);
    session.cleanups.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
    if (typeof UI !== 'undefined' && UI.dispose) UI.dispose(w);
    session.inert.forEach(([el, inert]) => { el.inert = inert; });
    if (instant || effectiveReducedMotion()) w.remove(); else { w.classList.add('closing'); w.style.pointerEvents = 'none'; setTimeout(() => w.remove(), 300); }
    if (reason !== 'replace' && reason !== 'route') Router.syncBack();
    if (reason !== 'replace' && reason !== 'route' && session.focus && session.focus.isConnected && !session.focus.closest('[inert]')) session.focus.focus({ preventScroll: true });
    try { session.onClose && session.onClose(w, reason); } catch (e) { console.error(e); }
  }
};

/* ---------- роутер с хореографией переходов ---------- */
const Router = {
  screens: {}, cur: null, stack: [], busy: false, active: null, repaintPending: false,
  def(id, d) { this.screens[id] = d; },
  _mount(id, el, data) {
    const d = this.screens[id];
    const active = this.active = { id, d, el, data, cleanup: null };
    try { const cleanup = d.mount && d.mount(el, data); if (typeof cleanup === 'function') active.cleanup = cleanup; } catch (e) { console.error(e); }
  },
  _dispose(leaving) {
    const active = this.active; if (!active) return; this.active = null;
    const { d, el, data, cleanup } = active;
    // Mount cleanup is presentation-only; leave owns the route/session exit.
    const fns = new Set([cleanup, d.dispose, leaving && d.leave]);
    fns.forEach((fn) => { if (typeof fn === 'function') try { fn.call(d, el, data); } catch (e) { console.error(e); } });
    if (typeof UI !== 'undefined' && UI.dispose) UI.dispose(el);
  },
  async go(id, { mode = 'auto', data = null, replace = false } = {}) {
    if (this.busy) return; const d = this.screens[id]; if (!d) return;
    if (Sheet.cur) Sheet.close(true, 'route');
    this.busy = true;
    try {
      const prev = this.cur; const prevD = prev && this.screens[prev];
      const host = $('#screens');
      if (mode === 'auto') mode = d.full || prevD?.full ? 'wipe' : 'push';
      if (effectiveReducedMotion()) mode = 'instant';
      if (mode === 'wipe') await Wipe.cover();
      const el = document.createElement('section'); el.className = 'screen'; el.dataset.id = id;
      el.innerHTML = d.render(data);
      const oldEl = host.querySelector('.screen.current');
      host.appendChild(el);
      this._dispose(true);
      BG.mood(d.mood || 'arena');
      if (mode === 'push' && oldEl) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
      el.classList.add('current'); if (oldEl) { oldEl.classList.remove('current'); oldEl.inert = true; }
      requestAnimationFrame(() => el.classList.add('live'));
      if (id === 'hub' || id === 'splash') this.stack = [id];
      else if (!prev || prev === 'splash') this.stack = ['hub', id];
      else if (replace && this.stack.length) this.stack[this.stack.length - 1] = id;
      else this.stack.push(id);
      this.cur = id;
      this._mount(id, el, data);
      this.syncBack();
      Dev.mark(id);
      oldEl?.remove();
      if (mode === 'wipe') await Wipe.reveal();
    } finally {
      this.busy = false;
      if (this.repaintPending) { this.repaintPending = false; this.repaint(); }
    }
  },
  repaint() {
    /* Перерисовать текущий экран на месте: без перехода, без стека, без истории.
     * Нужно экранам с серверными числами (`live: true`) — они рисуются раньше,
     * чем придёт ответ сети, и иначе показывали бы устаревшие цифры. Позиция
     * прокрутки сохраняется: ответ не должен выдёргивать игрока наверх. */
    const d = this.screens[this.cur]; if (!d || !d.live) return false;
    if (this.busy) { this.repaintPending = true; return false; }
    const el = $('#screens .screen.current'); if (!el) return false;
    const data = this.active && this.active.data;
    const sc = el.querySelector('.scroll'); const top = sc ? sc.scrollTop : 0;
    /* Без входной хореографии: игрок уже на экране, контент не должен
     * выезжать заново — меняются только числа. */
    // Replace the section so remounting cannot accumulate delegated handlers.
    const fresh = el.cloneNode(false);
    fresh.classList.add('repaint');
    fresh.innerHTML = d.render(data);
    this._dispose(false);
    el.replaceWith(fresh);
    this._mount(this.cur, fresh, data);
    const sc2 = fresh.querySelector('.scroll'); if (sc2) sc2.scrollTop = top;
    return true;
  },
  refreshLocale() {
    const active = this.active;
    if (!active || typeof active.d.refreshLocale !== 'function') return false;
    try { return active.d.refreshLocale(active.el, active.data) !== false; } catch (e) { console.error(e); return false; }
  },
  back() {
    if (Sheet.cur) { Sheet.close(); return; }
    if (this.busy) return;
    const d = this.screens[this.cur]; if (d && d.onBack) { d.onBack(); return; }
    if (this.stack.length > 1) { this.stack.pop(); const id = this.stack.pop(); this.go(id); }
    else if (this.cur !== 'hub') this.go('hub');
  },
  // One same-document history entry protects all nested UI. It never encodes
  // a live match/room as a URL that Forward could accidentally restart.
  syncBack() {
    const needed = !!Sheet.cur || this.stack.length > 1;
    TGX.back(needed);
    if (TGX.inTG || this.releasingBack || !/^(file|https?):$/.test(location.protocol)) return;
    if (needed && !history.state?.ttBack) history.pushState({ ttBack: true }, '');
    else if (!needed && history.state?.ttBack) { this.releasingBack = true; history.back(); }
  }
};

const Wipe = {
  el: null,
  cover() {
    const w = this.el || (this.el = $('#wipe'));
    w.className = 'on in'; Sfx.whoosh(); haptic('medium');
    return sleep(240);
  },
  reveal() {
    const w = this.el; w.className = 'on outw';
    return sleep(240).then(() => { w.className = ''; });
  }
};

// Sheets consume Escape in capture; focused academy controls handle it before window.
window.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented && !Sheet.cur && Router.stack.length > 1) { e.preventDefault(); Router.back(); } });
window.addEventListener('popstate', e => {
  if (TGX.inTG) return;
  if (!Router.releasingBack && !e.state?.ttBack && (Sheet.cur || Router.stack.length > 1)) Router.back();
  Router.releasingBack = false; Router.syncBack();
});
