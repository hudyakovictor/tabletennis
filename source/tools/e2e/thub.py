import os
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
PLAY = os.environ.get('E2E_BUNDLE') or os.path.abspath(os.path.join(HERE, '..', '..', '..', 'play', 'index.html'))
import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
        ctx = await b.new_context(viewport={'width':390,'height':844}, device_scale_factor=2, has_touch=True, is_mobile=True)
        pg = await ctx.new_page(); errs=[]
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('file://' + PLAY + '?s=hub')
        await pg.wait_for_timeout(9000)
        await pg.screenshot(path=HERE + '/shots/hub_lobby.png')
        print(await pg.evaluate("() => { const g = GameHost.frame.contentWindow.__game; return [g.state, g.demoMode, g.score, g.rally] }"))
        await pg.wait_for_timeout(1000)
        await pg.screenshot(path=HERE + '/shots/hub_lobby2.png')
        print(await pg.evaluate("() => { const g = GameHost.frame.contentWindow.__game; return [g.state, g.demoMode, g.score, g.rally] }"))
        # прямой вход «С другом»: одна кнопка хаба открывает комнату по коду
        await pg.click('[data-entry=online]'); await pg.wait_for_timeout(1200)
        print('online room', await pg.evaluate("() => Router.cur === 'online' && !!document.querySelector('#netIn')"))
        print('errs', errs)
        await b.close()
asyncio.run(main())
