const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { launchBrowser, pageFixture } = require('./shell-fixture.cjs');
let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { if (browser) await browser.close(); });

for (const width of [390, 1280]) test(`free/ranked routes and locale refresh preserve the hub at ${width}px`, async (t) => {
  const { page, errors } = await pageFixture(t, browser, ['hub'], { width });
  const result = await page.evaluate(async () => {
    const { Router } = fixture, visits = [];
    for (const id of ['match', 'train', 'profile', 'online']) Router.def(id, { render: () => '<div>' + id + '</div>', mount: () => visits.push([id, fixture.mode(), fixture.battle().opp]) });
    await Router.go('hub', { mode: 'push' });
    Router.active.el.querySelector('[data-entry=free]').click();
    await Router.go('hub', { mode: 'push' });
    const root = Router.active.el, before = JSON.stringify(fixture.S), stack = JSON.stringify(Router.stack);
    I18n.lang = 'en'; Router.refreshLocale();
    const refreshed = { sameRoot: Router.active.el === root, sameState: JSON.stringify(fixture.S) === before, sameStack: JSON.stringify(Router.stack) === stack, title: root.querySelector('[data-entry=ranked] b').textContent, rules: root.querySelector('[data-match-rules]').textContent };
    root.querySelector('[data-entry=ranked]').click();
    return { visits, refreshed, cur: Router.cur, shows: fixture.trace.host.filter(x => x === 'show').length, hides: fixture.trace.host.filter(x => x === 'hide').length };
  });
  assert.deepEqual(result.visits.map(([id, mode]) => [id, mode]), [['match', 'free'], ['match', 'ranked']]);
  assert.ok(result.visits.every(([, , opponent]) => [4, 3, 6].includes(opponent)), 'both opponents come from the current league');
  assert.deepEqual(result.refreshed, { sameRoot: true, sameState: true, sameStack: true, title: 'Match vs bot', rules: 'First to 11' });
  assert.equal(result.cur, 'match'); assert.equal(result.shows, result.hides); assert.deepEqual(errors, []);
});

test('every section has a direct button and Back returns to the same mobile menu', async (t) => {
  const { page, errors } = await pageFixture(t, browser, ['hub']);
  const result = await page.evaluate(async () => {
    const { Router } = fixture;
    for (const id of ['online', 'shop', 'tournaments', 'train']) Router.def(id, { render: () => '<div>section</div>' });
    await Router.go('hub'); const visits = [];
    for (const id of ['online', 'shop', 'tournaments', 'practice']) {
      document.querySelector(`[data-entry="${id}"]`).click(); visits.push(Router.cur); Router.back();
    }
    return { visits, cur: Router.cur, buttons: document.querySelectorAll('.arena-dock button').length, sheet: !!fixture.Sheet.cur };
  });
  /* The hub dock grew from 6 to 7 buttons: 'online' joined the mode row
   * (play-with-a-friend invite, one click from the hub) alongside ranked,
   * free and practice. The navigation assertions above are unchanged —
   * online still routes to the online screen. */
  assert.deepEqual(result, { visits: ['online','shop','tournaments','train'], cur: 'hub', buttons: 7, sheet: false }); assert.deepEqual(errors, []);
});

test('tournaments read the public calendar, not season rewards; offline, empty and saved schedules stay distinct', async t => {
  const { page, errors } = await pageFixture(t, browser, ['hub','tournaments']);
  const result = await page.evaluate(async () => {
    const { Router, S } = fixture, before = JSON.stringify(S);
    await Router.go('hub'); document.querySelector('[data-entry=tournaments]').click();
    const text = () => document.querySelector('[data-tour-status]').textContent;
    const offline = text(), serverTimeUtc = '2026-10-20T00:00:00Z';
    const old = {type:'tournament', title:'Old cup', status:'active', startsAt:'2026-10-16', endsAt:'2026-10-17'};
    const load = events => { TTSeason.setServerSeason({serverTimeUtc, events}); Router.refreshLocale(); };
    load([{...old, type:'season'}]); const empty = text();
    load([old, {...old, status:'scheduled', title:'Next cup', startsAt:'2026-10-22', endsAt:'2026-10-25'},
      {...old, title:'Кубок <U18>', startsAt:'2026-10-19', endsAt:'2026-10-21'}, {...old, endsAt:'invalid'}]);
    const events = [...document.querySelectorAll('[data-tour-list] li')].map(li => [li.dataset.state, li.querySelector('b').textContent]);
    I18n.lang='en'; Router.refreshLocale(); const title = document.querySelector('.shell-title').textContent;
    Router.back(); return { offline, empty, events, title, back:Router.cur, unchanged:JSON.stringify(S) === before };
  });
  assert.match(result.offline,/недоступно/i); assert.match(result.empty,/пока нет турниров/i);
  assert.deepEqual(result.events,[['active','Кубок <U18>'],['scheduled','Next cup'],['finished','Old cup']]);
  assert.equal(result.title,'Tournaments'); assert.equal(result.back,'hub'); assert.ok(result.unchanged); assert.deepEqual(errors,[]);
});

