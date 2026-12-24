# e2e tserve — подача в обучении (тап → подброс → удар на спуске).
# Против текущей академии: выбрать группу «Подача», запустить практику,
# подбросить мяч касанием и зачесть подачу ударом на падении (круг-подсказка).
# Ненулевой код выхода — если подача не зачтена или есть ошибки страницы.
import asyncio, json
from playwright.async_api import async_playwright
import os
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
PLAY = os.environ.get('E2E_BUNDLE') or os.path.abspath(os.path.join(HERE, '..', '..', '..', 'play', 'index.html'))
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
        ctx = await b.new_context(viewport={'width':390,'height':844}, device_scale_factor=1, has_touch=True, is_mobile=True)
        pg = await ctx.new_page(); errs=[]
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('' + 'file://' + PLAY + '?s=train')
        await pg.wait_for_selector('[data-act=open]', timeout=60000)
        await pg.click('[data-group=serve]'); await pg.click('[data-act=open]')
        fr = [f for f in pg.frames if f != pg.main_frame][0]
        await fr.wait_for_function("window.__game && window.__game.training && window.__game.training.strokeId === 'SERVE_NO_SPIN'", timeout=60000)
        async def ball_point():
            q = await fr.evaluate("""() => {
              const g = window.__game, c = g.training.coachCue();
              const p = c && c.p ? c.p : g.ball.p, q = g.project(p, {}), r = document.getElementById('gl').getBoundingClientRect();
              return { ok: !!(q && q.ok), x: q.x * r.width, y: q.y * r.height };
            }""")
            assert q and q['ok'], 'coach cue projection failed'
            box = await fr.locator('#gl').bounding_box()
            return {'px': box['x'] + q['x'], 'py': box['y'] + q['y']}
        # Подброс: одно касание стоячего мяча (круг «касания»).
        await fr.wait_for_function("window.__game.training.cue === 'toss'", timeout=30000)
        bp = await ball_point(); await pg.touchscreen.tap(bp['px'], bp['py'])
        # Прожектор на падающем мяче: касание — зачётная подача.
        await fr.wait_for_function("window.__game.training.frozen === true", timeout=30000)
        bp = await ball_point(); await pg.touchscreen.tap(bp['px'], bp['py'])
        await pg.wait_for_function("() => { const s = GameHost.trainSnapshot; return s && s.phase === 'result' && s.feedback; }", timeout=30000)
        snap = await pg.evaluate("() => GameHost.trainSnapshot.feedback.code")
        print('serve feedback:', snap)
        print('errs', errs); await b.close()
        assert snap == 'counted', f'serve settled {snap}, counted required'
        assert not errs, f'page errors: {errs}'
asyncio.run(main())
