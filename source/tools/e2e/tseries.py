# e2e tseries — драматургия момента очка (T2, факторы B3/A5).
# Фаза A — детерминированная: прямые awardPoint поднимают счёт через все три
# градации (обычное очко → серия ×3 → матчбол → дьюс), скриншоты бейджа у
# табло, проверка музыкальных ступеней и разбора потерянного очка.
# Фаза B — живой матч с ботом: совет analyst доходит в баннер HUD.
# Запуск: python3 source/tools/e2e/tseries.py
import asyncio, os, time
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
PLAY = os.environ.get('E2E_BUNDLE') or os.path.abspath(os.path.join(HERE, '..', '..', '..', 'play', 'index.html'))
BUNDLE = os.path.join(ROOT, 'play', 'index.html')
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
        ctx = await b.new_context(viewport={'width':390,'height':844}, device_scale_factor=1, has_touch=True, is_mobile=True)
        pg = await ctx.new_page(); errs=[]
        pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append('CON '+m.text) if m.type=='error' else None)
        await pg.goto('file://' + BUNDLE + '?s=match')
        await pg.wait_for_timeout(800)
        await pg.evaluate("""() => { MODE = MODES[1]; S.tutorialDone = true; I18n.lang = 'ru'; }""")
        for i in range(80):
            if await pg.evaluate("!!document.querySelector('.mx.live')"): break
            await pg.wait_for_timeout(250)
        fr = [f for f in pg.frames if f != pg.main_frame][0]
        await fr.evaluate(open(os.path.join(HERE, 'bot2.js')).read())

        async def award(who, reason):
            # awardPoint refuses while GS.POINT/MATCH_END — ждём выхода из очка.
            for i in range(100):
                st = await fr.evaluate("window.__game.state")
                if st not in ('POINT', 'MATCH_END'): break
                await pg.wait_for_timeout(60)
            await fr.evaluate(f"window.__game.awardPoint({who}, {reason!r})")
            await pg.wait_for_timeout(120)

        async def drama():
            return await pg.evaluate("""(() => {
              const d = document.querySelector('.match-hud-drama');
              const reason = document.querySelector('.match-hud-result-reason');
              return { badge: d && !d.hidden ? d.textContent : null,
                reason: reason ? reason.textContent : null };
            })()""")

        async def shot(name):
            await pg.screenshot(path=os.path.join(HERE, 'shots', name + '.png'))

        out = {}
        # Фаза A: сценарий трёх градаций. Обычные очки игрока ×3 — серия.
        await award(1, 'АУТ'); out['plain'] = await drama(); await shot('ts_plain')
        await award(1, 'АУТ')
        await award(1, 'АУТ'); out['streak'] = await drama(); await shot('ts_streak')
        out['musicBuild'] = await fr.evaluate("window.__game.music ? window.__game.music.state : null")
        # Доводим до 9:9, затем: 10:9 матчбол → 10:10 дьюс → 10:11 матчбол
        # соперника с разбором потерянного очка.
        for i in range(6): await award(1, 'АУТ')
        for i in range(9): await award(-1, 'АУТ')
        await award(1, 'АУТ'); out['matchPoint'] = await drama(); await shot('ts_matchpoint')
        out['musicClimax'] = await fr.evaluate("window.__game.music ? window.__game.music.state : null")
        await award(-1, 'АУТ'); out['deuce'] = await drama(); await shot('ts_deuce')
        out['musicResolution'] = await fr.evaluate("window.__game.music ? window.__game.music.state : null")
        # Потерянное очко: разбор в баннере вместо короткой метки.
        await award(-1, 'АУТ'); out['advice'] = await drama(); await shot('ts_advice')

        # Фаза B: короткий живой розыгрыш для контроля ошибок страницы.
        t0 = time.time()
        while time.time()-t0 < 25:
            cur = await pg.evaluate('Router.cur')
            if cur != 'match': break
            if await pg.evaluate("document.querySelector('.mx-replay')===null && !document.querySelector('.m-final')"):
                await fr.evaluate("window.__bot2(40)")
            await pg.wait_for_timeout(50)
        out['errs'] = errs[:5]
        print(out)
        gates = (out['plain']['badge'] is None
            and out['streak']['badge'] and 'СЕРИЯ' in out['streak']['badge']
            and out['matchPoint']['badge'] and 'МАТЧБОЛ' in out['matchPoint']['badge']
            and out['deuce']['badge'] and 'ДЬЮС' in out['deuce']['badge']
            and out['advice']['reason'] and len(out['advice']['reason']) > 12
            and not errs)
        print('GATES', 'GREEN' if gates else 'RED')
        await b.close()
asyncio.run(main())
