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
  game.padRoll = (game.settings.hand === 'left' ? 1 : -1)
    * (game.settings.grip === 'penhold' ? Math.PI - 0.052 : 0.28) * game.playerActiveFace;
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
  const wrist = playerWristPose(pad.pos, pad.vel, game.settings.hand, {
    grip: game.settings.grip,
    forehand: pad.forehand,
    activeFace: game.playerActiveFace,
    serving: ownServe, preparation: game._prep,
    reachTilt: game._reachTilt || 0
  });

  // Wrist roll is authored as seen by the player. The near rubber's local
  // rotation axis points away from the viewer and reverses on the other face.
  wrist.roll *= -game.playerActiveFace;
  const stroke = motion?.sample(strokeDt, wrist);
  if (stroke) {
    game.padYaw = stroke.yaw; game.padPitch = stroke.pitch; game.padRoll = stroke.roll;
  } else {
    const clock = toss ? strokeDt : dt;
    const wristRate = 1 / cfg.contact.readyBlendTime;
    game.padYaw = instant && !toss ? wrist.yaw : stepPaddleAngle(game.padYaw, wrist.yaw, wristRate, clock);
    game.padPitch = instant && !toss ? wrist.pitch : stepPaddleAngle(game.padPitch, wrist.pitch, wristRate, clock);
    game.padRoll = stepPaddleAngle(game.padRoll, wrist.roll, wristRate, clock, 12, true);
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
  pad.motionStage = stroke?.stage || (toss && forward > 0 ? 'forward' : game._prep > .01 ? 'prepare' : 'ready');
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