test('opening a friend room leaves the saved bot difficulty unchanged', async t => {
  const { page, errors } = await pageFixture(t, browser, ['hub'], { persisted: true, raw: { diff: 2 } });
  await page.evaluate(async () => { fixture.Router.def('online', { render: () => '<div>room</div>' }); await fixture.Router.go('hub'); });
  await page.click('[data-entry=online]'); assert.equal(await page.evaluate(() => fixture.stored().diff), 2);
  assert.equal(await page.evaluate(() => fixture.Router.cur), 'online'); assert.deepEqual(errors, []);
});

test('winning a locked chest starts a real timer; expiry frees the queue without spending gems', async t => {
  const { page, errors } = await pageFixture(t, browser, ['hub','profile'], { raw: { freeAt: 1e14, chests: [{ kind: 'silver', state: 'locked' }, { kind: 'gold', state: 'locked' }] } });
  const result = await page.evaluate(async () => {
    const { Router, S, Sheet } = fixture, gems = S.gems; let opened;
    window.Career = { radar: () => [], got: {}, c: { m: 0 } }; window.ACH = []; window.ICON_FILL = new Set(); window.ratingSeries = () => []; window.ZoneStats = { matches: () => [] };
    Router.def('chest', { render(d) { opened = d; return '<div>chest</div>'; } }); await Router.go('hub');
    document.querySelector('[data-act=profile]').click();
    const gifts = () => { document.querySelector('[data-act=rewards]').click(); Sheet.cur.querySelector('[data-reward-section=gifts],[data-notice=gifts]').click(); };
    gifts(); const slot = i => Sheet.cur.querySelector(`[data-gchest="${i}"]`);
    slot(0).click(); const endsAt = S.chests[0].endsAt, blocked = slot(1).disabled;
    Sheet.close(true); Date.now = () => endsAt + 1; gifts();
    const freed = !slot(1).disabled, ready = S.chests[0].state; slot(0).click();
    return { started: Number.isFinite(endsAt), blocked, freed, ready, opened, cost: gems - S.gems };
  });
  assert.deepEqual(result, { started: true, blocked: true, freed: true, ready: 'ready', opened: { kind: 'silver', slot: 0 }, cost: 0 }); assert.deepEqual(errors, []);
});

test('a busy hub route retry belongs to its mount and cannot navigate after disposal', async (t) => {
  const { page, errors } = await pageFixture(t, browser, ['hub']);
  await page.evaluate(async () => {
    const { Router } = fixture;
    Router.def('match', { render: () => '<div>ranked</div>' }); Router.def('empty', { render: () => '<div>empty</div>' });
    await Router.go('hub', { mode: 'push' });
    Router.busy = true; Router.active.el.querySelector('[data-entry=ranked]').click();
    Router.busy = false; await Router.go('empty', { mode: 'push' });
  });
  await new Promise((resolve) => setTimeout(resolve, 180));
  assert.equal(await page.evaluate(() => fixture.Router.cur), 'empty'); assert.deepEqual(errors, []);
});

