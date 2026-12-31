/* =====================================================================
 *  PLAYER PADDLE CONTROLLER
 *  Чистое, изолированное управление позицией, позой и сбросом ракетки игрока.
 *  Переписано с нуля без конфликтующих костылей (serveSlide, recenterT,
 *  самопроизвольного step-in при подаче соперника).
 * ===================================================================== */
'use strict';

function resetPlayerPaddleState(game, hard) {
  game.cancelPaddleTrick();
  const pad = game.player;
  const poseRoll = pad.roll;
  const broken = ![pad.pos.x, pad.pos.y, pad.pos.z].every(Number.isFinite);
  const resetPosition = hard || broken;

  if (resetPosition || !game.pointer || !Number.isFinite(game.pointer.x) || !Number.isFinite(game.pointer.y)) {
    game.pointer = { x: 0.5, y: 0.55 };
    game.pointerInside = true;
  }

  game.pointerDown = false;
  game.padYaw = 0;
  /* Same ready-roll convention as the AI reset (55_ai.js) and the contact
   * pose: hand sign only, no activeFace factor — the face flip lives in
   * the lookRotation inside paddlePoseQuaternion. The old inverted sign
   * seeded the blade 32° off the pose it settled into every reset. */
  game.padRoll = (game.settings.hand === 'left' ? -1 : 1)
    * (game.settings.grip === 'penhold' ? Math.PI - 0.052 : 0.28);
  game.padPitch = -(game.settings.grip === 'penhold' ? 5 : 15) * Math.PI / 180;

  if (game.paddleMotion) game.paddleMotion.reset();
  if (game.paddleReadClock) game.paddleReadClock.reset();
  if (game.strikeReadClock) game.strikeReadClock.reset();
  if (game._strike) { game._strike.on = false; game._strike.k = 0; }
  if (resetPosition) pad.forehand = true;

  pad.motionStage = 'ready';
  game.liveStroke = null;
  game._prep = 0;
  game._serveOrigin = null;
  game._settlePaddleFace = false;
  game.mouseTrail = [];
  pad.yaw = 0;
  pad.pitch = game.padPitch;
  pad.roll = game.padRoll;

  if (game.followThrough) game.followThrough.active = false;
  game.recenterT = 0;
  game.tossQueued = false;
  game.tossQueuedAt = -9;
  game.swipe.cancel();

  if (game._paddlePred) game._paddlePred.reach = null;
  if (game._strikePred) game._strikePred.reach = null;
  if (game._volleyPred) game._volleyPred.reach = null;

  if (resetPosition) {
    V3.set(pad.pos, PADDLE_HOME.x, PADDLE_HOME.y, PADDLE_HOME.z);
    V3.copy(pad.prevPos, pad.pos);
    V3.copy(pad.prev, pad.pos);
    V3.zero(pad.vel);
    V3.set(pad.normal, 0, Math.sin(game.padPitch), -Math.cos(game.padPitch));
    pad.activeFace = game.playerActiveFace;
    paddlePoseQuaternion(V3.mul(V3.new(), pad.normal, pad.activeFace), pad.roll, pad.q || (pad.q = Q.new()));
    pad.poseReady = true;
  } else {
    const face = paddleFaceAngles(pad.normal);
    game.padYaw = pad.yaw = face.yaw;
    game.padPitch = pad.pitch = face.pitch;
    game.padRoll = pad.roll = Number.isFinite(poseRoll) ? poseRoll : game.padRoll;
  }

  pad.swing = 0;
  game._ptTarget = { tx: pad.pos.x, ty: pad.pos.y, tz: pad.pos.z };
  game._paddleHold = null;
  if (!resetPosition) game.holdPaddlePose();
}

