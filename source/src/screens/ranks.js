/* =====================================================================
   РЕЙТИНГ — мировая доска приходит с сервера (`GET /api/client/v1/leaderboard`),
   когда он доступен: у каждого игрока настоящее место и рейтинг. Локальный
   список PEOPLE остаётся фолбэком офлайн и для вкладок «Друзья»/«Клуб» —
   сервер пока не знает ни друзей, ни клубов, и придумывать их вид нельзя.
   ===================================================================== */
/* Ники приходят с сервера — это пользовательский ввод (имя из Telegram),
 * поэтому в разметку они уходят только экранированными. */
const rkEsc = (v) => String(v == null ? '' : v)
  .replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const serverBoard = () => {
  const b = Progress.board;
  if (!b || !b.entries || !b.entries.length) return null;
  const myId = b.me && b.me.playerId;
  return b.entries.map((e, i) => ({
    key: 'p' + (i % 6), n: e.name, s: e.name, r: Number(e.rating) || 0,
    club: `${Number(e.wins) || 0}–${Number(e.losses) || 0}`,
    pos: Number(e.rank) || i + 1,
    /* Своя строка помечается здесь же: иначе игрок стоял бы в списке на
     * своём месте и ещё раз — отдельной строкой «вы». */
    me: !!(myId && e.playerId === myId)
  }));
};
const serverMe = () => {
  const m = Progress.board && Progress.board.me;
  if (!m || !m.rank) return null;
  return {
    key: 'me', n: S.name, s: t('ranks.you'), me: true,
    r: Number(m.rating) || S.rating,
    club: `${Number(m.wins) || 0}–${Number(m.losses) || 0}`,
    pos: Number(m.rank)
  };
};

