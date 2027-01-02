/* =====================================================================
 *  OPPONENT AI  —  paddle-only stroke animation
 *
 *  Design brief, in plain words: the old bot was unreadable. It decided
 *  its stroke with a fresh coin flip at the moment of contact, swung with
 *  no wind-up, and hit at full power from the first ball of the rally.
 *  Nothing about it could be anticipated, so losing felt arbitrary.
 *
 *  This version is built around three ideas:
 *
 *  1. READABILITY. Every shot is committed ~0.3 s before contact and the
 *     bat physically pulls back into a visible backswing whose direction
 *     and face angle match the stroke. A player who watches the bat can
 *     tell a loop from a push before the ball is struck. Weaker levels
 *     telegraph longer; the Legend barely telegraphs at all.
 *
 *  2. RALLY SHAPE. Pace is not constant. A rally opens soft and escalates
 *     as the exchange goes on, exactly like a real one — the opponent
 *     feels out the ball, builds, then tries to finish. One parameter,
 *     `pace`, drives racket speed, stroke choice and placement risk.
 *
 *  3. HONEST MISTAKES. The bot has no "random whiff" die roll any more.
 *     It misreads spin (and then tilts the face the wrong way), it
 *     overhits under pressure, it goes for too much when it smells a
 *     winner. The error comes out of the same physics the player uses.
 *
 *  Paddle-only animation with smoother movement,
 *  follow-through, improved variety
 * ===================================================================== */
'use strict';

/* ---------------------------------------------------------------------
 *  LEVELS
 *
 *  standOff — насколько бот отходит от линии стола (метры за T_HALF_LEN).
 *  В профессиональном настольном теннисе игрок бьёт не у самой тумбы:
 *  после подставки он отходит на полный замах, и контакт происходит в 0,4–0,7 м
 *  за линией. Поэтому стойка растёт с уровнем, а вместе с ней vmag-окно
 *  (сила ракетки) и deepness (мяч кладётся ближе к дальней линии).
 *  powerK — во сколько раз бот догружает прилетевший мяч своим свингом.
 *  Без него скорость ответа почти равна скорости прилёта и разницы между
 *  уровнями по км/ч почти нет; с ним СЛОЖНЫЙ и WTF бьют сильнее,
 *  а не просто быстрее возят мяч туда-сюда. У ЛЁГКОГО ровно 1,0: спарринг
 *  для новичков и training-режим должны оставаться на прежней скорости.
 * ------------------------------------------------------------------- */
const AI_LEVELS = [
  {
    id: 0, name: 'EASY', tag: 'EASY', ru: 'ЛЁГКИЙ', elo: 900, style: 'PUSHER',
    react: 0.42, move: 1.7, posErr: 0.30, skill: 0.32, spinRead: 0.18,
    aggro: 0.08, variety: 0.30,
    standOff: 0.00,
    powerK: 1.00,
    /* vmagMax 3.8 -> 5.2 (v6): a pusher ball solved at 3.8 m/s does not
     * survive its own bounce to the player's deep hitting plane; the level
     * stays slow because plan.speed still drives the request, the ceiling
     * only stops being the reason balls die short. */
    vmagMin: 2.6, vmagMax: 5.2, paceOpen: 0.16, paceRamp: 0.02, paceMax: 0.32,
    windup: 0.38, errBase: 0.37, errPress: 0.16, deepness: 0.48, placeSkill: 0.12,
    counterRate: 0.01, smashRate: 0.01, dropRate: 0.02,
  },
  {
    id: 1, name: 'MEDIUM', tag: 'MEDIUM', ru: 'СРЕДНИЙ', elo: 1400, style: 'ALLROUND',
    react: 0.28, move: 2.55, posErr: 0.16, skill: 0.58, spinRead: 0.45,
    aggro: 0.25, variety: 0.60,
    standOff: 0.12,
    powerK: 1.06,
    vmagMin: 3.4, vmagMax: 7.4, loopVmagMax: 10.5, paceOpen: 0.26, paceRamp: 0.05, paceMax: 0.70,
    windup: 0.30, errBase: 0.19, errPress: 0.09, deepness: 0.74, placeSkill: 0.36,
    counterRate: 0.08, smashRate: 0.20, dropRate: 0.05,
  },
  {
    id: 2, name: 'HARD', tag: 'HARD', ru: 'СЛОЖНЫЙ', elo: 1900, style: 'ATTACK',
    react: 0.17, move: 3.8, posErr: 0.06, skill: 0.79, spinRead: 0.72,
    aggro: 0.54, variety: 0.78,
    standOff: 0.34,
    powerK: 1.26,
    vmagMin: 5.6, vmagMax: 13.6, paceOpen: 0.42, paceRamp: 0.085, paceMax: 0.98,
    windup: 0.235, errBase: 0.075, errPress: 0.055, deepness: 0.92, placeSkill: 0.64,
    counterRate: 0.26, smashRate: 0.58, dropRate: 0.08,
  },
  {
    id: 3, name: 'WTF', tag: 'WTF', ru: 'WTF', elo: 2700, style: 'ATTACK',
    react: 0.09, move: 5.8, posErr: 0.023, skill: 0.95, spinRead: 0.965,
    aggro: 0.82, variety: 0.90,
    standOff: 0.42,
    powerK: 1.40,
    vmagMin: 7.2, vmagMax: 17.6, paceOpen: 0.50, paceRamp: 0.105, paceMax: 1.0,
    windup: 0.165, errBase: 0.017, errPress: 0.019, errPressAbs: true, deepness: 0.97, placeSkill: 0.94,
    counterRate: 0.66, smashRate: 0.92, dropRate: 0.135,
  },
];

/* Снаряжение бота по уровням (84_racket.js). Ракета бота — не скриптовый
 * бонус к силе: каждый level использует свой реальный набор blade/rubber,
 * и его физика (e, mu, et, damp) идёт в тот же impactRacket, что и у
 * игрока. Бюджет статов одинаков у всех деталей, поэтому это характер,
 * а не мощность: ЛЁГКИЙ играет на всеroundной Starter с мягкой губкой,
 * SREDNEY — на all-round с топспиновой, СЛОЖНЫЙ — на быстрой атаке,
 * WTF — на флагманском сборке. Вид ракетки (акцент/рим) тоже масштабируется. */
const AI_EQUIPMENT = [
  { blade: 'b_base', fh: 'r_base', bh: 'r_base' },   // EASY: стартовая
  { blade: 'b_off', fh: 'r_tops', bh: 'r_base' },    // MEDIUM: all-round + topspin
  { blade: 'b_carb', fh: 'r_hyb', bh: 'r_tops' },    // HARD: быстрая атака
  { blade: 'b_hero', fh: 'r_hero', bh: 'r_hyb' },    // WTF: флагман
];

/* Удары, которые считаются АТАКОЙ для серии агрессии. Бот не может лупить
 * ими подряд бесконечно: со третьего атакующего мяча к шансу ошибки
 * добавляется 1.5 %, и так до +4 %. Подставка/подрезка/свеча серию рвут. */
const AI_ATTACK_STROKES = new Set(['SMASH', 'COUNTER', 'LOOP', 'DRIVE', 'FLICK', 'BANANA']);

/* ---------------------------------------------------------------------
 *  TACTICS
 * ------------------------------------------------------------------- */
const AI_TACTICS = {
  FEEL:   { id: 'FEEL',   pace: 0.72, risk: 0.30, depth: 0.55, wide: 0.35 },
  BUILD:  { id: 'BUILD',  pace: 0.92, risk: 0.50, depth: 0.80, wide: 0.55 },
  PRESS:  { id: 'PRESS',  pace: 1.12, risk: 0.78, depth: 0.88, wide: 0.80 },
  SAFE:   { id: 'SAFE',   pace: 0.55, risk: 0.16, depth: 0.60, wide: 0.25 },
};

/* Serve pace and placement limits apply to the racket BEFORE the verified
 * launch. Spin is never changed after impact to disguise a different flight.
 * Порог 9,6 не случайно: при 9,8 подача с подрезкой на СЛОЖНОМ теряет
 * идентичность вращения (ракетка слишком быстрая, чтобы мяч успел закрутиться
 * назад) — контракт ai-serve-contract это ловит. Сила уровня живёт в розыгрыше. */
const AI_SERVE_CAPS = [
  { vmag: 5.8, orbit: PH.T_HALF_WID * 0.44 },  // EASY (4.4 -> 5.8 in v6: at 4.4-5.2 a backspin serve cannot reach the return plane alive; still < MEDIUM 6.0)
  { vmag: 6.0, orbit: PH.T_HALF_WID * 0.55 },  // MEDIUM
  { vmag: 9.6, orbit: PH.T_HALF_WID * 0.70 },  // HARD
  { vmag: 11.0, orbit: PH.T_HALF_WID * 0.80 }, // WTF
];

/* Минимальный запас от сетки для первого отскока подачи, метры.
 * Отскок вплотную к ленте не оставляет второй дуге места: мяч цепляет сетку
 * и падает обратно за своей половиной — «ОШИБКА ПОДАЧИ». */
