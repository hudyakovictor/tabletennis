/* Actual hub, window.postMessage, WebGL frame and browser pointer devices. */
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');
const { appPage } = require('./helpers.cjs');

async function checkAcademy(file = process.env.ACADEMY_HTML || appPage()) {
  const url = pathToFileURL(path.resolve(file)).href + '?s=hub';
  const custom = process.env.CHROME_BIN || (process.platform === 'darwin' && '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  const browser = await puppeteer.launch({ executablePath: custom || await chromium.executablePath(), headless: true,
    args: custom ? ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'] : chromium.args.filter(a => a !== '--single-process') });
  try {
    for (const [width, height] of [[1024, 720], [390, 844], [320, 568]]) {
      const ctx = await browser.createBrowserContext(), page = await ctx.newPage(), touch = width < 500, errors = [];
      const client = await page.createCDPSession();
      await page.setViewport({ width, height, hasTouch: touch, isMobile: touch });
      await page.setRequestInterception(true);
      page.on('request', r => /^https?:/.test(r.url()) ? r.abort() : r.continue());
      page.on('pageerror', e => errors.push(e.message));
      /* Permissions-policy console violations (autoplay/fullscreen) are
       * Chromium denying shell calls in THIS harness document — file://,
       * headless, requests intercepted. The same calls succeed inside
       * Telegram's WebView; the denial is environment noise like the
       * ERR_* transport failures filtered below, not a game defect. */
      page.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|ERR_BLOCKED|net::|permissions policy violation/i.test(m.text())) errors.push(m.text()); });
      page.setDefaultTimeout(15000);
      const press = async selector => {
        const el = await page.waitForSelector(selector, { visible: true });
        if (touch) await el.tap(); else await el.click();
      };
      const progress = () => page.evaluate(() => S.training);
      const snap = () => page.evaluate(() => GameHost.trainSnapshot);
      const cue = value => page.waitForFunction(v => GameHost.trainSnapshot?.cue === v && GameHost.trainSnapshot?.phase === 'live' && !Router.screens.train.overlay, {}, value);
      const feedback = () => page.waitForSelector('.academy-overlay[data-panel=feedback] [data-feedback]', { visible: true });
      const failure = () => page.waitForSelector('.academy-live[data-await-retry] [data-feedback]', { visible: true });
      let frame;
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => typeof GameHost !== 'undefined' && GameHost.ready && !Router.busy);
        await press('[data-entry=practice]'); await page.waitForSelector('[data-choice=DRIVE]');
        frame = await (await page.$('#gamelayer iframe')).contentFrame();
        const ids = await frame.evaluate(() => Object.keys(STROKES).sort());
        assert.deepEqual(await page.evaluate(() => GameHost.trainingCatalog.map(s => s.id).sort()), ids);
        assert.equal(await page.$('[data-mode=accuracy],[data-act=example],[data-act=attempt],[data-pacing],[data-answer]'), null);
        const baseline = await progress(); const wallet = await page.evaluate(() => [S.coins, S.gems, S.rating, S.xp, S.tutorialDone]);
        await page.evaluate(() => { window.drillEvents = []; GameHost.on(m => {
          if (['train', 'trainingProgress', 'trainDone', 'trainActionAck'].includes(m.type)) drillEvents.push({ type: m.type, phase: m.phase, cue: m.cue, code: m.feedback?.code,
            accepted: m.accepted, requestId: m.requestId, attemptNo: m.attemptNo, stroke: m.strokeId, saved: S.training.lessons[m.strokeId]?.correct || 0,
            retryLocked: GameHost.frame.inert && !!document.querySelector('.academy-live[data-await-retry] [data-act=retry]:disabled') });
        }); });
        for (const [lang, name] of (touch ? [['en', 'Drive'], ['ru', 'Накат']] : [['ru', 'Накат'], ['en', 'Drive']])) {
          await page.evaluate(l => I18n.setLang(l), lang);
          await page.waitForFunction(n => document.querySelector('.academy-selection h2')?.textContent === n, {}, name);
          assert.equal(await page.$eval('[data-act=open]', b => { const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.height >= 44 && document.documentElement.scrollWidth <= innerWidth; }), true);
        }
        assert.equal(await page.$eval('.academy-library', el => el.open), false);
        await press('.academy-library summary'); await press('[data-choice=LOOP]'); assert.equal(await snap(), null);
        await press('.academy-library summary'); await press('[data-choice=DRIVE]'); await press('[data-act=open]'); await cue('strike');
        const ball = async () => {
          /* One sampled frame can project the ball a hair off-screen during
           * the strike cue (measured x = -0.059 in a flaky run) — a race
           * between the cue firing and the ball's flight across the camera
           * frustum. Poll the live frame instead of trusting one sample:
           * the tap below still lands at a real, on-screen ball position. */
          await frame.waitForFunction(() => { const g = window.__game, p = g.project(g.ball.p, {}); return p.ok && p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1; }, { timeout: 5000 });
          const p = await frame.evaluate(() => { const g = window.__game; return g.project(g.ball.p, {}); });
          const box = await (await frame.$('#gl')).boundingBox();
          assert.ok(p.ok && p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1, JSON.stringify(p));
          return { x: box.x + p.x * box.width, y: box.y + p.y * box.height, w: box.width, h: box.height, box };
        };
        const tap = async (x, y) => touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
        if (!touch) {
          const old = await snap();
          assert.equal(await frame.evaluate(() => { const ext = window.__game.R.gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); return !!ext; }), true);
          await page.waitForFunction(id => GameHost.ready && GameHost.trainSnapshot?.requestId > id && Router.screens.train.overlay === 'pause', {}, old.requestId);
          frame = await (await page.$('#gamelayer iframe')).contentFrame();
          await frame.waitForFunction(() => window.__game.paused);
          await page.waitForSelector('#glRecover', { hidden: true });
          assert.deepEqual(await progress(), baseline, 'restarting lost physics cannot invent a completed attempt');
          assert.equal(await page.evaluate(old => GameHost.send('trainAction', { action:'resume', requestId:old.requestId, sessionId:old.sessionId }), old), false);
          await press('[data-act=resume]'); await cue('strike');
        }
        await press('.academy-live [data-act=pause]');
        await frame.waitForFunction(() => window.__game.paused);
        await press('[data-act=resume]'); await cue('strike');
        assert.deepEqual(await progress(), baseline, 'view, selection, start and pause are not progress');
        if (!touch) await page.keyboard.down('Enter');
        const miss = await ball(); await tap(miss.box.x + 12, miss.box.y + miss.h * .75);
        await failure(); const failed = await snap(); assert.equal(failed.feedback.code, 'miss'); assert.deepEqual(await progress(), baseline);
        const strip = await page.$eval('.academy-last-ball', el => {
          const r = el.getBoundingClientRect(), b = el.querySelector('[data-act=retry]'), br = b.getBoundingClientRect(), live = el.closest('.academy-live');
          return { height: Math.round(r.height), x: br.x + br.width / 2, y: br.y + br.height / 2, reason: el.querySelector('[data-feedback]').textContent,
            clearCourt: r.top > innerHeight * .55 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth &&
              document.querySelector('.academy-overlay').hidden && document.elementFromPoint(innerWidth / 2, innerHeight / 2) === live && getComputedStyle(live).backgroundColor === 'rgba(0, 0, 0, 0)',
            accessible: b === document.activeElement && br.height >= 44 && el.querySelector('[data-act=finish]').getBoundingClientRect().height >= 44 &&
              b.ariaDescribedByElements?.includes(el.querySelector('[data-feedback]')) && !el.closest('[aria-modal=true]') && el.querySelectorAll('.b3').length === 1 };
        });
        assert.ok(strip.clearCourt && strip.accessible, JSON.stringify(strip));
        assert.match(strip.reason, touch ? /после отскока/i : /after it bounces/i);
        await tap(width / 2, height / 2);
        if (!touch) {
          await page.keyboard.down('Enter'); await page.keyboard.up('Enter'); // repeat from before the verdict
          await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => document.activeElement.dataset.act), 'finish');
          await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); await page.keyboard.up('Shift');
        }
        assert.deepEqual(await snap(), failed, 'neither the court nor a held Enter starts another ball');
        assert.equal(await page.evaluate(() => document.activeElement.dataset.act), 'retry');
        if (!touch) {
          // Fault injection: the real trainer rejects resume at a settled ball. No ACK is forged.
          await page.evaluate(() => {
            const send = GameHost.send; GameHost.send = function(type, data) {
              if (type !== 'trainAction') return send.call(this, type, data);
              this.send = send; return send.call(this, type, { ...data, action: 'resume' });
            };
          });
          await page.keyboard.press('Enter');
          await page.waitForFunction(() => document.querySelector('.academy-last-ball [role=status]').textContent === t('train.actionRejected'));
          assert.deepEqual(await snap(), failed); assert.equal(await page.evaluate(() => document.activeElement.dataset.act), 'retry');
        }
        const actionId = await page.evaluate(() => GameHost.trainActionId);
        if (touch) await tap(strip.x, strip.y); else await page.keyboard.press('Enter');
        await cue('strike'); const next = await snap();
        for (const key of ['requestId', 'sessionId', 'strokeId', 'attempts', 'correct']) assert.equal(next[key], failed[key], key);
        assert.equal(next.attemptNo, failed.attemptNo + 1);
        const recap = await page.$eval('.academy-last-ball', el => [el.hidden, el.querySelector('.cap').textContent, el.querySelector('[data-feedback]').textContent, el.querySelector('[data-act=retry]').getClientRects().length]);
        assert.deepEqual(recap, [false, touch ? 'Прошлый мяч 1 · Накат' : 'Last ball 1 · Drive', strip.reason, 0]);
        if (touch) await tap(strip.x, strip.y); // the same physical spot after the ACK is not a swing
        assert.equal(await frame.evaluate(() => window.__game.training.pressed), false);
        assert.equal(await page.evaluate(() => GameHost.trainActionId), actionId + 1);
        assert.deepEqual(await progress(), baseline);
        const p = await ball(), t0 = Date.now() / 1000;
        // A real shallow diagonal: calibrated browser timestamps make its
        // speed independent of the software WebGL renderer on the CI worker.
        const stroke = async (stage, dx, dy, dt) => {
          const x = p.x + p.w * dx, y = p.y + p.h * dy;
          if (touch) await client.send('Input.dispatchTouchEvent', { type: ['touchStart', 'touchMove', 'touchEnd'][stage],
            touchPoints: stage === 2 ? [] : [{ x, y }], timestamp: t0 + dt });
          else await client.send('Input.dispatchMouseEvent', { type: ['mousePressed', 'mouseMoved', 'mouseReleased'][stage],
            x, y, button: 'left', buttons: stage === 2 ? 0 : 1, timestamp: t0 + dt });
        };
        await stroke(0, -.032, .0074, 0); await stroke(1, .02, -.0046, .049); await stroke(2, .026, -.0060, .056);
        await feedback(); const drive = await snap(); assert.equal(drive.feedback.code, 'counted', JSON.stringify(drive));
        assert.deepEqual(drive.feedback.bounces, [-1]); assert.ok(drive.feedback.landing.z < 0);
        await page.waitForFunction(() => S.training.lessons.DRIVE?.practiced);
        await press('.academy-dialog [data-act=finish]'); await press('[data-act=serve]'); await press('[data-act=open]'); await cue('toss');
        assert.equal((await snap()).strokeId, 'SERVE_NO_SPIN');
        const toss = await ball(); await tap(toss.x, toss.y); await cue('strike');
        assert.equal((await progress()).lessons.SERVE_NO_SPIN, undefined, 'toss alone cannot count as a serve');
        if (width === 320) {
          await tap(toss.box.x + 12, toss.box.y + toss.h * .75); await failure();
          assert.equal((await snap()).feedback.code, 'miss');
          assert.match(await page.$eval('#academy-last-reason', el => el.textContent), /опускается/);
          await press('.academy-last-ball [data-act=retry]'); await cue('toss');
          assert.equal((await progress()).lessons.SERVE_NO_SPIN, undefined, 'retry does not toss or award a serve');
          const again = await ball(); await tap(again.x, again.y); await cue('strike');
        }
        const drop = await ball(); await tap(drop.x, drop.y); await feedback();
        const serve = await snap(); assert.equal(serve.feedback.code, 'counted', JSON.stringify(serve));
        assert.deepEqual(serve.feedback.bounces, [1, -1]);
        await page.waitForFunction(() => S.training.lessons.SERVE_NO_SPIN?.practiced);
        await press('.academy-dialog [data-act=finish]'); await press('.academy-dialog [data-act=exit]');
        await page.waitForFunction(() => Router.cur === 'hub' && !Router.busy && GameHost.mode?.type === 'lobby');
        const persisted = await progress(); assert.equal(persisted.lessons.DRIVE.correct, 1); assert.equal(persisted.lessons.SERVE_NO_SPIN.correct, 1);
        assert.equal(persisted.lessons.DRIVE.mastered, false);
        assert.deepEqual(await page.evaluate(() => [S.coins, S.gems, S.rating, S.xp, S.tutorialDone]), wallet);
        const events = await page.evaluate(() => drillEvents);
        const start = events.findIndex(e => e.type === 'train' && e.phase === 'live' && e.requestId === next.requestId && e.attemptNo === next.attemptNo);
        assert.ok(start >= 0 && events[start].retryLocked && events.slice(start + 1).some(e => e.requestId === next.requestId && e.type === 'trainActionAck' && e.accepted && !e.retryLocked), 'new ball stays input-locked until the real acknowledgement');
        for (const id of ['DRIVE', 'SERVE_NO_SPIN']) {
          assert.ok(events.some(e => e.stroke === id && e.cue === 'flight' && e.saved === 0), id + ' not persisted at contact');
          assert.ok(events.some(e => e.type === 'train' && e.stroke === id && e.phase === 'result' && e.code === 'counted' && e.saved === 1), id + ' saved before showing the result');
          assert.equal(events.filter(e => e.stroke === id && e.type === 'trainingProgress').length, 1);
          const done = events.findIndex(e => e.type === 'trainDone' && e.stroke === id);
          assert.ok(done >= 0 && events.slice(done + 1).some(e => e.type === 'trainActionAck' && e.accepted && e.requestId === events[done].requestId), id + ' finish acknowledged');
        }
        await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => GameHost.ready && !Router.busy);
        await press('[data-entry=practice]');
        await page.waitForSelector('[data-choice=SERVE_NO_SPIN][aria-pressed=true] .academy-stamp');
        assert.equal(await snap(), null, 'returning to the last stroke waits for the player to start it');
        await press('[data-group=rally]'); await page.waitForSelector('[data-choice=DRIVE] .academy-stamp');
        assert.deepEqual(await progress(), persisted);
        if (width === 390) {
          await press('[data-group=rally]'); await press('[data-act=open]'); await cue('strike');
          await page.evaluate(() => GameHost.send('hint', { on: false }));
          await failure(); assert.equal((await snap()).feedback.code, 'miss');
          assert.equal((await snap()).attempts, 0, 'idle camera time is not player input');
          assert.deepEqual(await progress(), persisted);
          await press('.academy-last-ball [data-act=finish]'); await press('.academy-dialog [data-act=menu]');
          assert.equal(await snap(), null); assert.deepEqual(await progress(), persisted);
          assert.equal(await page.evaluate(() => GameHost.frame.inert || document.activeElement.dataset.act !== 'open'), false);
        }
        assert.deepEqual(errors, []);
        console.log(`Academy ${width}x${height}: ${touch ? 'touch' : 'mouse/Enter'}, ${ids.length} physical strokes; ${strip.height}px inline verdict, guarded retry, DRIVE [-1], SERVE_NO_SPIN [1,-1], finish and reload passed.`);
      } catch (e) {
        /* The engine probe must not mask the real failure: after a
         * page.reload() the captured frame reference is detached (the iframe
         * was rebuilt), and evaluating on it throws 'detached Frame' — the
         * known Chromium-flake signature. Re-resolve the live frame and
         * guard the probe; report null when the page is genuinely gone. */
        const liveFrame = await (async () => { try { return await (await page.$('#gamelayer iframe'))?.contentFrame() ?? frame; } catch { return frame; } })();
        console.error({ width, errors, snapshot: await snap().catch(() => null), engine: await liveFrame?.evaluate(() => {
          const g = window.__game; return { state: g.state, paused: g.paused, t: g.training?.snapshot(), ball: g.ball.p, press: g.swipe.pressZone, metrics: g.swipe.lastReleased };
        }).catch(() => null) }); throw e;
      } finally { await ctx.close(); }
    }
  } finally { await browser.close(); }
}
module.exports = checkAcademy;
if (require.main === module) checkAcademy(process.argv[2]).catch(e => { console.error(e); process.exitCode = 1; });
