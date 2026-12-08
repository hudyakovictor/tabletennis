/* Упрощённый тренер: показ → попытка → вердикт. Без модулей, навыков,
 * реплеев и сложной прогрессии. Прогресс: пройден / не пройден на удар. */
'use strict';

function detectInputMode(win = window, nav = navigator) {
  const matches = query => !!(win.matchMedia && win.matchMedia(query).matches);
  return matches('(pointer: coarse)') || ((nav.maxTouchPoints || 0) > 0 && !matches('(pointer: fine)')) ? 'touch' : 'mouse';
}

const COACH_FREEZE_T = 0.22;

/* Простая запись попытки (только для отладки, без реплея). */
class TrainingAttempt {
  constructor(strokeId, targetId) {
    this.strokeId = strokeId;
    this.targetId = targetId;
    this.success = false;
    this.reason = null;
    this.speed = 0;
    this.spin = 0;
    this.landing = null;
    this.time = 0;
  }
}

class SimpleTrainer {
  constructor(game, options = {}) {
    this.g = game;
    this.mode = options.mode || 'free'; // 'free' — любой удар, 'course' — по порядку
    this.sessionId = 'train-' + Date.now();
    this.strokeId = options.strokeId || 'DRIVE';
    this.targetId = options.targetId || 'center';
    this.state = 'show'; // 'show' | 'try' | 'result'
    this.t = 0;
    this.msg = '';
    this.msgCol = '#fff';
    this.attempt = null;
    this.attempts = 0;
    this.passed = false;
    this.finished = false;
    this._feedTimer = 0;
    this._cueP = null;
    this._cueBall = -1;
    this._localKey = 'tt-train-v1';
    this._loadProgress();
  }

  _loadProgress() {
    try {
      const raw = localStorage.getItem(this._localKey);
      this.progress = raw ? JSON.parse(raw) : {};
    } catch (e) { this.progress = {}; }
  }
  _saveProgress() {
    try { localStorage.setItem(this._localKey, JSON.stringify(this.progress)); } catch (e) {}
  }
  isPassed(strokeId) { return !!this.progress[strokeId]; }
  markPassed(strokeId) {
    this.progress[strokeId] = true;
    this._saveProgress();
  }

  begin() {
    const g = this.g;
    g.score = [0, 0]; g.rally = 0; g.server = 1;
    g.state = GS.RALLY; g.ball.live = false; g.isServeBall = false;
    g.rallyBounces.length = 0; g.serveBounces = 0; g.netTouched = false;
    if (g.resetPaddle) g.resetPaddle(true);
    this.state = 'show';
    this.t = 0; this.msg = ''; this.msgCol = '#fff';
    this.attempt = null; this.attempts = 0; this.passed = false; this.finished = false;
    this._feedTimer = 0; this._cueP = null; this._cueBall = -1;
    this.sync();
  }

  sync() { this.revision = (this.revision || 0) + 1; if (this.g.ui && this.g.ui.trainSync) this.g.ui.trainSync(this); }

  snapshot() {
    return {
      sessionId: this.sessionId, mode: this.mode, strokeId: this.strokeId,
      targetId: this.targetId, state: this.state, t: this.t, msg: this.msg,
      attempts: this.attempts, passed: this.passed, finished: this.finished,
      progress: this.progress,
    };
  }

  /* Показ правильного удара: мяч летит к игроку, ракетка показывает замах. */
  _showStroke(dt) {
    const g = this.g, b = g.ball;
    this.t += dt;
    const stroke = findStroke(this.strokeId);
    if (!stroke) { this.state = 'result'; this.passed = true; this.sync(); return; }

    // Подача: сначала подброс, потом удар
    if (stroke.type === 'serve') {
      if (g.state === GS.SERVE_READY) {
        this.t = 0;
        if (g.server === 1 && g.ball.lastHitBy === 0 && !g.ball.live) {
          // Игрок должен сам подбросить и бить — показ только цели
          this.msg = stroke.descRu;
          this.msgCol = '#9fd0ff';
          return;
        }
      }
      if (g.state === GS.SERVE_TOSS && g.ball.live && g.ball.lastHitBy === 0) {
        // Бот бьёт по падающему мячу (показ)
        if (this.t > 0.6) {
          this._botServeHit();
        }
      }
      return;
    }

    // Розыгрыш: кормим мяч, бот показывает удар
    if (!b.live || b.lastHitBy !== -1) {
      this._feed();
      return;
    }
    // Мяч летит к игроку, ждём контакта или покажем бота
    if (b.p.z > 0.5 && b.v.z > 0) {
      // Мяч приближается — показываем цель
      this.msg = stroke.descRu;
      this.msgCol = '#9fd0ff';
    }
    // Если мяч близко к ракетке игрока и он не бьёт — показываем бота через 1.5с
    if (b.p.z > 1.2 && this.t > 1.5) {
      this._botHit();
    }
  }