test('real gem-pack and premium Stars prompts never simulate payment or grant rewards', async (t) => {
  const { page, errors } = await pageFixture(t, browser, ['shop', 'pass'], { persisted: true });
  const before = await page.evaluate(async () => {
    await fixture.Router.go('shop', { mode: 'push' });
    const before = JSON.stringify(fixture.S);
    fixture.Router.active.el.querySelector('[data-product="gems-80"]').click();
    document.querySelector('[data-a="pay"]').click();
    return before;
  });
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.equal(await page.evaluate(() => JSON.stringify(fixture.S)), before);
  assert.equal(await page.evaluate(() => document.querySelector('[data-a="pay"]').disabled), true);
  assert.equal(await page.evaluate(() => fixture.trace.saves.length), 0);
  const result = await page.evaluate(async () => {
    fixture.Sheet.close(true); fixture.S.premium = false;
    await fixture.Router.go('pass', { mode: 'push' });
    const before = JSON.stringify(fixture.S);
    fixture.Router.active.el.querySelector('[data-act="premium"]').click();
    document.querySelector('[data-a="pay"]').click();
    return { premium: fixture.S.premium, unchanged: JSON.stringify(fixture.S) === before, payDisabled: document.querySelector('[data-a="pay"]').disabled, saves: fixture.trace.saves.length };
  });
  assert.deepEqual(result, { premium: false, unchanged: true, payDisabled: true, saves: 0 }); assert.deepEqual(errors, []);
});

for (const width of [390, 1280]) test(`pan hold-close rollback, illustrated 500-gem purchase and equipped reload at ${width}px`, async (t) => {
  const { page, errors } = await pageFixture(t, browser, ['shop'], { width, persisted: true });
  await page.evaluate(async () => {
    await fixture.Router.go('shop', { mode: 'push' });
    fixture.Router.active.el.querySelector('[data-item="r-pan"]').click();
    document.querySelector('[data-a="buy"]').dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true }));
    fixture.Sheet.close(true);
  });
  await new Promise((resolve) => setTimeout(resolve, 800));
  assert.deepEqual(await page.evaluate(() => ({ coins: fixture.S.coins, gems: fixture.S.gems, owned: fixture.S.owned,
    equipped: fixture.S.equipped, receipts: fixture.S.rewardReceipts, saves: fixture.trace.saves.length })),
    { coins: 1000, gems: 1000, owned: ['r-standard'], equipped: { racket: 'r-standard' }, receipts: [], saves: 0 });
  const illustrated = await page.evaluate(() => {
    ILL.shop_r_pan = 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg"/>');
    fixture.Router.active.el.querySelector('[data-item="r-pan"]').click();
    return { illustration: document.querySelector('.pd-ill')?.style.backgroundImage.includes(ILL.shop_r_pan),
      spin: !!document.querySelector('.pd-spin'), products: [...fixture.Router.active.el.querySelectorAll('[data-item]')].map(card => card.dataset.item) };
  });
  assert.deepEqual(illustrated, { illustration: true, spin: false, products: ['r-pan'] });
  await page.keyboard.down('Space'); await page.waitForFunction(() => fixture.S.owned.includes('r-pan')); await page.keyboard.up('Space');
  const bought = await page.evaluate(() => ({ coins: fixture.S.coins, gems: fixture.S.gems, saves: fixture.trace.saves.length,
    savedOwned: fixture.trace.saves[0].owned, savedGems: fixture.trace.saves[0].gems,
    receipt: fixture.trace.saves[0].rewardReceipts.includes('item:r-pan'), equipped: fixture.S.equipped }));
  assert.deepEqual(bought, { coins: 1000, gems: 500, saves: 1, savedOwned: ['r-standard', 'r-pan'], savedGems: 500,
    receipt: true, equipped: { racket: 'r-standard' } });
  const equipped = await page.evaluate(() => {
    document.querySelector('[data-a="equip"]').click();
    return { saved: fixture.stored(), saves: fixture.trace.saves.length, packet: fixture.trace.messages.findLast(m => m.type === 'equip'), sheet: !!fixture.Sheet.cur };
  });
  assert.deepEqual(equipped.saved.equipped, { racket: 'r-pan' }); assert.equal(equipped.saves, 2);
  // The engine applies pan's blade/rubbers only from this build payload; the racket id alone falls back to the base kit.
  assert.deepEqual(equipped.packet, { type: 'equip', equipped: { racket: 'r-pan', build: { blade: 'b_hero', fh: 'r_hero', bh: 'r_hero' } } }); assert.equal(equipped.sheet, false);
  assert.deepEqual(errors, []);
  const { page: reloaded, errors: reloadErrors } = await pageFixture(t, browser, ['shop'], { width, persisted: true, raw: equipped.saved });
  const restored = await reloaded.evaluate(async () => {
    await fixture.Router.go('shop', { mode: 'push' });
    fixture.Router.active.el.querySelector('[data-item="r-pan"]').click();
    return { coins: fixture.S.coins, gems: fixture.S.gems, owned: fixture.S.owned, equipped: fixture.S.equipped,
      receipts: fixture.S.rewardReceipts, buy: !!document.querySelector('[data-a="buy"]'), equip: !!document.querySelector('[data-a="equip"]'), saves: fixture.trace.saves.length };
  });
  assert.deepEqual(restored, { coins: 1000, gems: 500, owned: ['r-standard', 'r-pan'], equipped: { racket: 'r-pan' },
    receipts: ['item:r-pan'], buy: false, equip: true, saves: 0 }); assert.deepEqual(reloadErrors, []);
});

