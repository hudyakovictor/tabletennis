'use strict';

function detectInputMode(win = window, nav = navigator) {
  const matches = query => !!(win.matchMedia && win.matchMedia(query).matches);
  return matches('(pointer: coarse)') || ((nav.maxTouchPoints || 0) > 0 && !matches('(pointer: fine)')) ? 'touch' : 'mouse';
}

let trainingSerial = 0;

class SimpleTrainer {
  constructor(game, options = {}) {
    this.g = game;
    this.stroke = findStroke(options.strokeId ?? 'DRIVE');
    if (!this.stroke) throw new RangeError('Unknown training stroke');
    this.strokeId = this.stroke.id;
    this.requestId = options.requestId;
    this.sessionId = 'drill-' + (++trainingSerial);
    this.mode = 'stroke';
    this.attemptNo = this.attempts = this.correct = 0;
  }

  sync() { this.g.ui?.trainSync(this); }

  snapshot() {
    return { requestId: this.requestId, sessionId: this.sessionId, mode: this.mode, strokeId: this.strokeId,
      phase: this.phase, cue: this.cue, attemptNo: this.attemptNo, attempts: this.attempts,
      correct: this.correct, shotId: this.contact?.shotId ?? null, feedback: this.feedback };
  }

  begin() {
    const g = this.g, b = g.ball, f = this.stroke.feed;
    this.phase = 'live'; this.cue = f ? 'incoming' : 'toss'; this.feedback = null;
    this.attemptNo++; this.contact = null; this.pressed = this.frozen = this.bounced = false;
    this.elapsed = this.holdAge = 0;
    g.cancelInput(); g._acc = 0; g.rally = 0; g.server = 1;
    g.rallyBounces.length = 0; g.serveBounces = 0; g.netTouched = false;
    g.resetPaddle(true); g.ai.reset(); b.restT = 0;
    if (!f) { g.prepServe(); this.sync(); return; }

    const x = (f.x || 0) * (g.settings.hand === 'left' ? -1 : 1);
    const p = V3.new(x, f.y || PH.TABLE_Y + .28, f.from || -1.2), w = V3.new(f.top, f.side || 0, 0);
    const launch = solveLaunch(p, { x, z: f.depth }, w, { speed: f.speed, netClear: .055, speedForgive: .45 });
    g.isServeBall = false; g.setState(GS.RALLY);
    if (!launch || !(launch.clear > 0 && launch.landed?.z > 0)) { this.settle('feed'); return; }
    V3.copy(b.p, p); V3.copy(b.w, w); V3.set(b.v, launch.vx, launch.vy, launch.vz); Q.identity(b.q);
    b.live = true; b.lastHitBy = -1; b.hist.length = 0; b.trailStroke = b.trailGrade = b.golden = null;
    g.shotId++; V3.copy(g.ai.pos, p); V3.copy(g.aiPaddle.pos, p);
    this.sync();
  }

  coachCue() {
    if (this.g.hintContact === false || this.phase !== 'live' || this.contact) return null;
    const g = this.g;
    if (!this.stroke.feed) return { kind: this.cue === 'toss' ? 'tap' : 'contact', p: g.ball.p, serve: true, frozen: this.frozen };
    if (this.frozen) return { kind: 'contact', p: g.ball.p, frozen: true,
      gesture: this.strokeId === 'DRIVE' ? { kind: 'swipe', points: [[-.04, .01], [0, 0], [.07, -.016]] } : null };
    const cp = g.contactPrediction();
    return cp && { kind: 'contact', level: 'approach', p: cp.p, t: cp.t, subtle: true };
  }

  refreshHelp() {
    if (this.frozen && this.g.hintContact === false) { this.frozen = false; this.cue = 'swing'; this.sync(); }
  }

  onPress() {
    if (this.phase !== 'live' || this.contact) return;
    this.pressed = true;
    if (this.cue === 'toss') { this.cue = 'rising'; this.sync(); }
  }