const AI_SERVE_NET_ROOM = 0.16;
const AI_SERVE_APEX = 0.85;
const AI_SERVE_SOLVES = 2;
const AI_SERVE_FRAME_TRIES = 8;

/* =====================================================================
 *  ARRIVAL CONTRACT (v6 deep-strike zone — docs/DEEP-STRIKE-ZONE-v6.ru.md)
 *
 *  A planned rally ball to the player must arrive ALIVE at his deep
 *  hitting plane: after its single bounce on his half it crosses
 *  `plane` (2.02 m from the centre line = 0.65 m behind the end line,
 *  just in front of the 2.08 stance) at a hittable height, still moving
 *  toward him, BEFORE any second table bounce. The old target depths
 *  (landings 0.55-0.85 m from the net, backspin pushes/chops at low
 *  swing speed) died on the player's half — the ball bounced twice on
 *  the table or fell below table level behind it while the player
 *  stood at his stance. `_arrivalFlight` verifies a candidate with the
 *  same predict() the game plays, and `_ensureLegal` refuses to ship a
 *  planned ball that fails it when any legal candidate passes.
 *  Serves use the return plane: bottom of the player's corridor.
 * ===================================================================== */
const AI_ARRIVAL = Object.freeze({
  plane: 2.02,          // rally arrival plane, m from centre line (player side)
  minY: 0.09, maxY: 0.95, lobMaxY: 1.15,
  minVz: 2.0,           // m/s still travelling toward the player at the plane
  servePlane: 1.45,     // serve-return plane: just behind the end line, inside
                         // capture depth of a paddle standing at the corridor
                         // floor (1.50). A backspin serve cannot honestly do
                         // better: measured post-bounce carry dies ~1.6-1.8.
  serveMinY: 0.03, serveMaxY: 0.95, serveMinVz: 1.2,
});

const AI_BACKSWING = {
  LOOP:    { back: 0.30, lift: -0.16, side: 0.10, face: -0.30, name: 'накат' },
  COUNTER: { back: 0.18, lift: -0.06, side: 0.06, face: -0.18, name: 'контр' },
  DRIVE:   { back: 0.22, lift: -0.04, side: 0.08, face: -0.14, name: 'накат' },
  SMASH:   { back: 0.34, lift: 0.22, side: 0.08, face: -0.22, name: 'смеш' },
  FLICK:   { back: 0.10, lift: 0.04, side: 0.06, face: -0.10, name: 'флик' },
  SIDE:    { back: 0.12, lift: 0.00, side: 0.18, face: -0.06, name: 'side' },
  BANANA:  { back: 0.08, lift: -0.04, side: 0.16, face: -0.12, name: 'banana' },
  PUSH:    { back: 0.06, lift: 0.08, side: 0.04, face: 0.18, name: 'подст' },
  CHOP:    { back: 0.20, lift: 0.14, side: 0.08, face: 0.24, name: 'чоп' },
  CHOP_BLOCK: { back: 0.04, lift: 0.06, side: 0.02, face: 0.16, name: 'chop block' },
  BLOCK:   { back: 0.04, lift: 0.00, side: 0.02, face: 0.00, name: 'блок' },
  LOB:     { back: 0.26, lift: 0.18, side: 0.06, face: -0.12, name: 'свеча' },
  HOOK:    { back: 0.18, lift: -0.04, side: 0.28, face: -0.14, name: 'хук' },
  FADE:    { back: 0.18, lift: -0.04, side: -0.28, face: -0.14, name: 'feyd' },
  DROP:    { back: 0.08, lift: 0.06, side: 0.04, face: 0.12, name: 'drop' },
};

function shotHitsNet(ball, racket) {
  const launch = resolveRacketLaunch(ball, racket);
  if (!launch) return false;
  const chk = {};
  predict(launch.p, launch.v, launch.w, { dt: PH.SIM_DT, maxT: 1.2, stopOnFirstBounce: true, out: chk });
  return !!chk.hitNet;
}

function makeRacket(side, archId, o) {
  const A = ARCH[archId] || ARCH.DRIVE;
  const st = STROKES[archId] || STROKES.DRIVE;
  return {
    stroke: st, arch: A, side,
    elev: o.elev !== undefined ? o.elev : A.elev,
    contact: o.contact !== undefined ? o.contact : A.contact,
    azSwing: o.azSwing || 0, azFace: o.azFace || 0,
    vmag: (o.vmag !== undefined ? o.vmag : 11) * (Number.isFinite(o.effortBudget?.effortScale) ? clamp(o.effortBudget.effortScale, 0, 1) : 1),
    requestedVmag: o.vmag !== undefined ? o.vmag : 11,
    effortBudget: o.effortBudget,
    aim: o.aim, quality: o.quality !== undefined ? o.quality : 0.85,
    isServe: !!o.isServe,
    netClear: o.netClear !== undefined ? o.netClear
      : (archId === 'LOB' ? 0.50 : archId === 'DROP' ? 0.035 : archId === 'SMASH' ? 0.04
        : (archId === 'PUSH' || archId === 'CHOP') ? 0.115 : 0.055),
    rubber: A.soft ? { e: PH.E_RACKET * A.soft, mu: PH.MU_RACKET, et: PH.ET_RACKET * (0.5 + 0.5 * A.soft) } : null,
    vR: V3.new(), normal: V3.new(0, 0, side > 0 ? -1 : 1),
    power: 0.6, spinIntent: 0.5, swipe: null,
  };
}

class OpponentAI {
  constructor(levelIndex = 2) {
    this.side = -1;
    this.hand = 'right';
    this.grip = 'shakehand';
    this.forehand = true;
    this.roll = 0.28;
    this.faceNormal = V3.new(0, -Math.sin(15 * DEG), Math.cos(15 * DEG));
    this.lastStrokeId = null;
    this.setLevel(levelIndex);

    // State
    this.phase = 'IDLE';
    this.plan = null;
    this.commit = null;
    this.readT = 0;
    this.seenBallId = -1;
    this.exchange = 0;
    this.tactic = AI_TACTICS.FEEL;
    this.mood = 0;
    this.pressure = 0;
    this.handicap = 1;
    /* Серия агрессии (атакующих ударов подряд) и тренд игрока между
     * матчами — оба читаются в ошибке/тактике, оба живут вне розыгрыша. */
    this.aggrStreak = 0;
    this.trendRaw = 0;
    this.stats = OpponentAI._blankStats();

    // Home position — глубина стойки берётся из уровня (см. setLevel)
    this.home = V3.new(0, PH.TABLE_Y + 0.20, -this.homeDepth);
    this.target = V3.clone(this.home);
    this.pos = V3.clone(this.home);
    this.lastPos = V3.clone(this.home);
    this.vel = V3.new();

    // Swing state
    this.anim = { windup: 0, swing: 0, lean: 0 };
    this.swingAt = 0;
    this.backswingStart = 0;
    this.backswingPose = null;
    this.strokeHistory = [];

    // For smoother movement
    this._moveSmooth = V3.clone(this.home);
    this._poseSmooth = { windup: 0, swing: 0 };

    // Prediction cache
    this._pred = {};
    this._q = {};
    this._servePath = [];
    /* Чтение траектории и решение разведены: _percept — прогноз, по которому
     * бот двигается, _reactUntil — дедлайн реакции уровня. */
    this._percept = null;
    this._reactUntil = -Infinity;
    this._lastShort = false;
    /* Tests inject a deterministic stream here; the game never does. */
    this.rng = null;
  }

  /* Тесты могут подать свой поток через this.rng; иначе ИИ играет из
   * сидируемого потока матча (setSimSeed в startMatchFlow) — тактика и
   * ошибки бота воспроизводимы вместе с физикой и подачей. */
  _rand() { return this.rng ? this.rng() : simRand(); }

