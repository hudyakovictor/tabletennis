/* =====================================================================
 *  GAME — state machine, ITTF rules, continuous collision detection,
 *  camera rig, VFX, replay recorder.
 * ===================================================================== */

/* Where the opponent's bat meets its own toss, metres above the table. */
const AI_SERVE_CONTACT_Y = STROKE_CONFIG.serve.toss.aiContactHeight;

const GS = {
  MENU: 'MENU', SERVE_READY: 'SERVE_READY', SERVE_TOSS: 'SERVE_TOSS',
  RALLY: 'RALLY', POINT: 'POINT', REPLAY: 'REPLAY', MATCH_END: 'MATCH_END',
};

const PHYS_DT = PH.SIM_DT;        // 600 Hz — and the same step every solver verdicts on
let matchSerial = 0;

/* --------------------------- particles ----------------------------- */
/* Particles — см. 61_particles.js (пул спрайт-вспышек, вынесен из Game). */
/* --------------------------- the game ------------------------------ */
/** How much the bat slides toward the predicted meeting point while the
 *  ball approaches the blade's plane — indexed by difficulty level. The
 *  harder the opponent, the more honest the geometry: 0.85 with a rookie,
 *  nearly nothing with WTF. The point itself is solved ON the bat's own
 *  plane by contactPrediction(), so the pull can never run along a wrong
 *  depth.
 *  Таблица обязана иметь ровно столько же строк, сколько AI_LEVELS
 *  (это проверяет tests/ai-levels.test.js): раньше их было пять, пока
 *  уровней было пять, и после перебалансировки осталась строка-сирота. */
const MEET_ASSIST = [0.85, 0.60, 0.30, 0.10];
const MEET_ASSIST_RADIUS = 0.62;   // metres — outside this the bat is the pointer's
const MEET_ASSIST_HORIZON = 0.60;  // seconds to the meeting point

/* Fixed-width ribbon; timestamps, not frame count, determine its duration. */
const TRAIL_WIDTH = 0.021;   // metres — half-width of the ribbon (was 0.0154: at the far baseline the ribbon was 2 px and read as a string, not a trail)

/* Ориентация мяча — ТОЛЬКО визуал: по ней ничего не считается (b.q нужен
 * только M4.compose в отрисовке). Честные 300 рад/с — это ~48 об/с, а мяч на
 * экране 6–10 px: шов превращается в стробоскоп и направление крутки не
 * читается вообще. Для маски мяча скорость сжимается до читаемого предела,
 * ОСЬ и ЗНАК сохраняются — куда мяч крутится, туда и бежит рисунок. */
const SPIN_VISUAL_CAP = 34;  // rad/s ≈ 5.4 об/с — самый быстрый читаемый бег шва
function spinVisualRate(w, out) {
  const l = V3.len(w);
  if (!(l > SPIN_VISUAL_CAP)) return V3.copy(out, w);
  return V3.mul(out, w, SPIN_VISUAL_CAP / l);
}

function parkServeBall(out, pad, hand) {
  const toss = STROKE_CONFIG.serve.toss;
  // The free hand holds the real ball beside the blade, not behind its handle.
  return V3.set(out, pad.pos.x + (hand === 'left' ? 1 : -1) * toss.lateralOffset,
    PH.TABLE_Y + toss.height,
    clamp(pad.pos.z - toss.paddleZOffset, PH.T_HALF_LEN + toss.endLineMargin, toss.farZ));
}

/* Насколько мяч зелёный в этом кадре: 0 — белый, 1 — «бей сейчас».
 * Единственный носитель тайминга в матче. Тон считается по ВРЕМЕНИ до
 * контакта, а не по факту пересечения бокса захвата: по замерам живого
 * матча честное окно захвата — 1 кадр (17–33 мс), глаз его не ловит.
 * lead — с какого запаса цвет начинается, full — с какого он уже полный. */
function strikeGreenTint(w, lead, full) {
  if (!w || !w.on) return 0;
  if (w.contactable) return 1;
  const t = Number.isFinite(w.t) ? w.t : Infinity;
  return clamp((lead - t) / (lead - full), 0, 1);
}

class Game {
  constructor(canvas, ui) {
    this.canvas = canvas;
    this.ui = ui;
    this.R = new Renderer(canvas, { quality: 'medium' });
    this.scene = new Scene(this.R, 'arena');
    this.audio = new AudioEngine();
    this.ai = new OpponentAI(0);
    /* Тренд адаптации между матчами (−1…+1): его ставит хост (S.form) или
     * своя история результатов в автономном меню движка. */
    this.aiTrend = 0;
    this.swipe = new SwipeTracker();
    this._playerFace = 1;
    this.particles = new Particles();
    this.rig = new PaddleRig();
    this.equip = new Equipment();

    // Hit feedback system (99-level multi-sensory response)
    this.hitFeedback = new HitFeedbackSystem(this);

    // Music system (99-level emotional audio)
    this.music = new MusicSystem(this.audio);

    // Emotional design system (99-level dramatic arc)
    this.emotion = new EmotionalSystem(this);
    // POINT CINE: короткий камерный «вдох» на очке (B3), из 76_emotion.js
    this.cine = new PureScene();
    this.aiEquip = this.buildAiEquipment(0);
    /* the commercial layer: profile, shop, analytics, and where we run */
    this.platform = new Platform(typeof navigator !== 'undefined' ? navigator : null);
    this.analytics = new Analytics(this.platform);
    this.profile = new Profile(this.platform);
    this.shop = new Shop(this.profile, this.platform, this.analytics);
    this.applyEquipment();
    this.matchTasks = { topspin: 0, smash: 0, serves: 0, moments: 0 };
    this.iap = null;                     // the mobile wrapper sets this
    this.moments = new MomentRecorder();
    this.replayer = new MomentPlayer();

    this.settings = {
      difficulty: 1,
      quality: 'medium',
      sound: true,
      volume: 0.8,
      camera: 'BROADCAST',
      camZoom: 1,                    // legacy-подстройка из старых сейвов; новый ввод её не трогает
      camPitch: 0,                   // to же, в градусах поверх пресета
      hand: 'right',
      grip: 'shakehand',
      showTrail: true,
      showPredict: true,
      showTele: false,
      haptics: true,
      coach: true,
      adaptive: true,
      showDebug: false,
      showPlayerPaddle: true,
      slowmoOnBigShots: false,          // slow-mo в момент удара деформирует твой же тайминг; ручной режим — в настройках
      targetScore: 11,
      spinBias: 'norm',
      spinGain: 1,        // калибровка: сила закрутки мяча (0.5..1.6)
      arcSens: 1,         // калибровка: чувствительность дуги «С» (0.6..1.8)
      // NEW: Enhanced gameplay settings
      showSpinIndicator: false,
      followThrough: true,
      anticipationHint: true,
      shotFeedback: true,
      momentumBar: true,
      replaySlowmo: true,
    };
    // The application owns preferences. Never import a second settings or
    // calibration profile from the retired standalone interface.
    installUnifiedControls(this.settings);
    this.savedCalibrationPreferences = {};
    // Legacy hidden spin-bias is no longer a player-facing physics dial.
    this.settings.spinBias = 'norm';
    this.ai.setLevel(this.settings.difficulty);
    this.aiEquip = this.buildAiEquipment(this.settings.difficulty);

    this.ball = {
      p: V3.new(0, PH.TABLE_Y + 0.3, 1.2), v: V3.new(), w: V3.new(),
      q: Q.new(), live: false, hist: [], lastHitBy: 0, speed: 0,
    };
    this.player = {
      pos: V3.new(0, PH.TABLE_Y + 0.25, PADDLE_STANCE_Z),
      prev: V3.new(0, PH.TABLE_Y + 0.25, PADDLE_STANCE_Z),
      vel: V3.new(), normal: V3.new(0, 0, -1),
      q: Q.new(), swing: 0, side: 1, hitRadius: MATCH_RULES.sweetRadius, lastHitT: -9,
      prevPos: V3.new(0, PH.TABLE_Y + 0.25, PADDLE_STANCE_Z),
    };
    this.paddleMotion = new PaddleStrokeMotion();
    this.aiPaddle = {
      pos: V3.new(0, PH.TABLE_Y + 0.25, -1.45), normal: V3.new(0, 0, 1),
      q: Q.new(), side: -1,
    };

    this.recorder = new RallyRecorder();
    this.analyst = new PointAnalyst();
    this.director = new MatchDirector();
    this.shotId = 0;                     // bumped on every contact
    this.lastSwipeT = -9;
    this.lastSwipeLate = false;
    this._volleyShotId = null;         // last shot the player tried to volley (coach VOLLEY)
    this.pointNote = null;               // one-line diagnosis of the last point
    /* Mouse/pen vs finger, known before the first touch: a coarse-only
     * primary pointer starts in touch mode (own bat hidden in live play),
     * a hybrid device with a fine pointer starts as mouse. The first real
     * pointer event re-decides it from e.pointerType either way. */
    this.pointerFine = !(typeof window !== 'undefined' && typeof detectInputMode === 'function' &&
      detectInputMode() === 'touch');

    this.state = GS.MENU;
    this.paused = false;
    this.training = null;
    this.time = 0; this.frame = 0; this.stateT = 0; this.stateSimT = 0;
    this.sessionKind = 'free';
    this.stamina = [Stamina.fresh(), Stamina.fresh()];
    this._matchId = null;
    this._hudSeq = this._hudEventId = this._rallyId = this._serveId = this._swingId = 0;
    this._matchContacts = [null, null]; this._matchWhiffs = [null, null];
    this._pendingCredit = null; this._creditedRally = -1;
    this._playerWork = this._aiWork = null;
    /* Adaptive post-processing cost; geometry resolution stays full. */
    this.renderScale = 1;
    this.strokeTime = 0;                // same scaled clock as the ball, for input freshness
    this.score = [0, 0];                 // [player, ai]
    this.games = [0, 0];
    this.server = 1;                     // +1 player serves
    this.servesLeft = 2;
    this.rally = 0; this.bestRally = 0;
    this.rallyBounces = [];
    this.serveBounces = 0;
    this.isServeBall = false;
    this.lastPoint = null;
    this.timeScale = 1; this.targetTimeScale = 1;
    this.shake = 0; this.shakeDir = V3.new();

    // Follow-through state
    this.followThrough = {
      active: false,
      t: 0,
      swingDir: V3.new(),
      duration: 0.15,
    };

    // Anticipation state
    this.anticipation = {
      active: false,
      t: 0,
      duration: 0.12,
      targetDir: V3.new(0, 0, -1),
      intensity: 0,
      visualOffset: V3.new(),
    };

    this.shotJournal = new ShotJournal();
    this.inputLog = typeof InputTelemetryLog !== 'undefined' ? new InputTelemetryLog() : null;
    /* Сторож физики: пять классов геймплейных багов детектируются сами,
     * без записи кадров и без участия человека. Тикеты живут в памяти
     * (кольцо на 64) и попадают в отчёт; при включённой записи — ещё и в
     * журнал событий как 'watchdog'. Ничего наружу не уходит. */
    this.watchdog = typeof PhysicsWatchdog !== 'undefined' ? new PhysicsWatchdog() : null;
    if (this.watchdog) {
      this.watchdog.onTicket = (row) => {
        if (this.debugRecording && typeof this.logInput === 'function') this.logInput('watchdog', { outcome: row });
      };
    }
    this._hitSeq = 0;
    /* Сторож: поза клинка бота на прошлом кадре (клинок за кадр проходит
     * путь, и «сквозь» надо считать по нему, а не по точке) + точка контакта
     * до применения импульса — без неё не посчитать, во сколько раз удар
     * разогнал мяч. */
    if (this.watchdog) {
      this._watchOppPrev = { x: 0, y: 0, z: 0 };
      this._watchOppPad = { pos: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 } };
      this._watchOpp = { pad: this._watchOppPad, padPrev: this._watchOppPrev, hitRadius: 0.152 };
      this._watchProject = (q) => this.project(q, this._watchProjOut || (this._watchProjOut = {}));
    }
    this._preHit = null;

    // Momentum tracking
    this.momentum = {
      current: 0,
      target: 0,
      streak: 0,
      lastWinner: 0,
    };

    // Spin indicator state
    this.spinIndicator = {
      active: false,
      w: V3.new(),
      color: [1, 1, 1],
    };

    this.motionQuery = typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    this.reducedMotion = !!(this.motionQuery && this.motionQuery.matches) || !!this.motionOff;
    if (this.motionQuery) {
      const onMotionPreference = (event) => {
        this.reducedMotion = !!event.matches || !!this.motionOff;
        if (this.ui) this.ui.reducedMotion = this.reducedMotion;
        if (this.reducedMotion) {
           this.shake = 0; this.hitFlash = 0;
           this.marks.length = 0; this.particles.n = 0; this.contactFlashes.length = 0;
          if (this.R && this.R.post) { this.R.post.radial = 0; this.R.post.flash = 0; }
          if (this.lobbyScene?.reduceMotion()) this.render();
        }
      };
      if (this.motionQuery.addEventListener) this.motionQuery.addEventListener('change', onMotionPreference);
      else if (this.motionQuery.addListener) this.motionQuery.addListener(onMotionPreference);
    }
    /* No zoom, no manual height: the view is authored, fitted once per
       aspect ratio and only changes when the player picks another preset. */
    this.camShiftY = 0;
    this.camRig = { eye: V3.new(0, 1.68, 2.38), look: V3.new(0, 0.74, -0.25), fov: 44, shiftY: 0, mode: 'BROADCAST' };
    this._rigBuf = { vp: M4.create(), proj: M4.create(), view: M4.create() };
    this.camVP = M4.create();          // view·proj of the camera on screen, no shake
    this.hudBandY = PLAY_BAND_Y;       // screen y of the reading band
    this.camPos = V3.new(0, 1.68, 2.38); this.camLook = V3.new(0, 0.74, -0.25);
    this.camPosT = V3.clone(this.camPos); this.camLookT = V3.clone(this.camLook);
    this.fov = 44; this.fovT = 44;
    this._liveRig = { eye: V3.new(0, 1.68, 2.38), look: V3.new(0, 0.74, -0.25), fov: 44, shiftY: 0 };
    this.marks = [];
    this.stats = {
      shots: 0, winners: 0, errors: 0, maxSpeed: 0, maxSpin: 0,
      byStroke: {}, totalSpin: 0, rallies: 0,
    };
    this.replayBuf = []; this.replayMax = 360; this.replay = null;
    this.slowmo = { on: false, energy: 1, active: false, allowed: true, used: 0 };
    this.inspectSlowmo = false;   // тумблер разбора траектории (кнопка слоу-мо)
    this.freePlay = false;        // свободная игра: очки идут, счёт и матч — нет
    this.predictPath = [];
    this.predictOut = {};
    this.lastShotInfo = null;
    this.messages = [];
    this.hitFlash = 0;
    this.contactFlashes = [];
    this._contactFlashSeen = new Set();
    this.serveHint = 0;
    this._acc = 0;
    this._fpsT = 0; this._fpsN = 0; this.fps = 60;

    this.bindInput();

    // Career mode (roguelike tournament progression, ported from PR #1)
    this.career = new Career(this);
    this._careerSpinBoost = 1; this._careerSpeedBoost = 1;
    this._careerTopspinBoost = 1; this._careerBackspinPenalty = 1;
    this._careerSmashBoost = 1; this._careerCounterBoost = 1;
    this._careerChopBoost = 1; this._careerSidespinBoost = 1;
    this._careerDecisiveBoost = 0; this._careerNetSafe = false;
    this._careerAISlowdown = 1;

    // Online multiplayer over the relay (experimental)
    this.network = new NetworkManager(this);
    applyGameCalibrations(this, this.savedCalibrationPreferences);

    this.resize();
    this.updateCamera(0);

    // Initialize music system
    if (this.music) {
      this.music.init().then(() => {
        // Music ready
      }).catch(e => {
        console.warn('Music init failed:', e);
      });
    }