  _feed() {
    const g = this.g, b = g.ball;
    const stroke = findStroke(this.strokeId);
    const target = findTarget(this.targetId);

    if (g.cancelInput) g.cancelInput();
    this.phase = 'wait'; this.t = 0; this.msg = ''; this.msgKey = null;
    this.attempt = null; this.result = null; this.feedback = null;
    this.ballNo++; this.heldOnce = false; this._cueP = null;
    this.attemptId++; this.recording = null; this.recordingFrame = null;

    g.rallyBounces.length = 0; g.serveBounces = 0; g.netTouched = false; g.rally = 0;
    if (g.recorder && g.recorder.reset) g.recorder.reset();
    if (g.ai && g.ai.reset) g.ai.reset();

    const F = stroke.feed || { speed: 5, top: 35, side: 0, cork: 0, depth: 0.62, clear: 0.12, y0: 1.0 };
    const side = this.strokeId % 2 ? -1 : 1;
    const lane = this.targetId === 'left' ? -0.35 : this.targetId === 'right' ? 0.35 : 0;
    const p = V3.new(lane, F.y0 || PH.TABLE_Y + 0.32, -1.20);
    const w = V3.new(F.top || 0, (F.side || 0) * side, (F.cork || 0) * side);
    const targetPt = { x: this.targetId === 'left' ? lane : this.targetId === 'right' ? -lane * 0.5 : 0, z: F.depth || 0.62 };

    // Подбираем скорость чтобы мяч сел в цель
    let sol = null;
    for (const spd of [F.speed, F.speed * 1.15, F.speed * 1.30]) {
      const s = solveLaunch(p, targetPt, w, { speed: spd, netClear: F.clear, speedForgive: 0.45 });
      if (s) { sol = s; break; }
    }
    if (!sol) { this.msg = 'Ошибка кормёжки'; this.msgCol = '#ff4b3e'; return; }

    const v = V3.new(sol.vx, sol.vy, sol.vz);
    const test = predict(p, v, w, { dt: PH.SIM_DT, maxT: 3, stopOnFirstBounce: true });
    if (test.hitNet || test.diverged || !test.landed || test.landed.z <= 0.03) {
      this.msg = 'Ошибка траектории'; this.msgCol = '#ff4b3e'; return;
    }

    V3.copy(b.p, p); V3.copy(b.v, v); V3.copy(b.w, w);
    Q.identity(b.q); b.live = true; b.hist.length = 0; b.lastHitBy = -1; b.golden = null; b.trailGrade = null;
    g.shotId = (g.shotId || 0) + 1; g.isServeBall = false; g.state = GS.RALLY; g.stateT = 0;
    if (g.ai) { V3.copy(g.ai.pos, launch.p); if (g.ai.anim) { g.ai.anim.swing = 1; g.ai.anim.windup = 0; } }
    if (g.aiPaddle) V3.copy(g.aiPaddle.pos, launch.p);
    this.state = 'try'; this.t = 0; this.sync();
  }

  _botServeHit() {
    const g = this.g, b = g.ball;
    // Простой показ подачи: бот бьёт по падающему мячу
    const stroke = findStroke(this.strokeId);
    const side = g.server === 1 ? -1 : 1;
    const pad = g.aiPaddle;
    const contact = V3.clone(b.p);
    const racket = {
      normal: V3.new(0, 0.3, -side), vR: V3.new(0, 2, -side * 6), quality: 0.8,
      stroke: { id: this.strokeId }, rubber: {}, valid: true,
    };
    const info = impactRacket(b.v, b.w, racket.normal, racket.vR, racket.quality, racket.rubber);
    if (!info) return;
    V3.copy(pad.normal, racket.normal);
    V3.copy(pad.pos, contact); V3.copy(g.ai.pos, contact);
    V3.copy(b.p, contact);
    V3.addScaled(b.p, b.p, racket.normal, PH.R * 1.05);
    g.applyHit(-1, racket, contact, racket.quality, info);
    this.state = 'try'; this.t = 0; this.sync();
  }

