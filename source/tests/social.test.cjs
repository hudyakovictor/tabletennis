/* Социальный контур: шаринг результата онлайн-матча в чат Telegram,
 * Telegram-нативное приглашение в комнату и честные пустые состояния
 * вкладок «Друзья»/«Клуб» рейтинга. Сетевой код не тестируется здесь —
 * только оболочка поверх существующего релея (см. game test:online).
 * Run: npm test  (from source/) */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { launchBrowser, pageFixture } = require('./shell-fixture.cjs');
let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { if (browser) await browser.close(); });

test('online result shares score and link to a Telegram chat via t.me/share', async (t) => {
  const { page, errors } = await pageFixture(t, browser, ['online']);
  const result = await page.evaluate(async () => {
    await fixture.Router.go('online');
    const send = fixture.emitHost, shared = [];
    send({ type: 'net', st: 'match', room: 'ABCDE', side: 1, latency: 25 });
    send({ type: 'matchEnd', won: true, score: [11, 7] });
    const btn = document.querySelector('[data-act=share]');
    const noNativeYet = !!btn;
    TGX.w = { openTelegramLink: (u) => shared.push(u) };
    btn.click();
    return { noNativeYet, shared, url: shared[0] || '' };
  });
  assert.equal(result.noNativeYet, true, 'the over screen offers a share action');
  assert.equal(result.shared.length, 1);
  assert.ok(result.url.startsWith('https://t.me/share/url?'), 'Telegram-native share opens a t.me share page');
  const { url } = result;
  assert.ok(decodeURIComponent(url).includes('11:7'), 'the message carries the final score');
  const link = new URL(url).searchParams.get('url');
  assert.ok(/[?&]room=ABCDE$/.test(link) === false, 'the share link points at the game, not a dead room');
  assert.deepEqual(errors, []);
});

test('room invite prefers the Telegram-native share sheet and keeps the clipboard fallback', async (t) => {
  const { page, errors } = await pageFixture(t, browser, ['online']);
  const result = await page.evaluate(async () => {
    await fixture.Router.go('online');
    const send = fixture.emitHost, shared = [];
    send({ type: 'net', st: 'assigned', room: 'ZZTOP', side: 1, latency: 25 });
    let copied = '';
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (v) => { copied = v; } }, configurable: true });
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    let btn = document.querySelector('[data-act=invite]');
    TGX.w = null;
    btn.click();
    const fallback = copied;
    TGX.w = { openTelegramLink: (u) => shared.push(u) };
    btn = document.querySelector('[data-act=invite]');
    btn.click();
    return { fallback, shared: shared[0] || '' };
  });
  assert.ok(/[?&]room=ZZTOP/.test(result.fallback), 'without Telegram the invite link lands on the clipboard');
  const link = new URL(result.shared).searchParams.get('url');
  assert.ok(/[?&]room=ZZTOP$/.test(link), 'inside Telegram the invite opens the native share sheet with the room link');
  assert.deepEqual(errors, []);
});

test('ranks friends and club tabs show honest empty states and the friend CTA opens the online room', async (t) => {
  const { page, errors } = await pageFixture(t, browser, ['ranks']);
  const result = await page.evaluate(async () => {
    const { Router } = fixture;
    await Router.go('ranks', { mode: 'push' });
    Router.def('online', { render: () => '<div>online</div>', mount: () => {} });
    const tab = (v) => document.querySelector(`#rkSeg button[data-v="${v}"]`).click();
    tab('friends');
    const friends = { note: document.querySelector('.rk-note').textContent, podium: !!document.querySelector('.podium'),
      rows: document.querySelectorAll('.lrow').length, cta: !!document.querySelector('[data-net-open]') };
    tab('club');
    const club = { podium: !!document.querySelector('.podium'), rows: document.querySelectorAll('.lrow').length, cta: !!document.querySelector('[data-net-open]') };
    tab('friends');
    document.querySelector('[data-net-open]').click();
    await Promise.race([new Promise((done) => {
      const iv = setInterval(() => { if (Router.cur === 'online') { clearInterval(iv); done(); } }, 20);
    }), new Promise((done) => setTimeout(done, 3000))]);
    return { friends, club, cur: Router.cur };
  });
  assert.ok(/сервер ещё не знаком с друзьями|has not met your friends/.test(result.friends.note), 'the friends tab explains itself');
  assert.equal(result.friends.podium, false, 'no invented podium');
  assert.equal(result.friends.rows, 0, 'no invented friend entries');
  assert.equal(result.friends.cta, true, 'the friends tab offers the invite CTA');
  assert.equal(result.club.podium, false);
  assert.equal(result.club.rows, 0);
  assert.equal(result.club.cta, false, 'the club tab has no invite CTA');
  assert.equal(result.cur, 'online', 'the CTA lands in the online room');
  assert.deepEqual(errors, []);
});
