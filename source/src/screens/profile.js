Router.def('profile', {
  mood: 'arena',
  /* Числа профиля приходят с сервера: пока ответ в пути, рисуем локальные,
   * а когда они сменятся — экран перерисует Progress.merge. */
  live: true,
  render() {
    const L = leagueOf(S.rating); const total = S.wins + S.losses; const wr = total ? Math.round(S.wins / total * 100) : null;
    /* Рейтинг: настоящая история из сейва (data/leagues.js), а не синусоида. */
    const series = ratingSeries(30); this.series = series; this.pts = series.map((p) => p.r);
    const car = Career.c, style = car.m && (car.hits || car.servePts || car.att || car.oppHits);
    const ach = ACH.filter(a => Career.got[a.id]);
    const rackets = ALL_ITEMS.filter(it => it.kind === 'racket' && S.owned.includes(it.id));
    const eqItem = Catalog.byId(S.equipped.racket);
    const esc = value => String(value ?? '').replace(/[&<>]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;' })[c]);
    return `${UI.hud({ title: 'desk.club', settings: true })}<div class="scroll">
      <div class="club-loadout"><section class="club-cover"><div class="club-identity">${Art.badge(L, 58)}<span class="club-gear rar ${eqItem ? eqItem.r : 'common'}" title="${eqItem ? rarityName(eqItem.r) : ''}" aria-hidden="true">${ItemArt.of(eqItem, 44)}</span><div><small>${t('desk.member')}</small><h1>${esc(S.name)}</h1><span>${esc(S.nick)} · ${esc(S.club)}</span></div></div>
        <div class="club-line"><span>${t('hud.level', { n: S.level })} · ${leagueName(L)} · ${fmt(S.rating)}</span><div>${UI.wallet()}</div></div>
      </section>
      <section class="club-kit"><h2>${t('profile.equipment')}</h2><div class="eq" role="group" aria-label="${t('profile.equipment')}" tabindex="-1">${rackets.map(it => { const selected = it.id === S.equipped.racket;
        return `<button type="button" class="rar ${it.r || 'common'}" title="${rarityName(it.r)}" data-equipment="${it.id}" aria-pressed="${selected}" ${selected ? 'disabled' : ''}>${ItemArt.of(it, 56)}<b>${itemName(it)}</b><small>${selected ? t('profile.equipped') : t('shop.equip')}</small></button>`;
      }).join('')}</div>${!total ? `<p class="club-first">${t('desk.firstMatch')}</p>` : ''}</section></div>
      <div class="club-gates"><button data-act="rewards">${Art.icon('gift')}<span>${t('desk.rewards')}</span><small class="notice-count num" hidden></small></button>
        ${[['pass','desk.pass','star'], ['ranks','ranks.title','cup'], ['shop','nav.shop','market']].map(([id, key, icon]) => `<button data-route="${id}">${Art.icon(icon)}<span>${t(key)}</span></button>`).join('')}</div>
      ${!total ? `<section class="club-empty"><h2>${t('profile.emptyTitle')}</h2><ol>${[['profile.emptyStep1', 'profile.emptyStep1D'], ['profile.emptyStep2', 'profile.emptyStep2D'], ['profile.emptyStep3', 'profile.emptyStep3D']].map(([head, body], i) => `<li><i aria-hidden="true">${i + 1}</i><b>${t(head)}</b><span>${t(body)}</span></li>`).join('')}</ol><button class="b3 green" data-route="hub">${t('profile.emptyCta')}</button></section>` : ''}
      ${total ? `<dl class="club-record">${[['profile.matches',total], ['profile.wins',S.wins], ['profile.winrate',wr + '%']].map(([key, n]) => `<div><dt>${t(key)}</dt><dd class="num">${n}</dd></div>`).join('')}</dl>` : ''}
      ${this.ratingPanel()}
      ${this.technique()}
      ${this.matchHistory()}
      ${style ? `<div class="pnl skills"><span class="cap">${t('profile.style')}${t('profile.styleBy', { n: car.m })}</span><div class="sk-wrap">${this.radar(Career.radar())}</div></div>` : ''}
      ${ach.length ? `<section class="club-awards"><h2>${t('profile.achievements')}</h2>${ach.map(a => `<details><summary>${t(a.tk)}</summary><p>${t(a.dk)}</p></details>`).join('')}</section>` : ''}
    </div>`;
  },
  /* Техника удара: точность контакта по последним матчам — из тех же попыток,
     что и «Разбор матча». Показывает прогресс, а не только рейтинг. */
  technique() {
    const M = ZoneStats.matches().slice(-12);
    if (!M.length) return '';
    const last = M[M.length - 1], prev = M.slice(0, -1);
    const avgPrev = prev.length ? Math.round(prev.reduce((s, m) => s + m.pct, 0) / prev.length) : null;
    const trend = avgPrev === null ? null : last.pct - avgPrev;
    const cnt = {}; M.forEach((m) => { if (m.key !== 'good') cnt[m.key] = (cnt[m.key] || 0) + 1; });
    const top = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0];
    const KEY = { side: t('profile.errSide'), high: t('profile.errHigh'), early: t('profile.errEarly'), racket: t('profile.errRacket') };
    const bars = M.map((m, i) => `<i class="${m.win ? 'w' : 'l'}${i === M.length - 1 ? ' last' : ''}" style="--h:${Math.max(4, m.pct)};--i:${i}"><em class="num">${m.pct}</em></i>`).join('');
    return `<div class="pnl tq rise" style="--d:4">
      <div class="ch-h"><span class="cap">${t('profile.techContact')}</span><b class="num">${last.pct}%</b>${trend === null ? '' : `<em class="${trend >= 0 ? 'up' : 'dn'}">${trend >= 0 ? '+' : ''}${trend}</em>`}</div>
      <div class="tq-bars">${bars}</div>
      <div class="tq-leg"><span><i class="w"></i>${t('profile.legendWin')}</span><span><i></i>${t('profile.legendLose')}</span><span>${t('profile.lastMatches', { n: M.length })}</span></div>
      <p class="tq-note">${top ? t('profile.techOften', { what: KEY[top[0]], a: top[1], b: M.length }) : t('profile.techClean')}</p></div>`;
  },
  /* История последних матчей (№79): W/L, счёт, точность контакта, дата. */
  matchHistory() {
    const M = ZoneStats.matches().slice(-8).reverse();
    if (!M.length) return '';
    const esc = v => String(v ?? '').replace(/[&<>]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;' })[c]);
    const rows = M.map(m => {
      const score = Number.isFinite(m.me) && Number.isFinite(m.op) ? `${m.me}:${m.op}` : `${m.pct}%`;
      const d = m.t ? new Date(m.t) : null;
      const when = d && !Number.isNaN(d.getTime()) ? `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}` : '';
      const sub = [m.opp ? esc(m.opp) : '', Number.isFinite(m.me) && Number.isFinite(m.op) ? `${m.pct}%` : '', when].filter(Boolean).join(' · ');
      return `<li class="mh-row ${m.win ? 'w' : 'l'}"><span class="mh-res">${m.win ? t('profile.legendWin') : t('profile.legendLose')}</span><b class="mh-sc num">${score}</b><span class="mh-sub">${sub}</span></li>`;
    }).join('');
    return `<section class="pnl mh rise" style="--d:4"><div class="ch-h"><span class="cap">${t('profile.matches')}</span><span class="mh-cnt">${M.length}</span></div><ul class="mh-list">${rows}</ul></section>`;
  },
  /* График рейтинга. Пока известно меньше двух точек, честнее сказать «истории
     пока нет», чем рисовать линию из одного значения. Подпись «сегодня» —
     когда вся история уместилась в один день. */
  ratingPanel() {
    const pts = this.pts;
    if (pts.length < 2) return '';
    const today = histDay(Date.now());
    const cap = histDay(this.series[0].t) === today ? t('profile.ratingToday') : t('profile.rating30');
    const d = pts[pts.length - 1] - pts[0];
    return `<div class="pnl chart rise" style="--d:4"><div class="ch-h"><span class="cap">${cap}</span><b class="num" id="chVal">${fmt(S.rating)}</b>${d ? `<em class="${d > 0 ? 'up' : 'dn'}">${d > 0 ? '+' : ''}${d}</em>` : ''}</div>
      <div class="ch-wrap" id="chWrap">${this.chart(pts)}</div></div>`;
  },
  chart(pts) {
    const W = 330, H = 120, min = Math.min(...pts) - 10, max = Math.max(...pts) + 10;
    const X = (i) => 6 + i / (pts.length - 1) * (W - 12), Y = (v) => H - 8 - (v - min) / (max - min) * (H - 20);
    let d = `M${X(0)},${Y(pts[0])}`; for (let i = 1; i < pts.length; i++) { const x0 = X(i - 1), x1 = X(i), y0 = Y(pts[i - 1]), y1 = Y(pts[i]); const cx = (x0 + x1) / 2; d += ` C${cx},${y0} ${cx},${y1} ${x1},${y1}`; }
    this.cX = X; this.cY = Y;
    return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="chsvg"><defs><linearGradient id="chg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2EC9FF" stop-opacity=".45"/><stop offset="1" stop-color="#2EC9FF" stop-opacity="0"/></linearGradient>
      <filter id="chgl"><feGaussianBlur stdDeviation="3"/></filter></defs>
      ${[0, 1, 2, 3].map((k) => `<line x1="0" x2="${W}" y1="${10 + k * 34}" y2="${10 + k * 34}" stroke="rgba(255,255,255,.06)" stroke-dasharray="3 5"/>`).join('')}
      <path class="ch-area" d="${d} L${X(pts.length - 1)},${H} L${X(0)},${H}Z" fill="url(#chg)"/>
      <path d="${d}" fill="none" stroke="#2EC9FF" stroke-width="5" opacity=".5" filter="url(#chgl)" class="ch-line"/>
      <path d="${d}" fill="none" stroke="#9BF6FF" stroke-width="2.6" stroke-linecap="round" class="ch-line"/>
      <line class="ch-cur" x1="0" x2="0" y1="0" y2="${H}" stroke="rgba(255,255,255,.35)" stroke-dasharray="3 3" opacity="0"/>
      <circle class="ch-dot" cx="${X(pts.length - 1)}" cy="${Y(pts[pts.length - 1])}" r="5" fill="#fff" stroke="#2EC9FF" stroke-width="3"/></svg>`;
  },
  radar(sk) {
    const c = 90, R = 66, n = sk.length; const pt = (i, r) => [c + Math.sin(i / n * 6.283) * r, c - Math.cos(i / n * 6.283) * r];
    const ring = (k) => sk.map((_, i) => pt(i, R * k).join(',')).join(' ');
    return `<svg viewBox="0 0 180 180" class="rdsvg">${[.25, .5, .75, 1].map((k) => `<polygon points="${ring(k)}" fill="none" stroke="rgba(255,255,255,${k === 1 ? .14 : .07})"/>`).join('')}
      ${sk.map((_, i) => { const [x, y] = pt(i, R); return `<line x1="${c}" y1="${c}" x2="${x}" y2="${y}" stroke="rgba(255,255,255,.07)"/>`; }).join('')}
      <polygon class="rd-shape" points="${sk.map(([, v], i) => pt(i, R * v).join(',')).join(' ')}" fill="rgba(255,75,62,.3)" stroke="#FF7A4D" stroke-width="2.4" stroke-linejoin="round"/>
      ${sk.map(([l, v], i) => { const [x, y] = pt(i, R + 16); const [dx, dy] = pt(i, R * v); return `<circle cx="${dx}" cy="${dy}" r="3.5" fill="#fff" class="rd-dot"/><text x="${x}" y="${y + 3}" text-anchor="middle" fill="rgba(222,230,255,.75)" font-size="10" font-weight="800" font-family="Man">${l}</text>`; }).join('')}</svg>`;
  },
  mount(el) {
    UI.bindHud(el);
    const refresh = () => { ClubRewards.settleChests(); UI.refreshNotifications(); }; refresh();
    const timer = setInterval(refresh, 1000); UI.own(el, () => clearInterval(timer));
    el.querySelector('.club-gates').addEventListener('click', e => { const link = e.target.closest('[data-route]'); if (link) Router.go(link.dataset.route); });
    const kit = el.querySelector('.eq');
    kit.addEventListener('click', e => {
      const card = e.target.closest('[data-equipment]'); if (!card || card.disabled || !UI.equipRacket(card.dataset.equipment)) return;
      for (const slot of kit.querySelectorAll('[data-equipment]')) {
        const on = slot === card; slot.disabled = on; slot.setAttribute('aria-pressed', String(on));
        slot.querySelector('small').textContent = t(on ? 'profile.equipped' : 'shop.equip');
      }
      kit.focus({ preventScroll: true });
    });
    el.querySelector('.chart')?.classList.add('go'); el.querySelector('.skills')?.classList.add('go');
    // скраб по графику (если история есть)
    const wrap = el.querySelector('#chWrap'); if (!wrap) return;
    const svg = wrap.querySelector('svg'); const val = el.querySelector('#chVal');
    const dot = svg.querySelector('.ch-dot'), cur = svg.querySelector('.ch-cur'); const pts = this.pts;
    const scrub = (e) => { const r = svg.getBoundingClientRect(); const t = clamp((e.clientX - r.left) / r.width, 0, 1); const i = Math.round(t * (pts.length - 1)); const x = this.cX(i), y = this.cY(pts[i]);
      dot.setAttribute('cx', x); dot.setAttribute('cy', y); cur.setAttribute('x1', x); cur.setAttribute('x2', x); cur.setAttribute('opacity', 1); if (val.textContent !== fmt(pts[i])) { val.textContent = fmt(Math.round(pts[i])); haptic('select'); } };
    wrap.addEventListener('pointerdown', (e) => { scrub(e); wrap.setPointerCapture(e.pointerId); });
    wrap.addEventListener('pointermove', (e) => { if (e.buttons || e.pointerType === 'touch') scrub(e); });
    wrap.addEventListener('pointerup', () => { const i = pts.length - 1; dot.setAttribute('cx', this.cX(i)); dot.setAttribute('cy', this.cY(pts[i])); cur.setAttribute('opacity', 0); val.textContent = fmt(S.rating); });
  }
});

const FREE_MS = 4 * 3600 * 1000;
const UNLOCK_MS = { wood: 30 * 60 * 1000, silver: 3 * 3600 * 1000, gold: 8 * 3600 * 1000, epic: 12 * 3600 * 1000 };
const ClubRewards = {
  settleChests(now = Date.now()) {
    let changed = false;
    for (const c of S.chests) if (c?.state === 'unlocking' && Number.isFinite(c.endsAt) && c.endsAt <= now) {
      c.state = 'ready'; delete c.endsAt; changed = true;
    }
    if (changed) save();
  },
  giftsSheet() {
    this.settleChests();
    const rows = S.chests.map((c, i) => !c ? `<div class="gf-row dim">${Art.chest('wood', 34, { ghost: true })}<span class="gf-t">${t('hub.slotEmptyHint')}</span></div>` :
      `<div class="gf-row">${Art.chest(c.kind, 40)}<span class="gf-t"><b>${Art.chestName(c.kind)} ${t('chest.word')}</b><small data-chest-state="${i}"></small></span><button class="b3 dark sm" data-gchest="${i}"></button></div>`).join('');
    Sheet.open(`${UI.sheetHeading('hub.giftsTitle')}<div class="gf-gift"><span class="gf-t"><b>${t('hub.dailyGift')}</b><small data-gift-hint></small></span><button class="b3 dark sm" data-gift="1"></button></div>${rows}`, {
      cls: 'reward-sheet', onOpen: w => {
        const gift = w.querySelector('[data-gift]'), hint = w.querySelector('[data-gift-hint]');
        const refresh = () => {
          const now = Date.now(), left = (S.freeAt || 0) - now;
          this.settleChests(now);
          gift.disabled = left > 0; gift.textContent = t(left > 0 ? 'hub.giftRefresh' : 'common.claim', { time: fmtLeft(left) });
          hint.textContent = left > 0 ? t('hub.giftIn', { time: fmtLeft(left) }) : t('hub.giftReady');
          for (const b of w.querySelectorAll('[data-gchest]')) {
            const c = S.chests[+b.dataset.gchest]; if (!c) continue;
            const locked = c.state === 'locked', ready = c.state === 'ready';
            b.disabled = locked && S.chests.some(x => x?.state === 'unlocking');
            b.textContent = ready ? t('common.open') : locked ? t('hub.startUnlock') : fmtLeft(c.endsAt - now);
            w.querySelector(`[data-chest-state="${b.dataset.gchest}"]`).textContent = ready ? t('chest.ready') : locked && !b.disabled ? fmtLeft(UNLOCK_MS[c.kind] || UNLOCK_MS.silver) : t(locked ? 'chest.queued' : 'chest.unlocking');
          }
        };
        refresh(); const timer = setInterval(refresh, 1000);
        w.addEventListener('click', e => {
          if (e.target.closest('[data-gift]') && Date.now() >= (S.freeAt || 0)) {
            S.freeAt = Date.now() + FREE_MS; const p = FX.pt(gift); Wallet.add('coins', 40, p); UI.refreshNotifications();
            haptic('success'); toast(t('hub.giftToast', { n: 40 }), 'gift'); Sheet.close(); return;
          }
          const b = e.target.closest('[data-gchest]'); if (b && !Router.busy) { this.chestTap(+b.dataset.gchest); if (Sheet.cur === w) refresh(); }
        });
        return () => clearInterval(timer);
      }
    });
  },
  chestTap(i) {
    this.settleChests(); const c = S.chests[i]; if (!c) return;
    if (c.state === 'ready') { Router.go('chest', { data: { kind: c.kind, slot: i } }); return; }
    if (c.state === 'unlocking') {
      Sheet.open(`<div class="chest-sheet">${Art.chest(c.kind, 96)}<h2 class="h1">${Art.chestName(c.kind)} ${t('chest.word')}</h2><p>${t('chest.opensIn')} <b class="num" data-ends></b></p>
        <button class="b3 dark block" data-act="skip">${t('chest.openNow')} · ${Art.gem(22)} 18</button></div>`, {
        cls: 'reward-sheet', onOpen: w => {
          const skip = w.querySelector('[data-act=skip]'), clock = w.querySelector('[data-ends]');
          const refresh = () => { this.settleChests(); clock.textContent = c.state === 'ready' ? t('chest.ready') : fmtLeft(c.endsAt - Date.now()); if (c.state === 'ready') skip.textContent = t('common.open'); };
          refresh(); const timer = setInterval(refresh, 1000);
          skip.addEventListener('click', () => {
            if (Router.busy || S.chests[i] !== c) return;
            this.settleChests(); if (c.state !== 'ready' && !Wallet.spend('gems', 18, FX.pt(skip))) return;
            c.state = 'ready'; delete c.endsAt; save(); this.chestTap(i);
          });
          return () => clearInterval(timer);
        }
      }); return;
    }
    if (S.chests.some(x => x?.state === 'unlocking')) { toast(t('hub.chestWaitFirst'), 'clock'); Sfx.error(); return; }
    const ms = UNLOCK_MS[c.kind] || UNLOCK_MS.silver;
    c.state = 'unlocking'; c.endsAt = Date.now() + ms; save(); haptic('medium');
    toast(t('chest.opensInToast', { name: Art.chestName(c.kind) + ' ' + t('chest.word'), time: fmtLeft(ms) }), 'clock');
  },
  questSheet() {
    const left = Daily.msLeftToday();
    Sheet.open(`${UI.sheetHeading('hub.questsTitle')}<p>${t('quests.refreshIn', { h: Math.floor(left / 3600000), m: Math.floor(left % 3600000 / 60000) })}</p>
      ${Daily.items().map(q => `<div class="quest"><div class="qi">${q.k === 'gems' ? Art.gem(30) : Art.coin(30)}<b>+${q.r}</b></div>
        <div class="qb"><b>${q.t}</b><progress value="${q.p}" max="${q.m}" aria-label="${q.p}/${q.m}"></progress></div>${q.done && !q.claimed ? `<button class="b3 dark sm" data-q="${q.id}">${t('common.claim')}</button>` : `<span>${q.claimed ? t('result.questClaimed') : `${q.p}/${q.m}`}</span>`}</div>`).join('')}`, {
      cls: 'reward-sheet', onOpen: w => w.addEventListener('click', e => {
        const b = e.target.closest('[data-q]'); if (!b) return;
        const q = Daily.claim(b.dataset.q); if (!q) return;
        Wallet.add(q.k, q.r, FX.pt(b)); b.replaceWith(document.createTextNode(t('result.questClaimed'))); UI.refreshNotifications(); haptic('success');
      })
    });
  }
};
