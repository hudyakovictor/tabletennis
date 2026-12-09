/* =====================================================================
   HUB — «Арена»: живой стол с облётом камеры, дорога лиги,
   компактный выбор режимов, друзья и боковые ярлыки.
   ===================================================================== */
const MODES = [
  { id: 'ranked', tk: 'mode.ranked', sk: 'mode.rankedSub', i: 'crown', c: 'gold', diff: .62, tag: '±24' },
  { id: 'free', tk: 'mode.free', sk: 'mode.freeSub', i: 'bolt', c: 'coral', diff: .5, tagk: 'mode.freeTag' },
  { id: 'practice', tk: 'mode.practice', sk: 'mode.practiceSub', i: 'target', c: 'violet', diff: .35, tagk: 'mode.practiceTag' }
];
const modeTag = (m) => (m.tagk ? t(m.tagk) : m.tag || '');
let MODE = MODES[0];

/* Задания дня стали ЖИВЫМИ: миссии и прогресс считает Daily (career.js)
   из реальных итогов матчей — статичная заглушка QUESTS (с выдуманными
   2/3, 10/10, 9/15) удалена. Клейм записывается в S.daily.got — иначе лист
   можно было переоткрывать и бесконечно фармить ту же награду. */
const questReady = () => Daily.ready();
const FREE_MS = 4 * 3600 * 1000;           // подарок раз в 4 часа
const giftStatus = (left) => (left > 0 ? t('hub.giftInShort', { time: fmtLeft(left) }) : t('hub.giftReadyShort'));
const UNLOCK_MS = { wood: 30 * 60 * 1000, silver: 3 * 3600 * 1000, gold: 8 * 3600 * 1000, epic: 12 * 3600 * 1000 };