Router.def('ranks', {
  mood: 'gold', live: true,
  data(tab) {
    const meRow = { n: S.name, s: t('ranks.you'), r: S.rating, key: 'me', me: true, club: S.club };
    if (tab === 'world') {
      const real = serverBoard();
      if (real) {
        const me = serverMe();
        if (!me) return real;
        /* Своя строка уже в топе — второй раз её не добавляем. */
        return real.some((x) => x.me) ? real : real.concat([me]);
      }
      /* Офлайн: место считаем по тому же списку, который показываем. Раньше
       * тут стояло выдуманное «1 284» — игрок видел место, которого у него
       * никто не считал. */
      const list = PEOPLE.map((p, i) => ({ ...p, s: personName(p, true), key: 'p' + i })).concat([meRow]).sort((a, b) => b.r - a.r);
      return list.map((x, i) => ({ ...x, pos: i + 1 }));
    }
    /* Друзья и клубы: сервер их пока не знает — ни одной выдуманной строки. */
    return [meRow];
  },
  body(tab) {
    /* Друзья и клубы — честное пустое состояние вместо выдуманного списка:
     * сервер их пока не знает, и демо-игроки не должны выглядеть рейтингом. */
    if (tab !== 'world') {
      const friends = tab === 'friends';
      const note = t(friends ? 'ranks.friendsLocal' : 'ranks.clubLocal');
      const text = t(friends ? 'ranks.friendsEmpty' : 'ranks.clubEmpty');
      return `<div class="rk-note">${note}</div><div class="rk-empty rise" style="--d:1">
        <span class="rk-empty-glyph" aria-hidden="true">${Art.icon(friends ? 'users' : 'cup')}</span>
        <p data-l10n="${friends ? 'ranks.friendsEmpty' : 'ranks.clubEmpty'}">${text}</p>
        ${friends ? `<button class="b3 gold" data-net-open data-l10n="ranks.inviteFriend">${t('ranks.inviteFriend')}</button>` : ''}</div>`;
    }
    const real = !!serverBoard();
    /* Подпись у списка одна: источник данных — чтобы демо-игроки не выглядели
     * живым рейтингом. */
    const note = real ? t('ranks.live') : t('ranks.localNote');
    const list = this.data(tab); const top = list.filter((x) => x.pos <= 3); const rest = list.filter((x) => x.pos > 3 && !(tab === 'world' && x.me));
    const order = [top[1], top[0], top[2]].filter(Boolean);
    const me = list.find((x) => x.me);
    return `<div class="rk-note">${note}</div><div class="podium">${order.map((p) => `<div class="pod p${p.pos}">
        <div class="pd-av">${p.pos === 1 ? `<span class="crown">${Art.icon('crown', { c: '#FFC93A', fill: '#FFC93A' })}</span>` : ''}${Art.avatar(p.key, p.pos === 1 ? 78 : 62, { ring: ['', '#FFC93A', '#DDE6FF', '#E3A06B'][p.pos] })}</div>
        <b class="pd-n">${rkEsc(p.s)}</b><span class="pd-r num">${Art.trophy(14)}${fmt(p.r)}</span>
        <div class="pd-col"><span class="num">${p.pos}</span></div></div>`).join('')}</div>
      <div class="lb">${rest.map((p, i) => `<div class="lrow ${p.me ? 'me' : ''}" style="--d:${i}">
        <span class="lp num">${p.pos}</span>${Art.avatar(p.key, 40)}<span class="ln"><b>${rkEsc(p.s)}</b><small>${rkEsc(p.club)}</small></span>
        <span class="lr num">${Art.badge(leagueOf(p.r), 18)}${fmt(p.r)}</span></div>`).join('')}</div>
      ${tab === 'world' && me && (me.pos > 3 || !real) ? `<div class="lrow me sticky"><span class="lp num">${fmt(me.pos)}</span>${Art.avatar('me', 40)}<span class="ln"><b>${t('ranks.you')}</b><small>${real ? t('ranks.place', { pos: fmt(me.pos) }) : t('ranks.localPlace', { pos: fmt(me.pos) })}</small></span><span class="lr num">${Art.badge(leagueOf(me.r), 18)}${fmt(me.r)}</span></div>` : ''}`;
  },
  render() {
    const tab = this.tab || 'world';
    /* Фильтр стоит ПЕРВЫМ (важнее заголовка), плитки ниже собраны в одну
     * общую плашку — визуально группа, а не разрозненные элементы. */
    return `${UI.hud({ title: 'ranks.title' })}<div class="scroll">
      <div class="seg rise" style="--d:0;margin:8px 14px 4px" id="rkSeg"><span class="pill"></span><button class="${tab === 'world' ? 'on' : ''}" data-v="world" data-l10n="ranks.world">${t('ranks.world')}</button><button class="${tab === 'friends' ? 'on' : ''}" data-v="friends" data-l10n="common.friends">${t('common.friends')}</button><button class="${tab === 'club' ? 'on' : ''}" data-v="club" data-l10n="ranks.club">${t('ranks.club')}</button></div>
      <div class="pg-head rise" style="--d:1;margin:4px 14px 6px"><div class="h1" data-l10n="ranks.title">${t('ranks.title')}</div><span class="chip gold">${Art.icon('clock', { c: '#FFE28A' })} <span data-season-left>${t('ranks.seasonChip', { left: globalThis.TTSeason.seasonLeftShort() })}</span></span></div>
      <div class="pnl rk-plate rise" style="--d:2"><div id="rkBody" class="rk-body">${this.body(tab)}</div></div></div>`;
  },
  mount(el) {
    UI.bindHud(el); let cancelAnim = this.anim(el), alive = true;
    this.tab = this.tab || 'world';
    const openNet = (e) => {
      if (!e.target.closest('[data-net-open]')) return;
      haptic('medium'); Sfx.soft(); Router.go('online');
    };
    el.addEventListener('click', openNet);
    const paint = (animate = true) => {
      if (!alive) return;
      const b = el.querySelector('#rkBody'); if (!b) return;
      cancelAnim(); b.classList.remove('go'); b.innerHTML = this.body(this.tab);
      if (animate) { void b.offsetWidth; cancelAnim = this.anim(el); } else b.classList.add('go');
    };
    this.paint = paint;
    UI.seg(el.querySelector('#rkSeg'), (v) => { this.tab = v; paint(); });
    /* Доска тянется в фоне: пока её нет, показываем локальный список. Ответ
     * может прийти и после отрисовки — тогда перерисовываемся сами, не уходя
      * с экрана. Mount owns the subscription even when no offline event arrives. */
    const stop = Progress.onBoard(() => {
      if (alive && el.isConnected && this.tab === 'world') paint();
    });
    if (!Progress.board && Api.enabled) Progress.leaderboard().catch(() => {});
    return () => { alive = false; stop(); cancelAnim(); el.removeEventListener('click', openNet); if (this.paint === paint) this.paint = null; };
  },
  refreshLocale(el) {
    UI.refreshHud(el); UI.localize(el); if (this.paint) this.paint(false);
    const button = el.querySelector('#rkSeg button.on'), pill = el.querySelector('#rkSeg .pill');
    pill.style.left = button.offsetLeft + 'px'; pill.style.width = button.offsetWidth + 'px';
    el.querySelector('[data-season-left]').textContent = t('ranks.seasonChip', { left: globalThis.TTSeason.seasonLeftShort() });
  },
  anim(el) {
    const b = el.querySelector('#rkBody'), raf = requestAnimationFrame(() => b.classList.add('go'));
    const timer = (typeof effectiveReducedMotion === 'function' ? effectiveReducedMotion() : S.rm) ? 0 : setTimeout(() => { const p1 = el.querySelector('.pod.p1 .pd-av'); if (!p1) return; const p = FX.pt(p1); FX.twinkles(p.x, p.y, 50, 10); FX.burst(p.x, p.y - 30, { c: ['#FFC93A', '#fff'], count: 14, speed: 6, size: .7, ring: false }); Sfx.impact(); }, 900);
    return () => { cancelAnimationFrame(raf); clearTimeout(timer); };
  }
});

/* ---------------- ПРОФИЛЬ ---------------- */