test('profile shows one standard racket after a corrupt unowned pan/retired-slot reload', async (t) => {
  const { page, errors } = await pageFixture(t, browser, ['profile'], { persisted: true,
    raw: { v: 10, owned: ['r-void', 'event-earned'], equipped: { racket: 'r-pan', rubber: 'r-void', blade: 'b-ink', trail: 't-gold', table: 'tb-neon' } } });
  const result = await page.evaluate(async () => {
    window.Career = { radar: () => [], got: {}, c: { m: 0 } }; window.ACH = []; window.ICON_FILL = new Set();
    window.ratingSeries = () => []; window.ZoneStats = { matches: () => [] };
    await fixture.Router.go('profile', { mode: 'push' });
    const eq = fixture.Router.active.el.querySelector('.eq');
    return { cards: eq.querySelectorAll('[data-equipment]').length, arts: [...eq.querySelectorAll('[data-item-art]')].map(art => art.dataset.itemArt),
      name: eq.querySelector('[data-equipment] b').textContent, expectedName: itemName(Catalog.byId('r-standard')), owned: fixture.S.owned, equipped: fixture.S.equipped };
  });
  assert.equal(result.cards, 1); assert.deepEqual(result.arts, ['r-standard']); assert.equal(result.name, result.expectedName);
  assert.deepEqual(result.owned, ['r-standard', 'event-earned']); assert.deepEqual(result.equipped, { racket: 'r-standard' });
  assert.deepEqual(errors, []);
});

test('club shows recorded stats and earned achievements without inventing a rating history or a technique sample', async t => {
  const { page, errors } = await pageFixture(t, browser, ['profile'], { raw:{ wins:2, losses:1 } });
  const result = await page.evaluate(async () => {
    window.Career = { got:{ first_win:12345 }, c:{ m:0 } }; window.ACH = ['first_win','streak3'].map(id => ({id,tk:'ach.'+id,dk:'ach.'+id+'D'}));
    window.ratingSeries = () => [{t:Date.now(),r:1000}]; window.ZoneStats = { matches:() => [] };
    await fixture.Router.go('profile');
    return { stats:[...document.querySelectorAll('.club-record dd')].map(n => n.textContent), earned:[...document.querySelectorAll('.club-awards summary')].map(n=>n.textContent), first:t('ach.first_win'), empty:!!document.querySelector('.club-first,.chart,.tq,.skills'), equipment:!!document.querySelector('[data-equipment="r-standard"]') };
  });
  assert.deepEqual(result.stats,['3','2','67%']); assert.deepEqual(result.earned,[result.first]); assert.equal(result.empty,false); assert.ok(result.equipment); assert.deepEqual(errors,[]);
});

