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
    await page.evaluate(() => document.fonts.ready);
    for (const [width, height] of [[320,480], [568,320], [844,390], [1280,800], [1920,1080], [390,844]]) {
      await page.setViewport({ width, height, hasTouch: true });
      const layout = await page.evaluate(() => {
        const root = document.querySelector('.screen.current'), frame = GameHost.frame.getBoundingClientRect(), view = root.getBoundingClientRect();
        const controls = [...root.querySelectorAll('button:not([hidden])')];
        const entries = [...root.querySelectorAll('[data-entry]')];
        return { width: view.width, height:view.height, x: view.x, entries: entries.map(b => b.dataset.entry),
          rows: entries.map(b => Math.round(b.getBoundingClientRect().top)), selectors: !!root.querySelector('form,select,input,[data-mode-step],[data-act=play]'),
          frameFits: ['top','right','bottom','left'].every(k => Math.abs(frame[k] - view[k]) < 1),
          blocked: controls.flatMap(b => { const r = b.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
            return r.height >= 44 && r.width >= 44 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && b.contains(hit) ? [] : [b.outerHTML.slice(0,100)]; }) };
      });
      assert.deepEqual(layout.entries, ['ranked','free','practice','online','tournaments','shop']); assert.equal(layout.selectors, false);
      assert.equal(layout.width, Math.min(width,420)); assert.equal(layout.x,(width-layout.width)/2); assert.equal(layout.frameFits,true);
      assert.equal(layout.height, width >= 900 ? Math.min(height,880) : height);
      const [a,b,c,d,e,f] = layout.rows; assert.ok(a===b && c===d && e===f && a<c && c<e, 'the same three rows on every device');
      assert.deepEqual(layout.blocked, [], `lobby hit targets at ${width}x${height}`);
      if (process.env.TT_MENU_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.TT_MENU_SCREENSHOTS, `tt-menu-${width}x${height}.png`) });
      if (width === 390 || width === 1280) for (const dest of ['tournaments','shop']) {
        await page.tap(`[data-entry="${dest}"]`); await page.waitForFunction(id => Router.cur === id && !Router.busy, {}, dest);
        assert.equal(await page.$eval('.screen.current', el => el.clientWidth), layout.width);
        assert.equal(await page.$eval('.screen.current .shell-title', el => el.textContent), dest === 'shop' ? 'Магазин' : 'Турниры');
        await page.tap('.screen.current [data-act=back]'); await page.waitForFunction(() => Router.cur === 'hub' && !Router.busy);
      }
    }
    const before = await page.evaluate(() => ({ losses: S.losses, rating: S.rating }));
    const tap = async selector => {
      await page.waitForFunction(s => { const b = document.querySelector(s); if (!b || b.disabled) return false;
        const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }, { timeout: 6000 }, selector).catch(async e => { throw new Error(`${selector}: ${await page.$eval('#sheets', n => n.innerText)}; ${errors.join('; ')}`, { cause: e }); });
      await page.tap(selector);
    };
    const route = id => page.waitForFunction(name => Router.cur === name && !Router.busy, {}, id);
    await tap('[data-act=settings]'); await tap('#dseg [data-v="1"]'); await page.keyboard.press('Escape');
    await page.waitForFunction(() => !Sheet.cur);
    await tap('[data-entry=ranked]'); await route('match');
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
    await tap('.m-pause');
    assert.equal(await page.$('[data-a=notifications],[data-a=diagnostics],[data-act=dev],[data-act=diag-mark]'), null);
    if (process.env.TT_MENU_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.TT_MENU_SCREENSHOTS, 'tt-menu-pause.png') });
    await tap('[data-a=quit]'); await tap('[data-a=no]');
    await page.waitForFunction(() => !Sheet.cur && !GameHost.matchSnapshot.paused);
    assert.equal(await page.evaluate(() => S.losses), before.losses);
    await tap('.m-pause'); await tap('[data-a=quit]'); await tap('[data-a=ok]'); await route('result');
    assert.equal(await page.$eval('.res', el => el.dataset.outcome), 'lose');
    const after = await page.evaluate(() => ({ losses: S.losses, rating: S.rating }));
    assert.equal(after.losses, before.losses + 1); assert.ok(after.rating < before.rating);
    await tap('[data-act=next]'); await route('hub'); await tap('[data-entry=free]'); await route('match');
    await page.waitForFunction(() => GameHost.matchSnapshot?.free && GameHost.inspector?.allowed);
    await page.setViewport({ width: 1280, height: 800, hasTouch: true });
    await page.waitForFunction(() => !!Sheet.cur && GameHost.matchSnapshot.paused);
    assert.equal(await page.$eval('#gamelayer iframe', f => f.clientWidth), 1280, 'the 420px cap does not restrict play');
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