    window.addEventListener('resize', () => this.resize());
    /* Resize insurance: window.resize misses container-only changes on some
     * mobile browsers (iOS Safari URL-bar collapse does not reliably fire it;
     * an embedded frame can also be resized by the shell without a window
     * resize reaching this context). The canvas fills #app (fixed inset 0),
     * so observing the parent catches every layout change, and resize()
     * only sets canvas ATTRIBUTES — never #app size — so this cannot loop.
     * Sub-pixel RO ticks are skipped instead of reallocating framebuffers. */
    if (typeof ResizeObserver !== 'undefined' && this.canvas && this.canvas.parentElement) {
      this._viewportObserver = new ResizeObserver(entries => {
        const r = entries[0] && entries[0].contentRect;
        if (!r || !this.vw) return;
        if (Math.abs(r.width - this.vw) < 1 && Math.abs(r.height - this.vh) < 1) return;
        this.resize();
      });
      this._viewportObserver.observe(this.canvas.parentElement);
    }
  }

  /* ----------------------------- input ---------------------------- */
  bindInput() {
    bindGameInput(this);
  }
  resize() {
    /* CSS geometry and the projection stay full-resolution; only the
     * backing store scales. renderScale is the PerfMonitor's dynamic
     * resolution factor (1 = the player's chosen quality, floored at
     * 0.6 on a device that cannot hold frame rate) — it must multiply
     * dpr here, or an adaptive step changes nothing but bloom
     * intensity and the frame costs exactly as much as before. */
    const baseDpr = Math.min(window.devicePixelRatio || 1, 2);
    const renderScale = Number.isFinite(this.renderScale) ? clamp(this.renderScale, 0.6, 1) : 1;
    const dpr = baseDpr * renderScale;
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    const prevW = this.vw, prevH = this.vh;
    this.R.resize(w, h, dpr);
    this.vw = w; this.vh = h;
    /* A gesture is stored as NORMALISED screen samples, so its start belongs
     * to the projection it was pressed in. Rotating the phone, opening the
     * keyboard or collapsing the URL bar mid-swipe replaces the canvas size,
     * and every later sample is then expressed in a different projection:
     * the same finger travel becomes a different angle, a different speed
     * and a different pixel distance for the tap/slop test. Mixing the two
     * projections is never a stroke the player made, so the only honest
     * answer is to drop the gesture (no phantom hit, no press carried into
     * the new projection) and let the next press start clean. A sub-2 %
     * change — dpr/quality bookkeeping — is not a projection change. */
    if (prevW > 0 && prevH > 0 && this.swipe && this.swipe.active) {
      const drift = Math.abs(w / prevW - 1) + Math.abs(h / prevH - 1);
      if (drift > 0.02) this.cancelInput('viewport_resize');
    }
    /* Refit in the same tick: the pointer map inverts the camera that is
     * actually on screen, so a resize must never leave a stale projection
     * behind for even one frame of aiming. */
    if (this.camRig && this.settings && !this.preview?.active) this.updateCamera(0);
  }

  /* Adaptive quality: dynamic resolution. The projection, CSS size and
   * pointer mapping never change — only the backing store (via resize())
   * and bloom intensity scale, so a struggling device trades pixels for
   * frame rate instead of geometry. Before this wired resize() in, the
   * scale only dimmed bloom: identical GPU cost at every step. */
  setRenderScale(k) {
    const n = Number(k);
    const v = Number.isFinite(n) ? clamp(n, 0.6, 1) : 1;
    if (Math.abs(v - (this.renderScale || 1)) < 0.001) return this.renderScale;
    this.renderScale = v;
    if (this.R.post) this.R.post.bloom = (this.settings.quality === 'low' ? 0.08 : 0.16) * v;
    if (this.R && this.vw > 0 && this.vh > 0) this.resize();
    return v;
  }

  /* ----------------------- match effort / HUD ----------------------- */
  matchHudVisible() {
    return !!this._matchId && this.state !== GS.MENU && !this.training &&
      !this.preview?.active && !this.network?.isInMatch && !this.lobbyScene?.active;
  }

  staminaEnabled() {
    return this.matchHudVisible() && !this.freePlay;
  }

  _effortActive() {
    return this.matchHudVisible() && !this.paused && !this._ttSleeping && !this.replayer?.on &&
      !(typeof document !== 'undefined' && (document.hidden || document.visibilityState === 'hidden')) &&
      (this.state === GS.RALLY || this.state === GS.SERVE_TOSS || this.state === GS.SERVE_READY);
  }

  getStaminaState(side) {
    const state = this.stamina?.[side === -1 ? 1 : 0] || Stamina.fresh();
    const enabled = this.staminaEnabled(), effortScale = enabled ? Stamina.effortScale(state) : 1;
    return { enabled, energy: state.energy, capacity: Stamina.capacity(state), fatigue: state.fatigue,
      effortScale, limited: enabled && effortScale < 1 - 1e-8, low: state.low };
  }

  getEffortBudget(side, request) {
    if (!this.staminaEnabled()) return null;
    return Stamina.deriveEffortBudget(this.stamina?.[side === -1 ? 1 : 0] || Stamina.fresh(), { ...request, side });
  }

  _chargeStamina(side, work) {
    if (!this.staminaEnabled() || !this._effortActive() || !(work > 0)) return;
    const i = side === -1 ? 1 : 0;
    this.stamina[i] = Stamina.charge(this.stamina[i], work);
    this._matchHudDirty = true;
  }

  _advanceStamina(simDt) {
    if (!this.staminaEnabled() || !this._effortActive() || this.state !== GS.RALLY || !this.ball.live) return;
    for (let i = 0; i < 2; i++) {
      const previous = this.stamina[i], next = Stamina.advance(previous, simDt);
      this.stamina[i] = next;
      if (next.energy !== previous.energy || next.low !== previous.low) this._matchHudDirty = true;
    }
  }

  _playerEffortContext(serving) {
    return { side: 1, isServe: serving, playerControlled: !this.demoMode, grip: this.settings?.grip, hand: this.settings?.hand,
      forehand: paddleForehand(this.player?.pos?.x ?? 0, this.settings?.hand, this.player?.forehand),
      ball: V3.clone(this.ball.p), ballSpin: V3.clone(this.ball.w), ballVelocity: V3.clone(this.ball.v),
      ballSpeed: V3.len(this.ball.v), equip: this.equip?.forSide(this.playerActiveFace) || {},
      moveYaw: this.padYaw || 0, movePitch: this.padPitch || 0,
      spinBias: this.settings?.spinBias || 'norm', spinGain: this.settings?.spinGain ?? 1, arcSens: this.settings?.arcSens ?? 1 };
  }

  _beginPlayerWork(x, y, time, simTime) {
    this._finishSwingWork(this._playerWork);
    if (!this._effortActive()) { this._playerWork = null; return; }
    const serving = this.server === 1 && (this.state === GS.SERVE_READY || this.state === GS.SERVE_TOSS);
    const tracker = new SwipeTracker();
    tracker.down(x, y, time, simTime);
    // This tracker belongs to the physical press, not the consumed contact gesture.
    this._playerWork = { side: 1, swingId: ++this._swingId, gestureId: this.swipe.gestureId,
      rallyId: this._rallyId, shotId: this.shotId, serving, tracker, held: true, paid: 0,
      basePaid: 0, lastTime: time, lastSim: simTime,
      ctx: this._playerEffortContext(serving), x, y, expires: Infinity, contacted: false, finished: false };
  }

  _samplePlayerWork(x, y, time, simTime, release = false, tapMetrics = null) {
    const work = this._playerWork;
    if (!work?.held || !this._effortActive()) return;
    const distance = Math.hypot(x - work.x, y - work.y);
    // Accumulate sub-pixel input at its anchor; jitter and stationary holds do no work.
    if (!release && distance < .002) return;
    const dx = x - work.x, dy = y - work.y;
    if (distance >= .002 && work.paid > work.basePaid &&
        (time - work.lastTime > .25 || work.direction &&
          (dx * work.direction.x + dy * work.direction.y) / distance < -.5)) {
      work.basePaid = work.paid;
      work.segmentState = null;
      work.tracker.down(work.x, work.y, work.lastTime, work.lastSim);
    }
    if (release) work.tracker.up(x, y, time, simTime);
    else work.tracker.move(x, y, time, simTime);
    if (distance >= .002) work.direction = { x: dx / distance, y: dy / distance };
    work.lastTime = time; work.lastSim = simTime;
    work.x = x; work.y = y;
    const m = tapMetrics?.tap ? tapMetrics : work.tracker.m;
    if (isRealStroke(m, work.serving) && (distance >= .002 || !work.paid)) {
      const request = describeStrokeEffort(m, work.ctx);
      const kind = m.tap && !m.compactFlick ? 'tap' : 'swing';
      // One ordinary stroke pays once; a long held path continues doing positive work.
      const total = work.basePaid + Stamina.cost({ ...request, kind }) * Math.max(1, (m.pathLen || 0) / .30);
      const extra = Math.max(0, total - work.paid);
      if (extra > 1e-9) {
        if (work.contacted || work.finished) {
          work.swingId = ++this._swingId; work.contacted = false; work.finished = false;
        }
        work.request = request;
        work.segmentState = work.segmentState || { ...this.stamina[0] };
        work.budget = this.staminaEnabled() ? Stamina.deriveEffortBudget(work.segmentState, { ...request, side: 1, actionId: work.swingId }) : null;
        work.paid = total;
        this._chargeStamina(1, extra);
      }
    }
    if (release) {
      work.held = false;
      const admitted = this.swipe.pressZone?.accepted && this.swipe.pressZone.shotId === work.shotId;
      work.expires = simTime + (work.serving ? 1.15 : admitted ? Math.max(.25, CONTACT_CORRIDOR_RULES.strokeReleaseWindowSec) : .25);
    }
  }

  _finishSwingWork(work) {
    if (!work || work.finished) return;
    work.finished = true;
    if (!work.paid || work.contacted || work.rallyId !== this._rallyId || !this.matchHudVisible()) return;
    const id = ++this._hudEventId;
    this._matchWhiffs[work.side === -1 ? 1 : 0] = { id, swingId: work.swingId };
    this._matchEvent = { id, type: 'whiff', side: work.side };
    this._syncMatchHud(true);
  }

  _cancelPlayerWork() {
    this._finishSwingWork(this._playerWork);
    if (this._playerWork) this._playerWork.held = false;
  }

  _expireSwingWork() {
    const work = this._playerWork;
    if (work && !work.held && this.strokeTime >= work.expires) this._finishSwingWork(work);
  }

  getMatchSnapshot() {
    const visible = this.matchHudVisible(), target = this.settings.targetScore;
    const score = this.score.slice(), winner = this.matchWinner || 0;
    const matchPoint = !this.freePlay && !winner
      ? score[0] >= target - 1 && score[0] > score[1] ? 1 : score[1] >= target - 1 && score[1] > score[0] ? -1 : 0 : 0;
    return { schema: 1, matchId: this._matchId || '', seq: this._hudSeq || 0,
      rallyId: this._rallyId || 0, serveId: this._serveId || 0, visible, free: !!this.freePlay,
      staminaEnabled: this.staminaEnabled(), phase: this.state, score, target, server: this.server, opponentRating: this.ai?.L?.elo,
      rally: this.rally, paused: !!this.paused, matchPoint,
      players: [1, -1].map(side => ({ side, ...this.getStaminaState(side) })),
      cue: this._lastPointCue && visible ? { ...this._lastPointCue } : null,
      contacts: [0, 1].map(i => {
        const c = visible && this._matchContacts?.[i];
        return c ? { ...c, velocity: c.velocity && { ...c.velocity },
          angularVelocity: c.angularVelocity && { ...c.angularVelocity } } : null;
      }),
      whiffs: [0, 1].map(i => visible && this._matchWhiffs?.[i] ? { ...this._matchWhiffs[i] } : null),
      event: visible && this._matchEvent ? { ...this._matchEvent } : null,
      result: visible && this._matchResult ? { ...this._matchResult, winner } : null,
      /* Честность поражения в драме очка (A5): разбор потерянного очка идёт
       * в баннере — причина и что игрок сделал не так, без экрана диагностики. */
      advice: visible && this.pointNote?.text && (this.lastPoint?.who || 0) < 0
        ? this.pointNote.text : null };
  }

  _syncMatchHud(immediate = false, type = null, side = 0) {
    if (!this._matchId || this._matchHudSuppressed) return;
    if (type) this._matchEvent = { id: ++this._hudEventId, type, side };
    if (!immediate && (!this._matchHudDirty || (this._hudElapsed || 0) < .1 - 1e-9)) return;
    this._hudSeq++; this._hudElapsed = 0; this._matchHudDirty = false;
    const snapshot = this.getMatchSnapshot();
    this.onMatchHud?.(snapshot);
    this.ui?.syncMatchHud?.(snapshot);
  }

  _publishMatchContact(side, racket, contact, quality, sweet) {
    if (!this.matchHudVisible()) return;
    const i = side === -1 ? 1 : 0;
    if (this._matchContacts?.[i]?.shotId === this.shotId) return;
    const work = side === -1 ? this._aiWork : this._playerWork;
    if (work) work.contacted = true;
    const state = this.getStaminaState(side), id = ++this._hudEventId;
    const point = typeof this.project === 'function' && this.R ? this.project(contact, {}) : null;
    this._matchContacts[i] = { matchId: this._matchId, eventId: id, rallyId: this._rallyId,
      swingId: work?.swingId || ++this._swingId, side, shotId: this.shotId,
      stroke: racket.stroke?.id || 'DRIVE', kmh: V3.len(this.ball.v) * 3.6, rps: V3.len(this.ball.w) / TAU,
      // Capture outgoing vectors once, before any subsequent bounce changes them.
      velocity: shotVec(this.ball.v), angularVelocity: shotVec(this.ball.w),
      quality: Number.isFinite(quality) ? quality : null, sweet: Number.isFinite(sweet) ? sweet : null,
      energy: state.energy, capacity: state.capacity, limited: !!racket.effortBudget?.limited,
      ...(point?.ok ? { x: point.x, y: point.y } : {}) };
    this._matchWhiffs[i] = null;
    this._matchEvent = { id, type: 'hit', side };
    this._syncMatchHud(true);
  }

  captureMatchResume() {
    if (!this._matchId || this.network?.isInMatch || this.training || this.state === GS.MENU || this.lobbyScene?.active) return null;
    const replay = this.state === GS.REPLAY;
    return { schema: 1, matchId: this._matchId, seq: this._hudSeq, eventId: this._hudEventId,
      rallyId: this._rallyId, serveId: this._serveId, swingId: this._swingId,
      stamina: this.stamina.map(s => ({ ...s })), pendingCredit: this._pendingCredit, creditedRally: this._creditedRally,
      score: this.score.slice(), server: this.server, servesLeft: this.servesLeft,
      phase: replay ? this.replayFrom || GS.POINT : this.state, winner: this.matchWinner || 0,
      demo: !!this.demoMode, free: !!this.freePlay, target: this.settings.targetScore, paused: !!this.paused,
      playerFace: this._playerFace === -1 ? -1 : 1,
      rally: this.rally, bestRally: this.bestRally, shotId: this.shotId,
      stateT: replay ? 0 : this.stateT, stateSimT: replay ? 0 : this.stateSimT,
      aiServeTimer: Math.max(0, this.aiServeTimer || 0), aiServeX: this.aiServeX || 0,
      aiSwingRemaining: Number.isFinite(this.aiSwingAt) ? this.aiSwingAt - this.strokeTime : 0,
      tossStartY: this.tossStartY || 0, tossApex: this.tossApex || 0,
      isServeBall: !!this.isServeBall, serveBounces: this.serveBounces, rallyBounces: this.rallyBounces.slice(), netTouched: !!this.netTouched,
      ball: { p: { ...this.ball.p }, v: { ...this.ball.v }, w: { ...this.ball.w }, q: { ...this.ball.q },
        live: replay ? false : !!this.ball.live, lastHitBy: this.ball.lastHitBy },
      aiWork: this._aiWork ? { side: -1, shotId: this._aiWork.shotId, rallyId: this._aiWork.rallyId,
        swingId: this._aiWork.swingId, paid: this._aiWork.paid,
        contacted: !!this._aiWork.contacted, finished: !!this._aiWork.finished } : null,
      contacts: this._matchContacts.map(c => c && { ...c, velocity: c.velocity && { ...c.velocity },
        angularVelocity: c.angularVelocity && { ...c.angularVelocity } }), whiffs: this._matchWhiffs.map(w => w && { ...w }),
      event: this._matchEvent && { ...this._matchEvent }, result: this._matchResult && { ...this._matchResult } };
  }

  _validateMatchResume(data) {
    if (!data || data.schema !== 1 || typeof data.matchId !== 'string' || !data.matchId || data.matchId.length > 128 ||
        data.playerFace !== undefined && data.playerFace !== 1 && data.playerFace !== -1) return null;
    const integer = n => Number.isSafeInteger(n) && n >= 0;
    const side = n => n === 1 || n === -1;
    const vector = v => v && ['x', 'y', 'z'].every(k => Number.isFinite(v[k]));
    if (!['seq', 'eventId', 'rallyId', 'serveId', 'swingId', 'rally', 'bestRally', 'shotId', 'serveBounces'].every(k => integer(data[k])) ||
        !Array.isArray(data.score) || data.score.length !== 2 || !data.score.every(integer) ||
        !Number.isInteger(data.target) || data.target < 1 || data.target > 999 || !side(data.server) ||
        ![1, 2].includes(data.servesLeft) || ![0, 1, -1].includes(data.winner) ||
        ![GS.SERVE_READY, GS.SERVE_TOSS, GS.RALLY, GS.POINT, GS.MATCH_END].includes(data.phase) ||
        !['demo', 'free', 'paused', 'isServeBall', 'netTouched'].every(k => typeof data[k] === 'boolean') ||
        !['stateT', 'stateSimT', 'aiServeTimer', 'tossStartY', 'tossApex'].every(k => Number.isFinite(data[k]) && data[k] >= 0) ||
        !Number.isFinite(data.aiSwingRemaining) || !Number.isFinite(data.aiServeX) ||
        !Number.isSafeInteger(data.creditedRally) || data.creditedRally < -1 || data.creditedRally > data.rallyId ||
        !(data.pendingCredit === null || data.pendingCredit === data.rallyId && data.pendingCredit > data.creditedRally &&
          !data.free && [GS.POINT, GS.MATCH_END].includes(data.phase) && data.result && side(data.result.who)) ||
        !Array.isArray(data.rallyBounces) || data.rallyBounces.length > 1000 || !data.rallyBounces.every(side) ||
        !data.ball || !['p', 'v', 'w'].every(k => vector(data.ball[k])) || !vector(data.ball.q) || !Number.isFinite(data.ball.q.w) ||
        typeof data.ball.live !== 'boolean' || ![0, 1, -1].includes(data.ball.lastHitBy) ||
        !Array.isArray(data.stamina) || data.stamina.length !== 2) return null;
    const stamina = data.stamina.map(s => Stamina.validateRestore(s));
    if (stamina.some(s => !s)) return null;
    const winner = !data.free && Math.max(...data.score) >= data.target && Math.abs(data.score[0] - data.score[1]) >= 2
      ? data.score[0] > data.score[1] ? 1 : -1 : 0;
    if (data.winner !== winner || data.phase === GS.MATCH_END && !winner || winner && ![GS.POINT, GS.MATCH_END].includes(data.phase)) return null;
    if (!Array.isArray(data.contacts) || data.contacts.length !== 2 || !Array.isArray(data.whiffs) || data.whiffs.length !== 2) return null;
    for (let i = 0; i < 2; i++) {
      const c = data.contacts[i], w = data.whiffs[i];
      if (c && (c.matchId !== data.matchId || c.side !== (i ? -1 : 1) || c.rallyId !== data.rallyId ||
          !integer(c.eventId) || c.eventId > data.eventId || !integer(c.swingId) || c.swingId > data.swingId ||
          !integer(c.shotId) || typeof c.stroke !== 'string' ||
          !['kmh', 'rps', 'energy', 'capacity'].every(k => Number.isFinite(c[k]) && c[k] >= 0) ||
          !['velocity', 'angularVelocity'].every(k => c[k] == null || vector(c[k])) ||
          c.energy > c.capacity || c.capacity > STAMINA_CONFIG.energyMax || typeof c.limited !== 'boolean' ||
          !['quality', 'sweet'].every(k => c[k] === null || Number.isFinite(c[k]) && c[k] >= 0 && c[k] <= 1) ||
          !['x', 'y'].every(k => c[k] === undefined || Number.isFinite(c[k])))) return null;
      if (w && (!integer(w.id) || w.id > data.eventId || !integer(w.swingId) || w.swingId > data.swingId)) return null;
    }
    if (data.event && (!integer(data.event.id) || data.event.id > data.eventId || typeof data.event.type !== 'string' || ![0, 1, -1].includes(data.event.side))) return null;
    if (data.result && (!integer(data.result.id) || data.result.id > data.eventId || ![0, 1, -1].includes(data.result.who) || typeof data.result.reason !== 'string')) return null;
    if (data.aiWork !== null && (!data.aiWork || data.aiWork.side !== -1 || data.aiWork.rallyId !== data.rallyId ||
        !integer(data.aiWork.shotId) || data.aiWork.shotId > data.shotId || !integer(data.aiWork.swingId) || data.aiWork.swingId > data.swingId ||
        !Number.isFinite(data.aiWork.paid) || data.aiWork.paid < 0 ||
        typeof data.aiWork.contacted !== 'boolean' || typeof data.aiWork.finished !== 'boolean')) return null;
    return { ...data, stamina, playerFace: data.playerFace ?? 1 };
  }

  /* --------------------------- match flow -------------------------- */
  startMatch(diff, resume = null) {
    return startMatchFlow(this, diff, resume);
  }
  startDemo(diff = 2) {
    this.career.stop();
    this.network.disconnect();
    this.freePlay = false;
    this._keepDemo = true;
    this.demoMode = true;
    this._demoPos = null;          // автопилот начинает наведение с чистого листа
    this.startMatch(diff);
  }
  stopDemo() {
    this.demoMode = false;
    this._demoGesture = null;
    this._demoPos = null;
    this.cancelInput && this.cancelInput();
    this.swipeReleasedAt = -Infinity;
  }
  restart() {
    if (this.state === GS.MENU || this.network.isInMatch ||
        (this.career.active && this.career.state !== 'MATCH')) return;
    this.startMatch(this.settings.difficulty);
  }

  returnToMenu(options = {}) {
    this.preview?.close(false);
    this.lobbyScene?.stop();
    this.endReplay(false);
    this.freePlay = false;
    this.stopTraining();
    /* Активный забег карьеры переживает выход из экрана матча (keepCareer):
     * сетка турнира и перки сохранены, игрок продолжает с экрана карьеры.
     * Все остальные пути в меню завершают забег как раньше. */
    if (options.keepCareer && this.career.isRunActive) this.career.save();
    else this.career.stop();
    this.network.disconnect();
    this.stopDemo();
    this.audio.stopAudience();
    this.ball.live = false;
    this._acc = 0;
    this.cancelInput && this.cancelInput();
    this.setState(GS.MENU);
    this.setSlowmoAllowed(true);
    this.slowmo.on = false; this.slowmo.active = false;
    this.timeScale = this.targetTimeScale = 1; this.slowmoUntil = 0;
    this.profile.save(true);
  }

  /* --------------------------- training ---------------------------- */
  get playerPaddleVisible() {
    return this.settings.showPlayerPaddle !== false;
  }
  /* Whether the player's own bat is DRAWN this frame. On touch devices the
   * bat is hidden during live match play (the finger and the capture ring
   * already say where it is, and the blade only occludes the ball), but it
   * comes back in replays, in the training preview/academy and in menus.
   * On desktop (fine pointer) it is always drawn, as before. The setting
   * above still wins over everything. */
  playerPaddleDrawn() {
    if (!this.playerPaddleVisible) return false;
    if (this.pointerFine !== false) return true;
    if (this.replayer?.on || this.preview?.active || this.training) return true;
    return !(this.state === GS.RALLY || this.state === GS.SERVE_READY ||
      this.state === GS.SERVE_TOSS || this.state === GS.POINT);
  }
  get playerActiveFace() { return this._equippedRacket === 'r-pan' ? 1 : this._playerFace === -1 ? -1 : 1; }
  startTraining(options = {}) {
    if (!findStroke(options.strokeId ?? 'DRIVE')) return false;
    this.lobbyScene?.stop();
    this.setSessionKind('practice');
    this.stopTraining();
    this.endReplay(false);
    this.shotJournal && this.shotJournal.reset();
    this.ui?.clearShotFeedback?.();
    this.watchdog && this.watchdog.reset();
    this.career.stop();
    this.network.disconnect();
    this.demoMode = false;
    this.freePlay = false;
    this._idleStill = false; this._pointBall = null; this._matchId = null;
    this.clearCordCaptureBoost();
    this.setSlowmoAllowed(true);
    this.timeScale = this.targetTimeScale = 1; this.slowmoUntil = 0;
    this.resetPaddle(true);
    this.score = [0, 0]; this.rally = 0; this.bestRally = 0;
    this.matchWinner = 0;
    this.messages.length = 0;
    this.audio.init(); this.audio.resume();
    this.training = new SimpleTrainer(this, options);
    this.training.begin();
    this.ui && this.ui.trainShow(this.training);
    if (typeof document !== 'undefined' && document.body) document.body.classList.add('is-playing');
    this._syncMatchHud(true);
    return true;
  }
  stopTraining() {
    if (this.training) this.training.quit();
    if (typeof document !== 'undefined' && document.body) document.body.classList.remove('is-playing');
  }

  setState(s) {
    if (s !== GS.MENU) this.lobbyScene?.stop();
    const previous = this.state;
    if (previous !== s) this.cancelPaddleTrick();
    this.state = s; this.stateT = 0; this.stateSimT = 0; if (this.paused) this.setPaused(false);
    this.syncAudioQuiet();
    if (this.debugRecording && previous !== s) this.logInput('state_change', { outcome: { from: previous, to: s } });
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.toggle('is-playing', s !== GS.MENU && s !== GS.MATCH_END);
    }
    if (previous !== s) this._syncMatchHud(true);
  }

  /* Pause only makes sense during a live rally or serve prep; leaving the play
     state (restart, match end) always clears it so the overlay can't stick. */
  syncAudioQuiet() {
    this.audio?.setQuiet?.(!!(this.paused || this.preview?.active || this._ttSleeping || this._audioQuietRequested || this.state === GS.MENU));
  }

  setPaused(v) {
    if (this.preview?.active) return this.paused;
    const play = this.state === GS.RALLY || this.state === GS.SERVE_READY ||
                 this.state === GS.SERVE_TOSS || this.state === GS.POINT;
    const wasPaused = !!this.paused, next = !!v && play;
    if (next && !wasPaused && this.debugRecording && typeof this.captureDiagnosticFrame === 'function') {
      try { this.captureDiagnosticFrame(); }
      catch (e) { this.diagnosticIssue('screenshot', e && e.message || e, e && e.stack); }
    }
    this.paused = next;
    this.syncAudioQuiet();
    if (this.paused && !wasPaused && this.cancelInput) this.cancelInput('pause');
    if (this.paused && !wasPaused) this._cancelPlayerWork();
    /* world стоит, а кадр паузы всё равно рисуется: застывшую на полугасании
     * пульсу видно как артефакт, а после resume она бы «догорела» заново */
    if (this.paused) this.clearContactFlashes();
    if (this.debugRecording && wasPaused !== this.paused) this.logInput('pause', { outcome: { paused: this.paused, requested: !!v } });
    if (typeof document !== 'undefined' && document.body)
      document.body.classList.toggle('is-paused', this.paused);
    if (wasPaused !== this.paused) this._syncMatchHud(true, 'pause');
  }

  /** Гасит контактные вспышки синхронно (пауза, сон, потеря контекста, replay,
   *  reduced motion). Книга дедупликации НЕ трогается: тот же shotId не должен
   *  родить пульсу второй раз после resume. */
  clearContactFlashes() {
    if (this.contactFlashes) this.contactFlashes.length = 0;
  }

  /** Пульса живёт в НЕЗАМЕДЛЕННОМ времени матча: `now` всегда Game.time, а не
   *  strokeTime и не масштабированный dt, иначе слоу-мо растягивало бы вспышку. */
  ageContactFlashes(now) {
    const arr = this.contactFlashes;
    if (!arr) return;
    for (let i = arr.length - 1; i >= 0; i--) {
      if (now - arr[i].birth >= arr[i].life) arr.splice(i, 1);
    }
  }

  msg(text, dur = 1.4, col = '#fff', big = false) {
    this.messages.push({ text: ET(text), t: 0, dur, col, big });
    if (this.messages.length > 4) this.messages.shift();
  }

  /* Cancel temporary net-cord assistance before changing capture modes. */
  clearCordCaptureBoost() {
    if (!this._cordForgiveUntil) return;
    this._cordForgiveUntil = 0;
    if (typeof setCaptureForgiveness === 'function') {
      setCaptureForgiveness(Number.isFinite(this._cordBaseForgive) ? this._cordBaseForgive : 1);
    }
    this._cordBaseForgive = 1;
  }

  /* --------------------------- serving ----------------------------- */
  prepServe() {
    if (this.matchWinner) return false;
    this.cancelInput?.('serve');
    this._cancelPlayerWork();
    if (this._matchId) {
      if (this._pendingCredit !== null && this._pendingCredit > this._creditedRally) {
        if (this.staminaEnabled()) this.stamina = this.stamina.map(state => {
          const energy = Math.min(Stamina.capacity(state), state.energy + STAMINA_CONFIG.pointRecovery);
          return { ...state, energy, low: energy < STAMINA_CONFIG.lowEnter - 1e-9 ||
            energy <= STAMINA_CONFIG.lowExit + 1e-9 && state.low };
        });
        this._creditedRally = this._pendingCredit;
      }
      this._pendingCredit = null;
      this._rallyId++; this._serveId++;
      this._matchContacts = [null, null]; this._matchWhiffs = [null, null]; this._matchResult = null;
      this._playerWork = this._aiWork = null;
    }
    const toss = STROKE_CONFIG.serve.toss;
    this._pointBall = null;
    const s = this.server;
    const b = this.ball;
    const x = s > 0 ? 0 : simSym(toss.readyXJitter);
    V3.set(b.p, x, PH.TABLE_Y + toss.readyHeight, s * (PH.T_HALF_LEN + toss.readyEndMargin));
    V3.zero(b.v); V3.zero(b.w); Q.identity(b.q);
    b.live = false; b.hist.length = 0; b.lastHitBy = 0; b.trailStroke = null; this.netTouched = false;
    b.trailGrade = null; b.golden = null;
    /* Новая генерация подачи — чистим и дедупликацию вспышек: числовой
     * shotId после resetMatch повторяется, и без сброса первый контакт
     * подачи молча пропал бы как «уже показанный». */
    this.clearContactFlashes();
    if (this._contactFlashSeen) this._contactFlashSeen.clear();
    this.rallyBounces.length = 0;
    this.serveBounces = 0;
    this.isServeBall = true;
    this._footZ = PADDLE_STANCE_Z;
    this.clearCordCaptureBoost();
    // Clear the last gesture, not the player's position or pointer binding.
    this.resetPaddle();
    if (s > 0) parkServeBall(b.p, this.player, this.settings.hand);
    this.setState(GS.SERVE_READY);
    this.audio.resetRally();
    this.recorder.begin(this.time, s);
    this.moments.beginRally(this.time, this.score);
    this.ai.setPressure(this.score[1], this.score[0], this.settings.targetScore);
    if (s < 0) {
      this.aiServeTimer = simRnd(...toss.aiReadyDelay);
      /* точка подачи выбирается один раз на подачу — умеренно у края или
       * по центру, НИКОГДА с последней позиции розыгрыша */
      this.aiServeX = simSym(toss.aiServeXJitter);
    }
    this._syncMatchHud(true, 'serve', this.server);
  }
  startToss() {
    // A queued toss waits for an explicitly requested reset, never starts one.
    if (this.recenterT > 0) { this.tossQueued = true; this.tossQueuedAt = this.time; return; }
    this.tossQueued = false;
    this._paddleHold = null;
    const b = this.ball;
    const pad = this.player;
    this._serveOrigin = V3.clone(pad.pos);
    const toss = STROKE_CONFIG.serve.toss;
    // ITTF requires a near-vertical toss of at least 16 cm; we throw ~30 cm
    parkServeBall(b.p, pad, this.settings && this.settings.hand);
    /* Высота подброса из калибровки: 2.10..2.85 м/с throw (нейтраль 0.45 →
     * прежние ~2.45). Выше — больше времени на замах, ниже — быстрее темп. */
    const tossK = (this._cal && Number.isFinite(this._cal.tossHeight)) ? clamp(this._cal.tossHeight, 0, 1) : toss.calibrationDefault;
    V3.set(b.v, simSym(toss.lateralJitter), toss.speed + tossK * toss.speedSpan + simRnd(0, toss.speedJitter), simSym(toss.lateralJitter));
    this.tossStartY = b.p.y;
    this.tossApex = b.p.y;
    V3.zero(b.w);
    b.live = true;
    this.isServeBall = true;
    this.setState(GS.SERVE_TOSS);
    this.audio.ui('toss');
  }

  /** How many reference pixels one centimetre at the meeting point is on THIS screen and camera:
   *  kx/ky = local px per cm ÷ MATCH_RULES.zoneRefPxPerCm. The contact gate multiplies its reference
   *  px by these, so it covers the same patch of space round the ball whatever the phone or preset. */
  contactGateScale(p, rect) {
    if (!p || MATCH_RULES.zoneScale !== 'world') return null;
    const W = rect && rect.width, H = rect && rect.height;
    if (!(W > 0) || !(H > 0)) return null;
    const c = this.project(p, {}); if (!c || !c.ok) return null;
    const cx = c.x, cy = c.y;
    const ax = this.project({ x: p.x + .05, y: p.y, z: p.z }, {}), ay = this.project({ x: p.x, y: p.y + .05, z: p.z }, {});
    if (!ax || !ax.ok || !ay || !ay.ok) return null;
    const pxX = Math.hypot((ax.x - cx) * W, (ax.y - cy) * H) / 5, pxY = Math.hypot((ay.x - cx) * W, (ay.y - cy) * H) / 5;
    if (!(pxX > 0) || !(pxY > 0)) return null;
    return { kx: pxX / MATCH_RULES.zoneRefPxPerCmX, ky: pxY / MATCH_RULES.zoneRefPxPerCmY, pxX, pxY };
  }

  /** Multi-anchor 3D post-bounce strike corridor for the current frame. */
  strikeCorridor() {
    const b = this.ball, pad = this.player;
    if (!b || !b.live || b.lastHitBy !== -1 || this.state !== GS.RALLY) return null;
    const frozen = false;
    // In a frozen lesson frame/time do not advance, but the player can still
    // move the paddle (and lessons can reposition the ball). The corridor's
    // pad anchor and path must not be cached across those changes.
    const frozenKey = frozen ? [b.p.x, b.p.y, b.p.z, b.v.x, b.v.y, b.v.z,
      b.w.x, b.w.y, b.w.z, pad?.pos?.z,
      !!(this.rallyBounces && this.rallyBounces.some(s => s > 0))].join('|') : null;
    if (this._scFrame === this.frame && this._scTime === this.time &&
        this._scFrozen === frozen && (!frozen || this._scFrozenKey === frozenKey)) return this._sc;
    this._scFrame = this.frame; this._scTime = this.time;
    this._scFrozen = frozen; this._scFrozenKey = frozenKey;
    this._sc = solveStrikeCorridor(b, pad, this.rallyBounces, predict, {
      tableY: PH.TABLE_Y,
      stanceZ: PADDLE_STANCE_Z,
      minStepInZ: PADDLE_LIMITS.zStepIn,
      maxReachZ: PADDLE_LIMITS.zFar,
      allowVolley: frozen,
    });
    return this._sc;
  }

  /** Admit the early backswing or a hold in the original serve oval only
   *  once the toss enters its legal falling window. */
  promotePendingServeZone() {
    const sw = this.swipe;
    const pz = sw && sw.pressZone;
    if (!pz || pz.accepted) return false;
    if (this.state !== GS.SERVE_TOSS || this.server !== 1 || !this.ball || this.ball.lastHitBy !== 0) return false;
    const rise = this.tossRiseNow();
    if (!(this.ball.v && this.ball.v.y < 0 && rise >= MATCH_RULES.serveTossMinRise - 1e-6)) return false;
    if (pz.pendingServeDrop || this.ownsServeHold()) {
      pz.accepted = true;
      pz.reason = null;
      pz.pendingServeDrop = false;
      pz.tossRise = rise;
      if (this.shotJournal && typeof this.shotJournal.promotePress === 'function') {
        this.shotJournal.promotePress(sw.gestureId, pz);
      }
      return true;
    }
    /* The serve press zone used to be evaluated ONLY at pointerdown. A press
     * that landed outside the oval while the toss was still rising (or simply
     * not aligned with the early-swipe window) was rejected once and never
     * re-checked — from that position/timing the serve was impossible until
     * the next point. Now that the ball is legally falling, re-evaluate the
     * serve zone at the CURRENT pointer position and admit the gesture if the
     * finger is inside it now. */
    if (!pz.serving || !this.pointer) return false;
    const rect = this.canvas ? this.canvas.getBoundingClientRect() : { width: pz.vw || 390, height: pz.vh || 844 };
    const z = pressZoneForBall(this.ball, this.pointer, rect.width, rect.height, {
      project: point => this.project(point, {}),
      pointerType: pz.pointerType || 'touch',
      referenceWorld: this.player && this.player.pos,
      kind: 'serve', tossApex: this.tossApex, tossStartY: this.tossStartY, tableY: PH.TABLE_Y,
    });
    if (!z || !z.accepted) return false;
    const keep = { pressX: pz.pressX, pressY: pz.pressY, vw: pz.vw, vh: pz.vh,
      pointerId: pz.pointerId, pointerType: pz.pointerType, pressT: pz.pressT,
      pressContactable: pz.pressContactable, shotId: pz.shotId, serving: pz.serving,
      tapAtPress: pz.tapAtPress, domTimestamp: pz.domTimestamp };
    Object.assign(pz, z, keep, { accepted: true, reason: null, tossRise: rise });
    if (this.shotJournal && typeof this.shotJournal.promotePress === 'function') {
      this.shotJournal.promotePress(sw.gestureId, pz);
    }
    return true;
  }

  /** Promote a deep low-started topspin backswing ONLY when it began on the
   *  ball's lateral line (`|across| <= 1.15 * sidePx`) and the active upward
   *  stroke physically sweeps inside the live 3D strike corridor. */
  promotePendingRallyBackswing(n) {
    const sw = this.swipe;
    const pz = sw && sw.pressZone;
    if (!pz || pz.accepted || !pz.pendingBackswing || !n) return false;
    if (this.state !== GS.RALLY || !this.ball || !this.ball.live || this.ball.lastHitBy !== -1 || pz.shotId !== this.shotId) return false;
    if (!sw.m || !(sw.m.dy < -0.04)) return false;
    const rect = this.canvas ? this.canvas.getBoundingClientRect() : { width: pz.vw || 390, height: pz.vh || 844 };
    const corridor = this.strikeCorridor();
    if (!corridor || !corridor.valid) return false;
    const liveZone = evaluateContactZone(
      corridor,
      this.ball,
      n,
      rect.width,
      rect.height,
      point => this.project(point, {}),
      point => this.contactGateScale(point, rect),
      {
        pointerType: pz.pointerType || 'touch',
        frozen: false,
        referenceWorld: this.player && this.player.pos,
      }
    );
    if (!liveZone || !liveZone.accepted) return false;
    pz.accepted = true;
    pz.reason = null;
    pz.pendingBackswing = false;
    pz.x = liveZone.x; pz.y = liveZone.y;
    pz.worldTarget = liveZone.worldTarget;
    if (liveZone.worldTarget && Number.isFinite(liveZone.worldTarget.z)) {
      this._footZ = clamp(liveZone.worldTarget.z, PADDLE_LIMITS.zStepIn, PADDLE_LIMITS.zFar);
    }
    if (this.shotJournal && typeof this.shotJournal.promotePress === 'function') {
      this.shotJournal.promotePress(sw.gestureId, pz);
    }
    return true;
  }

  /** Where (and in how long) the incoming ball meets the plane the bat stands
   *  on (or the multi-anchor strike corridor's primary intercept when the ball
   *  dies short of the baseline). One cached prediction per simulated frame. */
  contactPrediction() {
    const b = this.ball, pad = this.player;
    if (!b.live || b.lastHitBy !== -1 || !(b.v.z > .08 || (b.p.z > 0.15 && b.v.z > -0.35)) || this.state !== GS.RALLY) return null;
    const frozen = !!this.training?.frozen;
    const expected = this.training?.S?.check?.context;
    // Frozen lessons keep frame/time fixed while the player can move and the
    // training state can change. Keep cached predictions only for identical
    // inputs, including the contact plane and lesson eligibility rules.
    const frozenKey = frozen ? [b.p.x, b.p.y, b.p.z, b.v.x, b.v.y, b.v.z,
      b.w.x, b.w.y, b.w.z, pad?.pos?.z, this._footZ, this.settings?.hand,
      !!(this.rallyBounces && this.rallyBounces.some(s => s > 0)),
      !!expected, expected?.forehand, expected?.overTable, expected?.maxHeight,
      expected?.incomingTop, expected?.incomingSpeed].join('|') : null;
    if (this._cpFrame === this.frame && this._cpTime === this.time &&
        this._cpFrozen === frozen && (!frozen || this._cpFrozenKey === frozenKey)) return this._cp;
    this._cpFrame = this.frame; this._cpTime = this.time;
    this._cpFrozen = frozen; this._cpFrozenKey = frozenKey;
    const o = this._cpOut || (this._cpOut = {});
    if (expected) {
      const sc = this.strikeCorridor();
      const sample = sc?.valid && sc.samples.find(p => p.z >= PADDLE_LIMITS.zStepIn && p.z <= PADDLE_LIMITS.zFar &&
        (!expected.overTable || Math.abs(p.z) < PH.T_HALF_LEN - .02 && Math.abs(p.x) < PH.T_HALF_WID) &&
        (!Number.isFinite(expected.maxHeight) || p.y - PH.TABLE_Y < expected.maxHeight) &&
        (expected.forehand !== false || paddleForehand(p.x, this.settings.hand) === false));
      this._cp = null;
      if (!sample) return null;
      let p = b.p, v = b.v, w = b.w, t = 0;
      if (sample.t > 0) {
        predict(b.p, b.v, b.w, { dt: PHYS_DT, maxT: sample.t + PHYS_DT * 2,
          stopZ: sample.z, stopDir: 1, stopAtPlane: true, out: o });
        if (!o.reach || o.hitNet || o.diverged) return null;
        p = o.reach; v = o.endV; w = o.endW; t = o.reachT;
      }
      if (!trainingContactEligible({ ...p, speed: V3.len(v), spin: measureShotSpin(w, v),
        forehand: paddleForehand(p.x, this.settings.hand) }, expected)) return null;
      this._cp = { p: V3.clone(p), v: V3.clone(v), w: V3.clone(w), t };
      return this._cp;
    }
    o.reach = null;
    const stopPlane = Number.isFinite(this._footZ) ? clamp(this._footZ, PADDLE_LIMITS.zStepIn, PADDLE_LIMITS.zFar) : pad.pos.z;
    predict(V3.clone(b.p), V3.clone(b.v), V3.clone(b.w),
      { dt: PHYS_DT, maxT: 1.6, stopZ: stopPlane,
        stopDir: 1, stopAtPlane: true, out: o });
    if (o.reach && Number.isFinite(o.reachT)) {
      this._cp = { p: { x: o.reach.x, y: o.reach.y, z: o.reach.z }, t: o.reachT };
      return this._cp;
    }
    const sc = this.strikeCorridor();
    this._cp = sc && sc.valid && sc.primary
      ? { p: { x: sc.primary.x, y: sc.primary.y, z: sc.primary.z }, t: sc.primary.t }
      : null;
    return this._cp;
  }

  /* ---------------------------- scoring ---------------------------- */
  awardPoint(who, reason) {
    return awardMatchPoint(this, who, reason);
  }
  capturePointBall() {
    const b = this.ball;
    this._pointBall = { p: V3.clone(b.p), v: V3.clone(b.v), w: V3.clone(b.w),
      q: b.q ? Q.copy(Q.new(), b.q) : Q.new(), settled: false };
  }

  /** The finished ball is scenery, not a second rally: use the same collision
   * primitives, but never call scoring, paddle, journal or replay handlers. */
  advancePointBall(dt) {
    const b = this._pointBall;
    if (!b || b.settled || this.replayer?.on ||
        (this.state !== GS.POINT && this.state !== GS.MATCH_END) || !(dt > 0) || !Number.isFinite(dt)) return;
    const n = Math.ceil(Math.min(dt, .1) / PHYS_DT), step = Math.min(dt, .1) / n;
    const prev = this._pointBallPrev || (this._pointBallPrev = V3.new());
    const hit = this._pointBallHit || (this._pointBallHit = { x: 0, y: 0, z: 0 });
    for (let i = 0; i < n && !b.settled; i++) {
      V3.copy(prev, b.p);
      integrateBall(b.p, b.v, b.w, step);
      Q.integrate(b.q, b.q, spinVisualRate(b.w, this._spinVis || (this._spinVis = V3.new())), step);
      if (b.v.y < 0) {
        const tb = tableContact(prev.x, prev.y, prev.z, b.p.x, b.p.y, b.p.z, hit);
        if (tb) {
          const speed = -b.v.y;
          b.p.x = tb.x; b.p.y = tb.y; b.p.z = tb.z;
          bounceTable(b.p, b.v, b.w);
          if (speed > .3) this.audio?.hitTable?.(speed, { x: b.p.x, y: PH.TABLE_Y, z: b.p.z });
          if (speed < .15 && V3.len(b.v) < .2) { V3.zero(b.v); V3.zero(b.w); b.settled = true; }
        }
      }
      const nk = netContactStep(prev.x, prev.y, prev.z, b.p.x, b.p.y, b.p.z, hit);
      if (nk === 2) clipTape(b.p, b.v, b.w);
      else if (nk === 1) bounceNet(b.p, b.v, b.w, Math.sign(prev.z) || 1);
      if (b.p.y <= PH.R && b.v.y < 0) {
        const speed = V3.len(b.v);
        b.p.y = PH.R;
        impactSphere(b.v, b.w, N_UP, ZERO3, PH.E_FLOOR, PH.MU_FLOOR, 0);
        if (speed > .3) this.audio?.hitFloor?.(speed);
        if (V3.len(b.v) < .2) { V3.zero(b.v); V3.zero(b.w); b.settled = true; }
      }
    }
  }

  onBounce(side, speed, info) {
    if (this.ball.lastHitBy === 1 && this.shotJournal) this.shotJournal.bounce(side, this.time);
    const impactSpeed = Number.isFinite(info?.impactSpeed) ? info.impactSpeed : speed;
    this.audio.hitTable(impactSpeed, { x: this.ball.p.x, y: PH.TABLE_Y, z: this.ball.p.z });
    this.addMark(this.ball.p.x, this.ball.p.z, speed);
    this.emitParticles(this.ball.p.x, PH.TABLE_Y + 0.005, this.ball.p.z,
      4 + (speed > 9 ? 4 : 0), 0.5 + speed * 0.06, 0.26, 0.016, 1, 1, 0.92, { x: 0, y: 0.7, z: 0 });
    this.shakeIt(clamp(speed / 46, 0, 0.26), V3.new(0, 1, 0));

    const lh = this.ball.lastHitBy;
    this.rallyBounces.push(side);
    if (this.debugRecording) this.logInput('bounce', { outcome: { side, speed, lastHitBy: lh,
      edge: info && Number.isFinite(info.edge) ? info.edge : null } });
    this.recorder.addBounce(side, this.ball.p.x, this.ball.p.z, lh);
    if (this.watchdog) this.watchdog.tableContact({ time: this.time, side,
      edge: info && Number.isFinite(info.edge) ? info.edge : 0,
      edgeAxis: info && info.edgeAxis ? info.edgeAxis : null, speed });

    if (this.isServeBall) {
      this.serveBounces++;
      /* Before the strike `lastHitBy` is 0, and `-lh` is also 0 — which
       * `awardPoint` reads as "the AI won the point". A toss that bounced on
       * the server's own table (a fault) therefore gave the point to the AI
       * even when the AI was the server. Resolve 0 to the actual server. */
      const server = lh === 0 ? this.server : lh;
      if (this.serveBounces === 1) {
        if (side !== server) { this.awardPoint(-server, 'ОШИБКА ПОДАЧИ'); return; }
        if (lh === 0) { this.awardPoint(-server, 'ОШИБКА ПОДАЧИ'); return; }
      } else if (this.serveBounces === 2) {
        if (side !== -server) { this.awardPoint(-server, 'ОШИБКА ПОДАЧИ'); return; }
        if (this.netTouched) {
          if (this.training) this.training.onFault(0, 'LET'); else this.letServe();
          return;
        }
        this.isServeBall = false;      // serve is good, normal rally from here
        this.rallyBounces.length = 0;
        this.rallyBounces.push(side);  // ...and the receiver's half HAS been touched
      }
      this.training?.onBounce(side, lh);
      return;
    }

    if (side === lh) {
      /* The ball bounced back onto the hitter's own half. If it had ALREADY
       * touched the opponent's court, that was a legal return and the
       * opponent failed to play it (ITTF 2.10.1): the point belongs to the
       * hitter, not against them. Only a ball that never crossed is a
       * 「did not go over」 fault. */
      const crossed = this.rallyBounces.filter((s) => s === -lh).length > 0;
      if (crossed) { this.awardPoint(lh, lh > 0 ? 'ОЧКО! СОПЕРНИК НЕ ДОСТАЛ' : 'ВЫ НЕ ДОСТАЛИ МЯЧ'); return; }
      this.awardPoint(-lh, lh > 0 ? 'МЯЧ НЕ ПЕРЕЛЕТЕЛ' : 'СОПЕРНИК НЕ ПЕРЕЛЕТЕЛ');
      return;
    }
    // second bounce on the receiver's side -> the receiver failed to return
    const onRecv = this.rallyBounces.filter((s) => s === -lh).length;
    if (onRecv >= 2) {
      this.awardPoint(lh, lh > 0 ? 'ОЧКО! СОПЕРНИК НЕ ДОСТАЛ' : 'ВЫ НЕ ДОСТАЛИ МЯЧ');
    } else this.training?.onBounce(side, lh);
  }

  /** A ball that has stopped on the table is out of play. Resolved by the
   *  same rule the floor uses: whoever failed to make the return loses. */
  settleDeadBall() {
    const b = this.ball, lh = b.lastHitBy;
    b.live = false;
    if (this.isServeBall) { this.awardPoint(-this.server, 'ПОДАЧА НЕ ВЫПОЛНЕНА'); return; }
    if (lh === 0) return;
    const onRecv = this.rallyBounces.filter((s) => s === -lh).length;
    if (onRecv >= 1) this.awardPoint(lh, lh > 0 ? 'ОЧКО! СОПЕРНИК НЕ ДОСТАЛ' : 'ВЫ НЕ ДОСТАЛИ МЯЧ');
    else this.awardPoint(-lh, lh > 0 ? 'МЯЧ НЕ ПЕРЕЛЕТЕЛ' : 'СОПЕРНИК НЕ ПЕРЕЛЕТЕЛ');
  }

  onFloor() {
    const lh = this.ball.lastHitBy;
    this.audio.hitFloor(V3.len(this.ball.v));
    if (this.state === GS.POINT || this.state === GS.MATCH_END) { this.ball.live = false; return; }
    if (this.isServeBall && this.serveBounces < 2) {
      this.awardPoint(-lh || -this.server, lh === 0 ? 'ПОДАЧА НЕ ВЫПОЛНЕНА' : 'ОШИБКА ПОДАЧИ');
      return;
    }
    const bouncedOnReceiver = this.rallyBounces.some((s) => s === -lh);
    if (!bouncedOnReceiver && lh !== 0) {
      const inNet = this.netTouched;
      this.awardPoint(-lh, inNet ? (lh > 0 ? 'В СЕТКУ' : 'СОПЕРНИК В СЕТКУ')
        : (lh > 0 ? 'АУТ' : 'СОПЕРНИК В АУТЕ'));
    } else {
      this.awardPoint(lh, lh > 0 ? 'ОЧКО!' : 'ОЧКО СОПЕРНИКУ');
    }
  }

  addMark(x, z, speed) {
    if (this.reducedMotion) return;
    this.marks.push({ x, z, t: 0, life: 1.5, s: clamp(0.05 + speed * 0.004, 0.05, 0.12) });
    if (this.marks.length > 14) this.marks.shift();
  }

  emitParticles(...args) {
    if (!this.reducedMotion) this.particles.burst(...args);
  }

  shakeIt(amount, dir) {
    if (this.reducedMotion) return;
    this.shake = Math.min(1.1, this.shake + amount);
    if (dir) V3.copy(this.shakeDir, V3.norm(dir, dir));
  }

  /* -------------------------- impact events ------------------------ */
  /* Grade the INPUT of the hit, not the stroke class:
   *  placeErr  = how far the press started from the ideal meeting point;
   *  timingErr = how far the fastest part of the swipe was from the contact.
   *  Green needs BOTH to be truly human-hard (≈<25 px, ≈<50 ms) — that is
   *  the shot that should (almost) always be a point. */
  hitInputGrade(metrics) {
    const pz = this.swipe.pressZone, S = this.swipe.samples;
    // A click is a deliberately simple return, not a failed swipe and not an
    // "ideal" power shot with its near-guaranteed winner bonus.
    const m = metrics || (this.swipe.active ? this.swipe.m : this.swipe.lastReleased);
    if (pz && pz.accepted && m && m.tap) return 'yellow';
    if (!pz || pz.accepted !== true || !Number.isFinite(pz.distancePx) || !S || S.length < 3) return 'red';
    let peak = 0, peakT = null;
    for (let i = 1; i < S.length; i++) {
      const dt = S[i].t - S[i - 1].t;
      if (dt <= 0) continue;
      const v = Math.hypot(S[i].x - S[i - 1].x, S[i].y - S[i - 1].y) / dt;
      if (v > peak) { peak = v; peakT = S[i].t; }
    }
    const timingErr = peakT === null ? 1 : Math.abs(this.time - peakT);
    const placeErr = pz.distancePx;
    /* "идеальное движение" на мыши и на пальце — это не 50 мс ровно. Окна
     * подняты до стабильно программируемых значений: зелёный — ≈<60 мс и
     * ≈<26 px, жёлтый — ≈<140 мс и ≈<48 px. Механика награды не меняется:
     * зелёный всё так же почти всегда гол, просто стал достижимым. */
    if (placeErr <= 26 && timingErr <= .06) return 'green';
    if (placeErr <= 48 && timingErr <= .14) return 'yellow';
    return 'red';
  }

  applyHit(side, racket, contactP, quality, info) {
    return applyMatchHit(this, side, racket, contactP, quality, info);
  }
  punchSlowmo(scale, dur) {
    if (typeof gameplayCalibrationLocked === 'function' && gameplayCalibrationLocked(this)) return;
    this.targetTimeScale = clamp(Number.isFinite(scale) ? scale : 1, 0.1, 1);
    this.slowmoUntil = this.time + dur;
  }

  /* ------------------------- player slow-mo ------------------------ *
   * Bullet time for the player, and only for the player. It is a
   * reaction aid, not a way to win: the ball slows, but so does the
   * opponent's racket and your own swing window, so the shot you
   * produce is the shot you produce. It is switched off entirely in
   * career tournaments and online matches, where the score counts. */
  setSlowmoHold(v) {
    const S = this.slowmo;
    if (v && !this.slowmoAvailable()) return;
    S.on = !!v;
    if (S.on && !S.active) this.audio.slowIn && this.audio.slowIn();
  }

  slowmoAvailable() {
    const S = this.slowmo;
    return this.settings.slowmoPlayer !== false && S.allowed && !this.training &&
      (this.state === GS.RALLY || this.state === GS.SERVE_TOSS || this.state === GS.SERVE_READY);
  }

  updateSlowmo(dtReal) {
    const S = this.slowmo;
    if (typeof gameplayCalibrationLocked === 'function' && gameplayCalibrationLocked(this)) {
      S.on = S.active = false; this.inspectSlowmo = false; this.slowmoUntil = 0; this.targetTimeScale = 1; return;
    }
    const want = S.on && this.slowmoAvailable() && S.energy > 0.015;
    if (want) {
      S.energy = Math.max(0, S.energy - dtReal * 0.40);     // ~2.5 s from full
      S.used += dtReal;
    } else {
      S.energy = Math.min(1, S.energy + dtReal * 0.09);     // ~11 s to refill
      S.on = S.on && S.energy > 0.015;                      // ran dry → release
    }
    if (this.inspectSlowmo &&
      (this.state === GS.RALLY || this.state === GS.SERVE_TOSS || this.state === GS.SERVE_READY)) {
      const depth = this._calValues.slowmoDepth;
      S.active = true; this.targetTimeScale = depth; return;
    }
    S.active = want;
    if (want) { this.targetTimeScale = 0.34; this.slowmoUntil = 0; }
    else if (!this.slowmoUntil) this.targetTimeScale = 1;
  }

  /* Инспекторское замедление: свободный тумблер «разобрать траекторию
   * удара». В отличие от боевого слоу-мо не тратит энергию и не отпускает
   * само; работает в розыгрыше и на подаче, между розыгрышами скорость
   * обычная. Честность та же, что у боевого режима: allowed=false
   * (карьерные турниры, онлайн) закрывает и этот переключатель. */
  setInspectSlowmo(on) {
    this.inspectSlowmoRequested = !!on;
    const ok = this.slowmo && this.slowmo.allowed &&
      !(typeof gameplayCalibrationLocked === 'function' && gameplayCalibrationLocked(this)) && !(this.network && this.network.isInMatch);
    this.inspectSlowmo = !!on && ok;
    if (this.debugRecording) this.logInput('slowmo', { outcome: { requested: !!on, enabled: this.inspectSlowmo, allowed: !!ok } });
    return this.inspectSlowmo;
  }

  /** Career tournaments and online matches call this with false. */
  setSlowmoAllowed(v) {
    this.slowmo.allowed = !!v && !(typeof gameplayCalibrationLocked === 'function' && gameplayCalibrationLocked(this));
    if (!this.slowmo.allowed) { this.setSlowmoHold(false); this.inspectSlowmo = false; }
  }

  setSessionKind(kind) {
    if (!['free', 'practice', 'ranked', 'career', 'check', 'online'].includes(kind)) return false;
    if (this.preview && this.preview.active) this.preview.close(false);
    if (kind !== this.sessionKind) { this.inspectSlowmoRequested = false; this.inspectSlowmo = false; }
    this.sessionKind = kind;
    /* Atmosphere follows the session: the arena reads a ranked match, a
     * drill and a career run as different places, by light and sky colour
     * only — geometry and the calibrated table stay untouched. */
    if (this.scene && this.scene.setMood) this.scene.setMood(kind);
    if (typeof refreshGameCalibrationPolicy === 'function') refreshGameCalibrationPolicy(this);
    return true;
  }

  /* --------------------------- settings ---------------------------- */

  changePaddlePreference(key, value) {
    const choices = { hand: ['left', 'right'], grip: ['shakehand', 'penhold'] };
    if (!choices[key] || !choices[key].includes(value)) return false;
    if (this.settings[key] === value) return true;
    this.settings[key] = value;
    if (this.paddleMotion) this.paddleMotion.reset();
    if (this.followThrough) this.followThrough.active = false;
    if (this.swipe) this.swipe.cancel();
    this.pointerDown = false; this.swipeReleasedAt = -Infinity;
    this._prep = 0; this.liveStroke = null; this._settlePaddleFace = true;
    if (this._paddleHold) this.holdPaddlePose();
    this.player.forehand = paddleForehand(this.player.pos.x, this.settings.hand);
    return true;
  }

  /** Ракета бота для уровня: реальный набор blade/rubber из 84_racket.js,
   *  физика которого идёт в impactRacket вместе с ракеткой игрока.
   *  Смена уровня перестраивает снаряжение, как реальный соперник был бы
   *  на другом ракетке — характер бота масштабируется вместе с уровнем. */
  buildAiEquipment(levelIndex) {
    const eq = AI_EQUIPMENT[clamp(Math.round(Number(levelIndex)) || 0, 0, AI_EQUIPMENT.length - 1)]
      || AI_EQUIPMENT[0];
    return new Equipment(eq.blade, eq.fh, eq.bh);
  }

  setDifficulty(idx) {
    /* Уровень приходит из UI и оболочки — иногда строкой; мусор не должен
     * записать в профиль NaN и оставить бота без уровня. */
    const n = Math.round(Number(idx));
    this.settings.difficulty = Number.isFinite(n)
      ? clamp(n, 0, AI_LEVELS.length - 1)
      : this.settings.difficulty;
    this.ai.setLevel(this.settings.difficulty);
    this.aiEquip = this.buildAiEquipment(this.settings.difficulty);
    return this.settings.difficulty;
  }

  /* ------------------------- difficulty trend ---------------------- */
  /** Адаптация бота между матчами: −1 (игрок всё проигрывает) … +1 (выигрывает).
   *  Внутри розыгрыша не меняется никогда; WTF ограничен ±2 % внутри AI. */
  setAiTrend(v) {
    this.aiTrend = clamp(Number(v) || 0, -1, 1);
    this.ai.setTrend(this.aiTrend);
    return this.aiTrend;
  }

  /** Тренд из последних матчей своего профиля (автономное меню движка). */
  trendFromHistory() {
    const d = this.profile && this.profile.data;
    const h = d && Array.isArray(d.aiHistory) ? d.aiHistory.slice(-10) : [];
    if (h.length < 3) return 0;
    const w = h.reduce((n, x) => n + (x ? 1 : 0), 0), l = h.length - w;
    return clamp((w - l) / h.length, -1, 1);
  }

  /* --------------------------- equipment --------------------------- */

  /** Paddle materials for the equipped racket. Cached: the workshop is a
   *  menu, not a per-frame cost. The faces stay red and black (ITTF 2.04.8
   *  — a bat must have two differently coloured faces), and what the shop
   *  sells is the frame: the wood, the grip and the shade. */
  paddleMats(S, eq) {
    const e = eq || this.equip;
    if (!e) return null;
    const c = e.colours;
    const key = e.bladeId + '|' + e.fhId + '|' + e.bhId + '|' + (e._tintKey || '');
    this._eqCache = this._eqCache || {};
    if (this._eqCache[key]) return this._eqCache[key];
    const ma = S.mat;
    const tint = (col, base, k) => [0, 1, 2].map((i) => base.color[i] * (1 - k + k * col[i] * 2.2));
    this._eqMats = {
      wood: Object.assign({}, ma.bladeWood, {
        color: tint(c.wood, ma.bladeWood, 0.85),
        emissive: [0.055 * c.wood[0], 0.042 * c.wood[1], 0.028 * c.wood[2]],
      }),
      grip: Object.assign({}, ma.handle, { color: tint(c.grip, ma.handle, 0.8) }),
      red: Object.assign({}, ma.rubberRed, { color: tint(c.fore, ma.rubberRed, 0.22) }),
      black: Object.assign({}, ma.rubberBlack, { color: tint(c.back, ma.rubberBlack, 0.22) }),
    };
    /* Rarity reads in the hand: the higher the tier, the more the rim light
     * picks the series accent. Starter gear keeps its calm matte look. */
    const look = e.identity ? e.identity() : null;
    if (look && look.rim > 0) {
      for (const [key, base] of [['wood', ma.bladeWood], ['red', ma.rubberRed], ['black', ma.rubberBlack]]) {
        const m = this._eqMats[key];
        m.rim = (base.rim || 0) + look.rim;
        m.rimCol = look.accent;
      }
    }
    this._eqCache[key] = this._eqMats;
    return this._eqMats;
  }

  /** Pull the fitted racket out of the profile and into the physics. */
  applyEquipment() {
    const e = this.profile ? this.profile.data.equip : { blade: 'b_base', fh: 'r_base', bh: 'r_base' };
    this.equip.set(e.blade, e.fh, e.bh);
    /* The rarity accent rides the hit flash: a strong contact glows in the
     * colour of the racket that made it. Default stays white. */
    if (this.R && this.R.post) {
      const id = this.equip.identity();
      this.R.post.flashCol = id.rim > 0 ? id.accent.slice() : [1, 1, 1];
    }
    return this.equip;
  }

  /* ---------------------------- replay ----------------------------- */

  /** Play a recorded moment. `after` runs when the clip ends or is skipped. */
  watchMoment(moment, hero, after) {
    if (!moment) return false;
    if (!this.replayer.play(moment, hero ? 0.35 : 0.5, () => this.endReplay())) return false;
    this.setSlowmoHold(false);
    this.clearContactFlashes();
    this.ball.live = true;
    this.replayAfter = after || null;
    const back = this.state;
    this.replayFrom = back === GS.MATCH_END ? GS.MATCH_END : GS.POINT;
    this.setState(GS.REPLAY);
    if (typeof document !== 'undefined') {
      document.body.classList.add('is-reel');
    }
    this.ui && this.ui.replayShow(true, moment, !!hero);
    this.audio.applause(hero ? 1.4 : 0.6);
    if (this.profile) this.profile.taskProgress('replay', 0, 1);
    this.analytics && this.analytics.send('replay:watch', { shots: moment.shots, speed: Math.round(moment.speed), hero: !!hero });
    return true;
  }

  skipReplay() {
    if (!this.replayer.on) return;
    this.replayer.finish();
  }

  endReplay(complete = true) {
    this.replayer.stop();
    this.ui && this.ui.replayShow(false);
    this.clearContactFlashes();
    if (typeof document !== 'undefined') document.body.classList.remove('is-reel');
    this.camFov = undefined;
    if (this.state === GS.REPLAY) {
      this.ball.live = false;
      this.setState(this.replayFrom || GS.POINT);
    }
    const cb = this.replayAfter;
    this.replayAfter = null;
    if (complete && cb) cb();
  }

  /** Everything that has to be written down when the last point lands. */
  settleMatch() {
    if (this.demoMode) { this.lastReward = null; return; }
    const won = this.matchWinner > 0;
    const p = this.profile;
    if (!p) return;
    const res = p.onMatchEnd(won, this.score, this.stats, this.moments.kept.length);
    /* История для адаптации между матчами — копится здесь, читается в
     * startMatch (trendFromHistory). Больше 10 матчей не держим. */
    if (p.data) {
      const h = Array.isArray(p.data.aiHistory) ? p.data.aiHistory : (p.data.aiHistory = []);
      h.push(won ? 1 : 0);
      if (h.length > 10) h.splice(0, h.length - 10);
      /* Локальный лог телеметрии бота — для балансировки уровней без сервера:
       * уровень, ошибки (сетка/длинные), скорость ответа, давление, удары.
       * Храним последние 20 матчей; читается в отчёте диагностики (aiLog). */
      const log = Array.isArray(p.data.aiLog) ? p.data.aiLog : (p.data.aiLog = []);
      log.push({ t: Date.now(), won, score: this.score.join('-'), rally: this.bestRally,
        diff: this.ai.levelIndex, ai: this.ai.telemetry() });
      if (log.length > 20) log.splice(0, log.length - 20);
    }
    p.taskProgress('topspin', 0, this.matchTasks.topspin >= 10 ? 10 : 0);
    p.taskProgress('smash', 0, this.matchTasks.smash >= 3 ? 3 : 0);
    p.taskProgress('serves', 0, this.matchTasks.serves >= 5 ? 5 : 0);
    if (this.bestRally >= 8) p.taskProgress('rally8', 0, 1);
    this.analytics && this.analytics.send('match:end', {
      won, score: this.score.join('-'), rally: this.bestRally, shots: this.stats.shots,
      moments: this.moments.kept.length, level: p.data.level, session: Math.round(this.analytics.sessionSec),
      /* Телеметрия бота по уровням: без неё балансировка WTF/EASY — гадание. */
      ai: this.ai.telemetry(),
    });
    this.lastReward = res;
    this.ui && this.ui.refreshMenuBits && this.ui.refreshMenuBits();
  }

  /** After the final point: a short reel of the best rally, then the score. */
  playBestMoments() {
    const m = this.moments.best;
    if (!m) return false;
    return this.watchMoment(m, true, null);
  }

  /* ----------------- continuous collision: ball vs paddle ---------- */
  sweepPaddle(pad, p0, p1, radius) {
    const n = pad.normal;
    const d0 = (p0.x - pad.prevPos.x) * n.x + (p0.y - pad.prevPos.y) * n.y + (p0.z - pad.prevPos.z) * n.z;
    const d1 = (p1.x - pad.pos.x) * n.x + (p1.y - pad.pos.y) * n.y + (p1.z - pad.pos.z) * n.z;
    const R = PH.R;
    if (d0 > R && d1 <= R) {
      const t = clamp((d0 - R) / Math.max(d0 - d1, 1e-9), 0, 1);
      const cx = lerp(p0.x, p1.x, t), cy = lerp(p0.y, p1.y, t), cz = lerp(p0.z, p1.z, t);
      const px = lerp(pad.prevPos.x, pad.pos.x, t), py = lerp(pad.prevPos.y, pad.pos.y, t), pz = lerp(pad.prevPos.z, pad.pos.z, t);
      const ex = cx - px, ey = cy - py, ez = cz - pz;
      const dn = ex * n.x + ey * n.y + ez * n.z;
      const rx = ex - n.x * dn, ry = ey - n.y * dn, rz = ez - n.z * dn;
      const rad = Math.hypot(rx, ry, rz);
      if (rad <= radius) return { t, x: cx, y: cy, z: cz, rad, px, py, pz };
    }
    return null;
  }

  /* ------------------------------ step ----------------------------- */
  stepPhysics(dt) {
    return stepGamePhysics(this, dt);
  }
  letServe() {
    this._cancelPlayerWork();
    this._pendingCredit = null;
    if (this._matchId) {
      this._matchContacts = [null, null]; this._matchWhiffs = [null, null];
      const id = ++this._hudEventId;
      this._matchResult = { id, who: 0, reason: 'LET', winner: 0 };
      this._matchEvent = { id, type: 'let', side: this.server };
    }
    this.msg('ПЕРЕПОДАЧА (LET)', 1.4, '#9fd0ff');
    this.audio.ui();
    this.capturePointBall();
    this.ball.live = false;
    this.lastPoint = null;
    this.setState(GS.POINT);
    this.stateT = 0.35;              // short pause, nothing is scored
    this._syncMatchHud(true);
  }

  updateShotDiagnostics() {
    const journal = this.shotJournal, sw = this.swipe;
    if (!journal || !sw) return;
    journal.expire(this.time, this.strokeTime);
    if (![GS.SERVE_READY, GS.SERVE_TOSS, GS.RALLY].includes(this.state)) return;
    const m = sw.active ? sw.m : sw.lastReleased;
    if (!m || m.samples < 2) return;
    const serving = this.state === GS.SERVE_TOSS || this.state === GS.SERVE_READY;
    const forehand = (this.player.pos.x * (this.settings.hand === 'left' ? -1 : 1)) >= -.05;
    const ctx = { side: 1, playerControlled: !this.demoMode, isServe: serving, ball: this.ball.p, ballSpin: this.ball.w,
      grip: this.settings.grip, forehand, ballSpeed: this.ball.speed || V3.len(this.ball.v), movePitch: -.15,
      spinGain: this.settings.spinGain ?? 1, arcSens: this.settings.arcSens ?? 1 };
    const r = isRealStroke(m, serving) ? deriveStroke(m, ctx) : null;
    const lastSample = sw.samples[sw.samples.length - 1];
    const heldStroke = sw.active && sw.realGestureId === sw.gestureId;
    journal.observe(sw.gestureId, m, { time: this.time, isServe: serving, active: sw.active,
      sampleTime: heldStroke ? sw.realAt : sw.active && lastSample ? lastSample.t : this.swipeReleasedAt,
      sampleSimTime: heldStroke ? sw.realAtSim : sw.active ? sw.sampleSimTime : sw.releaseSimTime,
      simTime: this.strokeTime, windowSec: sw.active ? (serving ? 1.15 : heldStroke ? 2.5 : .18)
        : this.releasedStrokeWindow(serving),
      strokeId: r && r.stroke.id });
  }

  logInput(type, extra = {}) {
    if (!this.inputLog || typeof makeInputLogEvent !== 'function') return null;
    const event = makeInputLogEvent(this, type, extra);
    if (!event) return null;
    if (this.debugRecording && typeof diagnosticSnapshot === 'function') {
      try {
        event.debug = diagnosticSnapshot(this);
        if (extra.dom) event.dom = extra.dom;
      } catch (e) {
        // Diagnostics must not break the input or physics path they observe.
        this._diagnosticInternalError = typeof diagErrorText === 'function' ? diagErrorText(e && e.stack || e) : String(e);
      }
    }
    this.inputLog.record(event);
    if (this.debugRecording && this.debugArchive) this.debugArchive.add(event);
    if ((type === 'pointerdown' || type === 'contact') && this.moments &&
        typeof this.moments.addInputDecision === 'function')
      this.moments.addInputDecision(event.t, event.decision, event.outcome, event.inputType);
    return event;
  }

  logSwipeRelease(extra = {}) {
    const sw = this.swipe || {}, zone = sw.pressZone;
    const serving = !!(zone && zone.serving), released = sw.lastReleased;
    const valid = isRealStroke(released, serving);
    const age = this.time - sw.startT, slop = zone && zone.pointerType === 'mouse' ? MATCH_RULES.tapSlopMousePx : MATCH_RULES.tapSlopTouchPx;
    return this.logInput('pointerup', { ...extra, outcome: { released: true, contact: false,
      recognized: valid ? (released.tap ? 'tap' : 'swipe') : 'none',
      reason: valid ? null : 'STATIC_CLICK', tapDurationGameSeconds: Number.isFinite(age) ? age : null,
      tapDurationEventMs: zone && extra.dom && Number.isFinite(zone.domTimestamp) && Number.isFinite(extra.dom.timestamp)
        ? Math.max(0, extra.dom.timestamp - zone.domTimestamp) : null,
      tapMaxDuration: .35, tapMovePx: Number.isFinite(sw.tapMaxMovePx) ? sw.tapMaxMovePx : null,
      tapSlopPx: slop, sameShot: !!(zone && zone.shotId === this.shotId),
      pressAccepted: zone ? !!zone.accepted : null } });
  }

  setDiagnosticMode(on) {
    on = !!on;
    if (on === !!this.debugRecording) return on;
    if (on && typeof DiagnosticArchive !== 'undefined') {
      if (!this.debugArchive || this.debugArchive.status === 'unavailable') {
        this.debugArchive = new DiagnosticArchive(diagnosticSessionId());
        // The ordinary 30-second ring can still provide pre-enable context,
        // though only events recorded after enabling have detailed snapshots.
        for (const event of this.inputLog.events(this.time)) this.debugArchive.add(event);
      } else this.debugArchive.start();
    }
    this.debugRecording = on;
    if (this.ui) this.ui.captureDebug = on;
    this.logInput('diagnostics', { outcome: { enabled: on } });
    if (!on && this.debugArchive) this.debugArchive.stop();
    return on;
  }

  diagnosticIssue(kind, message, stack = '') {
    if (typeof diagErrorText !== 'function') return;
    const issue = { kind: diagErrorText(kind, 100), message: diagErrorText(message),
      stack: diagErrorText(stack, 4000), wallMs: Date.now(), gameSeconds: this.time };
    const list = this._diagnosticErrors || (this._diagnosticErrors = []);
    list.push(issue); if (list.length > 100) list.shift();
    if (this.debugRecording) this.logInput('runtime_error', { outcome: issue });
  }

  // Opening an existing session does not turn recording back on. It lets the
  // pause UI restore the last bookmarked frame even after recording was
  // stopped and the page reloaded, before a report has been prepared.
  diagnosticRecoveryArchive() {
    if (!this.debugArchive && typeof DiagnosticArchive !== 'undefined') {
      try {
        const previous = sessionStorage.getItem(DIAGNOSTIC_SESSION_KEY);
        if (previous) { this.debugArchive = new DiagnosticArchive(previous); this.debugArchive.stop(); }
      } catch (e) {}
    }
    return this.debugArchive || null;
  }

  /** Подачи: сколько нажатий ДОШЛО до контакта и сколько отбито зоной
   *  нажатия, плюс сколько бокового реально получилось. За сессию 828 с
   *  было 56 нажатий, 14 контактов и 41 отказ зоны — без этой сводки
   *  «боковой не получается» и «подача не летит» не различить. */
  diagnosticServeSummary() {
    const recs = this.shotJournal ? this.shotJournal.exportData().records : [];
    const serves = (recs || []).filter(r => r && r.isServe);
    const contacts = serves.filter(r => r.contact);
    const side = contacts.map(r => r.contact.spin && r.contact.spin.sideRps).filter(Number.isFinite);
    const bucket = k => side.filter(v => Math.abs(v) >= k).length;
    const outcomes = {}, styles = {};
    for (const r of serves) {
      outcomes[r.outcome] = (outcomes[r.outcome] || 0) + 1;
      styles[r.strokeId || 'none'] = (styles[r.strokeId || 'none'] || 0) + 1;
    }
    return {
      attempts: serves.length, contacts: contacts.length,
      pressRejected: serves.filter(r => r.pressZone && r.pressZone.accepted === false).length,
      outcomes, styles,
      sidespin: { n: side.length, over5rps: bucket(5), over10rps: bucket(10), over20rps: bucket(20),
        maxAbsRps: side.length ? +Math.max(...side.map(Math.abs)).toFixed(1) : null },
    };
  }

  async diagnosticReport() {
    if (this.debugRecording) this.logInput('report_requested', { outcome: { paused: !!this.paused } });
    this.diagnosticRecoveryArchive();
    const archived = this.debugArchive ? await this.debugArchive.read() : [];
    const current = this.inputLog ? this.inputLog.events(this.time) : [];
    const byId = new Map();
    for (const e of archived.concat(current)) byId.set(`${e.instance}:${e.seq}`, e);
    const events = Array.from(byId.values());
    const archive = this.debugArchive;
    const safeSettings = {};
    for (const key of ['difficulty', 'quality', 'camera', 'camZoom', 'camPitch', 'hand', 'grip',
      'spinGain', 'arcSens', 'showTrail', 'showPredict', 'targetScore', 'adaptive']) safeSettings[key] = this.settings[key];
    const calibration = typeof calibrationState === 'function' ? calibrationState(this) : {};
    for (const key of ['camHeight', 'camZoom', 'camSway', 'padSpeed', 'padSmooth', 'ballSize', 'trailLen',
      'tableGlow', 'flytime', 'hintRadius', 'spinGain', 'arcSens'])
      if (typeof calibrationState !== 'function' && this._cal && Number.isFinite(this._cal[key])) calibration[key] = this._cal[key];
    return { format: 'topspin-diagnostics', version: DIAGNOSTIC_VERSION, createdAt: new Date().toISOString(),
      sessionId: archive ? archive.sessionId : null,
      privacy: 'Local only. No automatic transmission. Review before sharing; contains device details, input coordinates and game state.',
      recording: { enabled: !!this.debugRecording, memory: this.inputLog && this.inputLog.stats(this.time),
        recovery: { status: archive ? archive.status : 'not_enabled', error: archive && archive.error,
          pendingDropped: archive ? archive.dropped : 0, chunksPrunedThisInstance: archive ? archive.pruned : 0,
          bookmarkedFrame: archive ? archive.frameStatus : 'unavailable', frameError: archive && archive.frameError || null,
          maxChunks: 64, maxEventsPerChunk: 256, flushIntervalSeconds: 3 },
        events: events.length, firstWallMs: events.length ? events[0].wallMs : null,
        lastWallMs: events.length ? events[events.length - 1].wallMs : null, includesPreEnableSummary: true,
        note: 'Memory and recovery are capped; older events may be overwritten. A crash may lose the last unflushed batch.' },
      environment: diagnosticEnvironment(this), settings: safeSettings, calibration,
      rules: typeof MATCH_RULES !== 'undefined' ? MATCH_RULES : null,
      graceRules: typeof GRACE_RULES !== 'undefined' ? GRACE_RULES : null,
      physics: typeof PH !== 'undefined' ? PH : null,
      current: diagnosticSnapshot(this), errors: (this._diagnosticErrors || []).slice(),
      diagnosticInternalError: this._diagnosticInternalError || null,
      /* Последние 20 матчей с телеметрией бота: по ним видно, ошибается ли
       * WTF, жива ли сетка/длинная ошибка и какова сила ответа по уровням. */
      /* Сторож физики: тикеты по пяти классам геймплейных багов, счётчики
       * и гейты самопроверки. Читается без разбора 20 МБ событий. */
      watchdog: this.watchdog ? this.watchdog.report() : null,
      serves: this.diagnosticServeSummary(),
      aiLog: (this.profile && this.profile.data && this.profile.data.aiLog) || [],
      /* Цена кадра по подсистемам и текущий авто-масштаб: по этому блоку
       * видно, тормозит ли телефон из-за рендера, физики или оболочки. */
      perf: this.perf && typeof this.perf.snapshot === 'function' ? this.perf.snapshot() : null,
      shots: this.shotJournal ? this.shotJournal.exportData().records : [], events };
  }

  captureDiagnosticFrame(bookmark = false) {
    if (!this.canvas || !this.R || !this.R.gl || this.R.gl.isContextLost()) throw new Error('WebGL context unavailable');
    if (!this.canvas.width || !this.canvas.height) throw new Error('Empty game canvas');
    // The drawing buffer is not preserved. Draw and copy immediately in the
    // same task, before the browser clears it. No DOM/shell controls are in it.
    this.render();
    const out = document.createElement('canvas'); out.width = this.canvas.width; out.height = this.canvas.height;
    const ctx = out.getContext('2d'); if (!ctx) throw new Error('2D canvas unavailable');
    ctx.drawImage(this.canvas, 0, 0);
    if (this.ui && this.ui.fx && this.ui.fx.width && this.ui.fx.height)
      ctx.drawImage(this.ui.fx, 0, 0, out.width, out.height);
    const result = { dataUrl: out.toDataURL('image/png'), capturedAt: new Date().toISOString(),
      gameSeconds: this.time, state: this.state, width: out.width, height: out.height,
      includes: 'game WebGL and 2D canvases only; shell DOM/scoreboard omitted' };
    this._diagnosticFrame = result;
    if (bookmark && this.debugArchive) this.debugArchive.saveFrame(result);
    if (this.debugRecording) this.logInput('frame_captured', { outcome: { ...result, dataUrl: undefined, bookmark: !!bookmark } });
    return result;
  }

  pressConsumed() {
    const sw = this.swipe;
    return !!(sw && !sw.pressZone && Number.isFinite(sw.consumedGestureId) &&
      sw.consumedGestureId === sw.gestureId);
  }

  /** One diagnostic decision per shot/gesture/reason. tryPlayerHit runs on
   * physics substeps, so unguarded logging would drown the 30 s ring. */
  logPressRejection(reason, detail = {}) {
    if (typeof PRESS_REJECTION_REASONS === 'undefined' || !PRESS_REJECTION_REASONS.includes(reason)) return null;
    const sw = this.swipe || {}, b = this.ball || {};
    const seen = this._pressRejectionLogKeys || (this._pressRejectionLogKeys = new Set());
    if (seen.size > 512) seen.clear();
    const key = [this.shotId || 0, Number.isFinite(sw.gestureId) ? sw.gestureId : 0,
      Number.isFinite(b.lastHitBy) ? b.lastHitBy : 0,
      Array.isArray(this.rallyBounces) ? this.rallyBounces.join(',') : '', reason].join('|');
    if (seen.has(key)) return null;
    seen.add(key);
    return this.logInput('decision', { outcome: { contact: false, ...detail, reason } });
  }

  logNoStrokeIntent(serving = false) {
    const sw = this.swipe, b = this.ball, pad = this.player;
    if (!sw || !b || !pad || !b.p || !pad.pos) return null;
    const ownBounce = Array.isArray(this.rallyBounces) && this.rallyBounces.some(side => side > 0);
    if (!serving && !ownBounce) return null;
    if (serving && b.v && b.v.y >= 0) return null; // no legal serve contact opportunity yet
    const inRange = typeof playerInCaptureRange === 'function' && playerInCaptureRange(b.p, pad.pos, serving);
    const passed = Number.isFinite(b.p.z) && Number.isFinite(pad.pos.z) &&
      b.p.z > pad.pos.z + MATCH_RULES.depthTolerance;
    if (!inRange && !passed) return null;
    if (this.debugRecording && passed && sw.active && sw.pressZone && sw.pressZone.accepted &&
        sw.pressZone.pressContactable && !isRealStroke(sw.m, serving)) {
      const key = `${this.shotId}:${sw.gestureId}`;
      if (this._debugHeldPastWindow !== key) {
        this._debugHeldPastWindow = key;
        this.logInput('anomaly', { outcome: { reason: 'GREEN_PRESS_HELD_PAST_CAPTURE',
          note: 'The stationary press is not a tap until release; this records an observation, not a root cause.' } });
      }
    }
    const releasedAt = Number.isFinite(this.swipeReleasedAt) ? this.swipeReleasedAt : -Infinity;
    const releasedAge = this.strokeAge(sw.releaseSimTime, releasedAt);
    const deadWin = this.releasedStrokeWindow(serving);
    if (!sw.active && isRealStroke(sw.lastReleased, serving) && releasedAge >= deadWin)
      return this.logPressRejection('TIMING_EARLY', { releasedAgeMs: (this.time - releasedAt) * 1000, simulationAgeMs: releasedAge * 1000 });
    const heldWin = serving ? 1.15 : 2.5;
    const staleHeld = sw.active && sw.gestureId === sw.realGestureId &&
      this.strokeAge(sw.realAtSim, sw.realAt || 0) >= heldWin;
    const noGesture = !sw.active && !sw.lastReleased && !(sw.samples && sw.samples.length);
    if (staleHeld || noGesture) return this.logPressRejection('NO_FRESH_SWIPE');
    return null;
  }

  logNoContactReason(captureSample, serving = false) {
    if (serving || !this.ball || !this.player || !this.ball.p || !this.ball.v || !this.player.pos) return null;
    const b = this.ball, pad = this.player;
    const dz = b.p.z - pad.pos.z;
    const separating = (b.p.x - pad.pos.x) * b.v.x + (b.p.y - pad.pos.y) * b.v.y + dz * b.v.z;
    /* A ball that has reached the blade's depth band and is already leaving
     * is a miss on EITHER side of the depth tolerance. The old guard demanded
     * `dz > depthTolerance`, so a lateral miss that happened exactly at the
     * blade's depth (|dz| <= tolerance) produced no code at all — those are
     * the "admitted press vanished without a reason" reports. Once the ball
     * is past the bat there is always something to say: lateral → TIMING_LATE,
     * depth → DEPTH_FAIL. While it is still approaching, stay silent. */
    if (!(dz > -MATCH_RULES.depthTolerance) || !(separating > 0)) return null;
    const lateral = captureSample && Number.isFinite(captureSample.lateral)
      ? captureSample.lateral : Math.hypot(b.p.x - pad.pos.x, b.p.y - pad.pos.y);
    const depthGap = captureSample && Number.isFinite(captureSample.depthGap)
      ? captureSample.depthGap : Math.abs(dz);
    return lateral <= MATCH_RULES.captureRadius
      ? this.logPressRejection('DEPTH_FAIL', { depthGap, lateral })
      : this.logPressRejection('TIMING_LATE', { depthGap, lateral });
  }

  tossRiseNow() {
    return typeof serveTossRise === 'function'
      ? serveTossRise(this.tossApex, this.tossStartY, PH.TABLE_Y) : NaN;
  }

  /** Direction is judged at the contact candidate, from the whole gesture:
   * an early backswing segment may still be moving away from the ball. This
   * can only reject an admitted press; it can never admit an outside one. */
  validatePressDirection(m) {
    const pz = this.swipe && this.swipe.pressZone;
    if (!pz || !pz.accepted || !m) return this.pressAdmitsBall();
    if (m.tap === true) return true;
    if (pz.directionOk === true) return true;
    if (pz.directionOk === false) return false;
    if (![pz.x, pz.y, pz.pointerX, pz.pointerY, m.dx, m.dy].every(Number.isFinite)) return true;

    if (pz.anchor === 'contact') {
      const ok = evaluateStrokeDirection(pz, m);
      pz.directionOk = ok;
      if (!ok) {
        pz.accepted = false; pz.reason = 'WRONG_DIRECTION';
        if (this.shotJournal && typeof this.shotJournal.rejectPress === 'function')
          this.shotJournal.rejectPress(this.swipe.gestureId, 'WRONG_DIRECTION', pz);
        this.logInput('decision', { outcome: { contact: false, reason: 'WRONG_DIRECTION' } });
      }
      return ok;
    }

    const toBallX = pz.x - pz.pointerX, toBallY = pz.y - pz.pointerY;
    const swipeX = m.dx * (pz.vw > 0 ? pz.vw : 1), swipeY = m.dy * (pz.vh > 0 ? pz.vh : 1);
    const dist = Math.hypot(toBallX, toBallY), len = Math.hypot(swipeX, swipeY);
    if (dist < 4) { pz.directionDot = 1; pz.directionOk = true; return true; }
    if (!(len > 1e-9)) return false;
    const dot = (swipeX * toBallX + swipeY * toBallY) / (len * dist);
    const fast = Math.hypot(m.dx, m.dy) > 0.16;
    const isServe = pz.serving === true;
    // Подача: более мягкое ограничение направления — можно бить под ángle для сайдспина.
    const dotLimit = isServe ? -0.6 : (pz.pointerType === 'mouse' ? -0.3 : (fast ? -0.12 : 0));
    pz.directionDot = dot; pz.directionOk = dot > dotLimit;
    if (!pz.directionOk) {
      pz.accepted = false; pz.reason = 'WRONG_DIRECTION';
      if (this.shotJournal && typeof this.shotJournal.rejectPress === 'function')
        this.shotJournal.rejectPress(this.swipe.gestureId, 'WRONG_DIRECTION', pz);
      this.logInput('decision', { outcome: { contact: false, reason: 'WRONG_DIRECTION' } });
    }
    return pz.directionOk;
  }

  /* ==== Край ракетки: физика срезанного контакта ========================
   * Не ассист и не решатель цели: отдельная маленькая модель «царапины».
   * Грань смотрит вверх-вперёд (царапина почти всегда открыта), скорость из
   * реальной скорости биты и скорости жеста, капитально срезанная, с
   * случайным разворотом на несколько градусов и битым вращением. Для
   * подачи пара (подъём, скорость) добирается из честной таблицы, пока
   * симуляция не подтвердит легальную подачу — «мяч не подаётся, хотя в
   * реальности подался бы» больше не бывает. Для розыгрыша карабкание не
   * нужно: срезанный мяч честно летит куда ушёл (иногда в сетку/за стол —
   * это увидено и объяснимо, в отличие от беззвучного промаха). */
  _glanceRacket(m, contact, isServe, sideParams, budget) {
    const R = GRACE_RULES, b = this.ball;
    if (budget === undefined) budget = this.getEffortBudget(1, describeStrokeEffort(m, this._playerEffortContext(isServe)));
    const pv = this.player.vel ? V3.len(this.player.vel) : 0;
    const swipeSpd = m && Number.isFinite(m.releaseSpeed) ? m.releaseSpeed * 1.9
      : m && Number.isFinite(m.peakSpeed) ? m.peakSpeed * 1.9 : 0;
    const carry = clamp(Math.max(pv, swipeSpd) * R.padVelK, R.minCarryMs, R.maxCarryMs);
    const rand = () => simSym(1);
    const lat = m ? clamp(m.right || 0, -1, 1) * 0.55 : 0;
    const mkNormal = () => {
      /* грань царапины: вверх и на чужую половину + пара градусов дрейфа */
      const yaw = rand() * R.scatterYawRad, pit = rand() * R.scatterPitchRad;
      const n = V3.new(lat * 0.30, R.upNormal + pit, -R.fwdNormal);
      const yx = n.x * Math.cos(yaw) - n.z * Math.sin(yaw);
      const yz = n.x * Math.sin(yaw) + n.z * Math.cos(yaw);
      n.x = yx; n.z = yz;
      return V3.norm(n, n);
    };
    const rubber = sideParams || {};
    const strokeRef = { id: 'BLOCK', family: 'BLOCK' };
    if (isServe) {
      const serve = STROKE_CONFIG.serve, glance = serve.glance;
      /* Таблица добора: первые же легальные пары обычно в центре диапазона,
       * так что средняя царапня-подача — это недорезанный мяч едва через
       * сетку, а не пуля и не фол. */
      for (let li = 0; li <= glance.steps; li++) for (let si = 0; si <= glance.steps; si++) {
        const lift = lerp(...glance.liftMs, li / glance.steps);
        const spd = lerp(...glance.speedMs, si / glance.steps);
        /* тосс сбоку тянем обратно к столу, иначе боковая царапня уходит
         * в белую линию или вылетает за боковушку */
        const candidate = enforceRacketEffort({ side: 1, isServe, stroke: strokeRef,
          normal: mkNormal(), vR: V3.new(clamp(-contact.x * glance.counterAim + lat * 0.35, -.7, .7), lift, -spd) }, budget);
        const { normal: n, vR } = candidate;
        const v = V3.clone(b.v), w = V3.clone(b.w);
        if (!impactRacket(v, w, n, vR, R.quality, rubber)) continue;
        const p0 = V3.addScaled(V3.clone(contact), contact, n, PH.R * STROKE_CONFIG.racket.launchSeparation);
        const o = predict(p0, v, w, { dt: glance.coarseDt, maxT: serve.solver.maxT, stopAfterBounces: 2, out: {} });
        if (o.landed && !o.hitNet && !o.diverged &&
            o.landed.z > 0 && Math.abs(o.landed.x) <= PH.T_HALF_WID + glance.courtMargin &&
            o.b2 && o.b2.z < 0 && o.b2.z >= -PH.T_HALF_LEN - glance.courtMargin &&
            Math.abs(o.b2.x) <= PH.T_HALF_WID + glance.courtMargin) {
          return { ...candidate, normal: n, vR, vmag: V3.len(vR), quality: R.quality, valid: true,
            stroke: strokeRef, rubber: { ...rubber }, sweet: 0, timing: .5, glance: true,
            azSwing: lat * .3, azFace: lat * .3, elev: 25, faceElev: 25 };
        }
      }
      /* ничего не подошло (тосс улетел над сеткой и т.п.) — всё равно бей,
       * но коротко и честно: пусть это будет видимый недолёт, а не тишина */
      const n = mkNormal();
      return enforceRacketEffort({ side: 1, isServe, normal: n, vR: V3.new(lat * .6, 1.45, -3.3), vmag: 3.6, quality: R.quality,
        valid: false, stroke: strokeRef, rubber: { ...rubber }, sweet: 0, timing: .5,
        glance: true, azSwing: 0, azFace: 0, elev: 24, faceElev: 24 }, budget);
    }
    // розыгрыш: срезанный возврат с приоритетом «через сетку, мягко»
    const n = mkNormal();
    const vR = V3.new(lat * 0.9, carry * 0.62 + 0.6, -carry);
    b.w.x += rand() * R.scatterSpin * .5;
    b.w.z += rand() * R.scatterSpin;   // боковое битое вращение — фирменный признак края
    return enforceRacketEffort({ side: 1, isServe, normal: n, vR, vmag: V3.len(vR), quality: R.quality, valid: true,
      stroke: strokeRef, rubber: { ...rubber }, sweet: 0, timing: .5, glance: true,
      azSwing: lat * .3, azFace: lat * .3, elev: 30, faceElev: 30 }, budget);
  }

  /* ==== Видимость вращения: крошка-шлейф раскрашивает дугу ================
   * Кручёный мяч у настоящего тенниса читается по дуге. У нас дуга
   * физически ЕСТЬ (Магнус на w), но на 40-мм шарике не видна. Каждые
   * ~29 мс живой полёт роняет неподвижную, нетяжёлую крошку (grav=0,
   * v=0, 0.5 с затухания): верхнее — оранжевое, нижнее — голубое, боковое —
   * зелёное; плоская пуля быстрее 8.5 м/с — седой шлейф. Без вращения и на
   * малой скорости — ничего: обычный обмен остаётся чистым. */
  _trailCrumb(b) {
    const cal = this._calEffective || this._cal;
    if (!this.freePlay && !this.training) return;
    if (this.reducedMotion || this.settings.showTrail === false || cal?.trailLen === 0 || !this.particles || typeof this.particles.spawn !== 'function') return;
    if (this.time - (this._crumbT || -1) < 0.029) return;
    const measured = measureShotSpin(b.w, b.v);
    const spinTopBack = -measured.topRps * TAU, spinSide = measured.sideRps * TAU;
    const spinMag = Math.hypot(spinTopBack, spinSide);
    const spd = b.speed || 0;
    let r, g, bl;
    if (Math.abs(spinSide) > Math.abs(spinTopBack) && Math.abs(spinSide) > 55) { r = .22; g = .88; bl = .42; }
    else if (spinTopBack < -55) { r = 1; g = .48; bl = .18; }
    else if (spinTopBack > 55) { r = .30; g = .82; bl = 1; }
    else if (spd > 8.5) { r = .62; g = .66; bl = .75; }
    else return;
    this._crumbT = this.time;
    const duration = (this._calValues || calibrationState(this).values.effective).trailLen / 1000;
    this.particles.spawn(b.p.x, b.p.y, b.p.z, 0, 0, 0, duration, 0.011 + spd * 0.0004, r, g, bl, 0, true);
  }

  /* ==== Пассивный блок «стенка» ==========================================
   * Держим палец — держим ракетку. Без замаха жеста мяч в честном боксе
   * отражается от почти неподвижной грани: низкое качество контакта,
   * никакого ассиста цели, направление — куда смотрит лицо. Это не сильный
   * удар (мяч всплывает), а спасательный — успевший защитник получает
   * продолжение розыгрыша вместо «мяч пролетел сквозь биту». */
  _tryPassiveBlock(pad, b) {
    if (!this.swipe || !this.swipe.active) return false;          // только «держание»
    if (b.lastHitBy === 1) return false;
    /* Гейт «стенки»: этот жест должен был хотя бы раз классифицироваться
     * реальным замахом (рука осознанно подвела ракетку к мячу). Пока held-окно
     * живо, такой жест отбивается обычным путём; «стенка» достаёт паркующуюся
     * за его пределами руку. Голый тап — samples≈1, path≈0, realGestureId не
     * выставлен — мяч отражать не имеет права: браузерный тест «тап без
     * движения не бьёт» это формально запрещает. */
    if (this.swipe.realGestureId !== this.swipe.gestureId) return false;
    if (!this.pressAdmitsBall()) return false;
    if (!playerInCaptureRange(b.p, pad.pos, false)) return false; // честный бокс, не кольцо края
    if (!this.rallyBounces.some((s) => s > 0)) return false;      // ITTF: сначала свой отскок
    const closing = (b.p.x - pad.pos.x) * b.v.x + (b.p.y - pad.pos.y) * b.v.y + (b.p.z - pad.pos.z) * b.v.z;
    if (closing > 0.05) return false;                             // мяч уже уходит
    let n = V3.norm(V3.new(), pad.normal);
    if (n.x * b.v.x + n.y * b.v.y + n.z * b.v.z > 0) return false; // грань отвернута от мяча
    const gripped = playerWristPose(pad.pos, pad.vel, this.settings.hand, { grip: this.settings.grip, forehand: pad.forehand });
    const rubber = this.equip ? (this.equip.forSide(this.playerActiveFace) || {}) : {};
    let vR = V3.mul(V3.new(), pad.vel || V3.new(), 0.4);
    vR.z -= 0.9;                                    // лёгкий выпад навстречу — «стенка» живая
    const request = describeProfileEffort('BLOCK', this._playerEffortContext(false),
      { vmag: V3.len(vR) / (1 - (ARCH.BLOCK.absorb || 0)) });
    const effortBudget = this.getEffortBudget(1, request);
    ({ normal: n, vR } = enforceRacketEffort({ side: 1, stroke: STROKES.BLOCK, arch: ARCH.BLOCK, normal: n, vR }, effortBudget));
    const p0 = V3.clone(b.p), v0 = V3.clone(b.v), w0 = V3.clone(b.w);
    const info = impactRacket(b.v, b.w, n, vR, 0.30, rubber);
    if (!info) { V3.copy(b.v, v0); V3.copy(b.w, w0); return false; }
    V3.addScaled(b.p, b.p, n, PH.R * 0.6);          // отлепить от грани для CCD следующего шага
    b.lastHitBy = 1;
    this.shotId++;
    this._hitSeq = (this._hitSeq || 0) + 1;   // «стенка» — тоже контакт для сторожа
    b.trailStroke = STROKES.BLOCK;
    this._recordContactFlash(1, 'BLOCK', p0, this.time);
    this.rallyBounces.length = 0;
    this.netTouched = false;
    if (!this.isServeBall) {
      this.rally++;
      if (!this.training && !this.demoMode && this.audio && this.audio.onRallyHit) this.audio.onRallyHit(this.rally, 1);
    }
    this.swipe.consumedGestureId = this.swipe.gestureId;
    this.swipe.consumedAt = this.time;
    this.swipe.pressZone = null;
    pad.lastHitT = this.time;
    pad.swing = 1;
    const motion = this.paddleMotion || (this.paddleMotion = new PaddleStrokeMotion());
    motion.contact(n, pad.roll || 0, 'BLOCK', this.settings.grip, this.settings.hand,
      gripped.forehand, this.settings.followThrough !== false);
    if (this.audio && this.audio.hitRacket) this.audio.hitRacket(V3.len(b.v) + 1.5, 0.5, true);
    this.msg('БЛОК', 0.7, '#9fd0ff');
    this.buzz([4, 12], 'soft');
    if (this.stats) {
      this.stats.blocks = (this.stats.blocks || 0) + 1;
      this.stats.shots = (this.stats.shots || 0) + 1;
      const speed = V3.len(b.v), spin = V3.len(b.w);
      this.stats.totalSpin = (this.stats.totalSpin || 0) + spin / TAU;
      this.stats.maxSpeed = Math.max(this.stats.maxSpeed || 0, speed * 3.6);
      this.stats.maxSpin = Math.max(this.stats.maxSpin || 0, spin / TAU);
      if (this.stats.byStroke) this.stats.byStroke.BLOCK = (this.stats.byStroke.BLOCK || 0) + 1;
    }
    if (this.shotJournal && typeof this.shotJournal.noteOutcome === 'function')
      this.shotJournal.noteOutcome('BLOCK');
    const racket = { side: 1, stroke: STROKES.BLOCK, arch: ARCH.BLOCK, normal: n, vR, quality: .30, effortBudget,
      rubber, contactInput: { p: p0, v: v0, w: w0, gesture: { ...this.swipe.m }, passive: true } };
    if (this.shotJournal) this.shotJournal.capture(this.swipe.gestureId, this.time, racket, b,
      { shotId: this.shotId, grip: this.settings.grip, hand: this.settings.hand });
    this._publishMatchContact(1, racket, p0, .30, .72);
    if (this.training) this.training.onPlayerHit({ stroke: STROKES.BLOCK, quality: .30, power: 0 }, racket, b.p);
    this.logInput('contact', { outcome: { contact: true, route: 'passive_block',
      distanceM: V3.dist(b.p, pad.pos) } });
    return true;
  }

  /* Пост-верификация итогового удара игрока: та же идея, что у AI
   * (_flightLegal), но с игровой стороны стола. Решатель при ассисте <1
   * может вернуть формально valid удар, который в физике идёт в сетку или
   * обратно в свою половину — для игрока это выглядит как «удар не туда».
   * Проверяем одним лёгким прогоном predict (удар — событие редкое, дешевле
   * чем кадр рендера). */
  _playerFlightLegal(contact, racket, isServe) {
    if (!racket || racket.valid === false || !racket.normal || !racket.vR) return false;
    racket = enforceRacketEffort(racket);
    const b = this.ball;
    const v = V3.clone(b.v), w = V3.clone(b.w);
    if (!impactRacket(v, w, racket.normal, racket.vR, racket.quality ?? .5, racket.rubber || {})) return false;
    const p = V3.addScaled(V3.clone(contact), contact, racket.normal, PH.R * STROKE_CONFIG.racket.launchSeparation);
    const validation = isServe ? STROKE_CONFIG.serve.solver : STROKE_CONFIG.racket.validation;
    const o = predict(p, v, w, { dt: PH.SIM_DT,
      maxT: validation.maxT, stopAfterBounces: 2, out: this._q || (this._q = {}) });
    if (o.diverged || o.hitNet || !o.landed) return false;
    if (isServe) {
      return o.landed.z > 0 && Math.abs(o.landed.x) <= PH.T_HALF_WID + 0.01 &&
        !!o.b2 && o.b2.z < 0 && o.b2.z >= -PH.T_HALF_LEN - 0.01 &&
        Math.abs(o.b2.x) <= PH.T_HALF_WID + 0.01;
    }
    return o.landed.z < 0 && o.landed.z >= -PH.T_HALF_LEN - 0.01 &&
      Math.abs(o.landed.x) <= PH.T_HALF_WID + 0.01;
  }

  /* The exact zone that would admit a press RIGHT NOW (same call chain as
   * down()). The coach overlay draws this and anchors its ghost hand inside
   * it, so the lesson can never point somewhere the gate would reject. */
  previewPressZone() {
    if (this._pzpT !== undefined && this.time - this._pzpT < .1) return this._pzpCache;
    const rect = this.canvas.getBoundingClientRect();
    let zone = null;
    if (rect.width > 0 && rect.height > 0) {
      const pointerType = this.pointerFine === false ? 'touch' : 'mouse';
      const servePress = this.state === GS.SERVE_TOSS && this.server === 1;
      const dummyPointer = this.pointer && Number.isFinite(this.pointer.x) ? this.pointer : { x: 0.5, y: 0.62 };
      try {
        if (!servePress && MATCH_RULES.zoneAnchor === 'contact') {
          const corridor = this.strikeCorridor();
          zone = evaluateContactZone(
            corridor,
            this.ball,
            dummyPointer,
            rect.width,
            rect.height,
            point => this.project(point, {}),
            point => this.contactGateScale(point, rect),
            { pointerType, frozen: false, referenceWorld: this.player && this.player.pos }
          );
        } else {
          zone = pressZoneForBall(this.ball, dummyPointer, rect.width, rect.height, {
            project: point => this.project(point, {}), pointerType,
            referenceWorld: this.player && this.player.pos,
            kind: servePress ? 'serve' : 'rally',
            tossApex: this.tossApex, tossStartY: this.tossStartY, tableY: PH.TABLE_Y,
          });
        }
      } catch (e) { zone = null; }
    }
    this._pzpT = this.time; this._pzpCache = zone;
    return zone;
  }

  /** Prefer elapsed physics time for real pointer events. Synthetic/demo
   * gestures without a simulation timestamp keep their existing real clock. */
  strokeAge(simStamp, realStamp) {
    return Number.isFinite(this.strokeTime) && Number.isFinite(simStamp)
      ? this.strokeTime - simStamp : this.time - realStamp;
  }

  releasedStrokeWindow(serving = false) {
    if (serving) return 1.15;
    const zone = this.swipe && this.swipe.pressZone;
    return zone && zone.accepted === true && zone.shotId === this.shotId
      ? Math.max(.25, CONTACT_CORRIDOR_RULES.strokeReleaseWindowSec) : .25;
  }

  ownsServeHold() {
    const sw = this.swipe, zone = sw?.pressZone;
    return !!(zone?.mouseServeHold && zone.shotId === this.shotId && sw.active && this.pointerDown &&
      this.time - sw.startT >= STROKE_CONFIG.serve.mouseHoldDelay && (sw.tapMaxMovePx || 0) <= 10 && !isRealStroke(sw.m, true));
  }

  playerStrokeIntent(serving = false) {
    const sw = this.swipe;
    const lastSample = sw.samples[sw.samples.length - 1];
    const releasedAt = Number.isFinite(this.swipeReleasedAt) ? this.swipeReleasedAt : -Infinity;
    /* A serve is struck on the way down, often after the swipe has already
       finished or the hand is waiting at the end of the flick. 0.18 s of
       freshness (correct for a rally) dropped a legal toss strike. */
    const liveWin = serving ? 1.15 : 0.18;
    /* An EARLY swing is a real table-tennis stroke: the hand accelerates
     * before the ball arrives and the blade is already waiting where it will
     * meet it. A 0.25 s release window expired mid-backswing and the ball
     * then passed a perfectly placed racket. The attempt therefore stays
     * bound to the SHOT it was pressed for (`pressZone.shotId`) and to an
     * ADMITTED press; a gesture stamped `outside` — or a gesture with no
     * press stamp at all, which is what the "an old released swipe cannot hit
     * a later ball" contract exercises — keeps the original 0.25 s and can
     * never re-arm itself. */
    const deadWin = this.releasedStrokeWindow(serving);
    /* A real swipe can be held in position for a block. Only a fresh sample
       may start that hold: discovering an old motion late must not re-arm it.
       A stationary hold is not a swipe; a tap is recognised on release. */
    const sampleAge = lastSample ? this.strokeAge(sw.sampleSimTime, lastSample.t) : Infinity;
    if (sw.active && sw.gestureId !== sw.realGestureId && sampleAge >= 0 && sampleAge < liveWin &&
        isRealStroke(sw.m, serving)) {
      sw.realGestureId = sw.gestureId;
      sw.realAt = this.time;
      sw.realAtSim = Number.isFinite(sw.sampleSimTime) ? this.strokeTime : null;
    }
    const heldAge = this.strokeAge(sw.realAtSim, sw.realAt || 0);
    const releasedAge = this.strokeAge(sw.releaseSimTime, releasedAt);
    const held = sw.active && sw.gestureId === sw.realGestureId && heldAge >= 0 && heldAge < (serving ? 1.15 : 2.5);
    const fresh = sw.active && lastSample && sampleAge >= 0 && sampleAge < liveWin;
    const m = fresh || held ? sw.m
      : !sw.active && releasedAge >= 0 && releasedAge < deadWin ? sw.lastReleased : null;
    if (isRealStroke(m, serving)) return m;
    // A mouse hold can meet only its own falling toss, at the blade pose of
    // this physics substep (the render-frame endpoint may still be ahead).
    const zone = sw.pressZone, cfg = STROKE_CONFIG.serve;
    if (serving && !this.paused && this.state === GS.SERVE_TOSS && this.server === 1 &&
        this.ball.live && this.ball.lastHitBy === 0 && this.ball.v.y < 0 &&
        this.tossRiseNow() >= MATCH_RULES.serveTossMinRise - 1e-6 &&
        zone?.accepted && this.ownsServeHold() &&
        V3.dist(this.ball.p, this._subPad?.pos || this.player.pos) <= cfg.mouseHoldRadius) {
      return tapStrokeMetrics(sw.m, zone.pressX, zone.pressY, true);
    }
    return null;
  }

  /** The press gate is the oval/circle stamped at pointerdown (see
   *  pressZoneForBall). The oval already reaches ahead of the ball along its
   *  screen trajectory, which is where a backswing starts; anything later
   *  may only reject (wrong swipe direction), never admit. */
  pressAdmitsBall() {
    const pz = this.swipe && this.swipe.pressZone;
    /* A missing zone means a synthetic/internal swipe (demo stamps its own,
     * tools call SwipeTracker directly). Every real pointerdown stamps one
     * before any physics runs, and that stamp is final: no path, paddle,
     * assist or CCD re-evaluation may turn an outside press into a hit. */
    if (this.pressConsumed()) return false;
    if (!pz) return true;
    return pz.accepted === true && pz.shotId === this.shotId;
  }

  /** The pose the blade is drawn with this frame. The continuous test must use
   *  it, not prevPos -> pos replayed once per physics substep: that multiplied
   *  a frame of bat travel by the number of substeps and manufactured
   *  interceptions the blade never made. */
  staticPad(pad) {
    /* During the substep loop the blade is a MOVING body: its frame-long
     * travel is distributed over the physics steps (substepPadPose), so the
     * CCD sees a real sweep instead of a teleport. Outside the loop the
     * blade is still for the whole test. */
    if (this._subPad) return this._subPad;
    const s = this._staticPad || (this._staticPad = { pos: V3.new(), prevPos: V3.new(), normal: V3.new() });
    V3.copy(s.pos, pad.pos); V3.copy(s.prevPos, pad.pos); V3.copy(s.normal, pad.normal);
    return s;
  }

  /** The blade pose for substep k of n. One frame-long move is split into n
   *  equal pieces, so the bat cannot pass through a ball between physics
   *  steps (the old single pose per frame both missed real contacts and
   *  manufactured phantom ones) and it cannot travel n times as far either. */
  substepPadPose(k, n) {
    const p = this.player;
    const s = this._subPadBuf || (this._subPadBuf = { pos: V3.new(), prevPos: V3.new(), normal: V3.new() });
    const a0 = n > 1 ? k / n : 0, a1 = n > 1 ? (k + 1) / n : 1;
    s.prevPos.x = lerp(p.prevPos.x, p.pos.x, a0);
    s.prevPos.y = lerp(p.prevPos.y, p.pos.y, a0);
    s.prevPos.z = lerp(p.prevPos.z, p.pos.z, a0);
    s.pos.x = lerp(p.prevPos.x, p.pos.x, a1);
    s.pos.y = lerp(p.prevPos.y, p.pos.y, a1);
    s.pos.z = lerp(p.prevPos.z, p.pos.z, a1);
    V3.copy(s.normal, p.normal);
    return s;
  }

  /* ------------------------------------------------------------------
   * Сторож физики: см. tt/src/46_physics_watchdog.js.
   *
   * arm() считается раз в кадр (жест уже разрешён гейтом), substep() — на
   * каждом подшаге, но читает только числа и делает 3-4 сравнения: 600 Гц
   * не должны стоить кадра. Контакт и отскок приходят отдельными вызовами,
   * потому что там уже известны нормаль, точка и тип кромки.
   * ------------------------------------------------------------------ */
  watchdogArmFrame() {
    const w = this.watchdog;
    if (!w) return;
    const b = this.ball, pad = this.player, sw = this.swipe;
    const serving = this.state === GS.SERVE_TOSS && this.server === 1 && b.lastHitBy === 0;
    const zone = sw && sw.pressZone;
    const m = sw && sw.active ? sw.m : sw.lastReleased;
    const ownBounce = Array.isArray(this.rallyBounces) && this.rallyBounces.includes(1);
    /* Условия те же, что в tryPlayerHit: если гейт отказал бы нажатию
     * (свой отскок, повторный контакт, кулдаун, направление), пролёт мимо
     * клинка — не баг физики, а честный вердикт ввода. */
    const armed = !!(b.live && !this.paused && !(this.recenterT > 0) &&
      zone && zone.accepted && zone.directionOk !== false &&
      zone.shotId === this.shotId && this.time - pad.lastHitT > .03 &&
      !this.pressConsumed() &&
      (serving || (this.state === GS.RALLY && b.lastHitBy === -1 && ownBounce)) &&
      typeof isRealStroke === 'function' && isRealStroke(m, serving));
    w.arm(armed, { shotId: this.shotId, serving, gestureId: sw && sw.gestureId });

    /* Клинок бота взводится его собственной фазой удара: план есть,
     * commit сделан, мяч летит к нему и уже отскочил на его половине.
     * Всё остальное — честный отказ (не долетел, не отскочил, не бьёт). */
    const ai = this.ai;
    const oppBounce = Array.isArray(this.rallyBounces) && this.rallyBounces.some(s => s < 0);
    const oppArmed = !!(b.live && !this.paused && ai && ai.commit && this.state === GS.RALLY &&
      b.lastHitBy === 1 && oppBounce && b.p.z > ai.pos.z - 0.02);
    w.armOpponent(oppArmed, {
      shotId: this.shotId, stroke: ai && ai.commit ? (ai.commit.archId || null) : null,
      aiLevel: ai ? ai.levelIndex : null,
    });
    /* Позы клинков для кадра: у бота берём прошлый кадр как prevPos, иначе
     * его собственное движение по кадру считалось бы нулевым. */
    if (this.aiPaddle && this.aiPaddle.pos && this._watchOppPad && this._watchOppPrev) {
      V3.copy(this._watchOppPrev, this._watchOppPad.pos);
      V3.copy(this._watchOppPad.pos, this.aiPaddle.pos);
      if (this.aiPaddle.normal) V3.copy(this._watchOppPad.normal, this.aiPaddle.normal);
    }
  }

  watchdogSubstep(p0) {
    const w = this.watchdog;
    if (!w) return;
    const pad = this._subPad || this.player;
    w.substep({
      dt: PHYS_DT, time: this.time, p0, p1: this.ball.p, ball: this.ball,
      pad, padPrev: pad.prevPos || this.player.prevPos, hitRadius: this.player.hitRadius,
      opp: this._watchOpp || null,
      hitSeq: this._hitSeq || 0,
    });
  }

  /** Кадр: позы обеих ракеток (под столом видно и без удара) и «мяч ушёл
   *  за кадр». Зовётся раз в кадр, уже после физики и удара бота. */
  watchdogFrame(dtReal) {
    const w = this.watchdog;
    if (!w) return;
    const ai = this.ai;
    w.frame({
      time: this.time, dt: Number.isFinite(dtReal) ? dtReal : 0,
      side: this.ball.lastHitBy === 1 ? -1 : 1,
      aiLevel: ai ? ai.levelIndex : null,
      player: this.player, opponent: this.aiPaddle, ball: this.ball,
      project: this._watchProject || (this._watchProject = (q) => this.project(q, {})),
      viewport: { w: this.vw, h: this.vh },
    });
  }

  /** Удар состоялся: потолки темпа и вращения после ВСЕХ множителей. */
  watchdogStroke(side, racket, contactP, quality, speed, spin) {
    const w = this.watchdog;
    if (!w || !racket) return;
    const pre = this._preHit;
    this._preHit = null;
    w.stroke({
      time: this.time, side,
      aiLevel: side === -1 && this.ai ? this.ai.levelIndex : null,
      tactic: side === -1 && this.ai ? this.ai.tactic : null,
      strokeId: (racket.stroke && racket.stroke.id) || null,
      playerControlled: !!racket.playerControlled,
      vmag: Number.isFinite(racket.vmag) ? racket.vmag : null,
      vR: racket.vR || null, quality, contact: contactP,
      /* Поза клинка в момент удара: к этому месту игра уже поставила её в
       * точку контакта, и журнал aiShots должен видеть именно её. */
      racket: { pos: side === -1 ? this.aiPaddle.pos : this.player.pos,
        normal: racket.normal || null },
      ball: { v: this.ball.v, w: this.ball.w }, ballBefore: pre,
      ballSpeed: speed, ballSpin: spin,
    });
  }

  diagnosticPhysicsGate(stage, detail = {}) {
    if (!this.debugRecording || !this.ball || !this.ball.live || !this.ball.p || !this.player || !this.player.pos) return;
    // Detailed substep samples near the player, not 600 full snapshots per
    // second of ordinary flight. Log every stage transition immediately.
    if (this.ball.lastHitBy !== -1 && this.state !== GS.SERVE_TOSS) return;
    if (Math.abs(this.ball.p.z - this.player.pos.z) > .9 && !(this.swipe && this.swipe.active)) return;
    const key = [stage, this.shotId, this.swipe && this.swipe.gestureId].join(':');
    const changed = this._debugPhysicsKey !== key;
    this._debugPhysicsKey = key;
    // Count across frames: at 0.3x a frame often has fewer than six
    // substeps, so using the per-frame index would silently skip them all.
    this._debugPhysicsSamples = (this._debugPhysicsSamples || 0) + 1;
    if (!changed && this._debugPhysicsSamples % 6 !== 0) return;
    this.logInput('physics_gate', { outcome: { stage, ...detail } });
  }

  /** Resolve fresh input against the current ball, not a smoothed paddle pose
   * or a later animation frame. Misses leave the gesture free to become a swipe. */
  tryInputHit(m) {
    const b = this.ball, pad = this.player, zone = this.swipe && this.swipe.pressZone;
    const serving = this.state === GS.SERVE_TOSS && this.server === 1 && b.lastHitBy === 0;
    if (this.paused || !b.live || this.recenterT > 0 || !zone || !zone.accepted ||
        zone.shotId !== this.shotId ||
        this.time - pad.lastHitT <= .03 || !isRealStroke(m, serving) ||
        !(serving || (this.state === GS.RALLY && b.lastHitBy === -1))) return;
    let pointer = this.pointer;
    if (m.tap === true) {
      const p = this.project(b.p, {}), rect = this.canvas.getBoundingClientRect();
      if (!p.ok || (!zone.tapAtPress && Math.hypot((pointer.x - p.x) * rect.width, (pointer.y - p.y) * rect.height)
          > CONTACT_CORRIDOR_RULES.tapContactRadiusPx)) return;
      // A confirmed stationary click follows its own moving ball, never rewinds it.
      if (zone.tapAtPress && !m.compactFlick) pointer = p;
    }
    const calSpeed = this._cal && Number.isFinite(this._cal.padSpeed)
      ? lerp(.84, 1.20, clamp(this._cal.padSpeed, 0, 1)) : 1;
    const sens = clamp(MATCH_RULES.sensitivity * calSpeed, .55, 2);
    const target = pointerBladeSolve(this._liveRig, this.R.aspect(),
      clamp(.5 + (pointer.x - .5) * sens, 0, 1),
      clamp(.5 + (pointer.y - .5) * sens, 0, 1),
      /* Глубина фантома = плоскость мяча: курсор в 2D глубину выразить не
       * может. Клик подтверждается отпусканием, свайп — свежим движением,
       * без ожидания кадра анимации. Строгость здесь несут другие гейты —
       * press-зона, tapContactRadiusPx, обязательный отскок на своей
       * половину, лимиты подачи REACH_SHELL и ползунок «Зона приёма». */
      { forceZ: quantizeDepth(b.p.z) });
    if (this.camVPReady) clampPaddleToFrustum(this.camVP, target, .012);
    const lim = paddleLimitsFor(target.tz);
    const pos = V3.new(clamp(target.tx, -Math.min(REACH_SHELL.xHard, lim.x), Math.min(REACH_SHELL.xHard, lim.x)),
      clamp(target.ty, PH.TABLE_Y + Math.max(REACH_SHELL.yLoHard, lim.yLo),
        PH.TABLE_Y + Math.min(REACH_SHELL.yHiHard, lim.yHi)), target.tz);
    keepPaddleAboveTable(pos, pad.normal, pad.roll || 0, PH.TABLE_Y, PH.T_HALF_WID, PH.T_HALF_LEN);
    if (!playerInCaptureRange(b.p, pos, serving) && !playerGraceRange(b.p, pos, serving)) return;
    this.tryPlayerHit(V3.clone(b.p), m, { pos, prevPos: pos, normal: pad.normal });
  }

  tryPlayerHit(p0, inputMetrics = null, inputPad = null) {
    return tryPlayerHitState(this, p0, inputMetrics, inputPad);
  }
  tryAiHit(forceCcd = false) {
    if (this.training) return;
    /* В онлайн-матче удары соперника приходят как 'guestHit'-сообщения,
     * а не через ботовы план; здесь ловить нечего. */
    if (this.network.isInMatch) return;
    /* The point is over: the bot may not touch a ball that is only still
     * flying through the point-end pause. Its plan used to survive the point
     * and pull the next serve into a phantom backswing. */
    if (this.state !== GS.RALLY) return;
    if (this.paused || this._ttSleeping || this.preview?.active || this.replayer?.on ||
        (typeof document !== 'undefined' && (document.hidden || document.visibilityState === 'hidden'))) return;
    const b = this.ball, pad = this.aiPaddle, ai = this.ai;
    if (!b.live || b.lastHitBy === -1) return;
    /* A serve must bounce on the receiver's side before it can be returned.
     * The old code skipped the bounce rule for `isServeBall`, so the AI could
     * (and did) volley the player's serve out of the toss — and even reset the
     * serve state, turning a valid serve into a rally it had already won. */
    if (this.isServeBall) return;
    if (!ai.plan) return;
    // the bot only swings at the moment it committed to during the
    // backswing — that is what makes the shot readable in advance
    const aiSimNow = Number.isFinite(this.strokeTime) ? this.strokeTime : this.time;
    if (!ai.readyToStrike(aiSimNow) && V3.dist(b.p, pad.pos) > 0.22 && !forceCcd) return;
    if (this._aiWork?.shotId === this.shotId && this._aiWork.rallyId === this._rallyId) return;
    const requested = ai.describeEffort?.(this, ai.commit || ai.plan);
    const budget = requested ? this.getEffortBudget(-1, requested) : null;
    let racket = ai.swing(this, budget);
    if (!racket) return;
    racket = enforceRacketEffort(racket, budget || racket.effortBudget);
    const request = racket.effortRequest || requested || { strokeId: racket.stroke?.id || 'DRIVE', effort: 0 };
    const work = this._aiWork = { side: -1, swingId: ++this._swingId, shotId: this.shotId,
      rallyId: this._rallyId, paid: Stamina.cost(request), request, budget };
    this._chargeStamina(-1, work.paid);
    if (racket.valid === false) { this._finishSwingWork(work); return; }
    const reach = V3.dist(b.p, pad.pos);
    if (reach > 1.20) { this._finishSwingWork(work); return; }

    /* ITTF 2.07: the ball must touch the AI's court before the AI returns
     * it. The old test only refused while the ball was still over the table,
     * so a ball that had already flown past the end line — a point the bot
     * had won — could still be “returned” and the rally carried on from a
     * dead ball. */
    if (!this.rallyBounces.some((s) => s < 0)) { this._finishSwingWork(work); return; }
    const contact = V3.clone(b.p);
    const contactPose = paddleContactPose(contact, racket, { hand: 'right', grip: 'shakehand', forehand: racket.forehand, roll: pad.roll });
    const launch = resolveRacketLaunch(b, racket);
    if (!contactPose || !launch || !strokeIdentityMatches(racket, launch)) { this._finishSwingWork(work); return; }
    this._preHit = { v: V3.clone(b.v), w: V3.clone(b.w) };
    const info = launch.info;
    if (this.watchdog) this.watchdog.contact({ time: this.time, side: -1, serve: false,
      contact, pad: contactPose, padBefore: pad.pos, racket, aiLevel: this.ai ? this.ai.levelIndex : null });
    V3.copy(pad.normal, racket.normal);
    V3.copy(pad.pos, contactPose.pos); V3.copy(ai.pos, contactPose.pos);
    pad.q = Q.copy(pad.q || Q.new(), contactPose.q); pad.roll = contactPose.roll; pad.contactPose = contactPose; pad.poseReady = true;
    this.aiPaddleMotion = this.aiPaddleMotion || new PaddleStrokeMotion();
    this.aiPaddleMotion.contact(racket.normal, contactPose.roll, racket.stroke.id, 'shakehand', 'right',
      racket.forehand !== false, true, { pose: contactPose, racket, side: -1 });
    /* Same separation as the player's contact: the flight the solver fitted
     * starts one radius off the face, so the live ball must too. */
    V3.copy(b.p, launch.p); V3.copy(b.v, launch.v); V3.copy(b.w, launch.w);
    this.applyHit(-1, racket, contact, racket.quality, info);
  }

  /* ------------------------- paddle driving ------------------------ */
  paddleTrickAllowed() {
    return (this._equippedRacket ?? 'r-standard') === 'r-standard' && this.pointerFine !== false && this.playerPaddleVisible &&
      !this.pointerDown && !this.swipe?.active && !this.paused && !this._ttSleeping && !this._ttContextLost &&
      !this.preview?.active && !this.replayer?.on && !this.training && !this.demoMode && !this.network?.isInMatch &&
      !this.ball?.live &&
      (typeof document === 'undefined' || !document.hidden) &&
      (this.state === GS.POINT || this.state === GS.SERVE_READY && (this.server === 1 || !!this.freePlay));
  }
  cancelPaddleTrick() { this.paddleTrick?.cancel(); }
  syncPlayerPaddleFace() {
    const pad = this.player, face = this.playerActiveFace;
    if (!pad || pad.activeFace === face) return;
    pad.roll = (pad.roll || 0) * (pad.activeFace === -1 ? -1 : 1) * face;
    this.padRoll = pad.roll; pad.activeFace = face;
    paddlePoseQuaternion(V3.mul(V3.new(), pad.normal, face), pad.roll, pad.q || (pad.q = Q.new()));
    pad.poseReady = true; this._paddleHold = null;
  }
  observePaddleTrick(point, time, noButtons) {
    if (!noButtons || point.rawX < 0 || point.rawX > 1 || point.rawY < 0 || point.rawY > 1 ||
        !this.paddleTrickAllowed()) { this.cancelPaddleTrick(); return; }
    const trick = this.paddleTrick || (this.paddleTrick = new PaddleTrick()), rect = this.canvas.getBoundingClientRect();
    const direction = trick.observe(point.rawX * rect.width, point.rawY * rect.height, time, this.time);
    if (direction && trick.start(direction, this.time, !!this.reducedMotion)) this.updatePaddleTrick();
  }
  updatePaddleTrick() {
    const trick = this.paddleTrick;
    if (!trick?.active) return;
    if (!this.paddleTrickAllowed() || this.reducedMotion && trick.duration) { trick.cancel(); return; }
    if (!trick.advance(this.time)) return;
    this._playerFace = -this.playerActiveFace;
    this.syncPlayerPaddleFace();
  }
  /** Preserve the actual blade pose until the next pointer input. */
  holdPaddlePose(swingVelocity) {
    const pad = this.player, pt = this.pointer || { x: .5, y: .55 };
    const activeFace = pad.activeFace || 1, roll = pad.roll || 0;
    const travel = swingVelocity && !this.reducedMotion && this.settings.followThrough !== false
      ? V3.mul(V3.new(), swingVelocity, Math.min(.018, .11 / Math.max(.001, V3.len(swingVelocity)))) : null;
    this._paddleHold = { x: pt.x, y: pt.y, gestureId: this.swipe?.gestureId, travel,
      pos: V3.clone(pad.pos), normal: V3.clone(pad.normal), roll, activeFace,
      minY: pad.pos.y,
      q: pad.q ? Q.copy(Q.new(), pad.q) : paddlePoseQuaternion(V3.mul(V3.new(), pad.normal, activeFace), roll) };
  }

  resetPaddle(hard) {
    resetPlayerPaddleState(this, hard);
  }

  updatePlayerPaddle(dt, strokeDt = dt) {
    updatePlayerPaddleState(this, dt, strokeDt);
  }
  updateStrikeWindow(dt) {
    const w = this._strike || (this._strike = { on: false, t: 9, k: 0, ready: 0 });
    const b = this.ball, pad = this.player;
    w.on = false; w.ready = 0; w.contactable = false; w.kind = 'none';
    const clock = this.strikeReadClock || (this.strikeReadClock = new PaddleReadClock());
    // A short ball can stop or reverse after its legal bounce and still be
    // returnable. Use the same short-ball envelope as paddle footwork.
    const looseShort = b.p.z > .02 && b.p.z < 1.30 && b.p.y < PH.TABLE_Y + .60;
    const incoming = this.state === GS.RALLY && b.live && b.lastHitBy === -1 && (b.v.z > .2 || looseShort);
    const read = clock.advance(dt, incoming, this.shotId);
    if (this.paused || (this.replayer && this.replayer.on)) { w.k = 0; return; }
    if (this.state === GS.SERVE_TOSS && this.server === 1 && b.live && b.lastHitBy === 0) {
      // No ready circle on the paddle and no "hit now" while the toss rises.
      if (b.v.y < 0 && this.tossRiseNow() >= MATCH_RULES.serveTossMinRise - 1e-6) {
        w.on = true; w.kind = 'serve'; w.t = 0;
        w.contactable = playerInCaptureRange(b.p, pad.pos, true) || playerGraceRange(b.p, pad.pos, true);
        w.ready = w.contactable ? 1 : .4;
      }
    } else if (incoming && this.rallyBounces.some(side => side > 0)) {
      const o = this._strikePred || (this._strikePred = {});
      if (read) predict(V3.clone(b.p), V3.clone(b.v), V3.clone(b.w),
        { dt: 1 / 200, maxT: 1.8, stopZ: pad.pos.z, stopDir: 1, stopAtPlane: true, out: o });
      w.contactable = playerInCaptureRange(b.p, pad.pos) || playerGraceRange(b.p, pad.pos);
      const eta = o.reach && Number.isFinite(o.reachT) ? Math.max(0, o.reachT - clock.age) : Infinity;
      if (w.contactable || eta <= MATCH_RULES.timingHorizon) {
        w.on = true; w.kind = 'rally'; w.t = w.contactable ? 0 : eta;
        w.ready = w.contactable ? 1 : Math.min(.65, clamp(1 - (eta - .1) / .34, 0, 1));
      }
    }
    // The marker is anchored to the actual ball, never a predicted phantom
    // ball or the bat. Radius expresses time, not physical capture size.
    w.x = b.p.x; w.y = b.p.y; w.z = b.p.z;
    w.k = expSmooth(Number.isFinite(w.k) ? w.k : 0, w.on ? 1 : 0, 14, dt);
  }

  /** World -> normalised screen space, so the 2D layer can point at things
   *  that live in 3D (the ball, your bat, the strike window). */
  project(p, out) {
    const m = this.R.viewProj;
    const cw = m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15];
    const o = out || {};
    if (cw <= 1e-4) { o.ok = false; return o; }
    o.x = ((m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12]) / cw) * 0.5 + 0.5;
    o.y = 0.5 - ((m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13]) / cw) * 0.5;
    o.d = cw; o.ok = true;
    return o;
  }

  /* ----------------------------- camera ---------------------------- */

  /** Switching presets is instant and exact: there is nothing to adjust. */
  setCameraPreset(mode) {
    const P = CAMERA_PRESETS[mode];
    if (!P) return;
    this.settings.camera = mode;
    this.ui && this.ui.syncSettings && this.ui.syncSettings();
    this.audio.ui('click');
    this.msg(ET('КАМЕРА · {view}', { view: ET(P.ru) }), 1.1, '#9fd0ff');
  }
  /** Lens zoom trim. 1 = the authored fit, >1 = closer. Quantised to whole
   *  percents so the fit and reach caches see steps, not a continuum. */
  setCamZoom(z) {
    const s = this.settings;
    const v = clamp(Math.round((Number.isFinite(z) ? z : 1) * 100) / 100, CAM_ADJUST.zoomMin, CAM_ADJUST.zoomMax);
    if (v === s.camZoom) return;
    s.camZoom = v;
    if (this.ui && this.ui.syncCameraControls) this.ui.syncCameraControls();
  }
  /** Pitch trim in degrees on top of the preset, quantised to 0.5°.
   *  + = camera higher, looking down more; − = closer to the net's eye level. */
  setCamPitch(p) {
    const s = this.settings;
    const v = clamp(Math.round((Number.isFinite(p) ? p : 0) * 2) / 2, CAM_ADJUST.pitchMin, CAM_ADJUST.pitchMax);
    if (v === s.camPitch) return;
    s.camPitch = v;
    if (this.ui && this.ui.syncCameraControls) this.ui.syncCameraControls();
  }
  /** Reset the view: the authored preset AND a clean trim. */
  camReset() {
    applyGameCalibration(this, 'camZoom', 50);
    applyGameCalibration(this, 'camHeight', 50);
    this.setCameraPreset(CAMERA_ORDER[0]);
    if (this.onCameraCalibrationChange) this.onCameraCalibrationChange({ camZoom: 50, camHeight: 50 });
  }

  /* The camera is rebuilt AFTER the paddle has been placed, so the clamp
   * inside updatePlayerPaddle always works against the previous frame's view
   * matrix. That is invisible while the rig is still and blatant during the
   * point-end and replay cinematics, where the camera travels and leaves the
   * bat parked outside the frame — measured 109 of 18 226 headless match
   * frames, worst 20 % of the viewport past the bottom edge, with the bat
   * frozen in POINT and REPLAY. One cheap re-check against the matrix this
   * frame will actually be drawn with closes it. */
  keepPaddleOnScreen() {
    if (!this.camVPReady || this._paddleHold) return;
    const pad = this.player;
    const s = projectPoint(this.camVP, pad.pos, this._kosS || (this._kosS = {}));
    const m = 0.05;
    if (s.ok && s.x >= m && s.x <= 1 - m && s.y >= m && s.y <= 1 - m) return;
    const t = this._kosT || (this._kosT = { tx: 0, ty: 0, tz: 0 });
    t.tx = pad.pos.x; t.ty = pad.pos.y; t.tz = pad.pos.z;
    clampPaddleToFrustum(this.camVP, t, m);
    pad.pos.x = t.tx; pad.pos.y = t.ty; pad.pos.z = t.tz;
    /* A correction the physics can see as motion is worse than no
     * correction: prevPos/vel used to keep the OLD pose, so the next frame
     * looked like a half-metre bat sweep through whatever was in the way. */
    V3.copy(pad.prevPos, pad.pos);
    V3.copy(pad.prev, pad.pos);
    V3.zero(pad.vel);
  }

  /** The last word on where the bat may be. `updatePlayerPaddle` already
   *  clamps its target, but a cinematic clamp, a follow-through offset and a
   *  table lift all touch the pose afterwards. One hard clamp here makes
   *  "the bat is always inside its authored volume" a property of the frame,
   *  not of the order of those edits. */
  clampPaddleVolume() {
    const pad = this.player;
    pad.pos.z = clamp(pad.pos.z, PADDLE_LIMITS.zStepIn, PADDLE_LIMITS.zFar);
    const lim = paddleLimitsFor(clamp(pad.pos.z, PADDLE_LIMITS.zStepIn, PADDLE_STANCE_Z));
    pad.pos.x = clamp(pad.pos.x, -lim.x, lim.x);
    // The depth-only ready-height rule is deliberately conservative, but a
    // contact pose already cleared the actual blade/rubbers/handle against
    // the table. Raising it afterwards moves the rubber away from the ball.
    let minY = PH.TABLE_Y + lim.yLo;
    if (this._paddleHold) minY = Math.min(minY, this._paddleHold.minY);
    else if (pad.motionStage === 'contact' && pad.contactPose) minY = Math.min(minY, pad.contactPose.pos.y);
    pad.pos.y = clamp(pad.pos.y, minY, PH.TABLE_Y + lim.yHi);
  }

  updateOpponentPose(dt) {
    const ai = this.ai, pad = this.aiPaddle;
    if (!ai || !pad || this._idleStill) return;
    const old = V3.copy(pad.prevPos || (pad.prevPos = V3.new()), pad.pos);
    const velocity = pad.vel || (pad.vel = V3.new());
    const peer = this.network?.isInMatch && this.network.opponentRacket;
    if (peer) {
      V3.copy(pad.pos, peer.pos); V3.copy(pad.normal, peer.normal);
      pad.roll = peer.roll || 0; pad.activeFace = peer.face || 1;
      paddlePoseQuaternion(V3.mul(V3.new(), pad.normal, pad.activeFace), pad.roll, pad.q);
      V3.mul(velocity, V3.sub(velocity, pad.pos, old), 1 / Math.max(dt, 1e-4));
      pad.poseReady = true; return;
    }
    const serving = this.state === GS.SERVE_TOSS && this.server === -1 && this.ball?.live && this.ball.lastHitBy === 0;
    // AI movement owns position on both flights; an old stroke template
    // must not replay another swing or overwrite the next interception.
    const pose = !serving && this.aiPaddleMotion?.sample(dt, { yaw: 0, pitch: -15 * DEG, roll: .28 });
    if (pose?.q) {
      V3.copy(pad.pos, ai.pos);
      V3.copy(pad.normal, pose.normal);
      Q.copy(pad.q, pose.q); pad.roll = pose.roll; pad.activeFace = pose.activeFace;
    } else {
      V3.copy(pad.pos, ai.pos);
      const fn = ai.faceNormal, swing = ai.anim?.swing || 0;
      let visualWindup = 0;
      if (serving) {
        const { toss, windup } = STROKE_CONFIG.serve;
        const phase = serveStrokePhase(this.ball, this.tossStartY ?? PH.TABLE_Y + toss.height, this.tossApex, PH.TABLE_Y + toss.aiContactHeight);
        visualWindup = (1 - Math.abs(phase - 1)) * (this.reducedMotion ? .4 : 1);
        const forward = Math.max(0, phase - 1);
        pad.pos.x = lerp(ai.pos.x, this.ball.p.x, forward) + (ai.forehand === false ? 1 : -1) * windup.lateral * visualWindup;
        pad.pos.y = lerp(ai.pos.y, this.ball.p.y - .025, forward) - windup.yDrop * visualWindup;
        pad.pos.z = lerp(ai.pos.z, this.ball.p.z - windup.contactZ, forward) - windup.amplitude * .78 * visualWindup;
      }
      const normal = this._aiNorm || (this._aiNorm = V3.new());
      V3.set(normal, fn.x + visualWindup * .14 - swing * .10,
        fn.y - visualWindup * .25 + swing * .16, fn.z);
      V3.norm(pad.normal, normal);
      pad.roll = (ai.roll ?? .28) + visualWindup * .24 - swing * .12;
      pad.activeFace = ai.forehand === false ? -1 : 1;
      paddlePoseQuaternion(V3.mul(normal, pad.normal, pad.activeFace), pad.roll, pad.q);
    }
    const clearance = paddleTableClearance(pad.pos, pad.normal, pad.roll, PH.TABLE_Y, PH.T_HALF_WID, PH.T_HALF_LEN, pad.q);
    if (clearance < .006) pad.pos.y += .006 - clearance;
    if (!serving) V3.copy(ai.pos, pad.pos);
    V3.mul(velocity, V3.sub(velocity, pad.pos, old), 1 / Math.max(dt, 1e-4));
    pad.poseReady = true;
  }

  updateCamera(dt) {
    const aspect = this.R.aspect();
    const rig = cameraRigFor(this.settings.camera, this.ball, aspect, this.camRig, {
      zoom: this.settings.camZoom,
      pitch: this.settings.camPitch,
    });
    /* Camera sway is gone: a look-only offset is pure yaw, it reads as the
     * camera turning while the player strafes. Ball follow stays, as a pure
     * translation inside cameraRigFor (eye and look shift together). */
    V3.set(this.camPos, rig.eye.x, rig.eye.y, rig.eye.z);
    V3.set(this.camLook, rig.look.x, rig.look.y, rig.look.z);
    V3.set(this.camPosT, rig.eye.x, rig.eye.y, rig.eye.z);
    V3.set(this.camLookT, rig.look.x, rig.look.y, rig.look.z);
    this.fovT = rig.fov;
    /* POINT CINE (B3): режиссёрский «вдох» объектива на очке — короткий
     * подъём FOV поверх пригнанного рига. _liveRig ниже остаётся БЕЗ пульса,
     * как и при impact-FOV: карта ввода и HUD-полоса не смещаются. */
    if (this.cine && !this.reducedMotion) {
      const energy = this.cine.update(dt);
      if (energy > 0) {
        const k = this.cine.kind;
        const fovUp = k === 'climax' ? 3.2 : k === 'resolution' ? 2.4 : k === 'streak' ? 1.6 : 0.8;
        this.fovT += fovUp * energy;
      }
    }
    if (!Number.isFinite(this.fov) || Math.abs(this.fov - rig.fov) > 8) this.fov = rig.fov;
    this.camShiftY = rig.shiftY;
    this.applyCamera(dt);

    /* HUD and paddle constraints share the exact un-pulsed rig projection so
     * pointerBladeSolve never shifts during impact FOV punches. */
    const lrig = this._liveRig;
    V3.set(lrig.eye, rig.eye.x, rig.eye.y, rig.eye.z);
    V3.set(lrig.look, rig.look.x, rig.look.y, rig.look.z);
    lrig.fov = rig.fov;
    lrig.shiftY = this.camShiftY;
    this.camVP = rigViewProj(lrig, aspect, this._rigBuf);
    this.camVPReady = true;
    this.hudBandY = PLAY_BAND_Y;
    const css = PLAY_BAND_Y.toFixed(4);
    if (css !== this._bandCss) {
      this._bandCss = css;
      if (typeof document !== 'undefined' && document.documentElement)
        document.documentElement.style.setProperty('--band-top', css);
    }
  }

  /** Smoothing, shake and the actual setCamera call — shared by the live
   *  camera and the replay camera. */
  applyCamera(dt) {
    const k = 6.5;
    this.camPos.x = expSmooth(this.camPos.x, this.camPosT.x, k, dt);
    this.camPos.y = expSmooth(this.camPos.y, this.camPosT.y, k, dt);
    this.camPos.z = expSmooth(this.camPos.z, this.camPosT.z, k, dt);
    this.camLook.x = expSmooth(this.camLook.x, this.camLookT.x, k * 1.2, dt);
    this.camLook.y = expSmooth(this.camLook.y, this.camLookT.y, k * 1.2, dt);
    this.camLook.z = expSmooth(this.camLook.z, this.camLookT.z, k * 1.2, dt);
    this.fov = expSmooth(this.fov, this.fovT, 5, dt);

    // Camera shake is an optional impact effect, not part of the simulation.
    this.shake = this.reducedMotion ? 0 : Math.max(0, this.shake - dt * 3.4);
    const s = this.reducedMotion ? 0 : this.shake * this.shake * 0.055;
    const t = this.time * 46;
    const ox = (noise1(t) - 0.5) * s, oy = (noise1(t + 17.3) - 0.5) * s, oz = (noise1(t + 41.7) - 0.5) * s;
    const eye = V3.new(this.camPos.x + ox, this.camPos.y + oy, this.camPos.z + oz);
    const look = V3.new(this.camLook.x + ox * 0.5, this.camLook.y + oy * 0.5, this.camLook.z + oz * 0.5);
    this.R.setCamera(eye, look, { x: 0, y: 1, z: 0 }, this.fov, 0.05, 60, this.camShiftY);
  }

  /** A replay is shot, not spectated: the camera drifts in from wide and
   *  swings over the ball for the contact, so the stroke reads like a
   *  photograph instead of a video of a game. */
  updateCameraReplay(dtReal) {
    const rp = this.replayer, b = this.ball.p;
    if (this.reducedMotion) {
      // Keep the live framing fixed; the ball still follows its full replay trajectory.
      V3.copy(this.camPosT, this.camPos);
      V3.copy(this.camLookT, this.camLook);
      this.fovT = this.fov;
    } else {
      const prog = rp.moment ? clamp(rp.i / Math.max(1, rp.lastFrame), 0, 1) : 0;
      const t = clamp((prog - 0.42) / 0.5, 0, 1);
      const e = t * t * (3 - 2 * t);                     // smoothstep
      const wx = clamp(b.x * 0.35, -1.4, 1.4), wz = clamp(b.z * 0.25 + 3.35, 2.4, 4.0);
      const ox = clamp(b.x * 0.75, -1.5, 1.5), oz = clamp(b.z + 1.35, 0.55, 3.1);
      V3.set(this.camPosT, lerp(wx, ox, e), lerp(2.02, 1.34, e) + Math.sin(this.time * 0.7) * 0.02, lerp(wz, oz, e));
      V3.set(this.camLookT, b.x * 0.9, b.y * 0.9 + 0.06, b.z * 0.9);
      this.fovT = lerp(41, 34, e);
    }
    /* A replay is shot with a plain lens: the authored lens shift belongs to
     * the play frame, and sliding the image during a cinematic reads as a
     * broken projector. */
    this.camShiftY = 0;
    this.applyCamera(dtReal);
    /* camVP is the matrix everything on screen is projected with — the HUD text
     * band, the bat clamp, the strike ring, the projected cursor. During a
     * replay update() returns before updateCamera runs, so camVP used to stay
     * frozen at whatever the LIVE camera last was while the picture was a
     * 34-degree close-up swinging over the ball: every one of those overlays
     * was anchored to a camera that no longer existed. Rebuild it from the
     * camera the replay is actually drawing with. */
    const rg = this._replayRig || (this._replayRig = { eye: V3.new(), look: V3.new(), fov: 40 });
    V3.copy(rg.eye, this.camPos);
    V3.copy(rg.look, this.camLook);
    rg.fov = this.fov;
    rg.shiftY = this.camShiftY;
    this.camVP = rigViewProj(rg, this.R.aspect(), this._rigBuf);
    this.camVPReady = true;
  }

  /* --------------------------- demo bot player ---------------------- */
  updateDemoPlayer(dtReal) {
    if (!this.demoMode) return;
    const b = this.ball;
    /* Автопилот демо: указатель едет к цели С ОГРАНИЧЕНИЕМ СКОРОСТИ —
     * никаких телепортов ракетки на метры. Раньше pointer присваивался
     * напрямую под проекцию мяча каждый кадр: ракетка «прыгала» над столом */
    const steer = (tx, ty) => {
      const p = this._demoPos || (this._demoPos = { x: 0.50, y: 0.65 });
      const vx = tx - p.x, vy = ty - p.y, d = Math.hypot(vx, vy);
      const step = Math.min(d, 1.05 * dtReal);   // ~экран в секунду: спокойно и читаемо
      if (d > 1e-6) { p.x += vx / d * step; p.y += vy / d * step; }
      this.pointer = { x: p.x, y: p.y };
    };

    // Handle active demo gesture progression
    if (this._demoGesture) {
      const g = this._demoGesture;
      g.t += dtReal;
      const progress = clamp(g.t / g.dur, 0, 1);
      const curX = lerp(g.x0, g.x1, progress);
      const curY = lerp(g.y0, g.y1, progress);
      this.pointer = { x: curX, y: curY };
      this.pointerDown = true;
      this.swipe.move(curX, curY, this.time, this.strokeTime);
      this._samplePlayerWork(curX, curY, this.time, this.strokeTime);

      if (progress >= 1) {
        this.swipe.up(g.x1, g.y1, this.time, this.strokeTime);
        this._samplePlayerWork(g.x1, g.y1, this.time, this.strokeTime, true);
        this.pointerDown = false;
        this.swipeReleasedAt = this.time;
        this.lastSwipeT = this.time;
        this._demoPos = { x: g.x1, y: g.y1 };   // продолжить отсюда, без отскока назад
        this._demoGesture = null;
        this._demoCooldown = 0.22;
      }
      return;
    }

    if (this._demoCooldown > 0) {
      this._demoCooldown -= dtReal;
      return;
    }

    // 1. Serving as player 1
    if (this.state === GS.SERVE_READY && this.server === 1) {
      steer(0.50, 0.65);
      this._demoServeWait = (this._demoServeWait || 0) + dtReal;
      if (this._demoServeWait > 0.6) {
        this._demoServeWait = 0;
        this.startToss();
      }
      return;
    }

    // 2. Striking the toss right as it reaches apex and begins falling
    if (this.state === GS.SERVE_TOSS && this.server === 1 && b.lastHitBy === 0) {
      const sp = this.project(b.p, this._pvDemo || (this._pvDemo = {}));
      if (sp.ok) steer(clamp(sp.x, 0.35, 0.65), clamp(sp.y, 0.45, 0.75));
      // Start the stroke as soon as apex is crested
      if ((b.v.y <= 0.15 && this.stateT > 0.16) || b.p.y < (this.tossApex || 1) - 0.02) {
        this.startDemoSwipe('serve');
      }
      return;
    }

    // 3. Returning balls during a rally
    if (this.state === GS.RALLY && b.live && b.lastHitBy === -1) {
      // Guide the pointer towards the incoming ball — плавно
      const sp = this.project(b.p, this._pvDemo || (this._pvDemo = {}));
      if (sp.ok) steer(clamp(sp.x, 0.20, 0.80), clamp(sp.y + 0.05, 0.45, 0.75));
      /* Contract v3: the stroke has to pass through the meeting point, so the
       * bot reads the same prediction the coach ring shows and puts its
       * finger down just before the ball gets there — like a good player. */
      const cp = this.rallyBounces.some((s) => s > 0) ? this.contactPrediction() : null;
      if (cp && cp.t <= 0.06 && this._demoShot !== this.shotId) {
        this._demoShot = this.shotId;
        const q = this.project(cp.p, this._pvDemo2 || (this._pvDemo2 = {}));
        if (q && q.ok) this.startDemoSwipe('rally', q);
      }
    }
  }

  startDemoSwipe(kind, at) {
    const sp = at || this.project(this.ball.p, this._pvDemo || (this._pvDemo = {}));
    const cx = sp.ok ? clamp(sp.x, 0.25, 0.75) : 0.50;
    const cy = sp.ok ? clamp(sp.y, 0.40, 0.80) : 0.65;

    let dx = (Math.random() - 0.5) * 0.04;
    let dy = -0.25; // default: crisp topspin swipe upward
    let dur = 0.08;

    if (kind === 'serve') {
      dy = -0.28; // fast, solid upward swipe for serve
      dx = (Math.random() - 0.5) * 0.03;
      dur = 0.07;
    } else {
      // through the meeting point: a short stroke from just below it
      dur = 0.10;
      dy = -0.14 - Math.random() * 0.03;
      dx = (Math.random() - 0.5) * 0.20;      // placement: left / centre / right
    }

    const x0 = clamp(cx, 0.15, 0.85);
    const y0 = clamp(cy + (kind === 'rally' ? 0.047 : 0.10), 0.25, 0.85);
    const x1 = clamp(x0 + dx, 0.10, 0.90);
    const y1 = clamp(y0 + dy, 0.15, 0.90);

    this.pointer = { x: x0, y: y0 };
    this.pointerDown = true;
    this.swipe.down(x0, y0, this.time, this.strokeTime);
    this._beginPlayerWork(x0, y0, this.time, this.strokeTime);
    /* The attract-mode bot does not go through pointerdown, so it must not
     * inherit a rejected press zone from the last human gesture. */
    const rectD = this.canvas && this.canvas.getBoundingClientRect ? this.canvas.getBoundingClientRect() : null;
    this.swipe.pressZone = { accepted: true, via: 'demo', shape: MATCH_RULES.zoneShape,
      score: 0, along: 0, across: 0, reason: null, pointerType: 'demo',
      radius: MATCH_RULES.pressRadiusPx,
      pressX: x0, pressY: y0, vw: rectD ? rectD.width : 1, vh: rectD ? rectD.height : 1 };
    this._demoGesture = {
      x0, y0, x1, y1,
      t: 0,
      dur
    };
  }

  /* ------------------------------ update --------------------------- */
  update(dtReal) {
    return updateGameLoop(this, dtReal);
  }
  recordBallTrail() {
    const b = this.ball, h = b.hist, times = b.histTimes || (b.histTimes = []);
    if (!h.length) { times.length = 0; b.trailSampleAt = -Infinity; }
    if (!this.settings.showTrail || this.reducedMotion || this._calValues.trailLen <= 0) {
      trimBallTrail(this, 0); return;
    }
    if (times.length && this.time - b.trailSampleAt + 1e-9 < 1 / 120) {
      h[h.length - 3] = b.p.x; h[h.length - 2] = b.p.y; h[h.length - 1] = b.p.z;
      times[times.length - 1] = this.time;
    } else {
      h.push(b.p.x, b.p.y, b.p.z); times.push(this.time); b.trailSampleAt = this.time;
    }
    trimBallTrail(this, this._calValues.trailLen);
  }

  /* Шлейф мяча — тонкая лента постоянной ширины. Раньше ширина росла от
   * скорости и затухала кубом к хвосту, а сама история держалась в 96 точек:
   * получалось почти круглое пятно-облако из десятков аддитивных треугольников.
   * Теперь — одна ширина, короткий хвост, вчетверо меньше геометрии. */
  buildTrail() {
    const h = this.ball.hist, R = this.R, m = this.scene.mesh.trail;
    const n = h.length / 3;
    if (n < 3 || !this.settings.showTrail || this.reducedMotion) { m.count = 0; return; }
    const cam = this.R.camPos;
    let nv = 0, ni = 0;
    const wid = TRAIL_WIDTH;
    for (let i = 0; i < n; i++) {
      const x = h[i * 3], y = h[i * 3 + 1], z = h[i * 3 + 2];
      const nx = i < n - 1 ? h[(i + 1) * 3] : x, ny = i < n - 1 ? h[(i + 1) * 3 + 1] : y, nz = i < n - 1 ? h[(i + 1) * 3 + 2] : z;
      let dx = nx - x, dy = ny - y, dz = nz - z;
      if (i === n - 1 && n > 1) { dx = x - h[(i - 1) * 3]; dy = y - h[(i - 1) * 3 + 1]; dz = z - h[(i - 1) * 3 + 2]; }
      let vx = cam.x - x, vy = cam.y - y, vz = cam.z - z;
      let sx = dy * vz - dz * vy, sy = dz * vx - dx * vz, sz = dx * vy - dy * vx;
      /* Head-on flight (the common case: the opponent's shot comes straight
       * at the camera) makes dir ∥ toCam, so the camera-facing side vector
       * degenerates and the ribbon twisted into dotted fragments. Blend
       * toward the world-up cross axis as sin(angle(dir,toCam)) drops: the
       * ribbon then reads as a lateral motion streak at the ball instead
       * of collapsing. Continuous at both ends (blend 0 off-axis, 1 head-on). */
      const dl = Math.hypot(dx, dy, dz) || 1, vl = Math.hypot(vx, vy, vz) || 1;
      const sinT = Math.hypot(sx, sy, sz) / (dl * vl);
      if (sinT < 0.4) {
        const fx = -dz / dl, fz = dx / dl;             // unit dir × up (y = 0)
        const fl = Math.hypot(fx, fz);
        const k = 1 - sinT / 0.4, il = sinT > 1e-9 ? 1 / (dl * vl * sinT) : 0;
        if (fl > 1e-6) {
          sx = sx * il * (1 - k) + (fx / fl) * k;
          sy = sy * il * (1 - k);
          sz = sz * il * (1 - k) + (fz / fl) * k;
        } else { sx *= il; sy *= il; sz *= il; }       // vertical flight: camera axis is fine
      } else { const il = 1 / (dl * vl * sinT); sx *= il; sy *= il; sz *= il; }
      const sn = Math.hypot(sx, sy, sz) || 1;
      const t = i / (n - 1);
      const w = wid * (0.16 + 0.84 * Math.pow(t, 0.62));   // fat at the ball, thin but present at the tail
      sx = sx / sn * w; sy = sy / sn * w; sz = sz / sn * w;
      m.pos[nv * 3] = x - sx; m.pos[nv * 3 + 1] = y - sy; m.pos[nv * 3 + 2] = z - sz;
      m.nrm[nv * 3] = 0; m.nrm[nv * 3 + 1] = 1; m.nrm[nv * 3 + 2] = 0;
      m.uv[nv * 2] = t; m.uv[nv * 2 + 1] = 0; nv++;
      m.pos[nv * 3] = x + sx; m.pos[nv * 3 + 1] = y + sy; m.pos[nv * 3 + 2] = z + sz;
      m.nrm[nv * 3] = 0; m.nrm[nv * 3 + 1] = 1; m.nrm[nv * 3 + 2] = 0;
      m.uv[nv * 2] = t; m.uv[nv * 2 + 1] = 1; nv++;
      if (i > 0) {
        const a = (i - 1) * 2;
        m.idx[ni++] = a; m.idx[ni++] = a + 1; m.idx[ni++] = a + 2;
        m.idx[ni++] = a + 1; m.idx[ni++] = a + 3; m.idx[ni++] = a + 2;
      }
    }
    R.uploadDyn(m, nv, ni);
  }

  billboard(out, pos, size, roll, sy) {
    const t = this._bb || (this._bb = { f: V3.new(), q: Q.new(), q2: Q.new(), s: V3.new(), up: V3.new(0, 1, 0) });
    V3.sub(t.f, this.R.camPos, pos); V3.norm(t.f, t.f);
    Q.lookRotation(t.q, t.f, t.up);
    if (roll) { Q.setAxisAngle(t.q2, t.f.x, t.f.y, t.f.z, roll); Q.mul(t.q, t.q2, t.q); }
    V3.set(t.s, size, sy === undefined ? size : sy, size);
    return M4.compose(out, pos, t.q, t.s);
  }

  drawDynamic(shadowPass) {
    return drawGameDynamic(this, shadowPass);
  }
  drawContactShadows() {
    if (this.state === GS.MENU && this.lobbyScene?.active) { this.lobbyScene.drawShadows(); return; }
    const pointBall = !this.replayer?.on && (this.state === GS.POINT || this.state === GS.MATCH_END) && this._pointBall;
    const R = this.R, S = this.scene, b = pointBall || this.ball;
    const TY = PH.TABLE_Y, HW = PH.T_HALF_WID + 0.05, HL = PH.T_HALF_LEN + 0.05;
    S.blob(R, 0, 0, 0, 0, 1, 0.12, 1);                       // under the table
    const onTable = (x, z) => Math.abs(x) < HW && Math.abs(z) < HL;

    if ((pointBall || b.live || this.state === GS.SERVE_READY) && onTable(b.p.x, b.p.z) && b.p.y > TY - 0.02) {
      S.blob(R, b.p.x, b.p.y, b.p.z, TY, 0.085, 0.40, 1);
    }
    /* Ракетки: одно пятно, только когда ракетка над столом. Тень за его
     * пределами игроку ничего не сообщает, а кадр заливает. */
    const pp = this.player.pos;
    if (onTable(pp.x, pp.z)) S.blob(R, pp.x, pp.y, pp.z, TY, 0.16, 0.33, 1.1);
    const ap = this.aiPaddle.pos;
    if (onTable(ap.x, ap.z)) S.blob(R, ap.x, ap.y, ap.z, TY, 0.15, 0.27, 1.15);
  }

  /** Short haptic pulse on touch devices. Silent no-op everywhere else.
   *  kind: optional semantic type forwarded by the embed bridge to the
   *  Telegram host ('success' | 'error' | 'warning' | 'light' | 'medium' |
   *  'heavy' | 'rigid' | 'soft'); the numeric pattern stays the fallback. */
  buzz(ms, kind) {
    if (!this.settings.haptics) return;
    this._hapticKind = typeof kind === 'string' ? kind : null;
    if (navigator.vibrate) { try { navigator.vibrate(ms); } catch (e) { /* ignore */ } }
  }

  drawFX() {
    return drawGameFX(this);
  }
  drawOpponent() {}


  /** Один принятый контакт ракетки — одна короткая световая пульса в точке
   *  касания. Цвет = ПРИНЯТЫЙ УДАР из канонических STROKES-метаданных (скользящий
   *  контакт приносит голое `{id:'BLOCK'}` без `.col` — всё равно читаем
   *  палитру по id), подача берёт цвет того ударного движения, которое она
   *  исполняет, а неизвестный id остаётся нейтральным: вспышка не имеет права
   *  выдавать неклассифицированный контакт за конкретный удар. */
  _recordContactFlash(side, strokeId, contactP, t) {
    const flashes = this.contactFlashes;
    if (!flashes || this.reducedMotion || this.paused || this._ttSleeping || this.preview?.active || this.replayer?.on) return;
    if (this.state !== GS.RALLY && this.state !== GS.SERVE_TOSS) return;
    if (!Number.isFinite(t) || !contactP || !Number.isFinite(contactP.x) || !Number.isFinite(contactP.y) || !Number.isFinite(contactP.z)) return;
    const known = strokeId && STROKES[strokeId] ? strokeId : null;
    const meta = known ? (STROKES[SERVE_STROKE_ALIAS[known] || known] || STROKES.BLOCK) : null;
    const rgb = flashRgb(meta);
    const ident = side + '/' + (this.shotId || 0);
    if (this._contactFlashSeen && this._contactFlashSeen.has(ident)) return;
    if (this._contactFlashSeen) this._contactFlashSeen.add(ident);
    flashes.push({ side, id: known, p: V3.clone(contactP), r: rgb[0], g: rgb[1], b: rgb[2], birth: t, life: CONTACT_FLASH_LIFE_S });
    if (flashes.length > 2) flashes.shift();
  }

  render() {
    if (this.preview?.active) { if (!this._ttSleeping) this.preview.render(); return; }
    const menuLobby = this.state === GS.MENU && this.lobbyScene?.active;
    if (menuLobby) this.lobbyScene.beforeRender();
    const R = this.R;
    if (R.beginShadow()) {
      this.scene.drawStatic(R, true);
      this.drawDynamic(true);
    }
    R.beginScene([0.018, 0.022, 0.032]);
    this.scene.drawStatic(R, false);   // court, grounded table and shadows
    this.drawContactShadows();         // soft grounding shade — единственная «подложка» мяча
    this.drawDynamic(false);           // ball + bats (opaque)
    this.scene.drawNet(R);             // alpha-blended net on top of them
    if (!menuLobby) this.drawFX();     // lobby never inherits match hints/trails
    R.present(this.reducedMotion ? 0 : menuLobby ? this.lobbyScene.clock : this.time);
    if (menuLobby) this.lobbyScene.afterRender();
  }
}

/* ---------------- contact flash (phase 1) ---------------------------
 * Одна пульса = один принятый контакт. Живёт в НЕЗАМЕДЛЕННОМ времени
 * Game.time (120 мс реальных при любом timeScale), не зависит от шлейфа,
 * частиц и инвентаря. */
const CONTACT_FLASH_LIFE_S = 0.12;
const CONTACT_FLASH_OPACITY = 0.24;
const CONTACT_FLASH_W0 = 3.5;          // nominal diameter in ball radii
const CONTACT_FLASH_W1 = 0.9;

function hexToRgb(h) {
  const n = parseInt(h.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/* HEX контактной вспышки конвертируется один раз на удар, а не на кадр;
 * неизвестный удар (meta === null) красится нейтральным — он не «BLOCK»,
 * он просто принятый контакт без классификации. */
const FLASH_NEUTRAL_HEX = '#a9b8c6';
const _flashRgbCache = new Map();
function flashRgb(stroke) {
  const key = stroke ? stroke.id : '#neutral';
  let c = _flashRgbCache.get(key);
  if (!c) {
    c = hexToRgb((stroke && stroke.col) || FLASH_NEUTRAL_HEX);
    _flashRgbCache.set(key, c);
  }
  return c;
}