function updatePlayerPaddleState(game, dt, strokeDt = dt) {
  game.updatePaddleTrick();
  const cfg = STROKE_CONFIG.racket;
  const pad = game.player;

  if (!Number.isFinite(pad.pos.x) || !Number.isFinite(pad.pos.y) || !Number.isFinite(pad.pos.z)) {
    V3.set(pad.pos, PADDLE_HOME.x, PADDLE_HOME.y, PADDLE_HOME.z);
  }
  V3.copy(pad.prev, pad.pos);
  pad.prevPos = pad.prevPos || V3.clone(pad.pos);
  V3.copy(pad.prevPos, pad.pos);
  if (!Number.isFinite(game.padYaw)) game.padYaw = 0;
  if (!Number.isFinite(game.padPitch)) game.padPitch = -0.26;
  if (!Number.isFinite(game.padRoll)) game.padRoll = 0;

  let pt = game.pointer || { x: 0.5, y: 0.55 };
  if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
    pt = { x: 0.5, y: 0.55 };
    game.pointer = pt;
  }

  const ball = game.ball, ownServe = game.server === 1 && (game.state === GS.SERVE_READY || game.state === GS.SERVE_TOSS);
  const toss = ownServe && game.state === GS.SERVE_TOSS && ball.live && ball.lastHitBy === 0;
  const motion = game.paddleMotion;
  let hold = game._paddleHold;
  if (hold && (toss || hold.x !== pt.x || hold.y !== pt.y || hold.gestureId !== game.swipe?.gestureId)) {
    hold = game._paddleHold = null;
    motion?.reset();
  }
  if (hold && !game._settlePaddleFace && !(ownServe && game.pointerDown) && (!motion?.active || !ball.live)) {
    motion?.reset(); game._prep = 0; pad.swing = 0; V3.zero(pad.vel);
    return;
  }

  const calSpeedK = (game._cal && Number.isFinite(game._cal.padSpeed))
    ? lerp(0.84, 1.20, clamp(game._cal.padSpeed, 0, 1)) : 1;
  const sens = clamp((Number.isFinite(MATCH_RULES.sensitivity) ? MATCH_RULES.sensitivity : 1) * calSpeedK, 0.55, 2.0);
  const px = clamp(0.5 + (pt.x - 0.5) * sens, 0, 1);
  const py = clamp(0.5 + (pt.y - 0.5) * sens, 0, 1);

  // Глубина ракетки: по умолчанию стойка PADDLE_STANCE_Z.
  // Сдвигается к мячу ТОЛЬКО когда игрок сам нажал и приём принят (pressFoot).
  const pressFoot = !!(game.swipe && game.swipe.pressZone &&
    game.swipe.pressZone.accepted === true && game.swipe.pressZone.shotId === game.shotId &&
    game.state === GS.RALLY && game.ball && game.ball.live && game.ball.lastHitBy === -1 &&
    game.ball.p && game.ball.p.z > PADDLE_LIMITS.zStepIn - 0.35);

  const wantFootZ = pressFoot
    ? clamp(game.ball.p.z - 0.02, PADDLE_LIMITS.zStepIn, PADDLE_STANCE_Z)
    : PADDLE_STANCE_Z;
  game._footZ = expSmooth(Number.isFinite(game._footZ) ? game._footZ : PADDLE_STANCE_Z, wantFootZ, pressFoot ? 24 : 14, dt);

  const t = pointerBladeSolve(
    game._liveRig,
    game.R.aspect(),
    px,
    py,
    {
      out: game._ptTarget || (game._ptTarget = { tx: 0, ty: 0, tz: 0 }),
      forceZ: game._footZ
    }
  );

  let load = 0, forward = 0;
  if (toss) {
    const w = STROKE_CONFIG.serve.windup, start = game._serveOrigin || (game._serveOrigin = V3.clone(pad.pos));
    const releaseY = game.tossStartY ?? PH.TABLE_Y + STROKE_CONFIG.serve.toss.height;
    // A held toss meets the ball halfway down, not after the bat has chased it
    // to table height. Finishing this motion grants no contact after a release.
    if (start.holdMeetY === undefined && ball.v.y < 0 && game.swipe?.pressZone?.singleGestureToss && game.ownsServeHold())
      start.holdMeetY = (releaseY + game.tossApex) / 2;
    const phase = serveStrokePhase(ball, releaseY, game.tossApex, start.holdMeetY ?? PH.TABLE_Y + w.contactY);
    forward = Math.max(0, phase - 1); load = 1 - Math.abs(1 - phase);
    const amount = game.reducedMotion ? .4 : 1;
    const handSide = (game.settings.hand === 'left' ? -1 : 1) * (paddleForehand(start.x, game.settings.hand) ? 1 : -1);
    const aim = forward + load * (1 - w.k);
    t.tx = lerp(start.x, lerp(t.tx, ball.p.x, w.trackK), aim) + handSide * w.lateral * load * amount;
    t.ty = lerp(start.y, lerp(t.ty, ball.p.y - STROKE_CONFIG.serve.tracking.underBall, w.trackK), forward) - w.yDrop * load * amount;
    t.tz = lerp(start.z, ball.p.z + w.contactZ, forward) + w.amplitude * load * amount;
  }
  game._prep = toss ? load : ownServe ? expSmooth(game._prep || 0, game.pointerDown ? 1 : 0, 12, strokeDt) : 0;

  const lim = paddleLimitsFor(t.tz);
  const tx = clamp(clamp(t.tx, -REACH_SHELL.xHard, REACH_SHELL.xHard), -lim.x, lim.x);
  const ty = clamp(t.ty, PH.TABLE_Y + lim.yLo, PH.TABLE_Y + lim.yHi);
  const tz = clamp(t.tz, PADDLE_LIMITS.zStepIn, PADDLE_LIMITS.zFar);

  game._reachFwd = expSmooth(game._reachFwd || 0, t.reachFwd || 0, 9, dt);
  game._reachTilt = game._reachFwd * REACH_SHELL.arcTilt;

  const calRate = (game._cal && Number.isFinite(game._cal.padSmooth))
    ? lerp(1 / cfg.trackingLagRange[0], 1 / cfg.trackingLagRange[1], clamp(game._cal.padSmooth, 0, 1))
    : 1 / (game.pointerFine ? 0.002 : cfg.trackingLag);

  game._padTarget = { tx, ty, tz, rate: calRate, lock: false, footZ: game._footZ };
  const destination = V3.set(game._padDestination || (game._padDestination = V3.new()), tx, ty, tz);
  // Desktop (mouse/pen): instant follow — no speed cap, no smoothing lag.
  // Touch: keep calibrated smoothing so the finger doesn't jitter the blade.
  const instant = game.pointerFine;
  const maxSpd = motion?.active ? cfg.recoveryMaxSpeed : instant ? 200 : cfg.trackingMaxSpeed;
  if (hold) V3.copy(pad.pos, hold.pos);
  else stepPaddlePosition(pad.pos, destination, toss ? 40 : calRate, toss ? strokeDt : dt, maxSpd);
  // Proper velocity (displacement per second) computed BEFORE pose logic,
  // so playerWristPose sees real m/s, not raw frame displacement.
  V3.sub(pad.vel, pad.pos, pad.prevPos);
  V3.mul(pad.vel, pad.vel, hold ? 0 : 1 / Math.max(dt, 1e-4));

  pad.forehand = paddleForehand(pad.pos.x, game.settings.hand, pad.forehand);
  /* Live-gesture pose wiring. The pose contract (56_rig.js) takes
   * gesturePitch/gestureYaw, but updatePlayerPaddle never passed them, so
   * an upward swipe tilted the blade +3° instead of the intended −28°
   * forward flexion (measured in iteration 4), and mouse hover aimed
   * nothing. Derive the archetype preview from the live swipe metrics
   * (a copy — deriveStroke sanitises in place), cut the face with the
   * gesture's own arc, and let fresh hover velocity aim the wrist.
   * Metrics only count while the press belongs to a real stroke. */
  const mLive = game.swipe && game.swipe.active && game.pointerDown
    ? game.swipe.m : null;
  let gesturePitch = 0, gestureYaw = 0, hoverYaw = 0;
  if (mLive && mLive.samples >= 2 && isRealStroke({ ...mLive }, ownServe)) {
    const strokeId = deriveStroke({ ...mLive }, {
      isServe: ownServe, ball: ball && ball.live ? ball.p : undefined,
      ballSpin: ball && ball.live ? ball.w : undefined,
      incomingTop: ball && ball.live ? -(ball.w.x || 0) : 0,
      ballSpeed: ball && ball.live ? V3.len(ball.v) : undefined,
      side: 1, playerControlled: true,
    }).stroke.id; /* deriveStroke returns the racket frame, not the stroke */
    game.liveStroke = { stroke: strokeId, t: 0 };
    const up = Number.isFinite(mLive.up) ? mLive.up : 0;
    const right = Number.isFinite(mLive.right) ? mLive.right : 0;
    const curl = Number.isFinite(mLive.curl) ? clamp(mLive.curl, -1, 1) : 0;
    const strength = clamp(Math.min(1, (mLive.peakSpeed || 0) / 3.2) * (0.5 + 0.5 * Math.min(1, (mLive.dist || 0) / 0.14)), 0, 1);
    game._gestureStrength = strength;
    gesturePitch = clamp(-(up * 0.30 + right * 0.08) * strength, -0.36, 0.36);
    gestureYaw = clamp((right * 0.24 - curl * 0.20) * strength, -0.32, 0.32);
    if (!ownServe) {
      /* Attack lean: the same closing tilt deriveStroke bakes into the
       * contact face (attackLeanRad), applied live so the blade the
       * player sees is already tipped into the ball mid-swipe. Backspin
       * and absorb families lean back instead. */
      const arc = STROKE_CONFIG.archetypes[strokeId];
      if (arc && !arc.back && !arc.absorb && arc.attackLean !== false) {
        const sp01 = clamp(Math.max(mLive.releaseSpeed || 0, (mLive.peakSpeed || 0) * 0.85) / STROKE_CONFIG.racket.speed.inputScale, 0, 1);
        gesturePitch -= (STROKE_CONFIG.racket.attackLeanRad[0]
          + STROKE_CONFIG.racket.attackLeanRad[1] * sp01) * strength;
      } else if (arc && arc.back) gesturePitch += 0.12 * strength * Math.max(0, -up);
      gesturePitch = Math.max(gesturePitch, -0.44);
    }
  } else {
    game.liveStroke = null;
    game._gestureStrength = 0;
  }
  if (game.pointerFine && !game.pointerDown && !motion?.active) {
    const trail = game.mouseTrail || [];
    const now = game.time;
    let newest = null, oldest = null;
    for (let i = trail.length - 1; i >= 0; i--) {
      const p = trail[i];
      if (!p || !(now - p.t >= 0) || now - p.t > 0.135) continue;
      if (!newest) newest = p;
      oldest = p;
    }
    if (newest && oldest && newest !== oldest && newest.t > oldest.t) {
      const span = Math.max(1e-3, newest.t - oldest.t);
      const vx = (newest.x - oldest.x) / span, vy = (newest.y - oldest.y) / span;
      const mag = Math.hypot(vx, vy);
      if (mag > 0.25) {
        const aimSign = cfg.aimSign === undefined ? 1 : cfg.aimSign;
        hoverYaw = clamp((vx / mag) * Math.min(1, mag / 3.2) * 0.30 * aimSign, -0.30, 0.30);
      }
    }
  }
  const wrist = playerWristPose(pad.pos, pad.vel, game.settings.hand, {
    grip: game.settings.grip,
    forehand: pad.forehand,
    activeFace: game.playerActiveFace,
    serving: ownServe,
    /* Outside the toss the serve windup (preparation → prepare key) must
     * not fight a live swipe: SERVE_READY + pointerDown drives _prep to 1,
     * whose −20° prepare key opens the face +20° and buries the gesture's
     * forward pitch. The toss itself stays phase-driven via load. */
    preparation: toss || !game.liveStroke ? game._prep : 0,
    reachTilt: game._reachTilt || 0,
    gesturePitch, gestureYaw,
    aimYaw: hoverYaw,
    stroke: game.liveStroke ? game.liveStroke.stroke : undefined,
  });

  /* Wrist roll feeds paddlePoseQuaternion directly, the same convention
   * paddleContactPose uses at impact (requestedRoll = hand * 0.28, no flip):
   * lookRotation already orients local +Z along the active face normal, so
   * negating here double-counted the axis and flipped the ready grip
   * against the contact pose (iteration 4: 9 browser pose checks red). */
  const stroke = motion?.sample(strokeDt, wrist);
  if (stroke) {
    game.padYaw = stroke.yaw; game.padPitch = stroke.pitch; game.padRoll = stroke.roll;
  } else {
    const clock = toss ? strokeDt : dt;
    const wristRate = 1 / cfg.contact.readyBlendTime;
    game.padYaw = instant && !toss ? wrist.yaw : stepPaddleAngle(game.padYaw, wrist.yaw, wristRate, clock);
    game.padPitch = instant && !toss ? wrist.pitch : stepPaddleAngle(game.padPitch, wrist.pitch, wristRate, clock);
    /* 10 rad/s cap: a grip flip must travel the SHORT way round without
     * a visible snap (browser pose contract: ≤10/60 rad per 60 Hz frame;
     * paddle-motion.test.js pins the same 10 rad/s convention). */
    game.padRoll = stepPaddleAngle(game.padRoll, wrist.roll, wristRate, clock, 10, true);
  }
  if (hold?.travel) {
    const p = motion.profile;
    const progress = stroke ? smoothstep(p.hold, p.hold + p.followTime, motion.elapsed) : 1;
    V3.addScaled(pad.pos, hold.pos, hold.travel, progress);
  }

  pad.yaw = game.padYaw;
  pad.pitch = game.padPitch;
  pad.roll = game.padRoll;
  if (game._settlePaddleFace && Math.abs(wrapPaddleAngle(wrist.roll - pad.roll)) < .005 &&
      Math.abs(wrist.pitch - pad.pitch) < .005 && Math.abs(wrist.yaw - pad.yaw) < .005) game._settlePaddleFace = false;
  pad.activeFace = game.playerActiveFace;
  /* A live real swipe with no contact motion owning the pose is a
   * 'swing' frame: when a new gesture interrupts the previous
   * follow-through, the hold-clear above resets the motion and this
   * frame must read as the new swing, not a ready pose. */
  pad.motionStage = stroke?.stage || (game.liveStroke ? 'swing'
    : toss && forward > 0 ? 'forward' : game._prep > .01 ? 'prepare' : 'ready');
  faceFromWrist(pad.normal, pad.yaw, pad.pitch, 1);
  paddlePoseQuaternion(V3.mul(V3.new(), pad.normal, pad.activeFace), pad.roll, pad.q || (pad.q = Q.new()));
  enforcePaddleTableClearance(pad.pos, pad.normal, pad.roll, 0.006, PH.TABLE_Y, PH.T_HALF_WID, PH.T_HALF_LEN, pad.q);

  if (!Number.isFinite(pad.pos.x) || !Number.isFinite(pad.pos.y) || !Number.isFinite(pad.pos.z)) {
    V3.set(pad.pos, PADDLE_HOME.x, PADDLE_HOME.y, PADDLE_HOME.z);
  }
  V3.mul(pad.vel, V3.sub(pad.vel, pad.pos, pad.prevPos), 1 / Math.max(dt, 1e-4));
  pad.swing = stroke?.stage === 'contact' ? 1 : expSmooth(pad.swing || 0, clamp(V3.len(pad.vel) / 8, 0, 1), 16, dt);
  pad.poseReady = true;
}