  _botHit() {
    const g = this.g, b = g.ball;
    const pad = g.aiPaddle;
    const contact = V3.clone(b.p);
    const stroke = findStroke(this.strokeId);
    const side = g.server === 1 ? -1 : 1;
    const racket = {
      normal: V3.new(0, 0.3, -side), vR: V3.new(0, 3, -side * 5), quality: 0.8,
      stroke: { id: this.strokeId }, rubber: {}, valid: true,
    };
    const info = impactRacket(b.v, b.w, racket.normal, racket.vR, racket.quality, racket.rubber);
    if (!info) return;
    V3.copy(pad.normal, racket.normal);
    V3.copy(pad.pos, contact); V3.copy(g.ai.pos, contact);
    V3.copy(b.p, contact);
    V3.addScaled(b.p, b.p, racket.normal, PH.R * 1.05);
    g.applyHit(-1, racket, contact, racket.quality, info);
    this.state = 'try'; this.t = 0; this.sync();
  }

  /* Попытка игрока: мяч отбит, проверяем результат. */
  onPlayerHit(info, racket, contactP) {
    if (this.state !== 'try') return;
    const g = this.g, b = g.ball;
    const stroke = racket.stroke && racket.stroke.id;
    if (!stroke || stroke !== this.strokeId) {
      this._fail('Неверный удар: ожидался ' + findStroke(this.strokeId).descRu);
      return;
    }
    this.attempts++;
    const speed = V3.len(b.v) * 3.6;
    const spin = measureShotSpin(b.w, b.v);
    const landing = { x: b.p.x, z: b.p.z };
    const target = findTarget(this.targetId);
    const inTarget = target && b.p.x >= target.x0 && b.p.x <= target.x1 &&
      b.p.z >= target.z0 && b.p.z <= target.z1;

    this.attempt = new TrainingAttempt(this.strokeId, this.targetId);
    this.attempt.speed = speed;
    this.attempt.spin = spin.totalRps;
    this.attempt.landing = landing;
    this.attempt.time = this.t;

    if (!inTarget) {
      this._fail('Мяч ушёл в ' + (b.p.x < target.x0 ? 'левую' : b.p.x > target.x1 ? 'правую' : b.p.z < target.z0 ? 'короткую' : 'длинную') + ' зону');
      return;
    }
    // Проверяем вращение (для подач)
    if (stroke.startsWith('SERVE_')) {
      if (spin.totalRps < 1 && stroke !== 'SERVE_NO_SPIN') {
        this._fail('Слишком мало вращения на подаче');
        return;
      }
    }
    this.passed = true;
    this.markPassed(this.strokeId);
    this.msg = 'Зачтено! ' + speed.toFixed(0) + ' км/ч, вращение ' + Math.round(spin.totalRps) + ' об/с';
    this.msgCol = '#3bf5a0';
    this.state = 'result'; this.sync();
  }

  _fail(reason) {
    this.passed = false;
    this.msg = 'Не зачтено: ' + reason;
    this.msgCol = '#ff4b3e';
    this.state = 'result'; this.sync();
  }

  /* Обновление кадра (вызывается из игрового цикла). */
  update(dtReal, dt) {
    const g = this.g;
    if (this.state === 'show') {
      this._showStroke(dt);
    } else if (this.state === 'try') {
      this.t += dt;
      // Таймаут попытки
      if (this.t > 8) { this._fail('Время вышло'); }
    } else if (this.state === 'result') {
      this.t += dt;
      if (this.t > 3) { this.state = 'show'; this.t = 0; this.msg = ''; this.sync(); }
    }
  }

  action(action, answer) {
    if (action === 'restart') { this.begin(); return true; }
    if (this.finished) return false;
    if (action === 'next') {
      if (this.state === 'result') { this.state = 'show'; this.t = 0; this.msg = ''; this.sync(); return true; }
      return false;
    }
    if (action === 'stroke') {
      // Смена удара
      const stroke = findStroke(answer);
      if (stroke) {
        this.strokeId = stroke.id;
        this.begin();
        return true;
      }
      return false;
    }
    if (action === 'target') {
      const target = findTarget(answer);
      if (target) { this.targetId = target.id; this.sync(); return true; }
      return false;
    }
    return false;
  }

  /* Тренировка завершена (все удары пройдены или пользователь вышел). */
  quit() {
    this.finished = true;
    this.g.training = null;
    this.g.ball.live = false;
    this.g.state = GS.MENU;
    if (this.g.ui && this.g.ui.trainHide) this.g.ui.trainHide();
  }
}

if (typeof module !== 'undefined' && module.exports) module.exports = { SimpleTrainer, findStroke, findTarget, TRAIN_STROKES, TRAIN_TARGETS };