for (const width of [320, 1280]) test(`profile switches owned rackets both ways without a purchase at ${width}px`, async (t) => {
  const raw = { v: 10, owned: ['r-standard', 'r-pan', 'event-earned'], equipped: { racket: 'r-pan' },
    rewardReceipts: ['item:r-pan'], claimed: { f: [1], p: [3] } };
  const { page, errors } = await pageFixture(t, browser, ['profile', 'shop'], { width, persisted: true, raw });
  await page.evaluate(async () => {
    window.Career = { radar: () => [], got: {}, c: { m: 0 } }; window.ACH = []; window.ICON_FILL = new Set();
    window.ratingSeries = () => []; window.ZoneStats = { matches: () => [] };
    await fixture.Router.go('profile', { mode: 'push' });
  });
  for (const id of ['r-standard', 'r-pan']) {
    const result = await page.evaluate(id => {
      const before = JSON.stringify({ coins: fixture.S.coins, gems: fixture.S.gems, owned: fixture.S.owned,
        receipts: fixture.S.rewardReceipts, claimed: fixture.S.claimed });
      const cards = [...fixture.Router.active.el.querySelectorAll('[data-equipment]')];
      const selected = cards.find(card => card.getAttribute('aria-pressed') === 'true');
      const disabled = selected.disabled;
      const target = cards.find(card => card.dataset.equipment === id);
      target.focus(); target.click();
      const buy = !!document.querySelector('[data-a="buy"]');
      target.click(); // the equipped slot cannot charge or save twice
      return { cards: cards.map(card => card.dataset.equipment).sort(), disabled, buy, sheet: !!fixture.Sheet.cur,
        selected: fixture.Router.active.el.querySelector('[aria-pressed="true"]').dataset.equipment,
        unchanged: JSON.stringify({ coins: fixture.S.coins, gems: fixture.S.gems, owned: fixture.S.owned,
          receipts: fixture.S.rewardReceipts, claimed: fixture.S.claimed }) === before,
        saved: fixture.stored(), packet: fixture.trace.messages.at(-1), saves: fixture.trace.saves.length,
        focused: document.activeElement === fixture.Router.active.el.querySelector('.eq') };
    }, id);
    assert.deepEqual(result.cards, ['r-pan', 'r-standard']); assert.equal(result.disabled, true);
    assert.equal(result.buy, false); assert.equal(result.sheet, false); assert.equal(result.selected, id);
    assert.equal(result.unchanged, true); assert.deepEqual(result.saved.equipped, { racket: id });
    assert.deepEqual(result.packet, { type: 'equip', equipped: id === 'r-pan'
      ? { racket: 'r-pan', build: { blade: 'b_hero', fh: 'r_hero', bh: 'r_hero' } }
      : { racket: 'r-standard', build: { blade: 'b_base', fh: 'r_base', bh: 'r_base' } } });
    assert.equal(result.saves, id === 'r-standard' ? 1 : 2);
    assert.equal(result.focused, true, 'equipping preserves keyboard context in the locker');
  }
  assert.deepEqual(errors, []);
});

test('chests show pan once and summaries grant only shown items without resurrecting retired/default goods', async (t) => {
  const { page, errors } = await pageFixture(t, browser, ['result'], { raw: { owned: ['event-earned'] } });
  const result = await page.evaluate(async () => {
    const chest = fixture.Router.screens.chest, cards = {};
    for (const kind of ['silver', 'gold', 'epic']) { chest.render({ kind }); cards[kind] = chest.loot.filter(reward => reward.k === 'card').map(reward => reward.item); }
    const el = document.createElement('div'); el.className = 'screen current'; el.innerHTML = chest.render({ kind: 'gold' });
    document.querySelector('#screens').appendChild(el);
    const coins = fixture.S.coins, gems = fixture.S.gems;
    await chest.summary(el);
    const after = JSON.stringify(fixture.S), saves = fixture.trace.saves.length;
    await chest.summary(el); chest.leave();
    return { cards, cells: el.querySelectorAll('.sg').length, owned: fixture.S.owned, coins: fixture.S.coins - coins,
      gems: fixture.S.gems - gems, replayInert: JSON.stringify(fixture.S) === after && fixture.trace.saves.length === saves };
  });
  assert.deepEqual(result, { cards: { silver: ['r-pan'], gold: ['r-pan'], epic: ['r-pan'] }, cells: 3,
    owned: ['event-earned', 'r-pan'], coins: 320, gems: 8, replayInert: true }); assert.deepEqual(errors, []);
});