  update(dtReal, dt) {
    if (this.phase !== 'live') return;
    const g = this.g, b = g.ball;
    if (this.frozen) {
      // Keep the legal incoming velocity intact. The normal DOM/paddle path
      // can hit this ball; an empty swing releases it rather than scoring it.
      if (this.holdGesture !== g.swipe.gestureId) {
        this.holdAge += dtReal;
        if (!g.swipe.active || this.holdAge > .45) { this.frozen = false; this.cue = 'swing'; this.sync(); }
      }
      return;
    }
    if (this.cue === 'toss') return;
    this.elapsed += dt;
    const meet = this.stroke.feed ? this.bounced && b.lastHitBy === -1 && b.p.z >= (this.stroke.feed.meet || 1.12)
      : g.state === GS.SERVE_TOSS && b.v.y < 0 && g.tossRiseNow() >= MATCH_RULES.serveTossMinRise && b.p.y <= PH.TABLE_Y + .36;
    if (g.hintContact !== false && b.live && !this.contact && meet && (this.cue === 'incoming' || this.cue === 'rising') && !g.swipe.active) {
      this.frozen = true; this.holdGesture = g.swipe.gestureId; this.cue = 'strike'; this.sync();
    } else if (this.elapsed > 6) this.onFault(-1, '');
  }

  onPlayerHit(info, racket) {
    const g = this.g;
    if (this.phase !== 'live' || !this.pressed || this.contact || g.ball.lastHitBy !== 1) return;
    this.frozen = false;
    this.contact = { strokeId: racket.stroke.id, shotId: g.shotId, speed: V3.len(g.ball.v) * 3.6,
      spin: V3.len(g.ball.w) / TAU, bounces: [] };
    if (this.stroke.feed && !this.bounced) { this.settle('early'); return; }
    this.cue = 'flight'; this.sync();
  }

  // Called only for table contacts accepted by Game.onBounce's match rules.
  onBounce(side, hitter) {
    if (this.phase !== 'live') return;
    if (hitter === -1 && side === 1) { this.bounced = true; return; }
    if (hitter !== 1 || !this.contact || this.contact.shotId !== this.g.shotId) return;
    this.contact.bounces.push(side);
    if (side !== -1) return;
    const p = this.g.ball.p;
    this.contact.landing = { x: p.x, z: p.z };
    const legal = this.stroke.feed ? this.contact.bounces.length === 1 : this.contact.bounces.join(',') === '1,-1';
    this.settle(!legal ? 'serveFault' : this.contact.strokeId !== this.strokeId ? 'stroke' : 'counted');
  }

  onFault(who, reason) {
    if (this.phase !== 'live') return;
    this.settle(reason === 'LET' ? 'let' : !this.contact ? 'miss' : !this.stroke.feed ? 'serveFault'
      : this.g.netTouched ? 'net' : 'out');
  }

  settle(code) {
    this.phase = 'result'; this.frozen = false;
    this.feedback = { ...this.contact, code };
    if (this.pressed && code !== 'let' && code !== 'feed') this.attempts++;
    if (code === 'counted') this.correct++;
    this.g.ball.live = false;
    if (this.g.state !== GS.RALLY) this.g.setState(GS.RALLY);
    // Commit the settled shot before the host exposes Finish/Exit on the result.
    if (code === 'counted') this.g.ui?.trainProgress(this);
    this.sync();
  }

  action(action) {
    if (action === 'resume') return this.phase === 'live' && this.g.paused;
    if (this.phase !== 'result') return false;
    if (action === 'retry') { this.begin(); return true; }
    if (action !== 'finish') return false;
    this.phase = 'done'; this.sync(); this.g.ui?.trainDone(this); return true;
  }

  quit() {
    this.frozen = false; this.phase = 'done'; this.g.ball.live = false;
    this.g.training = null; this.g.ui?.trainHide();
  }
}
