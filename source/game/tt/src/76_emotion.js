/* =====================================================================
 *  EMOTIONAL DESIGN SYSTEM — crafted moments and dramatic arc
 *
 *  Creates emotional peaks through:
 *   1. Match point tension
 *   2. Comeback hope
 *   3. Winner celebration
 *   4. Net cord drama
 *   5. Edge ball surprise
 *
 *  This is what separates a good game from an award-winning one.
 * ===================================================================== */
'use strict';

const EMOTION_STATE = {
  NEUTRAL: 'neutral',
  TENSION: 'tension',
  HOPE: 'hope',
  CLIMAX: 'climax',
  TRIUMPH: 'triumph',
  DEFEAT: 'defeat',
  SURPRISE: 'surprise',
};

/* Три градации драмы момента очка (фронт 1, факторы B3/A5). Система только
 * считает градацию и отдаёт cue: весь вывод (баннер, музыка, камера) остаётся
 * у владельцев соответствующих каналов — 66_match_flow, 75_music, 50_audio. */
const POINT_CUE_LEVELS = ['plain', 'streak', 'decider'];

function computePointCue(game) {
  const g = game;
  if (!g || !g.score || g.training || g.demoMode || g.freePlay) return null;
  const tgt = g.settings?.targetScore || 11;
  const lead = g.score[0] - g.score[1];
  const high = Math.max(g.score[0], g.score[1]);
  const decided = high >= tgt && Math.abs(lead) >= 2;
  if (decided) return null;                       // матч решён — финальная сцена, не градация
  const matchPoint = high >= tgt - 1 && lead !== 0;
  const deuce = g.score[0] >= tgt - 1 && g.score[1] >= tgt - 1;
  if (matchPoint || deuce) return { level: 'decider', matchPoint, deuce };
  const streak = g.director ? g.director.streak : 0;
  if (streak >= 3) return { level: 'streak', streak };
  return { level: 'plain' };
}

class EmotionalSystem {
  constructor(game) {
    this.game = game;
    this.state = EMOTION_STATE.NEUTRAL;
    this.intensity = 0;
    this.targetIntensity = 0;
    this.momentum = 0;
    this.matchPointTriggered = false;
    this.lastBigMoment = 0;
    this._cooldown = 2.0;  // seconds between big moments
    this._seenPointRallies = 0;
    this._seenCordShotId = -1;
    this._seenRallyCallout = 0;
  }

  /**
   * Update emotional state based on game.
   */
  update(gameState) {
    const g = gameState;
    if (!g) return;

    // Detect match point
    const isMatchPoint = this._detectMatchPoint(g);
    if (isMatchPoint && !this.matchPointTriggered) {
      this.matchPointTriggered = true;
      this._triggerMatchPoint();
    }
    if (!isMatchPoint) {
      this.matchPointTriggered = false;
    }

    // Compute intensity from game state
    this.targetIntensity = this._computeIntensity(g);
    this.intensity = lerp(this.intensity, this.targetIntensity, 0.05);

    // Detect big moments
    this._detectBigMoments(g);

    // Update state
    this.state = this._determineState(g);
  }

  /**
   * Сыграть градацию драмы момента очка. Вызывается ОДИН раз из awardMatchPoint
   * после записи счёта — не из кадра update. Баннер пишет gs.msg (без частиц),
   * музыку ведёт gs.music.trigger, камеру — gs.cine.kick.
   */
  playPointCue(cue) {
    if (!cue || !POINT_CUE_LEVELS.includes(cue.level)) return null;
    const g = this.game;
    if (!g) return cue;
    this.lastPointCue = cue;
    if (cue.level === 'decider') {
      // Матчбол/дьюс: своя музыкальная ступень и акцент камеры, баннер без частиц.
      // Хаптика уже выдана awardMatchPoint по исходу очка — второй vibrate
      // отменил бы её (vibrate заменяет активный паттерн), не дублируем.
      if (g.music && g.music._initialized) g.music.trigger(cue.matchPoint ? 'climax' : 'resolution');
      if (g.cine && g.cine.kick) g.cine.kick(cue.matchPoint ? 'climax' : 'resolution');
    } else if (cue.level === 'streak') {
      // Серия ×3+: зал подхватывает, музыкальная интенсивность растёт.
      if (g.music && g.music._initialized) g.music.trigger('build');
      if (g.cine && g.cine.kick) g.cine.kick('streak');
    } else {
      // Обычное очко: короткий стингер + микрореакция камеры, кадр чистый.
      if (g.cine && g.cine.kick) g.cine.kick('plain');
    }
    return cue;
  }

