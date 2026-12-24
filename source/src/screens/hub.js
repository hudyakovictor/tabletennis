const MODES = [{ id: 'ranked' }, { id: 'free' }, { id: 'practice' }];
let MODE = MODES[0];

Router.def('hub', {
  mood: 'arena',
  render() {
    const mode = (id, icon, label, hint) => `<button class="arena-mode" data-entry="${id}" data-press>
      <span class="arena-glyph" aria-hidden="true">${Art.icon(icon)}</span><span><b data-l10n="${label}">${t(label)}</b>
      ${hint ? `<small data-l10n="${hint}">${t(hint)}</small>` : `<small data-match-rules>${t('arena.firstTo', { n: TARGET.ranked })}</small>`}</span></button>`;
    const section = (id, icon, label) => `<button data-entry="${id}" data-press>${Art.icon(icon)}<b data-l10n="${label}">${t(label)}</b></button>`;
    return `<main class="arena-lobby">
      <header class="arena-corners"><div class="arena-brand" aria-label="Table Tennis WTF"><b>TT<i>/</i>WTF</b><small>TABLE TENNIS</small></div>
        <div class="arena-account"><button class="arena-locker" data-act="profile" data-press><span class="arena-crest" aria-hidden="true">${Art.badge(leagueOf(S.rating), 36)}</span><span><b data-player-name></b><small data-l10n="desk.club">${t('desk.club')}</small></span></button>
        <button class="arena-settings" data-act="settings" data-label="nav.settings" aria-label="${t('nav.settings')}" data-press>${Art.icon('gear')}</button></div></header>
      <nav class="arena-dock" data-label="nav.hub" aria-label="${t('nav.hub')}">
        <div class="arena-modes">${mode('ranked', 'paddle', 'desk.bot')}${mode('free', 'ball', 'mode.free', 'hub.warmup')}
          ${mode('practice', 'target', 'desk.practice', 'arena.drillHint')}${mode('online', 'users', 'hub.invitePlay', 'arena.friendHint')}</div>
        <div class="arena-sections">${section('tournaments', 'cup', 'nav.tournaments')}${section('career', 'swords', 'nav.career')}${section('shop', 'market', 'nav.shop')}</div>
      </nav></main>`;
  },
  mount(el, data) {
    UI.bindHud(el);
    el.querySelector('[data-player-name]').textContent = S.name;
    if (data?.preloader && !effectiveReducedMotion()) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220 });
    GameHost.ensure(); GameHost.send('quiet', { on: true }); GameHost.send('lobby'); GameHost.show(true, 'lobby');
    const layer = $('#gamelayer'); layer.inert = true;
    const menu = el.querySelector('.arena-dock'); let pending;
    const enter = id => {
      if (Router.active?.el !== el || Sheet.cur) return;
      if (Router.busy) { pending = setTimeout(() => enter(id), 50); return; }
      const mode = MODES.find(m => m.id === id);
      if (!mode) { Router.go(id); return; }
      MODE = mode;
      if (id === 'practice') Router.go('train', { data: { strokeId: S.training?.lastLesson } });
      else { BATTLE = { opp: pick(MM_POOL[leagueOf(S.rating).id] || MM_POOL.bronze) }; Router.go('match'); }
    };
    const click = e => {
      const button = e.target.closest('[data-entry]'); if (!button || Sheet.cur) return;
      const id = button.dataset.entry;
      if (id !== 'shop' && id !== 'tournaments') TGX.fullscreen(true);
      clearTimeout(pending); enter(id);
    };
    menu.addEventListener('click', click);
    return () => { clearTimeout(pending); menu.removeEventListener('click', click); layer.inert = false; GameHost.show(false); };
  },
  leave() { Preloader.cancel(); },
  refreshLocale(el) {
    UI.refreshHud(el); UI.localize(el);
    el.querySelector('[data-match-rules]').textContent = t('arena.firstTo', { n: TARGET.ranked });
  }
});
