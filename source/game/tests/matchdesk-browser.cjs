const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');
const { appPage } = require('./helpers.cjs');

async function main() {
  const chrome = process.env.CHROME_BIN || (process.platform === 'darwin' && '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  const browser = await puppeteer.launch({ executablePath: chrome || await chromium.executablePath(), headless: true,
    args: chrome ? ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'] : chromium.args.filter(arg => arg !== '--single-process') });
  try {
    const page = await browser.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setRequestInterception(true);
    page.on('request', r => /^https?:/.test(r.url()) ? r.abort() : r.continue());
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    const url = pathToFileURL(path.resolve(process.argv[2] || appPage())).href;
    await page.setViewport({ width: 390, height: 844, hasTouch: true });
    await page.goto(url + '?s=hub');
    await page.waitForFunction(() => typeof GameHost !== 'undefined' && GameHost.ready && !Router.busy);
    await page.evaluate(() => I18n.setLang('ru'));
    for (const [width, height] of [[320,480], [844,390], [1280,800], [390,844]]) {
      await page.setViewport({ width, height, hasTouch: true });
      const blocked = await page.evaluate(() => [...document.querySelectorAll('.club-deck button, .club-deck select')].flatMap(b => {
        const r = b.getBoundingClientRect(), nav = document.querySelector('#nav').getBoundingClientRect();
        const target = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button, select');
        return r.height >= 44 && r.right <= innerWidth && r.left >= 0 && r.bottom <= nav.top && target === b ? [] :
          [{ action: b.innerText.slice(0, 32), top: r.top, bottom: r.bottom, nav: nav.top, hit: target?.className }];
      }));
      assert.deepEqual(blocked, [], `lobby hit targets at ${width}x${height}: ${JSON.stringify(blocked)}`);
    }
    await page.select('[data-difficulty]', '1');
    const before = await page.evaluate(() => ({ losses: S.losses, rating: S.rating }));
    const tap = async selector => {
      await page.waitForFunction(s => { const b = document.querySelector(s); if (!b || b.disabled) return false;
        const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }, { timeout: 6000 }, selector).catch(async e => { throw new Error(`${selector}: ${await page.$eval('#sheets', n => n.innerText)}; ${errors.join('; ')}`, { cause: e }); });
      await page.tap(selector);
    };
    const route = id => page.waitForFunction(name => Router.cur === name && !Router.busy, {}, id);
    await tap('[data-modebtn=ranked]'); await route('match');
    await page.waitForFunction(() => GameHost.matchSnapshot?.visible && GameHost.calibrationReady);
    const frame = await (await page.$('#gamelayer iframe')).contentFrame();
    assert.deepEqual(await frame.evaluate(() => [__game.sessionKind, __game.ai.levelIndex, __game.freePlay]), ['ranked', 1, false]);
    assert.equal(await page.$eval('.m-slowmo', b => b.hidden), true);
    await page.waitForFunction(() => GameHost.matchSnapshot?.phase === 'SERVE_READY' && GameHost.matchSnapshot.server === 1);
    const start = await page.evaluate(() => GameHost.matchSnapshot.score.join(':'));
    assert.equal(await page.$eval('.match-hud-cue-step', n => n.textContent), '01');
    const box = await (await frame.$('#gl')).boundingBox();
    await page.touchscreen.tap(box.x + box.width * .48, box.y + box.height * .74);
    await page.waitForFunction(() => GameHost.matchSnapshot.phase === 'SERVE_TOSS' && document.querySelector('.match-hud-cue-step')?.textContent === '02');
    // Do not manufacture a result: letting the tossed ball fall is a real missed serve.
    await page.waitForFunction(score => GameHost.matchSnapshot.score.join(':') !== score && !document.querySelector('.match-hud-cue').hidden, {}, start);
    await tap('.m-pause'); await tap('[data-a=quit]'); await tap('[data-a=no]');
    await page.waitForFunction(() => !Sheet.cur && !GameHost.matchSnapshot.paused);
    assert.equal(await page.evaluate(() => S.losses), before.losses);
    await tap('.m-pause'); await tap('[data-a=quit]'); await tap('[data-a=ok]'); await route('result');
    assert.equal(await page.$eval('.res', el => el.dataset.outcome), 'lose');
    const after = await page.evaluate(() => ({ losses: S.losses, rating: S.rating }));
    assert.equal(after.losses, before.losses + 1); assert.ok(after.rating < before.rating);
    await tap('[data-act=next]'); await route('hub'); await tap('[data-modebtn=free]'); await route('match');
    await page.waitForFunction(() => GameHost.matchSnapshot?.free && GameHost.inspector?.allowed);
    await page.setViewport({ width: 844, height: 390, hasTouch: true });
    await page.waitForFunction(() => !!Sheet.cur && GameHost.matchSnapshot.paused);
    await tap('[data-a=resume]'); await page.waitForFunction(() => !Sheet.cur && !GameHost.matchSnapshot.paused);
    await page.setViewport({ width: 390, height: 844, hasTouch: true });
    await page.waitForFunction(() => !!Sheet.cur && GameHost.matchSnapshot.paused);
    await tap('[data-a=quit]'); await route('hub');
    assert.deepEqual(await page.evaluate(() => ({ losses: S.losses, rating: S.rating })), after);
    assert.deepEqual(errors, []);
    console.log('Match desk: responsive hit targets, real ranked serve and fault, safe surrender, report and unranked exit passed.');
  } finally { await browser.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
