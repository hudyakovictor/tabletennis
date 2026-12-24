"""Result screen from a real match: precise bot plays a quick match → result
verdict, rating/XP/season progress rows, quests section, reward section."""
import asyncio, time, os
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
PLAY = os.environ.get('E2E_BUNDLE') or os.path.abspath(os.path.join(HERE, '..', '..', '..', 'play', 'index.html'))
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
        pg = await (await b.new_context(viewport={'width':390,'height':844}, device_scale_factor=2, has_touch=True, is_mobile=True)).new_page()
        errs=[]; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.add_init_script("if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x', 1); localStorage.setItem('ttu-v2', JSON.stringify({ tutorialDone: true })); }")
        await pg.goto('file://' + PLAY + '?s=hub'); await pg.wait_for_timeout(800)
        await pg.evaluate("() => { MODE = MODES[0]; Router.go('match'); }")
        for i in range(80):
            if await pg.evaluate("!!document.querySelector('.screen.current[data-id=match] .mx.live')"): break
            await pg.wait_for_timeout(250)
        fr = [f for f in pg.frames if f != pg.main_frame][0]
        await fr.evaluate(open(HERE + '/bot2.js').read())
        t0 = time.time()
        while time.time() - t0 < 300 and await pg.evaluate("Router.cur") == 'match':
            if await pg.evaluate("document.querySelector('.mx-replay')===null && !document.querySelector('.m-final')"): await fr.evaluate("window.__bot2(60)")
            else: await pg.wait_for_timeout(200)
        await pg.wait_for_timeout(2500)
        cur = await pg.evaluate("Router.cur"); assert cur == 'result', cur
        outcome = await pg.evaluate("document.querySelector('.screen.current .res').dataset.outcome")
        rows = await pg.evaluate("() => { const el = document.querySelector('.screen.current .res-progress'); return el ? el.innerText.replace(/\\n+/g, ' | ') : '' }")
        sections = await pg.evaluate("() => [...document.querySelectorAll('.screen.current .res-section h2')].map(h => h.textContent)")
        applied = await pg.evaluate("({ rating: S.rating, xp: S.xp, passXp: S.passXp, wins: S.wins, losses: S.losses })")
        print('outcome', outcome); print('rows', rows); print('sections', sections); print('applied', applied)
        assert outcome in ('win', 'lose')
        assert 'Rating' in rows and 'XP' in rows and 'Season' in rows, rows
        assert applied['passXp'] > 0 or (not outcome == 'win' and applied['passXp'] >= 15), applied
        await pg.screenshot(path=HERE + f'/shots/c_result_{outcome}.png')
        print('errs', errs); assert not [e for e in errs if 'Fullscreen' not in e], errs
        await b.close()
asyncio.run(main())
