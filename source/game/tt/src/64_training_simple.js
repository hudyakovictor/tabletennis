/* The academy describes playable strokes, not a second curriculum or classifier. */
'use strict';

const TRAIN_STROKES = Object.freeze([
  { id: 'DRIVE', ru: 'Накат', en: 'Drive',
    tip: ['Проведи через мяч вправо и чуть вверх. Держи почти горизонтальное направление и средний темп.', 'Move through the ball to the right and slightly up. Keep the stroke nearly level and use a steady pace.'],
    feed: { speed: 5.5, top: 35, depth: .65 } },
  { id: 'SERVE_NO_SPIN', ru: 'Плоская подача', en: 'No-spin serve',
    tip: ['Коснись мяча для подброса. На спуске коротко нажми на него ещё раз, без свайпа.', 'Tap the ball to toss it. When it falls, tap it again without dragging.'] },
  { id: 'BLOCK', ru: 'Блок', en: 'Block',
    tip: ['После отскока коротко нажми на мяч и отпусти без замаха.', 'After the bounce, tap the ball and release without swinging.'],
    feed: { speed: 10, top: 420, depth: .75, y: 1.2 } },
  { id: 'LOOP', ru: 'Топспин', en: 'Loop',
    tip: ['Начни под мячом и быстро проведи вверх длинным движением.', 'Start below the ball and brush upward with a long, quick stroke.'],
    feed: { speed: 5.5, top: 35, depth: .65 } },
  { id: 'PUSH', ru: 'Подрезка', en: 'Push',
    tip: ['Проведи коротко вниз через мяч, без сильного рывка.', 'Brush down through the ball with a short, controlled stroke.'],
    feed: { speed: 4.4, top: -35, depth: .55 } },
  { id: 'FLICK', ru: 'Флик', en: 'Flick',
    tip: ['По низкому мячу над столом сделай короткий быстрый свайп вверх.', 'Flick upward quickly through the low ball over the table. Keep the stroke short.'],
    feed: { speed: 4.1, top: 35, depth: .45, from: -.7, meet: .87 } },
  { id: 'COUNTER', ru: 'Контрнакат', en: 'Counter',
    tip: ['Встреть быстрый топспин длинным, резким движением вверх.', 'Meet the incoming topspin with a long, quick upward stroke.'],
    feed: { speed: 10, top: 400, depth: .75, y: 1.25 } },
  { id: 'SMASH', ru: 'Смеш', en: 'Smash',
    tip: ['По высокому мячу проведи быстро вправо и чуть вверх, не по вертикали.', 'Drive quickly to the right and slightly up through the high ball, not straight upward.'],
    feed: { speed: 5, top: 35, depth: .78, y: 1.40, meet: 1.30 } },
  { id: 'DROP', ru: 'Укороченный', en: 'Drop shot',
    tip: ['Коротко и мягко проведи вниз по низкому мячу над столом — почти без замаха, но не тапом.', 'Brush softly downward through the low ball over the table — almost no swing, but not a tap.'],
    feed: { speed: 3.8, top: -35, depth: .28, from: -.80, meet: .75 } },
  { id: 'HOOK', ru: 'Хук', en: 'Hook',
    tip: ['Нарисуй дугу через мяч с поворотом против часовой стрелки.', 'Sweep through the ball in a counterclockwise curve.'],
    feed: { speed: 5, top: 35, side: -60, depth: .55 } },
  { id: 'FADE', ru: 'Фейд', en: 'Fade',
    tip: ['Нарисуй дугу через мяч с поворотом по часовой стрелке.', 'Sweep through the ball in a clockwise curve.'],
    feed: { speed: 5, top: 35, side: 60, depth: .55 } },
  { id: 'SIDE', ru: 'Боковой удар', en: 'Sidespin',
    tip: ['Проведи прямо поперёк мяча, без подъёма и без дуги.', 'Brush straight across the ball without lifting or curving the stroke.'],
    feed: { speed: 5, top: 35, depth: .60 } },
  { id: 'CHOP', ru: 'Срез', en: 'Chop',
    tip: ['Начни над мячом и сделай длинное быстрое движение вниз.', 'Start above the ball and cut downward with a long, fast stroke.'],
    feed: { speed: 5, top: -60, depth: .65 } },
  { id: 'LOB', ru: 'Свеча', en: 'Lob',
    tip: ['Спокойно веди через мяч снизу вверх длинным движением.', 'Lift through the ball with a long, slow upward stroke.'],
    feed: { speed: 5.5, top: 35, depth: .65 } },
  { id: 'BANANA', ru: 'Банан', en: 'Banana flick',
    tip: ['Сыграй слева над столом: коротко обведи низкий мяч дугой.', 'On your backhand side, brush around the low ball in a tight curve.'],
    feed: { speed: 4.1, top: 35, depth: .45, from: -.7, x: -.32, meet: .88 } },
  { id: 'CHOP_BLOCK', ru: 'Срез-блок', en: 'Chop block',
    tip: ['Укороти замах: коротко проведи вниз по быстрому мячу над столом.', 'Use a short downward stroke against the fast topspin over the table.'],
    feed: { speed: 10, top: 660, depth: .75, y: 1.15, meet: 1.08 } },
  { id: 'SERVE_TOP', ru: 'Подача с верхним вращением', en: 'Topspin serve',
    tip: ['Нажми для подброса. На спуске проведи через мяч снизу вверх.', 'Tap to toss. As the ball falls, brush upward through it.'] },
  { id: 'SERVE_BACK', ru: 'Подача с нижним вращением', en: 'Backspin serve',
    tip: ['Нажми для подброса. По падающему мячу проведи сверху вниз.', 'Tap to toss. Brush downward through the falling ball.'] },
  { id: 'SERVE_SIDE', ru: 'Боковая подача', en: 'Sidespin serve',
    tip: ['Нажми для подброса. На спуске проведи поперёк мяча.', 'Tap to toss. Brush sideways through the falling ball.'] },
  { id: 'SERVE_FAST', ru: 'Быстрая подача', en: 'Fast serve',
    tip: ['Нажми для подброса. На спуске сделай длинный быстрый свайп вправо и чуть вверх.', 'Tap to toss. As the ball falls, swipe fast and long to the right and slightly upward.'] },
]);

function findStroke(id) { return Object.hasOwn(STROKES, id) && TRAIN_STROKES.find(s => s.id === id) || null; }

function trainingCatalog() {
  const en = ET.lang() === 'en';
  return TRAIN_STROKES.filter(s => Object.hasOwn(STROKES, s.id)).map(s => ({
    id: s.id, type: s.feed ? 'rally' : 'serve', title: en ? s.en : s.ru, desc: s.tip[en ? 1 : 0],
  }));
}