Router.def('hub', {
  mood: 'arena',
  render() {
    const qr = questReady(), left = (S.freeAt || 0) - Date.now();
    const label = (tag, key) => `<${tag} data-l10n="${key}">${t(key)}</${tag}>`;
    return `${UI.hud()}
    <div class="hub-content scroll">
    <header class="club-mast">
      <div class="club-brand"><i aria-hidden="true"></i>${label('span', 'hub.gameName')}</div>
      ${label('h1', 'hub.matchDesk')}
    </header>
    <div class="club-deck">
      <label class="club-level">${label('span', 'diff.botLevel')}<select data-difficulty>${DIFFS.map(d => `<option value="${d.id}" data-l10n="${d.tk}" ${d.id === S.diff ? 'selected' : ''}>${t(d.tk)}</option>`).join('')}</select></label>
      <button class="club-primary" data-modebtn="ranked" data-press>
        <span class="club-primary-copy">${label('small', 'hub.singles')}${label('b', 'mode.ranked')}<span data-match-rules>${t('hub.rules', { n: TARGET.ranked })}</span></span>
        <svg class="club-route" viewBox="0 0 140 100" fill="none" aria-hidden="true"><path d="M-18 105L50 30l66 59 36-42M-6 113l56-63m20 15l32-35m10 39l22-24"/><path d="M32 79Q84-4 115 21" stroke-dasharray="3 5"/><circle cx="117" cy="22" r="5"/></svg>
        <span class="club-go" aria-hidden="true">${Art.icon('play', { fill: 'currentColor' })}</span>
      </button>
      <div class="club-modes">
        <button data-modebtn="free" data-press>${Art.icon('paddle', { fill: 'none' })}<span>${label('b','mode.free')}${label('small','hub.warmup')}</span></button>
        <button data-modebtn="practice" data-press>${Art.icon('target', { fill: 'none' })}<span>${label('b','mode.practice')}${label('small','hub.drills')}</span></button>
      </div>
      <div class="club-tools">
        <button data-act="quests" data-press>${Art.icon('quest', { fill: 'none' })}${label('span', 'hub.quests')}<i data-quests-ready ${qr ? '' : 'hidden'}>${qr}</i></button>
        <button data-act="gifts" data-press title="${giftStatus(left)}">${Art.icon('gift', { fill: 'none' })}${label('span', 'hub.gift')}<i data-gift-ready ${left > 0 ? 'hidden' : ''}>+40</i></button>
        <button data-act="online" data-press>${Art.icon('users', { fill: 'none' })}${label('span', 'hub.invitePlay')}</button>
      </div>
    </div>
    </div>`;
  },
  /* Друзья-лента (3 друга + «+» к рефералке):
   * в матче — мини-ракетка (красная накладка, жёлтая ручка) на месте точки;
   * онлайн — зелёная точка; оффлайн — ч/б аватарка. */
  friendsBar() {
    const F = [
      { i: 0, st: 'play' },   // М. Дорохов — играет
      { i: 1, st: 'on' },     // А. Коваль — онлайн
      { i: 5, st: 'off' }     // Д. Мороз — оффлайн
    ];
    const on = F.filter((f) => f.st !== 'off').length;
    return `<div class="friends rise" style="--d:6">
      <button class="fr-band" data-act="friends" data-press>
        <span class="fr-band-t">${Art.icon('users', { c: '#9BE8FF' })}<b data-l10n="common.friends">${t('common.friends')}</b><i class="fr-band-on num" data-online-count="${on}">${t('hub.onlineCount', { n: on })}</i></span>
        <span class="fr-list">${F.map((f) => { const p = PEOPLE[f.i]; return `<span class="fr-c st-${f.st}" data-f="${f.i}">
          <span class="fr-av">${Art.avatar('p' + f.i, 46)}${f.st === 'play'
            ? `<span class="fr-pd">${Art.paddle('#E8202A', 22, { handle: '#F5C25E', rot: 20 })}</span>`
            : `<i class="fr-dot ${f.st}"></i>`}</span>
          <b>${p.s.split(' ')[0]}</b>
        </span>`; }).join('')}<span class="fr-c fr-inv"><span class="fr-av">${Art.icon('plus', { c: '#9BE8FF', sw: 2.6 })}</span><b data-l10n="hub.invite">${t('hub.invite')}</b></span></span>
      </button>
    </div>`;
  },
  settleChests(now = Date.now()) {
    let changed = false;
    for (const c of S.chests) if (c?.state === 'unlocking' && Number.isFinite(c.endsAt) && c.endsAt <= now) {
      c.state = 'ready'; delete c.endsAt; changed = true;
    }
    if (changed) save();
  },
  giftsSheet() {
    this.settleChests();
    const left = (S.freeAt || 0) - Date.now();
    const chestRows = S.chests.map((c, i) => {
      if (!c) return `<div class="gf-row dim"><span class="gf-art">${Art.chest('wood', 34, { ghost: true })}</span><span class="gf-t">${t('hub.slotEmptyHint')}</span></div>`;
      return `<div class="gf-row"><span class="gf-art">${Art.chest(c.kind, 40)}</span><span class="gf-t"><b>${Art.chestName(c.kind)} ${t('chest.word')}</b><small data-chest-state="${i}"></small></span><button class="b3 dark sm" data-gchest="${i}"></button></div>`;
    }).join('');
    Sheet.open(`<div class="h1" style="margin:4px 4px 14px">${t('hub.giftsTitle')}</div>
      <div class="pnl gf-gift"><span class="gf-art big">${Art.icon('gift', { c: '#FFE9B0' })}</span>
        <span class="gf-t"><b>${t('hub.dailyGift')}</b><small data-gift-hint></small></span>
        <button class="b3 ${left > 0 ? 'dark' : 'cyan'} sm" data-gift="1" ${left > 0 ? 'disabled' : ''}>${left > 0 ? t('hub.giftRefresh', { time: fmtLeft(left) }) : t('common.claim')}</button></div>
      <div class="pnl" style="margin-top:10px;display:grid;gap:10px">${chestRows}</div>`, {
      onOpen: (w) => {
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
        w.addEventListener('click', (e) => {
          const g = e.target.closest('[data-gift]');
          if (g && Date.now() >= (S.freeAt || 0)) {
            S.freeAt = Date.now() + FREE_MS; save(); UI.refreshNotifications();
            const p = FX.pt(g); Wallet.add('coins', 40, p); FX.twinkles(p.x, p.y, 30, 8); haptic('success');
            toast(t('hub.giftToast', { n: 40 }), 'gift');
            Sheet.close(); return;
          }
          const ch = e.target.closest('[data-gchest]');
          if (ch && !Router.busy) { this.chestTap(+ch.dataset.gchest); if (Sheet.cur === w) refresh(); }
        });
        return () => clearInterval(timer);
      }
    });
  },
  mount(el, data) {
    this.settleChests();
    UI.bindHud(el);
    if (data && data.preloader) {
      el.classList.add('intro-entry');
      if (!document.body.classList.contains('rm')) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'cubic-bezier(.16,1,.3,1)' });
    }
    this.el = el;
    let alive = true, navigation = 0; const timers = new Set();
    const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); if (alive) fn(); }, ms); timers.add(id); };
    // живой стол: настоящий движок за интерфейсом (бот против бота, облёт камеры).
    // Лёгкая 2D-заглушка для «Эконома» удалена: стол один на все качества.
    el.classList.add('lobby');
    GameHost.ensure(); GameHost.send('quiet', { on: true }); GameHost.send('lobby'); GameHost.show(true, 'lobby');
    // таймеры: слоты сундуков + кулдаун подарка
    const timer = setInterval(() => {
      this.settleChests();
      const left = (S.freeAt || 0) - Date.now(), qr = questReady();
      const gift = el.querySelector('[data-gift-ready]'), quest = el.querySelector('[data-quests-ready]');
      gift.hidden = left > 0; gift.parentElement.title = giftStatus(left);
      quest.hidden = !qr; if (quest.textContent !== String(qr)) quest.textContent = qr;
      UI.refreshNotifications();
    }, 1000);
    const level = el.querySelector('[data-difficulty]');
    const changeLevel = () => { S.diff = diffOf(level.value).id; save(); haptic('select'); };
    level.addEventListener('change', changeLevel);
    const click = (e) => {
      /* Router.go при busy молча возвращается: тап по плитке во время перехода
       * splash → hub терялся без всякого ответа. Ждём освобождения и повторяем. */
      const goRoute = (id, opt) => {
        if (!Router.screens[id]) return;
        const intent = ++navigation;
        if (!Router.busy) { Router.go(id, opt); return; }
        let tries = 0;
        const tick = () => {
          if (!alive || intent !== navigation || Router.cur !== 'hub') return;
          if (!Router.busy) { if (Router.cur !== id) Router.go(id, opt); }
          else if (++tries < 40) later(tick, 50);
        };
        later(tick, 50);
      };
      const a = e.target.closest('[data-act],[data-modebtn],[data-chest],[data-f]'); if (!a) return;
      const mb = a.dataset.modebtn;
      if (mb) {
        TGX.fullscreen(true);          // иммерсивный режим запрашиваем из жеста — так требует клиент
        MODE = MODES.find((m) => m.id === mb) || MODE;
        if (mb === 'ranked' || mb === 'free') {
          BATTLE = { opp: pick(MM_POOL[leagueOf(S.rating).id] || MM_POOL.bronze) };
          goRoute('match');
        } else if (mb === 'practice') goRoute('train', { data: { then: 'hub' } });
        return;
      }
      if (a.dataset.f !== undefined) return this.friendsSheet();
      const k = a.dataset.act;
      if (k === 'online') { TGX.fullscreen(true); goRoute('online'); }
      if (k === 'play') {
        const p = FX.pt(a); FX.burst(p.x, p.y, { count: 30, speed: 11 }); haptic('heavy');
        TGX.fullscreen(true);
        if (MODE.id === 'free') {
          BATTLE = { opp: pick(MM_POOL[leagueOf(S.rating).id] || MM_POOL.bronze) };
          goRoute('match');
        }
        else if (MODE.id === 'practice') goRoute('train', { data: { then: 'hub' } });
        else goRoute('match');
      }
      if (k === 'mode' && this.modeSheet) this.modeSheet();
      if (k === 'ranks') Router.go('ranks');
      if (k === 'quests') this.questSheet();
      if (k === 'events') this.eventsSheet();
      if (k === 'friends') this.friendsSheet();
      if (k === 'gifts') this.giftsSheet(a);
    };
    el.addEventListener('click', click);
    return () => { alive = false; timers.forEach(clearTimeout); clearInterval(timer); el.removeEventListener('click', click); level.removeEventListener('change', changeLevel); this.el = null; GameHost.show(false); };
  },
  leave() { Preloader.cancel(); },
  refreshLocale(el) {
    UI.refreshHud(el); UI.localize(el);
    el.querySelector('[data-match-rules]').textContent = t('hub.rules', { n: TARGET.ranked });
    el.querySelector('[data-act=gifts]').title = giftStatus((S.freeAt || 0) - Date.now());
    el.querySelector('[data-difficulty]').value = S.diff;
  },
  chestTap(i) {
    this.settleChests();
    const c = S.chests[i]; if (!c) return;
    if (c.state === 'ready') { Router.go('chest', { data: { kind: c.kind, slot: i } }); return; }
    if (c.state === 'unlocking') {
      Sheet.open(`<div class="chest-sheet"><div class="cs-art">${Art.chest(c.kind, 150)}</div><div class="h1">${Art.chestName(c.kind)} ${t('chest.word')}</div>
        <p class="mut">${t('chest.opensIn')} <b class="num" data-ends="${c.endsAt}">${fmtLeft(c.endsAt - Date.now())}</b></p>
        <button class="b3 cyan block" data-act="skip"><span class="shine"></span>${t('chest.openNow')} · ${Art.gem(22)} 18</button></div>`, {
        onOpen: w => {
          const skip = w.querySelector('[data-act=skip]'), clock = w.querySelector('[data-ends]');
          const timer = setInterval(() => {
            this.settleChests(); clock.textContent = fmtLeft(c.endsAt - Date.now());
            if (c.state === 'ready') { clearInterval(timer); clock.textContent = t('chest.ready'); skip.textContent = t('common.open'); }
          }, 1000);
          skip.addEventListener('click', () => {
            if (Router.busy || S.chests[i] !== c) return;
            this.settleChests();
            if (c.state !== 'ready' && !Wallet.spend('gems', 18, FX.pt(skip))) return;
            c.state = 'ready'; delete c.endsAt; save(); this.chestTap(i);
          });
          return () => clearInterval(timer);
        }
      });
      return;
    }
    // 'locked': тап ЗАПУСКАЕТ открытие, если очередь свободна. Занята — честно объясняем.
    if (S.chests.some((x) => x && x.state === 'unlocking')) {
      toast(t('hub.chestWaitFirst'), 'clock');
      Sfx.error(); return;
    }
    const ms = UNLOCK_MS[c.kind] || UNLOCK_MS.silver;
    c.state = 'unlocking'; c.endsAt = Date.now() + ms; save();
    toast(t('chest.opensInToast', { name: Art.chestName(c.kind) + ' ' + t('chest.word'), time: fmtLeft(ms) }), 'clock');
    haptic('medium');
  },
  modeSheet() {
    Sheet.open(`<div class="h1" style="margin:4px 4px 14px">${t('hub.chooseMode')}</div><div class="modes">${MODES.map((m, i) => `
      <button class="mcard ${m.c} ${m.id === MODE.id ? 'on' : ''}" data-m="${m.id}" style="--d:${i}">
        <span class="mic">${Art.icon(m.i, { c: '#fff' })}</span><span class="mt"><b>${t(m.tk)}</b><small>${t(m.sk)}</small></span><span class="chip">${modeTag(m)}</span>
      </button>`).join('')}</div>`, {
      onOpen: (w) => {
        $$('.mcard', w).forEach((c) => UI.tilt(c, 6));
        w.addEventListener('click', (e) => { const b = e.target.closest('.mcard'); if (!b) return; MODE = MODES.find((m) => m.id === b.dataset.m); haptic('medium');
          const p = FX.pt(b); FX.burst(p.x, p.y, { count: 14, speed: 7, size: .8 });
          Sheet.close(); const chip = $('.screen.current .mode-chip'); if (chip) { chip.querySelector('b').textContent = t(MODE.tk); chip.querySelector('.mi').innerHTML = Art.icon(MODE.i, { c: '#FFE28A' }); bump(chip); } });
      }
    });
  },
  questSheet() {
    const items = Daily.items();
    const left = Daily.msLeftToday(); const lh = Math.floor(left / 3600000), lm = Math.floor(left % 3600000 / 60000);
    Sheet.open(`<div class="h1" style="margin:4px 4px 4px">${t('hub.questsTitle')}</div><p class="dim" style="margin:0 4px 14px;font-size:12px">${t('quests.refreshIn', { h: lh, m: lm })}</p>
      ${items.map((q, i) => { return `<div class="quest pnl"><div class="qi">${q.k === 'gems' ? Art.gem(34) : Art.coin(34)}<b>+${q.r}</b></div>
        <div class="qb"><b>${q.t}</b><div class="bar ${q.done ? 'green' : ''}"><i style="--p:${q.p / q.m}"></i><span class="lbl">${q.p}/${q.m}</span></div></div>
        ${q.done
          ? (q.claimed ? `<span class="chip green">${Art.icon('check', { c: '#9CFFD0' })}</span>`
                     : `<button class="b3 green sm" data-q="${q.id}" data-k="${q.k}" data-r="${q.r}">${t('common.claim')}</button>`)
          : `<span class="chip">${Math.round(q.p / q.m * 100)}%</span>`}</div>`; }).join('')}`, {
      onOpen: (w) => w.addEventListener('click', (e) => {
        const b = e.target.closest('[data-q]'); if (!b) return;
        const q = Daily.claim(b.dataset.q); if (!q) return;
        const p = FX.pt(b); FX.burst(p.x, p.y, { count: 20 }); Wallet.add(b.dataset.k, +b.dataset.r, p);
        b.outerHTML = `<span class="chip green">${Art.icon('check', { c: '#9CFFD0' })}</span>`; UI.refreshNotifications(); haptic('success');
      })
    });
  },
  /* События: честные анонсы — без кнопок, которые ведут в никуда */
  eventsSheet() {
    Sheet.open(`<div class="h1" style="margin:4px 4px 14px">${t('hub.events')}</div>
      <div class="pnl ev-row"><span class="ev-ic">${Art.icon('trophy', { c: '#FFE28A' })}</span><span class="ev-tx"><b>${t('ev.cupName')}</b><small>${t('ev.cupDesc')}</small></span><span class="chip gold">${t('common.soon')}</span></div>
      <div class="pnl ev-row"><span class="ev-ic">${Art.icon('users', { c: '#9BE8FF' })}</span><span class="ev-tx"><b>${t('ev.weekendName')}</b><small>${t('ev.weekendDesc')}</small></span><span class="chip">${t('common.soon')}</span></div>
      <p class="dim" style="font-size:11.5px;margin:14px 4px 0;line-height:1.55">${t('ev.note')}</p>`);
  },
  /* Друзья: реальные люди из клуба; матчи по ссылке сознательно отключены */
  friendsSheet() {
    const F = [[0, PEOPLE[0]], [5, PEOPLE[5]]];
    Sheet.open(`<div class="h1" style="margin:4px 4px 14px">${t('common.friends')}</div>
      <div class="pnl sgroup">${F.map(([i, p]) => `<div class="fr-row">${Art.avatar('p' + i, 42)}<span class="fr-n"><b>${p.s}</b><small>${p.club} · ${fmt(p.r)}</small></span><button class="b3 dark sm" disabled>${t('common.soonCap')}</button></div>`).join('')}</div>
      <p class="dim" style="font-size:11.5px;margin:14px 4px 0;line-height:1.55">${t('friends.note')}</p>
      <button class="b3 gold block" data-online style="margin-top:14px">${t('hub.online')}</button>`, {
      onOpen: (w) => { const button = w.querySelector('[data-online]'), click = () => { TGX.fullscreen(true); Sheet.close(true); Router.go('online'); }; button.addEventListener('click', click); return () => button.removeEventListener('click', click); }
    });
  }
});

/* ---------------- Настройки (лист) ---------------- */
/* Калибровка: личные предпочтения, которые позже станут основными.
   10 параметров со слайдерами, всё живёт в S.cal. */