  /**
   * Detect match point situation.
   */
  _detectMatchPoint(g) {
    // Practice drills, attract mode and free play have no scored match point;
    // a score retained from a previous match must not trigger its cue.
    if (!g.score || g.training || g.demoMode || g.freePlay) return false;
    const target = g.settings?.targetScore || 11;
    const [pScore, aiScore] = g.score;

    // Player serving for match
    if (pScore >= target - 1 && pScore > aiScore) {
      return true;
    }
    // Player receiving against match point
    if (aiScore >= target - 1 && aiScore > pScore) {
      return true;
    }
    return false;
  }

  /**
   * Trigger match point atmosphere.
   */
  _triggerMatchPoint() {
    if (this.game.music && this.game.music._initialized) {
      this.game.music.targetLayerGain.tension = 0.8;
    }
    if (this.game.buzz) this.game.buzz([10, 30, 10], 'warning');
  }

  /**
   * Compute emotional intensity.
   */
  _computeIntensity(g) {
    let intensity = 0;

    // Rally length
    if (g.rally) {
      intensity += clamp(g.rally / 20, 0, 0.4);
    }

    // Ball speed
    if (g.ball && g.ball.v) {
      const speed = V3.len(g.ball.v) || 0;
      intensity += clamp((speed - 5) / 25, 0, 0.3);
    }

    // Score differential (closer = more tension)
    if (g.score) {
      const [p, a] = g.score;
      const diff = Math.abs(p - a);
      if (diff <= 2) {
        intensity += (2 - diff) * 0.1;
      }
    }

    // Momentum
    if (g.momentum && g.momentum.current) {
      intensity += g.momentum.current * 0.2;
    }

    // Net cord recent
    if (g.netTouched) {
      intensity += 0.15;
    }

    return clamp(intensity, 0, 1);
  }

  /**
   * Detect and trigger big moments.
   */
  _detectBigMoments(g) {
    const now = g.time;
    const rallies = (g.stats && g.stats.rallies) || 0;
    if (rallies === 0) {
      this._seenPointRallies = 0;
      this._seenRallyCallout = 0;
    }

    // Long-rally excitement milestone (once at 8, 14, 20+ exchanges)
    if (g.state === GS.RALLY && !g.training && !g.demoMode) {
      if ((g.rally === 8 || g.rally === 14 || g.rally === 20) && this._seenRallyCallout !== g.rally) {
        this._seenRallyCallout = g.rally;
        g.msg(ET('РАЛЛИ ×{n}', { n: g.rally }), 1.0, '#7fd4ff', false);
      }
    } else if (g.state !== GS.RALLY) {
      this._seenRallyCallout = 0;
    }

    // Net cord — fire ONCE per shotId when netTouched flips true in live RALLY
    if (g.netTouched && g.state === GS.RALLY && this._seenCordShotId !== g.shotId) {
      this._seenCordShotId = g.shotId;
      if (now - this.lastBigMoment >= 0.4) {
        this._triggerBigMoment('net_cord', g);
        this.lastBigMoment = now;
      }
    }

    // Point-end celebrations — fire ONCE per completed rally, never on stale state
    if (rallies > this._seenPointRallies && g.lastPoint) {
      this._seenPointRallies = rallies;
      if (g.lastPoint.who > 0 && g.lastShotInfo && g.lastShotInfo.speed > 85 && g.ball && g.ball.lastHitBy === 1) {
        this._triggerBigMoment('winner', g);
        this.lastBigMoment = now;
      } else if (g.lastPoint.reason === 'РЕБРО СТОЛА!' || g.lastPoint.reason === 'ЗАДНЯЯ КРОМКА!') {
        this._triggerBigMoment('edge', g);
        this.lastBigMoment = now;
      }
    }
  }

