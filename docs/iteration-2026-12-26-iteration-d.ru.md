# Итерация D — аудит: бюджет полётов подачи и снаряжение ИИ по уровням (26.12.2026)

## №35 — бюджет полётов подачи (РЕШЁНО)

**Проблема.** Объявленный budget полётов в `STROKE_CONFIG.serve.solver.flightBudget`
= 70 не كان жёстко выполняться на основном пути решателя. Газ на основных
подходах проверялся только на несколько выходов из циклов, поэтому патологический
жест (6-тап тап) прогонял всю лестницу, recovery-sweep, safe-ladder и финальную
fine-descent сквозь — замеры 163–184 полёта (~220–310 мс) вместо заявленных 70.

**Архитектурное решение — разделение двух капов.**
- `flightBudget: 70` — **капс рефинирования**: fallback-face и ladder-проходы
  работают только пока в solve осталось `flightBudget` полётов. Значение 70
  сохраняется: solver-контракт (`ai-serve-contract.test.js`) явно asserts
  `flightBudget <= 70` («the shared full-solver budget was not inflated»).
- `flightCap: 200` — **общий жёсткий капс на весь solve**, выполняемый в `score()`
  solveServeStroke: каждое отклонённое вызов возвращает `Infinity` и не выигрывает,
  поэтому worst case ограничен и известен. Калибровка по измеренному нормальному
  пути: качественная подача игрока требует 145–184 полёта, 200 не обезглавливает
  поиск, но обрезает патологический хвост.
- `aiFlightCap: 240` — отдельный капс для бот-подач: их три aim-depth прохода плюс
  safe-ladder legitimately требуют до ~220 полётов на backspin-подачах.

**Gate.** В `score()`: `if (flights >= FLIGHT_CAP - FLIGHT_RESERVE) { legal=false; why='budget'; return Infinity; }`
с `FLIGHT_RESERVE = 2` — резерв на финальную перепроверку выбранного кадра.

**Измерения.**
- Подача игрока (SERVE_SIDE/TOP/NO_SPIN): 145–184 полёта, err 0.01–0.03, все legal.
- Патологический тап: обрыв на ~111–117 полётах (в пределах капа), worst case bounded.
- Grid 5×4 × 5 типов подач — все legal и прецизионно.
- Bot seed matrix (112 фикстур): valid 112/112 как с плейн-equip, так и с реальным
  Equipment по уровням.

**Ошибки, отвергнутые.**
- Подъём `flightBudget` до 170/185/360 — **нельзя**: ломает contract-assert
  `<= 70` и меняет gates рефинирования (поиск сбивается). Исправлено разделением капов.
- Удаление диагоналей из `dirs` — ломает точность правых подач. Диагонали восстановлены.
- 3-масштабная stage-2 сетка — ломает NO_SPIN. Оставлена 4-масштабная.

## Снаряжение ИИ по уровням (РЕШЁНО)

**Проблема.** Боты играли на anonymous-ракетке без разделения по уровням.

**Решение.** `AI_EQUIPMENT` в `55_ai.js` — реальный blade/rubber по уровням:
- L0 EASY: b_base / r_base / r_base (стартер)
- L1 MEDIUM: b_off / r_tops / r_base (all-round + topspin)
- L2 HARD: b_carb / r_hyb / r_tops (быстрая атака)
- L3 WTF: b_hero / r_hero / r_hyb (флагман)

Физика (e, mu, et, damp) попадает в тот же `impactRacket`, что и у игрока —
характер, не мощность. `70_game.js::buildAiEquipment(levelIndex)` создаёт
`new Equipment(blade, fh, bh)`; инициализация и `setDifficulty` пересоздают
`aiEquip` после `ai.setLevel`. `_strokeContext` отдаёт его в контекст удара.

**Проверки.**
- Уровни физически различаются (разные e/mu для fh/bh).
- Serve-контракт с реальным Equipment: 112/112 valid.
- Регрессионный тест `tests/ai-equipment.test.js` (3 теста).

## Teachability-окна классификатора (ЗАВЕРШЕНЫ, подтверждены)

- `serveFastSpeedThreshold 0.92 -> 0.72` (SERVE_FAST — реальный flick, не мировой рекорд).
- `smashHeightMin 0.14 -> 0.20` (SMASH — завершающий удар по мячу выше сетки).
- CHOP-ветка: третье условие `sp01 > chopPaceMin && dist > chopDistMinDeep && depth > chopDeepMin`.
- Регрессионный тест `tests/teachability-windows.test.js` (3 теста) с корректной
  геометрией жестов через `SwipeTracker`.

## Статус

- Тесты: 187/187 зелёные (core, spin-calibration, build, ai-*, player-placement,
  stroke-config, training-*, teachability, ai-equipment).
- `play/index.html` пересобран (`python3 source/build.py`).
- Остаточные итерации: deep flat/NO_SPIN/short corner (№31/32), история матчей (№79),
  пресет камеры (№78), масштаб текста (№95), стоки/экономика, читаемость, live-gate.
