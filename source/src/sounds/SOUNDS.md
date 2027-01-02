# Звуки игры — происхождение и лицензии

Все записи ниже — настоящие аудиозаписи из свободных библиотек (CC0),
обрезанные и нормализованные по пику при подготовке. Синтезированных
осцилляторов, сгенерированного шума и процедурных fallback-тонов в игре
больше нет: если образец недоступен, событие просто молчит.

| Файл | События | Оригинал | Лицензия |
|---|---|---|---|
| `racket-hit-1.mp3` | `hitRacket`, `hitRacketTopspin`, `winner`, `out` | «Ping pong ball hit by a paddle» — michorvath, Freesound #269718 | CC0 |
| `racket-hit-2.mp3` | `hitRacket`, `hitRacketBackspin` | та же запись, понижена на 8% (медленнее/глуше) | CC0 |
| `table-bounce.mp3` | `hitTable`, `hitNet`, `hitEdge`, `hitFloor` | «ping pong ball.WAV» — cj_ascoli, Freesound #444372 (яркий отскок на 1.10 с; более ранний глухой сегмент не подходил как звук стола) | CC0 |
| `swing-whoosh.mp3` | `whoosh` (и боковой мазок при кручёном ударе) | «Low Whoosh Bamboo 3» — Sadiquecat, Freesound #706678 (бамбуковая палка перед микрофонами, Zoom H5 + Rode NT5 XY) | CC0 |
| `applause.mp3` | `applause`, `rallyCheer` | «Applause in a large hall or church» — eXpl0it3r, OpenGameArt | CC0 1.0 |

Зеркала, откуда взяты файлы (provenance chain):

- michorvath #269718 — `Entropic-Soft/ElectroPong` (`assets/269718__michorvath__ping-pong-ball-hit.wav`),
  также `GiorgosAthanasopoulos/01_Pong` (MIT).
- cj_ascoli #444372 — `justinlindh/human-in-the-loop`, `public/audio/sfx/pingpong.ogg` с записью
  в `public/audio/LICENSES.md` («CC0 1.0», ссылка на Freesound).
- Sadiquecat #706678 — `CoghillClanCoding/Shoot-My-Challengers` (MIT), файл
  `706678__sadiquecat__whoosh-bamboo-3.mp3`. Другие записи Sadiquecat в том же
  стиле документированы как CC0 в `Barty-Bart/motion-graphics` (`LICENSES.md`)
  и в снепшоте `LautiGR116/EchoProtocol` (#802453).
- eXpl0it3r applause — `lospolosadwords-dev/birodalmak`, `sfx/applause_1.mp3`;
  источник, SHA-256 оригинала и лицензия CC0 1.0 зафиксированы в их
  `assets/audio/manifest.json` и `assets/audio/licenses/clap.txt`.

Обработка при подготовке: трим тишины/хвостов, peak-нормализация
(ball1 −1 dB, ball2/ball3 −1.5 dB, swing/applause −3 dB), моно MP3
44.1 кГц. Те же сведения продублированы в ID3-комментарии каждого файла.

Адаптивная «музыка» осцилляторными текстурами и синтезированный шум зала
удалены: `MusicSystem` продолжает считать состояние/интенсивность для
визуала и эмоций, но звука не издаёт — подходящего CC0-записанного лупа
для музыкальной подложки в доступных библиотеках не нашлось, а тишина
честнее, чем синтезатор.