  /**
   * Trigger a big moment.
   */
  _triggerBigMoment(type, g) {
    switch (type) {
      case 'winner':
        this._onWinner(g);
        break;
      case 'net_cord':
        this._onNetCord(g);
        break;
      case 'edge':
        this._onEdge(g);
        break;
    }
  }

  /**
   * Winner moment (awardPoint already displays the banner).
   */
  _onWinner(g) {
    if (!g.reducedMotion) g.hitFlash = Math.min(1, g.hitFlash + 0.3);
    if (this.game.music && this.game.music._initialized) {
      this.game.music._triggerClimax();
    }
    if (g.buzz) g.buzz([15, 30, 15, 30], 'success');
  }

  /**
   * Net cord moment.
   */
  _onNetCord(g) {
    if (!g.reducedMotion) g.hitFlash = Math.min(1, g.hitFlash + 0.18);
    if (!g.training) g.msg('КАСАНИЕ ТРОСА', 0.9, '#ffd34d', false);
    if (g.buzz) g.buzz([10, 20, 10]);
  }

  /**
   * Edge ball moment.
   */
  _onEdge(g) {
    if (!g.reducedMotion) g.hitFlash = Math.min(1, g.hitFlash + 0.22);
    if (g.buzz) g.buzz([8, 30, 8]);
  }

  /**
   * Determine emotional state.
   */
  _determineState(g) {
    if (!g.score) return EMOTION_STATE.NEUTRAL;

    const target = g.settings?.targetScore || 11;
    const [p, a] = g.score;
    const diff = Math.abs(p - a);

    // Match point
    if (p >= target - 1 && p > a) return EMOTION_STATE.CLIMAX;
    if (a >= target - 1 && a > p) return EMOTION_STATE.CLIMAX;

    // Close score
    if (diff <= 2 && g.rally > 5) return EMOTION_STATE.TENSION;

    // On winning streak
    if (g.momentum && g.momentum.current > 0.5) return EMOTION_STATE.HOPE;

    return EMOTION_STATE.NEUTRAL;
  }

  /**
   * Get current emotion parameters.
   */
  getParams() {
    return {
      state: this.state,
      intensity: this.intensity,
      matchPoint: this.matchPointTriggered,
      lastBigMoment: this.lastBigMoment,
      lastPointCue: this.lastPointCue,
    };
  }
}

/* ------------------------------------------------------------------ */
/*  POINT CINE — короткая режиссёрская реакция камеры на очко.          */
/*  Без частиц и вспышек в точке удара: только темп и подъём FOV.       */
/* ------------------------------------------------------------------ */
class PureScene {
  constructor() { this.kickT = -Infinity; this.kind = null; }
  kick(kind) {
    if (kind !== 'plain' && kind !== 'streak' && kind !== 'climax' && kind !== 'resolution') return;
    this.kickT = 0; this.kind = kind;
  }
  /** Возвращает 0..1 активность сцены; вызывается из игрового цикла. */
  update(dt) {
    if (this.kickT === -Infinity) return 0;
    this.kickT += dt;
    const life = this.kind === 'climax' ? 0.9 : this.kind === 'resolution' ? 0.8 : 0.5;
    if (this.kickT > life) { this.kickT = -Infinity; this.kind = null; return 0; }
    // Плавный подъём с резким стартом — «вдох» зала, а не тряска.
    return Math.min(1, this.kickT / 0.08) * (1 - this.kickT / life);
  }
  get active() { return this.kickT !== -Infinity; }
}
