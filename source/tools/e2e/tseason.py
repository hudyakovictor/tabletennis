"""Season XP from a real match (T4): precise bot plays a quick match → result
shows the season row → S.passXp grows with the real match fact. Also peeks at
the career screen rendering (hub entry → intro)."""
import asyncio, time, os
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
PLAY = os.environ.get('E2E_BUNDLE') or os.path.abspath(os.path.join(HERE, '..', '..', '..', 'play', 'index.html'))
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
        pg = await (await b.new_context(viewport={'width':390,'height':844}, device_scale_factor=2, has_touch=True, is_mobile=True)).new_page()
        errs=[]; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.add_init_script("if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x', 1); localStorage.setItem('ttu-v2', JSON.stringify({ tutorialDone: true, passLvl: 0, passXp: 0 })); }")
        await pg.goto('file://' + PLAY + '?s=hub'); await pg.wait_for_timeout(800)
        pass0 = await pg.evaluate("S.passXp"); lvl0 = await pg.evaluate("S.passLvl")
        print('pass before', pass0, lvl0)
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
        cur = await pg.evaluate("Router.cur")
        print('after match route', cur)
        season_row = await pg.evaluate("() => { const el = document.querySelector('.screen.current .res-progress'); return el ? el.innerText.replace(/\\n+/g, ' | ') : '' }")
        print('progress rows', season_row)
        pass1 = await pg.evaluate("S.passXp"); lvl1 = await pg.evaluate("S.passLvl")
        print('pass after', pass1, lvl1)
        assert isinstance(pass1, int) and pass1 >= 0 and (lvl1, pass1) != (lvl0, pass0), 'season XP must move after a real match'
        has_season_row = 'Season' in season_row or 'Сезон' in season_row
        print('season row shown', has_season_row)
        await pg.screenshot(path=HERE + '/shots/d_season_result.png')
        await pg.evaluate("Router.go('hub')"); await pg.wait_for_timeout(600)
        await pg.evaluate("Router.go('career')"); await pg.wait_for_timeout(1200)
        career_text = await pg.evaluate("() => { const el = document.querySelector('.screen.current .tour-calendar'); return el ? el.innerText.slice(0, 200).replace(/\\n+/g, ' | ') : 'NO SCREEN' }")
        print('career screen', career_text)
        await pg.screenshot(path=HERE + '/shots/d_season_career.png')
        print('errs', errs); assert not [e for e in errs if 'Fullscreen' not in e], errs
        await b.close()
asyncio.run(main())
