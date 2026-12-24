"""B6-аудит камеры и кадра: пять пропорций экрана — от 16:9 до 9:19.5.

Для каждой пропорции собирает скриншоты ключевых состояний (хаб, меню академии,
живой урок с прожектором коуча, матч) и ПРОВЕРЯЕТ кадр программно: ноль
горизонтальной прокрутки, все интерактивные элементы внутри вьюпорта. Скриншоты
кладутся в shots/tspect/ для визуальной сверки; ненулевой код выхода — при любой
обрезке или ошибке страницы.

  python3 tspect.py [выходная папка]
"""
import asyncio, json, os, sys
from playwright.async_api import async_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
# Прогон всегда по закоммиченному бандлу play/index.html — сборка в source/ запрещена hygiene-тестом.
PLAY = os.environ.get('E2E_BUNDLE') or os.path.abspath(os.path.join(HERE, '..', '..', '..', 'play', 'index.html'))
# 16:9, 16:10, 4:3 (планшет), 9:18, 9:19.5 (вытянутый Android/iOS).
ASPECTS = [
    ('16x9', 1280, 720), ('16x10', 1280, 800), ('4x3', 960, 720),
    ('9x18', 390, 780), ('9x19.5', 390, 844),
]

BOUNDS_JS = """() => {
  const bad = [];
  if (document.documentElement.scrollWidth > innerWidth + 1)
    bad.push('hscroll ' + document.documentElement.scrollWidth + '>' + innerWidth);
  const scrollableY = el => {
    for (let a = el.parentElement; a; a = a.parentElement) {
      const o = getComputedStyle(a).overflowY;
      if ((o === 'auto' || o === 'scroll') && a.scrollHeight > a.clientHeight + 1) return true;
    }
    return document.documentElement.scrollHeight > innerHeight + 1;
  };
  const sel = 'button, [role=button], input, select, .tc, .academy-selection, .academy-lanes, .m-sb, .mx-live-bar';
  for (const el of document.querySelectorAll(sel)) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || el.closest('[hidden]')) continue;
    // Скрытое содержимое закрытого <details>: rect есть, отрисовки нет.
    if (el.closest('details:not([open])') || !el.checkVisibility({ checkVisibilityCSS: true, checkContentVisibility: true })) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    // Горизонталь: прокрутки нет по контракту — любой вылет за борт это обрезка.
    // Вертикаль: обрезка только там, где прокрутка недоступна вообще.
    if (r.left < -2 || r.right > innerWidth + 2 ||
        (r.top < -2 || r.bottom > innerHeight + 2) && !scrollableY(el))
      bad.push(el.className.toString().slice(0, 40) + ' @' + Math.round(r.left) + ',' + Math.round(r.top) +
        ' ' + Math.round(r.right) + 'x' + Math.round(r.bottom) + ' vw' + innerWidth + 'x' + innerHeight);
  }
  return bad;
}"""

async def main():
    out = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, 'shots', 'tspect'))
    os.makedirs(out, exist_ok=True)
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        report = {}
        for tag, w, h in ASPECTS:
            errs = []; findings = {}
            ctx = await b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2 if w < 500 else 1, has_touch=w < 500, is_mobile=w < 500)
            pg = await ctx.new_page()
            pg.on('pageerror', lambda e, errs=errs: errs.append(str(e)[:160]))
            await pg.goto('file://' + PLAY + '?s=hub', timeout=120000)
            await pg.wait_for_function("typeof GameHost !== 'undefined' && GameHost.ready && !Router.busy", timeout=60000)
            await pg.wait_for_timeout(600)
            findings['hub'] = await pg.evaluate(BOUNDS_JS)
            await pg.screenshot(path=os.path.join(out, f'{tag}-hub.png'))

            await pg.evaluate("Router.go('train')")
            await pg.wait_for_selector('[data-act=open]', timeout=60000)
            await pg.wait_for_timeout(400)
            findings['train-menu'] = await pg.evaluate(BOUNDS_JS)
            await pg.screenshot(path=os.path.join(out, f'{tag}-train-menu.png'), full_page=False)

            await pg.click('[data-act=open]')
            fr = [f for f in pg.frames if f != pg.main_frame][0]
            await fr.wait_for_function("window.__game && __game.training", timeout=30000)
            # Живой урок в двух состояниях: обычный мяч и заморозка-прожектор.
            await fr.wait_for_function("__game.training.frozen === true || __game.training.phase === 'result'", timeout=45000)
            await fr.evaluate("() => { if (!__game.training.frozen && __game.training.phase === 'result') __game.training.action('retry'); }")
            await fr.wait_for_function("__game.training.frozen === true || __game.training.phase === 'result'", timeout=45000)
            await pg.wait_for_timeout(400)
            findings['train-live'] = await pg.evaluate(BOUNDS_JS)
            await pg.screenshot(path=os.path.join(out, f'{tag}-train-live.png'))
            await pg.evaluate("Router.go('hub')")

            await pg.evaluate("S.tutorialDone = true; Router.go('match')")
            for _ in range(120):
                if await pg.evaluate("!!document.querySelector('.screen.current[data-id=match] .mx.live')"): break
                await pg.wait_for_timeout(250)
            await pg.wait_for_timeout(1200)
            findings['match'] = await pg.evaluate(BOUNDS_JS)
            await pg.screenshot(path=os.path.join(out, f'{tag}-match.png'))

            clipped = {k: v for k, v in findings.items() if v}
            report[tag] = {'viewport': f'{w}x{h}', 'clipped': clipped, 'errs': errs}
            print(f"{tag:8} {w}x{h}  clipped: {json.dumps(clipped, ensure_ascii=False) or 'none'}  errs: {len(errs)}", flush=True)
            await ctx.close()
        await b.close()
    print(json.dumps(report, ensure_ascii=False))
    bad = {k: v for k, v in report.items() if v['clipped'] or v['errs']}
    assert not bad, f'aspect audit violations: {list(bad)}'

asyncio.run(main())
