#!/usr/bin/env node
/* Cold-start timeline of the shipped build: when the shell paints, when the
 * engine iframe is created, when the preloader completes, and when the hub is
 * interactive. It measures wall time in whatever browser runs it, so the same
 * probe can be pointed at a real phone-class device (D4 "pending-live").
 *
 *   node tt/tools/startup_probe.cjs [--file ../../play/index.html] [--mobile] [--runs 3]
 *
 * CHROME_BIN overrides the bundled Chromium. Numbers from a software-WebGL
 * sandbox (swiftshader) are NOT device numbers: they show where the time goes,
 * not what a player will feel. */
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const puppeteer = require('puppeteer-core');
const chromium = process.env.CHROME_BIN ? null : require('@sparticuz/chromium');

const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
const file = path.resolve(__dirname, opt('--file', '../../../../play/index.html'));
const runs = Math.max(1, Number(opt('--runs', 1)) || 1);
const mobile = argv.includes('--mobile');

// Records the first time each marker appears, relative to navigation start.
const INSTRUMENT = () => {
  window.__marks = {};
  const mark = (key) => { if (!(key in window.__marks)) window.__marks[key] = Math.round(performance.now()); };
  document.addEventListener('DOMContentLoaded', () => {
    mark('domContentLoaded');
    new MutationObserver(() => {
      const pl = document.getElementById('preloader');
      if (pl && pl.dataset.phase) mark('preloader:' + pl.dataset.phase);
      if (document.querySelector('#gamelayer iframe')) mark('engineFrame');
    }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-phase'] });
  });
};

async function oneRun(browser) {
  const page = await browser.newPage();
  await page.setViewport(mobile
    ? { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true }
    : { width: 1280, height: 800, deviceScaleFactor: 1 });
  await page.evaluateOnNewDocument(INSTRUMENT);
  const started = Date.now();
  await page.goto(pathToFileURL(file).href, { waitUntil: 'domcontentloaded' });
  // Router is a top-level const in the shell, so it is reached by name, not window.Router.
  await page.waitForFunction(() => typeof Router !== 'undefined' && Router.cur === 'hub' && !Router.busy,
    { timeout: 120000, polling: 100 });
  const hubWallMs = Date.now() - started;
  const marks = await page.evaluate(() => window.__marks);
  await page.close();
  return { hubWallMs, marks };
}

(async () => {
  const launch = { headless: true, args: chromium ? chromium.args : ['--no-sandbox'] };
  launch.executablePath = process.env.CHROME_BIN || await chromium.executablePath();
  const browser = await puppeteer.launch(launch);
  const results = [];
  try {
    for (let i = 0; i < runs; i++) results.push(await oneRun(browser));
  } finally { await browser.close(); }
  const hub = results.map(r => r.hubWallMs).sort((a, b) => a - b);
  console.log(JSON.stringify({ file, mobile, runs, hubInteractiveMs: hub, median: hub[Math.floor(hub.length / 2)],
    firstRunMarks: results[0].marks }, null, 2));
})().catch((error) => { console.error('startup probe failed:', error.message); process.exit(1); });
