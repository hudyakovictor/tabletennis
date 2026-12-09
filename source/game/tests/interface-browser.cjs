/* Player journeys through the arena HUD, locker, break and settings in a real WebGL build. */
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');
const { appPage } = require('./helpers.cjs');

async function checkInterface(file = process.env.TT_INTERFACE_HTML || appPage()) {
  const custom = process.env.CHROME_BIN || (process.platform === 'darwin' && '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  const browser = await puppeteer.launch({ executablePath: custom || await chromium.executablePath(), args: custom ? ['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader'] : chromium.args.filter(x => x !== '--single-process'), headless: true });
  try {
    const page = await browser.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(30000);
    await page.setViewport({ width:390, height:844, isMobile:true, hasTouch:true });
    await page.emulateMediaFeatures([{ name:'prefers-reduced-motion', value:'reduce' }]);
    const api = 'https://calendar.example.test'; let calendarRequests = 0;
    await page.setRequestInterception(true); page.on('request', r => {
      if (r.url() === api + '/api/client/v1/liveops/events') {
        const headers = { 'Access-Control-Allow-Origin':'*', 'Access-Control-Allow-Methods':'GET, OPTIONS', 'Access-Control-Allow-Headers':'Content-Type' };
        if (r.method() === 'OPTIONS') return r.respond({ status:204, headers });
        calendarRequests++; const now = Date.now();
        return r.respond({ status:200, contentType:'application/json', headers, body:JSON.stringify({ serverTimeUtc:new Date(now).toISOString(), events:[
          {id:'test_cup',type:'tournament',title:'Club Open',startsAt:new Date(now+86400000).toISOString(),endsAt:new Date(now+172800000).toISOString(),status:'scheduled',config:{}}
        ] }) });
      }
      return /^https?:/.test(r.url()) ? r.abort() : r.continue();
    });
    await page.evaluateOnNewDocument(() => { if (window.top === window && !localStorage.getItem('ttu-v2')) localStorage.setItem('ttu-v2', JSON.stringify({v:4,lang:'ru',sfx:false,tutorialDone:true,owned:['r-standard','r-pan'],equipped:{racket:'r-pan'}})); });
    const route = id => page.waitForFunction(k => typeof Router !== 'undefined' && Router.cur === k && !Router.busy, {}, id);
    const press = async selector => { const b = await page.waitForSelector(selector, { visible:true }); await b.tap(); };
    const close = async () => { await page.keyboard.press('Escape'); await page.waitForFunction(() => !Sheet.cur); };
    const profile = async () => { await press('[data-act=profile]'); await route('profile'); };
    const back = async id => { await press('.screen.current [data-act=back]'); await route(id); };
    await page.goto(pathToFileURL(path.resolve(file)).href + '?s=hub&dev=1', { waitUntil:'domcontentloaded' });
    await route('hub'); await page.waitForFunction(() => GameHost.ready);
    await page.evaluate(() => I18n.setLang('ru'));
    assert.deepEqual(await page.$$eval('.arena-dock button', nodes => nodes.map(n => n.dataset.entry)), ['ranked','free','practice','online','tournaments','shop']);
    assert.equal(await page.$('.arena-lobby form,.arena-lobby select'), null);
    assert.equal(await page.$('#nav,[data-tab],[data-act=rewards],[data-act=notifications],.notice-count'), null);
    for (const [width,height] of [[320,568],[844,390],[390,844]]) {
      await page.setViewport({ width,height,isMobile:true,hasTouch:true });
      const visible = await page.$$eval('.arena-lobby button:not([hidden])', nodes => nodes.length === 8 && nodes.every(n => {
        const b = n.getBoundingClientRect(); return b.width >= 44 && b.height >= 44 && b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight && n.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
      }));
      assert.equal(visible, true, `visible, unobstructed touch controls at ${width}x${height}`);
    }
    await page.focus('[data-entry=tournaments]'); await page.keyboard.press('Enter'); await route('tournaments'); await back('hub');
    const before = await page.evaluate(() => [S.rating, S.wins, S.losses, S.tutorialDone]);
    await profile();
    assert.equal(await page.$('.club-record,.chart,.tq,.skills,.club-awards'), null);
    assert.ok(await page.$('.club-first')); assert.ok(await page.$('[data-equipment="r-standard"]'));
    if (process.env.TT_MENU_SCREENSHOTS) await page.screenshot({ path:path.join(process.env.TT_MENU_SCREENSHOTS,'tt-menu-club-returning.png') });
    assert.equal(await page.$$eval('[data-equipment]', n => n.length), 2);
    const inventory = await page.evaluate(() => JSON.stringify([S.coins,S.gems,S.owned,S.rewardReceipts]));
    await press('[data-equipment=r-standard]'); assert.ok(!await page.$('.sheet-wrap'));
    await page.waitForFunction(() => !Sheet.cur && document.querySelector('[data-equipment=r-standard]').getAttribute('aria-pressed') === 'true' && GameHost.frame.contentWindow.__game._equippedRacket === 'r-standard');
    assert.equal(await page.evaluate(() => JSON.stringify([S.coins,S.gems,S.owned,S.rewardReceipts])), inventory);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('ttu-v2')).equipped.racket), 'r-standard');
    await page.evaluate(() => { S.freeAt=0; S.chests=[{id:'test',kind:'silver',state:'ready'},null,null,null]; S.daily={d:Daily.key(),ids:['win1','perf10','rally8'],p:{},got:{}}; saveNow(); UI.refreshNotifications(); });
    assert.equal(await page.$eval('.notice-count', n => n.textContent), '2');
    await press('[data-act=rewards]'); assert.equal(await page.$$eval('[data-notice]', n => n.length), 2);
    assert.match(await page.$eval('[role=dialog]', n => n.textContent), /Клубный бонус/);
    await press('[data-notice=gifts]'); const coins = await page.evaluate(() => S.coins); await press('[data-gift]');
    await page.waitForFunction(n => !Sheet.cur && S.coins === n+40 && S.freeAt > Date.now(), {}, coins);
    assert.equal(await page.$eval('.notice-count', n => n.textContent), '1');
    await page.evaluate(() => { S.chests = S.chests.map(() => null); UI.refreshNotifications(); });
    assert.equal(await page.$eval('.notice-count', n => n.hidden), true);
    await press('[data-act=rewards]'); assert.match(await page.$eval('.notice-empty', n => n.textContent), /нет наград/i);
    await press('[data-reward-section=quests]'); assert.equal(await page.$$eval('.quest', n => n.length), 3); await close();
    await page.evaluate(() => { Daily.st.p.win1=1; saveNow(); UI.refreshNotifications(); });
    await press('[data-act=rewards]'); await press('[data-notice=quests]'); await press('[data-q=win1]');
    assert.ok(await page.evaluate(() => Daily.st.got.win1 && Daily.ready() === 0)); await close();
    // The section name, language and difficulty survive both settings and a reload.
    await press('[data-act=settings]'); await press('#dseg [data-v="2"]');
    assert.equal(await page.$eval('#dseg [data-v="2"]', n => n.getAttribute('aria-pressed')), 'true');
    assert.equal(await page.$eval('#diffDescription', n => n.textContent), await page.evaluate(() => t(diffOf(2).sk)));
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('ttu-v2')).diff === 2); await press('#langseg [data-v=en]');
    await page.waitForFunction(() => I18n.lang === 'en' && document.querySelector('.sheet .h1')?.textContent === 'Settings' && document.documentElement.lang === 'en');
    assert.equal(await page.$eval('#langseg [data-v=en]', n => n.getAttribute('aria-pressed')), 'true'); await close();
    assert.equal(await page.$eval('.shell-title', n => n.textContent), 'My club');
    assert.equal(await page.$eval('[data-act=settings]', n => n.getAttribute('aria-label')), 'Settings');
    for (const id of ['shop','pass','ranks']) {
      await press(`[data-route=${id}]`); await route(id);
      assert.equal(await page.$eval('[data-act=back]', n => n.getAttribute('aria-label')), 'Back');
      if (id === 'ranks') await page.goBack(); else await press('[data-act=back]');
      await route('profile');
    }
    await back('hub'); await page.evaluate(() => saveNow()); await page.reload({waitUntil:'domcontentloaded'}); await route('hub');
    assert.equal(await page.$eval('[data-entry=tournaments] b', n => n.textContent), 'Tournaments');
    await press('[data-act=settings]'); assert.equal(await page.$eval('#dseg [aria-pressed=true]', n => n.dataset.v), '2'); await close();
    assert.ok(await page.evaluate(() => Daily.st.got.win1 && S.freeAt > Date.now() && S.chests.every(c => !c)));
    // Looking at a training catalogue cannot award training or change rating.
    await press('[data-entry=practice]'); await route('train');
    await page.waitForSelector('[data-current-stroke=DRIVE]', {visible:true});
    assert.ok(await page.$eval('.academy-live', n => n.hidden));
    assert.ok(await page.$eval('.academy-menu [data-act=exit]', n => {const r=n.getBoundingClientRect();return r.width>=44 && r.height>=44 && r.top>=0 && r.right<=innerWidth && r.bottom<=innerHeight;}));
    await press('.academy-menu [data-act=exit]'); await route('hub');
    assert.deepEqual(await page.evaluate(() => [S.rating,S.wins,S.losses,S.tutorialDone]), before);
    await press('[data-entry=free]'); await route('match');
    await page.waitForSelector('.mx.live'); await page.waitForFunction(() => GameHost.matchSnapshot?.free && GameHost.frame.contentWindow.__game.ai.levelIndex === 2);
    assert.equal(await page.$('.mx .avatar,.match-hud [role=meter]'), null);
    assert.ok(await page.$$eval('.match-hud-score-window', nodes => nodes.every(n => n.hidden)));
    assert.deepEqual(await page.$$eval('.match-hud-unlimited', nodes => nodes.map(n=>n.textContent)), ['Unlimited','Unlimited']);
    for (const side of [1,-1]) {
      await page.evaluate(side => {const g=GameHost.frame.contentWindow.__game;g.server=side;g.prepServe();}, side);
      await page.waitForFunction(side => !document.querySelector(`.match-hud-player[data-side="${side}"] .match-hud-serve`).hidden, {}, side);
    }
    for (const on of [true,false]) {
      await press('[data-act=slowmo]'); await page.waitForFunction(v => GameHost.frame.contentWindow.__game.inspectSlowmo === v && document.querySelector('[data-act=slowmo]').getAttribute('aria-pressed') === String(v), {}, on);
    }
    assert.equal(await page.$('.shell-head,.notice-button,[data-act=notifications],[data-act=dev],[data-act=diag-mark]'), null);
    const controls = await page.evaluate(() => {
      const b = document.querySelector('.match-actions .m-pause'), r = b.getBoundingClientRect(), hud = document.querySelector('.match-hud').getBoundingClientRect();
      return r.width >= 44 && r.height >= 44 && r.bottom <= innerHeight && hud.right <= r.left && b.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2));
    }); assert.equal(controls,true,'match actions and score must not overlap');
    await press('.m-pause'); await page.waitForFunction(() => GameHost.frame.contentWindow.__game.paused); await press('[data-a=resume]');
    await page.waitForFunction(() => !GameHost.frame.contentWindow.__game.paused); await press('.m-pause'); assert.equal(await page.$('.match-break [data-a=diagnostics],.match-break [data-a=notifications]'), null);
    const noRewards = await page.evaluate(() => [S.coins,S.gems,S.rating]);
    await press('[data-a=settings]'); await press('[data-a=screenshot]'); await page.waitForSelector('[data-d-preview]:not([hidden])');
    assert.match(await page.$eval('[data-d-image]', n => n.src), /^data:image\/png/); await close();
    await page.waitForFunction(() => !Router.screens.match.st.paused); await press('.m-pause'); await press('[data-a=settings]'); await press('[data-a=diagnostics]');
    const debug = await page.evaluate(() => GameHost.debug); await press('[data-d=toggle]'); assert.equal(await page.evaluate(() => GameHost.debug), !debug);
    await press('[data-d=done]'); await page.waitForFunction(() => !Router.screens.match.st.paused);
    await press('.m-pause'); await press('[data-a=settings]'); const sound = await page.evaluate(() => S.sfx); await press('[data-k=sfx]');
    assert.equal(await page.evaluate(() => S.sfx), !sound); await close(); await page.waitForFunction(() => !Router.screens.match.st.paused);
    await press('.m-pause'); await press('[data-a=quit]'); await route('hub');
    assert.deepEqual(await page.evaluate(() => [S.coins,S.gems,S.rating]), noRewards);
    await page.setViewport({width:320,height:568,isMobile:true,hasTouch:true}); await press('[data-entry=ranked]'); await route('match');
    await page.waitForFunction(() => GameHost.matchSnapshot?.visible && !GameHost.matchSnapshot.free);
    await page.evaluate(() => { const g=GameHost.frame.contentWindow.__game; g.server=1; g.prepServe(); g.score=[1,3]; g.awardPoint(1,'OUT'); });
    await page.waitForFunction(() => document.querySelector('.match-hud-player[data-side="1"] .match-hud-score')?.textContent === '2');
    assert.equal(await page.$eval('.match-hud-player[data-side="-1"] .match-hud-score', n=>n.textContent),'3');
    assert.equal(await page.$eval('.match-hud-serve:not([hidden])', n=>n.closest('[data-side]').dataset.side),'1');
    const ranked = await page.evaluate(() => { const hud=document.querySelector('.match-hud').getBoundingClientRect(), actions=document.querySelector('.match-actions').getBoundingClientRect();
      return { compact:hud.width===236 && hud.height<=70 && hud.width*hud.height<=244*108*.7, aligned:hud.left>=0 && hud.right<actions.left && actions.right<=innerWidth && Math.abs(hud.top-actions.top)<1,
        cells:document.querySelectorAll('.match-hud-contact').length, metrics:getComputedStyle(document.querySelector('.match-hud-metrics')).display,
        controls:[...document.querySelectorAll('.match-actions button:not([hidden])')].map(b=>{const r=b.getBoundingClientRect();return [b.dataset.act,r.x,r.width,r.height];}) }; });
    assert.deepEqual(ranked,{compact:true,aligned:true,cells:2,metrics:'flex',controls:[['pause',264,44,44]]});
    const hubUrl = pathToFileURL(path.resolve(file)).href + '?s=hub';
    await page.goto(hubUrl + '&api=' + encodeURIComponent(api)); await route('hub');
    await press('[data-entry=tournaments]'); await route('tournaments'); await page.waitForSelector('[data-tour-list] [data-state=scheduled]');
    assert.ok(calendarRequests > 0); assert.equal(await page.$eval('[data-tour-list] li>b', b => b.textContent), 'Club Open');
    await page.goto(hubUrl); await route('hub'); await press('[data-entry=tournaments]'); await route('tournaments');
    assert.equal(await page.$('[data-refresh]'), null); assert.equal(await page.$eval('[data-tour-list] li>b', b => b.textContent), 'Club Open', 'cached public calendar survives an offline reload');
    assert.deepEqual(errors, []);
    console.log('Interface: direct mobile menu, accessible layouts, tournaments, club, rewards, saves, RU/EN, browser Back, training and match passed.');
  } finally { await browser.close(); }
}
module.exports = checkInterface;
if (require.main === module) checkInterface(process.argv[2]).catch(e => { console.error(e); process.exitCode=1; });