  /* Симметричное и нормальное распределения из ТОГО ЖЕ потока, что _rand —
   * сидируемого потока матча: без него матч нельзя было бы повторить,
   * а юнит-тест — проверить. */
  _sym(a) { return (this._rand() * 2 - 1) * a; }
  _gauss() {
    const u = Math.max(this._rand(), 1e-6);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * this._rand());
  }

  /** Счётчики, которые сбрасываются на матч (и на точку — в game.stats они тоже есть) */
  static _blankStats() {
    return {
      shots: 0, errors: 0, winners: 0, sumSpeed: 0, maxSpeed: 0,
      net: 0, long: 0,                    // фасовка ошибок: 50/50 в сетку / длинные
      sumOut: 0, maxOut: 0, outN: 0,      // скорость ОТВЕТА (не входящего мяча)
      sumRatio: 0, ratioN: 0,             // сила ответа / сила прилёта
      pressureErr: 0, errPos: null, aggrErr: 0,
      byStroke: {},
    };
  }

  /** Set level and update parameters */
  setLevel(idx) {
    /* Приводим индекс к числу: из UI уровень приходит и строкой ('2'), а
     * строка ломала сравнение levelIndex === AI_LEVELS.length - 1 в тренде. */
    const n = Math.round(Number(idx));
    this.levelIndex = clamp(Number.isFinite(n) ? n : 0, 0, AI_LEVELS.length - 1);
    this.L = AI_LEVELS[this.levelIndex];
    this.maxSpeed = this.L.move;
    this.pace = this.L.paceOpen;
    /* Стойка и плоскость контакта меряются одной величиной: с уровнем бот
     * отходит за линию стола, как игрок с полным замахом. reset() поставит
     * pos на home, а внутри розыгрыша бот уедет глубже через plan.z. */
    this.homeDepth = PH.T_HALF_LEN + 0.25 + this.L.standOff;
    if (this.home) this.home.z = -this.homeDepth;
  }

  /** Адаптация между матчами: -1 (игрок проигрывает) … +1 (игрок выигрывает).
   *  Внутри розыгрыша её нет и быть не может — это «резиновая сложность».
   *  Сила правки: ±4 % к агрессии и точности, у WTF — не больше ±2 %,
   *  чтобы уровень оставался приколом, а не подкрученным ботом. */
  setTrend(v) { this.trendRaw = clamp(Number(v) || 0, -1, 1); }

  _trendAmp() {
    const cap = this.levelIndex === AI_LEVELS.length - 1 ? 0.02 : 0.04;
    return clamp(this.trendRaw, -1, 1) * cap;
  }

  /** Сводка матча по боту: уровень, ошибки (сетка/длинный), скорость
   *  ответа и его отношение к прилёту, баланс ударов, давление в момент
   *  ошибки. Уходит в аналитику оболочки вместе с matchEnd (см. 92_embed). */
  telemetry() {
    const s = this.stats, n = Math.max(1, s.outN);
    const by = {};
    for (const k of Object.keys(s.byStroke)) by[k] = s.byStroke[k];
    return {
      level: this.levelIndex, name: this.L.name, style: this.L.style,
      shots: s.shots, errors: s.errors, net: s.net, long: s.long,
      avgOut: +(s.sumOut / n).toFixed(2), maxOut: +s.maxOut.toFixed(2),
      ratio: +(s.sumRatio / Math.max(1, s.ratioN)).toFixed(2),
      pressureErr: +(s.pressureErr / Math.max(1, s.errors)).toFixed(2),
      aggrErr: s.aggrErr, errPos: s.errPos || null,
      byStroke: by, trend: +this.trendRaw.toFixed(2),
    };
  }

  /** Full reset between matches */
  reset() {
    this.phase = 'IDLE'; this.plan = null; this.commit = null;
    this.readT = 0; this.seenBallId = -1; this._seenNetTouched = false; this._tacticRally = 0;
    this.maxSpeed = this.L.move;
    this.exchange = 0; this.pace = this.L.paceOpen;
    this.tactic = AI_TACTICS.FEEL;
    this.mood = 0; this.pressure = 0; this.handicap = 1;
    this.aggrStreak = 0;
    this._percept = null; this._reactUntil = -Infinity; this._lastShort = false;
    this.stats = OpponentAI._blankStats();
    V3.copy(this.target, this.home);
    V3.copy(this.pos, this.home);
    V3.set(this.faceNormal, 0, -Math.sin(15 * DEG), -this.side * Math.cos(15 * DEG));
    this.roll = (this.hand === 'left' ? -1 : 1) * (this.grip === 'penhold' ? Math.PI - 0.052 : 0.28);
    this.forehand = true;
    this.lastStrokeId = null;
    V3.copy(this.lastPos, this.home);
    V3.zero(this.vel);
    V3.copy(this._moveSmooth, this.home);
    this.anim = { windup: 0, swing: 0, lean: 0 };
    this.strokeHistory = [];
    this.backswingPose = null;
  }

  /** Called by the game whenever a point finishes */
  onPointEnd(who) {
    this.exchange = 0;
    this.pace = this.L.paceOpen;
    this.plan = null; this.commit = null;
    this.phase = 'IDLE';
    this.mood = clamp(this.mood + (who > 0 ? -0.22 : 0.18), -1, 1);
    this.tactic = this.rollTactic();
    this.backswingPose = null;
    this.aggrStreak = 0;
  }

  /** Scoreboard awareness */
  setPressure(myScore, theirScore, target) {
    const near = Math.max(myScore, theirScore) / Math.max(4, target - 1);
    const tight = 1 - clamp(Math.abs(myScore - theirScore) / 4, 0, 1);
    this.pressure = clamp(near * 0.6 + tight * 0.4, 0, 1) * clamp(near, 0, 1);
  }

  /** Dynamic difficulty. The window matches MatchDirector's escalating one:
   *  deep rescues must survive the clamp, or the director is a dead letter. */
  setHandicap(h) { this.handicap = clamp(h, 0.68, 1.08); }

  _strokeContext(game, effortBudget) {
    const b = game.ball;
    this.forehand = paddleForehand(b.p.x * this.side, this.hand, this.forehand);
    return {
      side: this.side, ball: b.p, ballSpin: b.w, ballVelocity: b.v,
      ballSpeed: V3.len(b.v), incomingTop: this.side * b.w.x,
      hand: this.hand, grip: this.grip, forehand: this.forehand,
      equip: (game.aiEquip || game.equip) && typeof (game.aiEquip || game.equip).forSide === 'function'
        ? (game.aiEquip || game.equip).forSide(this.forehand ? 1 : -1) : undefined,
      powerScale: 1, spinBias: 'norm',
      effortBudget,
    };
  }

  /* A loop is a pace problem before it is a technique problem: from a
   * post-bounce contact the graze throws energy into spin, and a deep aim
   * needs real bat speed under it. Measured (2026-12-26 iteration C): with
   * MEDIUM's flat vmagMax 7.4 the solver validates 3/20 committed loops
   * (assist makes no difference); at 10.5 it validates 11/20, at HARD's
   * 13.6 it is 15/20. The planner was picking LOOP on ~30% of MEDIUM balls
   * and swing silently rescued almost all of them to PUSH. Looping
   * archetypes therefore carry their own relief ceiling on levels >= 1;
   * EASY (level 0) stays a pusher/blocker by design. This is a swing-speed
   * ceiling only — placement noise, reaction and movement still separate
   * MEDIUM from HARD. */
  _vmagCapFor(archId) {
    const cap = this.L.vmagMax;
    const relief = Number.isFinite(this.L.loopVmagMax) ? this.L.loopVmagMax : cap;
    return (archId === 'LOOP' || archId === 'COUNTER') ? Math.max(cap, relief) : cap;
  }

  _scaleRacket(racket, cap) {
    if (!racket || !racket.vR) return racket;
    racket = enforceRacketEffort(racket);
    const cut = this.handicap < 1 ? 1 - (1 - this.handicap) * 0.45 : 1;
    // Both the seed and every solver candidate see the level/director cap.
    // Cutting an already solved frame silently changed its landing depth.
    racket = { ...racket, vmagCap: Math.min(racket.vmagCap ?? Infinity, cap * cut) };
    const swing = V3.new(), normal = V3.new();
    strokeFrame(racket, 0, 0, cut, swing, normal);
    return resolvedRacketFrame(racket, normal, swing);
  }

  /* Pitch the racket face down/up around the world X axis without touching
   * its azimuth — the execution-error injection lives in this one degree of
   * freedom (and in racket speed). */
  static _pitchFace(n, deg) {
    const s = Math.sin(deg * DEG), c = Math.cos(deg * DEG);
    return V3.new(n.x, n.y * c - n.z * s, n.y * s + n.z * c);
  }

  /**
   * Execution error — the reason even a prepared swing sometimes goes into
   * the net or sails long. `errBase`/`errPress` are the level's honest knobs
   * and this is THE reader of them for rallies only. Technical serves do
   * not donate points or consume this random stream. In a rally,
   * scoreboard pressure adds errPress on top, and a director handicap below
   * 1 widens everything. The bot does not "decide" the outcome it wants —
   * it perturbs the solved racket: face closed + slower arm (into the net)
   * or face open + faster arm (sails long), escalating until the SIMULATION
   * of exactly what the game will apply really faults. A perturbation that
   * still lands in is not an error, so after five escalations the solved
   * racket is returned untouched.
   */
  applyExecutionError(game, racket, isServe) {
    // Искусственные ошибки бота убраны — бот играет честно, без intentional misses.
    return racket;
  }

  /* Lenient legality check against the very simulation the game will run:
   * would this racket, applied to the live ball, play a legal ball?
   * Unlike the error-injection checker this does NOT veto net cords — a
   * cord that drops over the net is a lucky-but-legal ball. Passing
   * `racket.valid === false` is an automatic refuse: refineRacket already
   * told us the face envelope had no answer. */
  _flightLegal(b, racket, isServe) {
    if (!racket || racket.valid === false) return false;
    if (isServe) return this._serveVerdict(b, racket).reason === 'ok';
    return !!this._rallyFlight(b, racket);
  }

  _rallyFlight(b, racket) {
    if (!racket || racket.valid === false) return null;
    const launch = resolveRacketLaunch(b, racket);
    if (!launch || !strokeIdentityMatches(racket, launch)) return null;
    const o = predict(launch.p, launch.v, launch.w,
      { dt: 1 / 300, maxT: 2.6, stopOnFirstBounce: true, earlyOutEndLine: true, out: this._q });
    if (o.diverged || !o.landed || o.landed.z * racket.side > 0 ||
      Math.abs(o.landed.z) > PH.T_HALF_LEN + 0.005 || Math.abs(o.landed.x) > PH.T_HALF_WID + 0.005) return null;
    return o;
  }

  /* Does this candidate arrive at the player's hitting plane alive?
   * One predict at 300 Hz from the exact launch the game will apply:
   * rally balls must cross AI_ARRIVAL.plane after their player-side bounce
   * and before a second table bounce; serves must cross the return plane
   * before their third bounce overall (second on the receiver's side).
   * `deficit` prices the failure for _ensureLegal's rescue competition. */
  _arrivalFlight(ball, racket, isServe) {
    const fail = (deficit, extra = {}) => ({ ok: false, deficit, ...extra });
    if (!racket || racket.valid === false) return fail(3);
    const launch = resolveRacketLaunch(ball, racket);
    if (!launch || !strokeIdentityMatches(racket, launch)) return fail(3);
    const side = racket.side;
    const dir = -side;
    const planeZ = dir * (isServe ? AI_ARRIVAL.servePlane : AI_ARRIVAL.plane);
    const o = this._arrQ || (this._arrQ = {});
    predict(launch.p, launch.v, launch.w, {
      dt: 1 / 300, maxT: 2.6, stopAfterBounces: isServe ? 3 : 2,
      stopZ: planeZ, stopDir: dir, out: o,
    });
    if (o.diverged || o.hitNet || !o.reach) return fail(2.5);
    const dead = isServe ? o.b3 : o.b2;
    const deadBefore = !!(dead && dead.t < o.reachT - 1e-9);
    const h = o.reach.y - PH.TABLE_Y;
    const minY = isServe ? AI_ARRIVAL.serveMinY : AI_ARRIVAL.minY;
    const maxY = isServe ? AI_ARRIVAL.serveMaxY
      : (racket.stroke.id === 'LOB' ? AI_ARRIVAL.lobMaxY : AI_ARRIVAL.maxY);
    const vzToward = o.reach.vz * dir;
    const minVz = isServe ? AI_ARRIVAL.serveMinVz : AI_ARRIVAL.minVz;
    let deficit = 0;
    if (deadBefore) deficit += 1.5;
    if (h < minY) deficit += (minY - h) * 4;
    if (h > maxY) deficit += (h - maxY) * 2;
    if (vzToward < minVz) deficit += (minVz - vzToward) * 0.4;
    if (Math.abs(o.reach.x) > 1.30) deficit += 1;
    return { ok: deficit <= 0, deficit, h, vzToward, deadBefore, reachT: o.reachT };
  }

  _serveVerdict(ball, racket) {
    const diagnostic = { reason: 'solver', dt: PH.SIM_DT,
      firstBounce: null, secondBounce: null, postBounceApex: null };
    if (!racket) return diagnostic;
    // A budget-limited solve is only a proposal; this exact flight is the verdict.
    const launch = resolveRacketLaunch(ball, racket);
    if (!launch) { diagnostic.reason = 'separating'; return diagnostic; }
    diagnostic.launch = launch;
    if (!strokeIdentityMatches(racket, launch)) { diagnostic.reason = 'stroke_identity'; return diagnostic; }
    const cap = AI_SERVE_CAPS[this.levelIndex];
    if (racket.vmag > cap.vmag + 1e-6 || V3.len(launch.v) > STROKE_CONFIG.serve.ballMax + 1e-6) {
      diagnostic.reason = 'speed_cap'; return diagnostic;
    }
    const maxT = STROKE_CONFIG.serve.solver.maxT;
    const path = this._servePath;
    const o = predict(launch.p, launch.v, launch.w, { dt: PH.SIM_DT, maxT,
      stopAfterBounces: 2, path, maxPath: 3 * (Math.ceil(maxT / PH.SIM_DT) + 1), out: {} });
    diagnostic.firstBounce = o.landed;
    diagnostic.secondBounce = o.b2;
    if (o.landed) {
      let apex = PH.TABLE_Y + PH.R;
      // predict stores one point per production step BEFORE resolving contact.
      const firstAfterBounce = Math.round(o.landed.t / PH.SIM_DT) * 3 + 1;
      for (let i = firstAfterBounce; i < path.length; i += 3) apex = Math.max(apex, path[i]);
      diagnostic.postBounceApex = apex - PH.TABLE_Y;
    }
    const side = racket.side;
    if (o.diverged) diagnostic.reason = 'diverged';
    else if (o.hitNet) diagnostic.reason = 'net';
    else if (!o.landed) diagnostic.reason = 'first_bounce_missing';
    else if (o.landed.z * side <= AI_SERVE_NET_ROOM) diagnostic.reason = 'first_bounce_net_room';
    else if (Math.abs(o.landed.z) > PH.T_HALF_LEN + 0.005 || Math.abs(o.landed.x) > PH.T_HALF_WID + 0.005)
      diagnostic.reason = 'first_bounce_out';
    else if (!o.b2) diagnostic.reason = 'second_bounce_missing';
    else if (o.b2.z * side >= 0) diagnostic.reason = 'second_bounce_side';
    else if (Math.abs(o.b2.z) > PH.T_HALF_LEN + 0.005 || Math.abs(o.b2.x) > PH.T_HALF_WID + 0.005)
      diagnostic.reason = 'second_bounce_out';
    else if (diagnostic.postBounceApex > AI_SERVE_APEX) diagnostic.reason = 'post_bounce_apex';
    else if ((cap.vmag <= 6 || racket.stroke.id === 'SERVE_SIDE') &&
      Math.abs(o.b2.x) > PH.T_HALF_WID * (cap.vmag <= 6 ? 0.60 : 0.66)) diagnostic.reason = 'width_cap';
    else if (!((diagnostic.arrival = this._arrivalFlight(ball, racket, true)).ok))
      diagnostic.reason = 'arrival';   // v6: dies before the return plane (AI_ARRIVAL.servePlane)
    else diagnostic.reason = 'ok';
    return diagnostic;
  }

  // Only rallies may switch to a defensive family; serves preserve their intent.
  _ensureLegal(game, racket, plan) {
    const ball = game.ball;
    racket = enforceRacketEffort(racket);
    const L = this.L;
    const aim = { x: clamp(plan.aim?.x ?? 0, -PH.T_HALF_WID + .05, PH.T_HALF_WID - .05),
      z: -this.side * clamp(Math.abs(plan.aim?.z ?? .85), .18, PH.T_HALF_LEN - .05) };
    const requested = Math.max(.5, (racket.requestedVmag ?? racket.vmag) * (racket.effortBudget?.effortScale ?? 1));
    const measure = candidate => {
      const flight = this._rallyFlight(ball, candidate);
      if (!flight) return null;
      /* v6 arrival contract: a legal landing is not enough — the solved
       * ball must still be alive at the player's deep hitting plane.
       * Non-arriving candidates carry a heavy cost so the rescue ladder
       * (same-family refine, then BLOCK/PUSH/LOOP) wins whenever ANY
       * legal candidate arrives; a stretched bot may still ship the best
       * non-arriving legal ball rather than whiff outright. */
      const arrival = this._arrivalFlight(ball, candidate, false);
      const arrivalOk = !!(arrival && arrival.ok);
      const error = Math.hypot(flight.landed.x - aim.x, flight.landed.z - aim.z);
      const short = plan.archId !== 'DROP' ? Math.max(0, Math.min(.85, Math.abs(aim.z)) - Math.abs(flight.landed.z)) : 0;
      const paceLoss = Math.max(0, 1 - candidate.vmag / requested);
      /* Arc sanity among LEGAL candidates: a push/chop/block solved at low
       * swing speed used to lob to 80+ cm (measured on the swing path) —
       * legal, but it is a lob, not the stroke the plan asked for, and it
       * hands the player a free smash. predict already tracks the apex for
       * free; penalise only the excess over a defensive arc, never a LOB. */
      const arc = (plan.archId === 'LOB' || candidate.stroke.id === 'LOB') ? 0
        : Math.max(0, (flight.apex - PH.TABLE_Y) - .50) * .6;
      return { racket: candidate, error, apex: flight.apex - PH.TABLE_Y, arrivalOk,
        cost: error + short + paceLoss * .12 + (candidate.stroke.id !== racket.stroke.id ? .12 : 0) + arc
          + (arrivalOk ? 0 : 2.0 + (arrival ? arrival.deficit : 1)) };
    };
    let best = measure(racket);
    /* Acceptance needs both a good landing AND a sane arc: a same-family
     * candidate can land on the aim by lobbing to 1.1 m (measured PUSH/DROP
     * at level 2), which is legal but is not the planned stroke — the
     * player gets a free smash off it. Bad-arc candidates fall through to
     * the same-family refine and the rescue competition, where measure()'s
     * arc penalty prices them against sane-arc alternatives. LOB is exempt
     * by definition (its arc IS the stroke). */
    const arcOk = m => plan.archId === 'LOB' || m.racket.stroke.id === 'LOB' || m.apex <= .65;
    if (best && arcOk(best) && best.arrivalOk && best.error <= .12 + (1 - L.placeSkill) * .10) return racket;
    const ctx = this._strokeContext(game, racket.effortBudget);
    // Keep the intended family first. Defensive rescues compete by actual
    // landing error and retained work instead of winning by loop order.
    const same = refineRacket(ball.p, ball.v, ball.w,
      { ...racket, aim, aiControlled: true }, Math.max(L.skill, .9), racket.quality);
    let measured = measure(same);
    if (measured && (!best || measured.cost < best.cost)) best = measured;
    if (best && arcOk(best) && best.arrivalOk && best.error <= .12 + (1 - L.placeSkill) * .10) return best.racket;
    for (const id of ['BLOCK', 'PUSH', 'LOOP'].filter(id => id !== racket.stroke.id)) {
      const cand = racketForStroke(id, ctx, {
        ...this._swingOptions(plan), aim, quality: racket.quality,
      });
      cand.effortRequest = racket.effortRequest;
      /* Per-archetype clearance, like the seed path — the old flat 0.12 m
       * forced every rescue (DROP 0.035, BLOCK/LOOP 0.055 by config) up to
       * push-level arcs, one more reason rescues came back as moon balls.
       * refineRacket's guard still lifts any candidate that would clip the
       * tape, so legality does not depend on this value. */
      cand.netClear = STROKE_CONFIG.racket.netClear[cand.stroke.id] ?? STROKE_CONFIG.racket.netClear.default;
      const seed = this._scaleRacket({ ...cand, aiControlled: true }, this._vmagCapFor(id));
      const solved = refineRacket(ball.p, ball.v, ball.w, seed, Math.max(L.skill, .9), seed.quality);
      measured = measure(solved);
      if (measured && (!best || measured.cost < best.cost)) best = measured;
    }
    if (best) return best.racket;
    racket.valid = false;
    racket.invalidReason = 'unreturnable';
    return racket;
  }

  rollTactic() {
    const L = this.L;
    const r = this._rand();
    const aggro = clamp(L.aggro + this.mood * 0.12 - this.pressure * 0.10 + this._trendAmp(), 0, 1);
    if (L.style === 'PUSHER') return r < 0.72 ? AI_TACTICS.SAFE : AI_TACTICS.FEEL;
    if (r < 0.26 - aggro * 0.16) return AI_TACTICS.SAFE;
    if (r < 0.62 - aggro * 0.22) return AI_TACTICS.FEEL;
    if (r < 0.90 - aggro * 0.22) return AI_TACTICS.BUILD;
    return AI_TACTICS.PRESS;
  }

  /* ==================================================================
   *  PERCEPTION
   * ================================================================== */

  /** Where will the ball be when it is comfortable to hit it, and when? */
  computePlan(game, read = null) {
    const ball = game.ball;
    const ownBounces = Array.isArray(game.rallyBounces) ? game.rallyBounces.filter(s => s === this.side).length : 0;
    this._lastShort = false;
    if (ownBounces > 1) return null;
    const bounced = ownBounces === 1;
    const serveOwnBounce = game.isServeBall && game.serveBounces === 0;
    const dt = PH.SIM_DT;
    const o = this._pred;
    predict(V3.clone(ball.p), V3.clone(ball.v), V3.clone(ball.w), {
      dt, maxT: 2.4, stopAfterBounces: bounced ? 1 : serveOwnBounce ? 3 : 2, out: o,
    });

    // After the real own-court bounce, predict.landed is the DEAD second bounce.
    // A deep-plane crossing alone does not make an unbounced out ball playable.
    const landing = bounced ? { x: ball.p.x, z: ball.p.z, t: 0 }
      : serveOwnBounce && o.landed && o.landed.z > 0 ? o.b2 : o.landed;
    if (o.diverged || !landing || landing.z >= 0 || (!bounced &&
      (Math.abs(landing.x) > PH.T_HALF_WID + PH.R || Math.abs(landing.z) > PH.T_HALF_LEN + PH.R))) return null;
    const latestT = o.endT - 2 * dt;
    if (latestT <= landing.t + dt) return null;

    const inSpeed = V3.len(ball.v);
    const topIn = this.side * ball.w.x;
    /* Плоскость встречи = линия стола + отход уровня + запас на замах под
     * скорость прилёта. На СЛОЖНОМ это ~0,5 м за линией: бот реально играет
     * с дистанции, как профи, а не прижавшись к тумбе. Пол -2,20 не косметика:
     * глубже клинок надолго зависал за столом, и долгий-мяч на медленном
     * снижении засчитывался сторожем как пролёт сквозь ракетку. */
    let zHit = -PH.T_HALF_LEN - this.L.standOff
      - clamp(0.10 + inSpeed * 0.030 + Math.max(0, topIn) * 0.0007, 0.08, 0.62);
    if (landing.z > -0.62) zHit = Math.max(zHit, landing.z - 0.52);
    zHit = clamp(zHit, -2.75, -PH.R);   // v6: symmetric with the player's deep reach (was -2.20)

    const q = this._q;
    predict(V3.clone(ball.p), V3.clone(ball.v), V3.clone(ball.w),
      { dt, maxT: latestT, stopZ: zHit, stopDir: -1, stopAtPlane: true, out: q });
    if (!q.reach || q.endT - landing.t < (bounced ? dt : 0.055) || q.end.y < PH.TABLE_Y + PH.R) {
      // A short/stationary/reversing ball may never reach the comfortable plane.
      // Meet its real post-bounce flight instead, before the next bounce/net/floor.
      const interceptT = Math.min(latestT,
        landing.t + clamp(0.055 + (0.16 - inSpeed * 0.008), 0.055, 0.19));
      predict(V3.clone(ball.p), V3.clone(ball.v), V3.clone(ball.w),
        { dt, maxT: interceptT, out: q });
    }
    if (q.diverged || q.hitNet || q.endT >= o.endT || q.endT <= landing.t ||
      q.end.z >= -PH.R || q.end.z < -2.95 || q.end.y < PH.TABLE_Y + PH.R) return null;
    const simNow = Number.isFinite(game.strokeTime) ? game.strokeTime : game.time;
    this._lastShort = read ? read.short : landing.z > -0.55;
    return {
      x: q.end.x,
      y: clamp(q.end.y, PH.TABLE_Y + 0.04, PH.TABLE_Y + 0.80),
      z: q.end.z,
      t: simNow + q.endT,
      speed: V3.len(q.endV),
      bounceT: landing.t,
      short: this._lastShort,
      wide: read ? read.wide : Math.abs(landing.x) > PH.T_HALF_WID * 0.58,
      willLandIn: true,
      errUnitX: read ? read.errUnitX : this._gauss(),
      errUnitY: read ? read.errUnitY : this._gauss(),
    };
  }

  /** Anticipation noise — coherent per-shot read error that sharpens as ball approaches */
  noisyTarget(plan, game) {
    const L = this.L;
    const simNow = Number.isFinite(game.strokeTime) ? game.strokeTime : game.time;
    const lead = clamp(plan.t - simNow, 0, 1.2);
    const blur = L.posErr * (0.35 + lead * 1.15) / this.handicap;
    const ex = Number.isFinite(plan.errUnitX) ? plan.errUnitX : 0;
    const ey = Number.isFinite(plan.errUnitY) ? plan.errUnitY : 0;
    const target = {
      x: clamp(plan.x + ex * blur, -1.12, 1.12),
      y: clamp(plan.y + ey * blur * 0.42, PH.TABLE_Y - 0.05, PH.TABLE_Y + 0.96),
      z: clamp(plan.z - 0.055, -2.95, -PH.R),
    };
    const pose = game.aiPaddle;
    keepPaddleAboveTable(target, pose ? pose.normal : this.faceNormal, pose ? pose.roll : this.roll,
      PH.TABLE_Y, PH.T_HALF_WID, PH.T_HALF_LEN);
    return target;
  }

  /* ==================================================================
   *  DECISION
   * ================================================================== */

  _effortPreference(game) {
    if (typeof game.getEffortBudget !== 'function') return 1;
    const cap = STROKE_CONFIG.racket.vmax;
    const budget = game.getEffortBudget(this.side,
      { strokeId: 'SMASH', requestedVmag: cap, freshVmagCap: cap, effort: 1 });
    return Number.isFinite(budget?.effortScale) ? clamp(budget.effortScale, .15, 1) : 1;
  }

  /** Pick the stroke */
  pickStroke(game, plan) {
    const L = this.L, T = this.tactic, ball = game.ball;
    const hNet = plan.y - PH.NET_TOP;
    const hTable = plan.y - PH.TABLE_Y;
    const topspin = this.side * ball.w.x;
    const backspin = topspin < -45;
    const heavyTop = topspin > 75;
    const inSpeed = plan.speed;
    const deepMe = plan.z < -PH.T_HALF_LEN - 0.52;
    const overTable = Math.abs(plan.z) < PH.T_HALF_LEN - 0.02 && Math.abs(plan.x || 0) < PH.T_HALF_WID - 0.03;
    const backhand = !paddleForehand((plan.x || 0) * this.side, this.hand, this.forehand);
    const aggro = clamp((L.aggro * 0.7 + T.risk * 0.5) * (0.85 + this.pace * 0.3)
      + this.mood * 0.08 - this.pressure * 0.07 + this._trendAmp() * 0.8, 0, 1.1);
    const r = this._rand();
    const effort = this._effortPreference(game), attack = effort * effort;

    if (this.levelIndex >= 2 && plan.short && overTable && backhand && hTable >= 0.04 && hTable <= 0.28 &&
      inSpeed < 12 && r < (0.12 + (this.levelIndex - 2) * 0.10) * effort) return 'BANANA';
    if (heavyTop && inSpeed > 8 && overTable && hTable >= 0.04 && hTable < 0.26 &&
      r < 0.10 * L.spinRead) return 'CHOP_BLOCK';

    if (hNet > 0.17 && inSpeed < 13.5) {
      if (r < L.smashRate * (0.55 + aggro * 0.6) * attack) return 'SMASH';
      return 'DRIVE';
    }
    if (deepMe) {
      if (hTable > 0.26 && r < (0.42 + aggro * 0.34) * effort) return 'LOOP';
      if (r < 0.30) return 'LOB';
      return r < 0.62 ? 'DRIVE' : 'CHOP';
    }
    if (inSpeed > 17.5) {
      const block = 0.78 - aggro * 0.42 + (1 - effort) * 0.15;
      if (r < block) return 'BLOCK';
      return r < block + L.counterRate * effort ? 'COUNTER' : 'DRIVE';
    }
    if (backspin) {
      if (hTable < 0.10 && plan.short) return r < (0.30 + aggro * 0.35) * effort ? 'FLICK' : 'PUSH';
      if (r < (0.30 + aggro * 0.55) * effort) return 'LOOP';
      return 'PUSH';
    }
    if (plan.short && hTable < 0.16) {
      /* v6: no DROP from the bot. A drop shot lands 0.18-0.32 m from the net
       * and dies on the player's half before his deep stance — it is the
       * exact "bounces twice on my side" ball. The flick/push that follow
       * are aimed deep by pickTarget and arrival-checked in _ensureLegal. */
      return r < (0.26 + aggro * 0.42) * effort ? 'FLICK' : 'PUSH';
    }
    if (heavyTop && r < (L.counterRate + aggro * 0.2) * effort) return 'COUNTER';

    if (L.style === 'PUSHER' && r < 0.55 - aggro * 0.3) return 'PUSH';
    if (r < 0.07 * L.variety * T.wide * effort) {
      const lateral = this._rand();
      return lateral < 1 / 3 ? 'SIDE' : lateral < 2 / 3 ? 'HOOK' : 'FADE';
    }
    if (r < 0.07 * L.variety * T.wide + 0.08 * (1 - aggro)) return 'PUSH';

    if (r < (0.34 + aggro * 0.46) * effort) return 'LOOP';
    return 'DRIVE';
  }

  /** Where to put it */
  pickTarget(game, plan, archId) {
    const L = this.L, T = this.tactic;
    const px = game.player.pos.x;
    const playerSide = sign(px || this._sym(1));
    const skill = clamp(L.placeSkill * this.handicap + this._trendAmp(), 0, 1);

    const roll = this._rand();
    let wantX;
    if (roll < 0.16 + (1 - skill) * 0.25) {
      wantX = px * 0.85;
    } else if (roll < 0.30) {
      wantX = px * 1.25;
    } else if (roll < 0.55 - skill * 0.3) {
      wantX = -playerSide * 0.70;
    } else if (roll < 0.75 - skill * 0.25) {
      wantX = playerSide * 0.85;
    } else {
      wantX = this._sym(0.80);
    }

    /* v6 depth bands (metres from the net, on the player's half): every
     * rally ball now LANDS deep so it survives its bounce to the player's
     * hitting plane (AI_ARRIVAL). The old bands started at 0.55 m — a push
     * landing there at low speed bounces twice on the player's half before
     * he can reach it from behind the table. Push/chop land deepest because
     * backspin braking after the bounce eats the most carry. */
    const band = archId === 'DROP' ? [.18, .32]
      : archId === 'PUSH' || archId === 'CHOP' ? [1.08, 1.30]
      : archId === 'LOB' ? [.92, 1.24]
      : archId === 'BLOCK' || archId === 'CHOP_BLOCK' ? [.95, 1.28]
      : archId === 'SMASH' ? [.88, 1.26]
      : [.90, 1.32];
    const depthMix = clamp(T.depth * 0.55 + this.pace * 0.30 + this._rand() * 0.25, 0, 1);
    let wantZ = -(band[0] + (band[1] - band[0]) * depthMix);
    /* deepness — тяга цели к дальней линии: на глубоких полосах это уже
     * микроприжим к линии (СЛОЖНЫЙ/WTF кладут топ-спин в ~5-10 см от неё),
     * а не спасение коротких посадок перетягиванием всей шкалы. */
    const pull = clamp((L.deepness - 0.55) / 0.42, 0, 1) * 0.55;
    if (pull > 0 && archId !== 'DROP') {
      wantZ = -Math.min(1.32, lerp(Math.abs(wantZ), PH.T_HALF_LEN, pull));
    }

    if (plan.wide && roll < 0.4 + T.wide * 0.4) {
      wantX = playerSide * sign(wantX || 1) * (0.75 + 0.20 * this._rand());
    }

    if (archId === 'DROP') wantZ = -(.18 + .14 * this._rand());
    return { x: clamp(wantX, -PH.T_HALF_WID + .05, PH.T_HALF_WID - .05),
      z: -this.side * clamp(Math.abs(wantZ), archId === 'DROP' ? .18 : .85, PH.T_HALF_LEN - .05) };
  }

  /** Серия агрессии: атакующий удар копит счётчик, любой другой его рвёт.
   *  Отдельным методом — чтобы штраф к ошибке можно было проверить тестом,
   *  не собирая целый swing с решателем ракетки. */
  noteStroke(archId) {
    this.aggrStreak = AI_ATTACK_STROKES.has(archId) ? this.aggrStreak + 1 : 0;
    return this.aggrStreak;
  }

  /* ==================================================================
   *  SWING EXECUTION — gameplay owns the impact
   * ================================================================== */

  _swingOptions(plan) {
    const L = this.L;
    return {
      // Ease rally pace before solving so the chosen shot is re-aimed at its
      // target, rather than slowing an already-solved ball in flight.
      /* powerK догружает ответ: уровень бьёт не «в ответ прилёту», а сильнее
       * его ровно во столько раз, насколько он сильнее как игрок. */
      /* A lob is slow by definition: at plan.speed-driven pace the solver
       * matches that speed and the "lob" leaves flat at 45+ km/h (measured
       * apex 0.30 m after the iteration-C recalibration). Cap the REQUEST;
       * refine may still scale within the normal ceiling if geometry needs
       * it, but the seed speed is what sets the arc. */
      /* v6 carry floors: a defensive ball requested at plan.speed alone
       * (slow incoming ball, deep target) does not survive its bounce.
       * PUSH/CHOP/BLOCK get minimum swing requests so the solved flight
       * reaches the player alive; refineRacket may still scale within the
       * level cap, which is the honest ceiling of the level. */
      vmag: plan.archId === 'LOB'
        ? Math.min(clamp(plan.speed * (0.7 + 0.3 * this.pace) * .92 * L.powerK, L.vmagMin, this._vmagCapFor(plan.archId)), 2.8)
        : clamp(Math.max(plan.speed * (0.7 + 0.3 * this.pace) * .92 * L.powerK,
            ({ PUSH: 5.0, CHOP: 6.0, BLOCK: 5.5, CHOP_BLOCK: 5.0 })[plan.archId] || 0),
          L.vmagMin, this._vmagCapFor(plan.archId)),
      aim: plan.aim, quality: 0.75 + 0.20 * L.skill,
    };
  }

  describeEffort(game, plan = this.commit) {
    return plan ? describeProfileEffort(plan.archId || 'DRIVE', this._strokeContext(game), this._swingOptions(plan)) : null;
  }

  /** Build a solved stroke without mutating the live ball */
  swing(game, budget) {
    const now = Number.isFinite(game.strokeTime) ? game.strokeTime : game.time;
    if (!this.commit || now < this.swingAt) return null;

    const ball = game.ball;
    const L = this.L;
    const plan = this.commit;

    const archId = plan.archId || 'DRIVE';
    const ctx = this._strokeContext(game), options = this._swingOptions(plan);
    const request = describeProfileEffort(archId, ctx, options);
    ctx.effortBudget = budget === undefined ? game.getEffortBudget?.(this.side, request) : budget;
    let racket = racketForStroke(archId, ctx, options);
    racket.effortRequest = request;

    // Solve on copies. The game applies the returned impact exactly once.
    racket = this._scaleRacket({ ...racket, aiControlled: true }, this._vmagCapFor(archId));
    racket = refineRacket(ball.p, ball.v, ball.w, racket, L.skill, racket.quality);
    racket = this._ensureLegal(game, racket, plan);
    // Error pressure includes this attack, but only the executed family counts.
    if (racket.valid !== false) this.noteStroke(racket.stroke.id);
    racket = this.applyExecutionError(game, racket, false);
    V3.copy(this.faceNormal, racket.normal);
    this.phase = racket.valid === false ? 'RECOVER' : 'SWING';
    this.anim.swing = racket.valid === false ? 0 : 1;
    this.plan = null;
    this.commit = null;

    return racket;
  }

  /** Called after the game has actually applied the contact, for both serves
   * and rallies. Solving or retrying a serve is not an executed shot. */
  recordHit(ball, racket, launch, now) {
    if (!racket || racket.valid === false || !launch || !launch.info) return false;
    const id = racket.stroke.id;
    this.lastStrokeId = id;
    V3.copy(this.faceNormal, racket.normal);
    this.stats.shots++;
    const inc = V3.len(ball.v), out = V3.len(launch.v);
    this.stats.sumSpeed += inc;
    this.stats.maxSpeed = Math.max(this.stats.maxSpeed, inc);
    this.stats.byStroke[id] = (this.stats.byStroke[id] || 0) + 1;
    this.stats.sumOut += out; this.stats.outN++;
    this.stats.maxOut = Math.max(this.stats.maxOut, out);
    if (inc > 0.5) { this.stats.sumRatio += out / inc; this.stats.ratioN++; }
    this.strokeHistory.push({ archId: id, time: now, quality: racket.quality });
    if (this.strokeHistory.length > 50) this.strokeHistory.shift();
    return true;
  }

  /** Serve — solved against both required bounces */
  serve(game, budget) {
    const ball = game.ball;
    const L = this.L;

    const r = this._rand();
    let serveType = r < 0.30 ? 'SERVE_TOP' : r < 0.55 ? 'SERVE_BACK' : r < 0.75 ? 'SERVE_SIDE'
      : r < 0.90 ? 'SERVE_FAST' : 'SERVE_NO_SPIN';
    const effort = this._effortPreference(game);
    if (effort < 1) {
      const sideWeight = .20 * effort, fastWeight = .15 * effort * effort;
      const pick = r * (.65 + sideWeight + fastWeight);
      serveType = pick < .30 ? 'SERVE_TOP' : pick < .55 ? 'SERVE_BACK' : pick < .55 + sideWeight ? 'SERVE_SIDE'
        : pick < .55 + sideWeight + fastWeight ? 'SERVE_FAST' : 'SERVE_NO_SPIN';
    }
    const CAP = AI_SERVE_CAPS[this.levelIndex];
    let aimX = clamp(this._sym(0.50), -CAP.orbit, CAP.orbit);
    if (CAP.vmag <= 6 || serveType === 'SERVE_SIDE')
      aimX = clamp(aimX, -PH.T_HALF_WID * 0.44, PH.T_HALF_WID * 0.44);
    /* v6: the receiver-side bounce lands deep (0.93-1.12 m from the net) so
     * the serve, backspin-braked after that bounce, still reaches the return
     * plane (AI_ARRIVAL.servePlane = 1.45) alive; the old 0.55-0.90 band
     * died on the receiver's half before he could step in. The band stops
     * at 1.12 m deliberately: measured, the serve solver cannot honestly
     * place a backspin second bounce at 1.3 m inside its flight budget —
     * it returns a short best-effort ball there, which is worse. */
    const aimZ = -this.side * PH.T_HALF_LEN * (serveType === 'SERVE_SIDE'
      ? (0.62 + 0.13 * this._rand())   // sidespin carries itself; deeper aims only raise the arc into the apex cap
      : serveType === 'SERVE_BACK'
        ? (0.68 + 0.14 * this._rand()) // backspin needs every centimetre of carry
        : (0.66 + 0.16 * this._rand()));
    const direction = this._rand() < 0.5 ? -1 : 1;
    const mixed = serveType === 'SERVE_SIDE' ? this._rand() : 0.5;
    const verticalBrush = mixed < 1 / 3 ? -0.40 : mixed > 2 / 3 ? 0.40 : 0;
    const vmag = Math.min(lerp(6, 11, L.skill), CAP.vmag) * (0.85 + 0.15 * this.pace);
    const ctx = this._strokeContext(game);
    const request = describeProfileEffort(serveType, ctx, { vmag, direction, verticalBrush });
    ctx.effortBudget = budget === undefined ? game.getEffortBudget?.(this.side, request) : budget;
    let finalRacket, diagnostic, frameTries = 0;
    /* Best fully-legal ball that failed only a QUALITY verdict (width_cap /
     * arrival — the last two checks in _serveVerdict, after every legality
     * bounce/net/apex rule). Remembered for the budget degradation below. */
    let bestLegal = null;
    const noteLegal = (racket, diag) => {
      if (!diag || (diag.reason !== 'width_cap' && diag.reason !== 'arrival')) return;
      if (!bestLegal || (diag.reason === 'arrival' && bestLegal.diagnostic.reason !== 'arrival'))
        bestLegal = { racket, diagnostic: diag };
    };
    for (let attempt = 0; attempt < AI_SERVE_SOLVES; attempt++) {
      /* Retry aim follows the FIRST failure (v6): a width-capped solve under
       * an effort budget drifts wide because the deep aim asks more carry
       * than the starved swing has — pulling x AND depth in fixes it where
       * yaw nudges alone could not. Apex failures want a shallower target;
       * arrival failures keep the deep target (that is the point). */
      const retryAim = diagnostic && diagnostic.reason === 'width_cap'
        ? { x: aimX * 0.25, z: -this.side * PH.T_HALF_LEN * 0.70 }
        : diagnostic && diagnostic.reason === 'post_bounce_apex'
          ? { x: aimX * 0.5, z: -this.side * PH.T_HALF_LEN * 0.62 }
          : { x: aimX * 0.5, z: -this.side * PH.T_HALF_LEN * 0.78 };
      const prototype = racketForStroke(serveType, ctx, { direction, verticalBrush,
        vmag: vmag * (attempt ? 0.78 : 1), quality: 0.80 + 0.15 * L.skill,
        aim: attempt ? retryAim : { x: aimX, z: aimZ } });
      prototype.effortRequest = request;
      prototype.vmagCap = CAP.vmag;
      const seed = this._scaleRacket(prototype, CAP.vmag);
      finalRacket = refineRacket(ball.p, ball.v, ball.w, seed, 1, seed.quality);
      diagnostic = this._serveVerdict(ball, finalRacket);
      noteLegal(finalRacket, diagnostic);
      if (diagnostic.reason !== 'ok') {
        const lateral = diagnostic.secondBounce ? Math.sign(diagnostic.secondBounce.x) : direction;
        const yaw = diagnostic.secondBounce ? clamp(Math.atan2(-diagnostic.secondBounce.x,
          Math.abs(diagnostic.secondBounce.z - ball.p.z)), -0.40, 0.40) : 0;
        const centerYaw = clamp(Math.atan2(-ball.p.x, Math.abs(aimZ - ball.p.z)) - finalRacket.azFace, -1.15, 1.15);
        const capScale = racketEffortCap(finalRacket) / Math.max(.5, finalRacket.vmag);
        // A weak second arc needs a centered face and available work, not four slower retries.
        const tweaks = diagnostic.reason === 'arrival'
          ? /* dies before the return plane: small nudges only — measured,
             * ±0.12 rad of elevation on a solved serve breaks its first
             * bounce instead of carrying it. Within the level cap
             * (strokeFrame/resolvedRacketFrame clamp by vmagCap). */
            [[-0.04, 0, 1.12], [0.05, 0, 1.08], [-0.08, 0, 1.0], [0.02, yaw, 1.18]]
          : ctx.effortBudget && diagnostic.reason === 'second_bounce_missing'
          ? [[0, centerYaw, capScale], [.10, centerYaw, capScale * .85], [.20, centerYaw, capScale * .70], [-.10, centerYaw, capScale]]
          : diagnostic.reason === 'width_cap'
          ? [[0, -lateral * 0.12, 1], [0, lateral * 0.12, 1], [0, -lateral * 0.26, 1], [0, lateral * 0.26, 1]]
          : diagnostic.reason === 'post_bounce_apex'
            ? /* v6: the deepened SIDE aim lands its solved arc ~0.86-0.92 (cap 0.85);
               * the old list jumped 0.20/0.75 -> 0.50/0.55 straight into an arrival
               * failure. Measured middle tweaks (0.35/0.65) flatten the arc enough
               * while keeping the carry — inserted between the gentle and strong pairs. */
              [[0.20, yaw, 0.85], [0.35, yaw, 0.65], [0.20, yaw, 0.75], [0.45, yaw, serveType === 'SERVE_NO_SPIN' ? 0.80 : 0.58]]
          : [[-0.08, 0, 0.88], [0.08, 0, 0.88], [-0.16, 0, 0.72], [0.16, 0, 0.72]];
        for (const [e, az, scale] of tweaks) {
          if (frameTries >= AI_SERVE_FRAME_TRIES) break;
          frameTries++;
          const swing = V3.new(), normal = V3.new();
          strokeFrame(finalRacket, e, az, scale, swing, normal);
          const candidate = resolvedRacketFrame(finalRacket, normal, swing, { valid: true });
          const verdict = this._serveVerdict(ball, candidate);
          noteLegal(candidate, verdict);
          if (verdict.reason === 'ok') { finalRacket = candidate; diagnostic = verdict; break; }
        }
      }
      diagnostic.attempts = attempt + 1;
      diagnostic.frameTries = frameTries;
      if (diagnostic.reason === 'ok') break;
    }
    if (diagnostic.reason !== 'ok' && ctx.effortBudget?.limited && bestLegal) {
      /* A fatigued bot must still serve. The width/arrival quality gates can
       * be physically beyond a starved swing (measured: SERVE_BACK at
       * effortScale 0.53 lands short+wide in every frame tweak), and an
       * invalid return here would retry-loop the serve forever — the budget
       * does not recover between retries. Degrade to the best fully legal
       * ball and say so in the diagnostic. No budget → no degradation:
       * invalid stays invalid and the caller re-rolls a fresh serve. */
      finalRacket = bestLegal.racket;
      diagnostic = bestLegal.diagnostic;
      diagnostic.degradedFrom = diagnostic.reason;
      diagnostic.reason = 'ok';
      diagnostic.attempts = AI_SERVE_SOLVES;
      diagnostic.frameTries = frameTries;
    }
    finalRacket.aiServeDiagnostic = diagnostic;
    finalRacket.valid = diagnostic.reason === 'ok';
    if (!finalRacket.valid) finalRacket.invalidReason = diagnostic.reason;
    return this.applyExecutionError(game, finalRacket, true);
  }

  /** Check if AI is ready to strike (timing) */
  readyToStrike(now) {
    if (!this.commit) return false;
    if (now < this.swingAt - 0.30) return false;  // too early
    if (now > this.swingAt + 0.15) return false;  // too late
    return true;
  }

  /** Think - main AI update */
  think(game, dt) {
    const now = Number.isFinite(game.strokeTime) ? game.strokeTime : game.time;
    const ball = game.ball;

    // Update readiness
    const ownBounces = Array.isArray(game.rallyBounces) ? game.rallyBounces.filter(s => s === this.side).length : 0;
    const incoming = ball.live && ball.lastHitBy === 1 && ownBounces < 2 && (ball.v.z < 0 || ball.p.z < 0);
    if (!incoming) {
      this.plan = null; this.commit = null; this.phase = 'IDLE'; this._percept = null;
    }
    if (incoming && (this.seenBallId !== game.shotId || !!game.netTouched !== !!this._seenNetTouched)) {
      this.seenBallId = game.shotId;
      this._seenNetTouched = !!game.netTouched;
      this.plan = null; this.commit = null; this.phase = 'IDLE'; this._percept = null;
    }
    /* Post-bounce replanning used to fire every frame: two full 600 Hz
     * prediction flights per frame for the whole post-bounce window, to
     * recompute an intercept point that (smooth RK4 flight, no events left
     * between bounce and contact) does not move. Replan once when the
     * bounce lands, then at most every 80 ms to absorb numerical drift —
     * the swing timing tolerance is an order of magnitude wider. */
    if (incoming && ownBounces === 1 && this.plan && this.plan.bounceT > 0 &&
        (this._planBounces !== ownBounces || !Number.isFinite(this._lastPlanAt) ||
         now - this._lastPlanAt > 0.08)) {
      this._planBounces = ownBounces;
      this._lastPlanAt = now;
      const previous = this.plan;
      const p = this.computePlan(game, previous);
      this.plan = p;
      if (p && this.commit) {
        p.archId = previous.archId; p.aim = previous.aim;
        this.commit = p; this.swingAt = p.t;
      } else if (p) this._percept = p;
      else { this.commit = null; this._percept = null; this.phase = 'IDLE'; }
    }
    if (incoming && this.phase === 'IDLE') {
      /* ГЛАЗА И РУКИ РАЗДЕЛЕНЫ. Прогноз траектории бот строит сразу — по нему
       * он едет к точке встречи. А РЕШЕНИЕ по удару ждёт реакцию уровня
       * (L.react): до этого дедлайна ракетка не начинает замах. Раньше поле
       * react не читал НИКТО, и все уровни видели мяч в момент отрыва от
       * ракетки игрока — на WTF это 90 мс, на EASY — 420 мс.
       * Опоздав по-настоящему (мяч быстрее реакции), бот не получает
       * подарка: swingAt уже в прошлом и настоящая физика решает за него. */
      /* A null plan used to retry every frame — two 600 Hz prediction
       * flights per retry — yet nothing about the ball's trajectory changes
       * between retries until it bounces or clips the net. Measured: half
       * the incoming balls returned null for ~12 straight frames. Retry on
       * a bounce-count change or every 80 ms, whichever comes first. */
      if (!this._percept &&
          (this._perceptBounces !== ownBounces || !Number.isFinite(this._lastPerceptAt) ||
           now - this._lastPerceptAt > 0.08)) {
        this._perceptBounces = ownBounces;
        this._lastPerceptAt = now;
        this._percept = this.computePlan(game);
        if (this._percept) this._reactUntil = now + Math.max(0.08, this.L.react);
      }
      const p = this._percept;
      if (p) {
        this.plan = p;                       // цель перемещения — ещё без удара
        if (now >= this._reactUntil) {
          p.archId = this.pickStroke(game, p);
          p.aim = this.pickTarget(game, p, p.archId);
          this.commit = p;
          this.swingAt = p.t;
          this.readT = now;
          this.phase = 'READY';
          this.backswingStart = now;
          this.backswingPose = {
            pos: V3.new(this.target.x, this.target.y, this.target.z),
            windup: 0,
          };
          this._percept = null;
        }
      }
    }

    // Update tactic once per rally milestone (not 60 times/sec while rally === 5)
    if (game.rally > 0 && game.rally % 5 === 0 && this._tacticRally !== game.rally) {
      this._tacticRally = game.rally;
      this.tactic = this.rollTactic();
    } else if (game.rally === 0) {
      this._tacticRally = 0;
    }

    // Update pace based on rally
    if (game.rally > 0) {
      this.exchange = game.rally;
      this.pace = clamp(this.L.paceOpen + (game.rally - 1) * this.L.paceRamp, 0, this.L.paceMax);
    }

    // Move towards target with smooth interpolation
    /* Движение — по прогнозу (plan), а не по решению: во время реакции
     * уровня бот уже выезжает к мячу, но ещё не выбрал удар. */
    if (this.plan) {
      const t = this.noisyTarget(this.plan, game);
      V3.copy(this.target, t);

      // Limit actual translation, including Career slowdown, from the live pose.
      const moveBase = Number.isFinite(this.maxSpeed) && this.maxSpeed >= 0 ? this.maxSpeed : this.L.move;
      const moveRate = clamp(moveBase * 2.5, 2, 12);
      const moveDt = Number.isFinite(dt) ? clamp(dt, 0, 1) : 0;
      V3.copy(this.lastPos, this.pos);
      stepPaddlePosition(this.pos, this.target, moveRate, moveDt, moveBase, this._moveSmooth);

      // The same constrained center is used for contact, drawing and diagnostics.
      const pose = game.aiPaddle;
      const lift = keepPaddleAboveTable(this._moveSmooth, pose ? pose.normal : this.faceNormal, pose ? pose.roll : this.roll,
        PH.TABLE_Y, PH.T_HALF_WID, PH.T_HALF_LEN);
      if (lift > 0 && V3.dist(this._moveSmooth, this.pos) > moveBase * moveDt + 1e-9) {
        // Get above the edge before translating across it; a collision lift is not a speed exemption.
        V3.set(this._moveSmooth, this.pos.x, Math.max(this.pos.y, this._moveSmooth.y), this.pos.z);
        stepPaddlePosition(this.pos, this._moveSmooth, moveRate, moveDt, moveBase, this._moveSmooth);
      }
      V3.copy(this.pos, this._moveSmooth);
      if (game.ai !== this) V3.copy(game.ai.pos, this.pos);

      // Compute velocity for visual purposes
      V3.sub(this.vel, this.pos, this.lastPos);
      V3.mul(this.vel, this.vel, 1 / Math.max(dt, 1e-4));
      V3.copy(this.lastPos, this.pos);
    }

    // Swing timing
    if (this.plan && this.commit) {
      const timeToContact = this.commit.t - now;
      if (timeToContact < 0.35 && timeToContact > 0) {
        // Wind-up phase
        const windupProgress = 1 - timeToContact / 0.35;
        this.anim.windup = clamp(windupProgress, 0, 1) * this.L.windup;

      }
    }
    // The game owns contact timing/legality and calls swing in tryAiHit.

    // Decay animations
    this.anim.swing = Math.max(0, this.anim.swing - dt * 3);
    this.anim.windup = Math.max(0, this.anim.windup - dt * 2);
    this.anim.lean = Math.max(0, this.anim.lean - dt * 4);

    // Phase transition
    if (this.phase === 'SWING' && this.anim.swing < 0.1) {
      this.phase = 'RECOVER';
    }
    if (this.phase === 'RECOVER' && !ball.live) {
      this.phase = 'IDLE';
    }
  }
}
