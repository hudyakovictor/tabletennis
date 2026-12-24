"""D1-гейт онбординга: новый игрок выполняет ЗАЧЁТНЫЙ накат и ЗАЧЁТНУЮ подачу
за 60 секунд, следуя только визуальным подсказкам движка (прожектор замороженного
мяча, стрелка жеста, кольца контакта, круг касания). Прогон не читает ни одного
текстового описания урока — только состояния визуального коуча, что и доказывает
«нулевой текст». Печатает JSON-отчёт с покомпонентным временем; ненулевой код
выхода — при выходе за бюджет 60 с, отсутствии зачёта или ошибке страницы.

  python3 tdet.py [--video]   # --video сохранить shots/tdet-onboarding.webm
"""
import asyncio, json, time, os, sys
from playwright.async_api import async_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
# Прогон всегда по закоммиченному бандлу play/index.html — сборка в source/ запрещена hygiene-тестом.
PLAY = os.environ.get('E2E_BUNDLE') or os.path.abspath(os.path.join(HERE, '..', '..', '..', 'play', 'index.html'))
BUDGET_S = 60

async def main():
    video = '--video' in sys.argv[1:]
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        ctx = await b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=1, has_touch=True, is_mobile=True,
                                  record_video_dir=os.path.join(HERE, 'shots') if video else None,
                                  record_video_size={'width': 390, 'height': 844} if video else None)
        pg = await ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)[:200]))

        await pg.goto('file://' + PLAY + '?s=train', timeout=120000)
        # Академия открывается только когда движок готов и каталог ударов получен.
        await pg.wait_for_selector('[data-act=open]', timeout=60000)
        fr = [f for f in pg.frames if f != pg.main_frame][0]

        async def ball_point():
            q = await fr.evaluate("""() => {
              const g = window.__game, c = g.training.coachCue();
              const p = c && c.p ? c.p : g.ball.p, q = g.project(p, {}), r = document.getElementById('gl').getBoundingClientRect();
              return { ok: !!(q && q.ok), x: q.x * r.width, y: q.y * r.height, w: r.width, h: r.height };
            }""")
            assert q and q['ok'], 'coach cue projection failed'
            box = await fr.locator('#gl').bounding_box()
            return {k: q[k] for k in q} | {'px': box['x'] + q['x'], 'py': box['y'] + q['y']}

        async def wait_counted(tag, deadline):
            await pg.wait_for_function("""() => {
              const s = GameHost.trainSnapshot;
              return s && s.phase === 'result' && s.feedback;
            }""", timeout=deadline)
            snap = await pg.evaluate("GameHost.trainSnapshot.feedback.code")
            assert snap == 'counted', f'{tag}: drill settled {snap}, counted required'

        report = {'budget_s': BUDGET_S}
        t0 = time.time()

        # --- Урок 1: НАКАТ (мяч подаёт машина, подсказка — прожектор + стрелка жеста) ---
        await pg.click('[data-act=open]')
        await fr.wait_for_function("window.__game && __game.training", timeout=30000)
        t_drive0 = time.time()
        # Прожектор замороженного мяча включается без единого касания: коуч сам
        # останавливает мяч в окне контакта. Игроку остаётся провести жест.
        await fr.wait_for_function("__game.training.frozen === true", timeout=60000)
        bp = await ball_point()
        # Калиброванная диагональ через мяч: та же форма жеста, что принимает
        # игровой контакт-гейт (старт чуть ниже-левее, финиш выше-правее).
        client = await ctx.new_cdp_session(pg)
        ts = time.time()
        x0, y0 = bp['px'] + bp['w'] * -0.032, bp['py'] + bp['h'] * 0.0074
        await client.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x0, 'y': y0}], 'timestamp': ts})
        await client.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': bp['px'] + bp['w'] * 0.02, 'y': bp['py'] + bp['h'] * -0.0046}], 'timestamp': ts + 0.049})
        await client.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': [], 'timestamp': ts + 0.056})
        await wait_counted('drive', 30000)
        await pg.wait_for_function("S.training.lessons.DRIVE && S.training.lessons.DRIVE.practiced", timeout=15000)
        report['drive_s'] = round(time.time() - t_drive0, 1)
        await pg.click('.academy-dialog [data-act=finish]')
        await pg.wait_for_selector('.academy-overlay[data-panel=summary]', timeout=15000)

        # --- Урок 2: ПЛОСКАЯ ПОДАЧА (подброс касанием, удар на спуске) ---
        await pg.click('[data-act=serve]')
        await pg.click('[data-act=open]')
        await fr.wait_for_function("__game.training && __game.training.strokeId === 'SERVE_NO_SPIN'", timeout=30000)
        t_serve0 = time.time()
        # Круг «касания» на стоячем мяче: одно касание — подброс.
        await fr.wait_for_function("__game.training.cue === 'toss'", timeout=15000)
        bp = await ball_point(); await pg.touchscreen.tap(bp['px'], bp['py'])
        # Прожектор на падающем мяче: касание — зачётная подача.
        await fr.wait_for_function("__game.training.frozen === true", timeout=30000)
        bp = await ball_point(); await pg.touchscreen.tap(bp['px'], bp['py'])
        await wait_counted('serve', 30000)
        await pg.wait_for_function("S.training.lessons.SERVE_NO_SPIN && S.training.lessons.SERVE_NO_SPIN.practiced", timeout=15000)
        report['serve_s'] = round(time.time() - t_serve0, 1)

        report['total_s'] = round(time.time() - t0, 1)
        report['attempts'] = await pg.evaluate("({ drive: GameHost.trainSnapshot.attempts, correct: GameHost.trainSnapshot.correct })")
        report['zeroText'] = True   # проба потребила только coachCue/frozen/cue-состояния, ни одной строки
        report['errs'] = errs
        print(json.dumps(report, ensure_ascii=False))
        assert report['total_s'] < BUDGET_S, f"onboarding took {report['total_s']}s >= {BUDGET_S}s budget"
        assert not errs, f'page errors: {errs}'
        if video:
            await pg.video.save_as(os.path.join(HERE, 'shots', 'tdet-onboarding.webm'))
        await b.close()

asyncio.run(main())
