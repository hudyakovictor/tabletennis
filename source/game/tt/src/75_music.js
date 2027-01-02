/* =====================================================================
 *  MUSIC SYSTEM — dramatic state machine (no audio output)
 *
 *  The synthesized oscillator pads that used to render here were
 *  removed along with all procedural audio (see 50_audio.js): this
 *  system now only tracks state/intensity/layer gains for visuals and
 *  the emotional layer. It never creates audio nodes. If a recorded
 *  music loop is ever adopted, playback should hook in at _syncPlayback.
 * ===================================================================== */
'use strict';

const MUSIC_STATE = {
  IDLE: 'idle',         // menu / not playing
  CALM: 'calm',         // serve prep, waiting
  BUILDING: 'building', // rally starting
  INTENSE: 'intense',   // rally in progress, high pace
  CLIMAX: 'climax',     // big moment
  RESOLUTION_WIN: 'resolution_win',
  RESOLUTION_LOSE: 'resolution_lose',
};

class MusicSystem {
  constructor(audioEngine) {
    this.audio = audioEngine;
    this.state = MUSIC_STATE.IDLE;
    this.intensity = 0;
    this.targetIntensity = 0;
    this.currentLayerGain = {
      base: 0.25,
      tension: 0,
      climax: 0,
      resolution: 0,
    };
    this.targetLayerGain = { ...this.currentLayerGain };

    this._initialized = false;
    this._sources = new Map(); // always empty: kept so stop() stays a safe no-op
    this._forced = null;        // драматургическая ступень из playPointCue

    // Music parameters
    this._bpm = 90;
    this._key = 'A_minor';
    this._scale = [0, 2, 3, 5, 7, 8, 10]; // A minor pentatonic + 3
  }

  /**
   * Initialize the music system. There is nothing to render or decode:
   * the system is a pure state machine over game frames.
   */
  async init() {
    if (this._initialized) return true;
    if (!this.audio || typeof this.audio.setVolume !== 'function') {
      console.warn('MusicSystem: AudioEngine not available');
      return false;
    }

    this._initialized = true;
    return true;
  }

  /**
   * Update music based on game state.
   * Call every frame or on state change.
   */
  update(gameState) {
    if (!this._initialized) return;
    const g = gameState || {};

    // Драматургическая ступень живёт на матч-времени: пока hold не истёк,
    // состояние не пересчитывается из кадра. После истечения — обычный
    // determineState.
    this._consumeForced(g.time);

    // Compute target intensity from game state
    const newIntensity = this.computeIntensity(gameState);
    this.targetIntensity = newIntensity;
    this.intensity = lerp(this.intensity, this.targetIntensity, 0.05);

    // Determine music state
    const newState = this._forced ? this._forced.state : this.determineState(gameState);
    if (newState !== this.state) {
      this._onStateTransition(newState);
    }
    this.state = newState;

    // Update layer gains
    this._updateLayerGains(gameState);
    this._syncPlayback(gameState);
  }

  _syncPlayback(gameState) {
    // No audio playback: the oscillator textures are gone and no recorded
    // loop replaced them. Layer gains remain purely parameters for
    // visuals/emotion (see getParams). stop() is a no-op in practice —
    // _sources stays empty — but keep the gates so a future recorded
    // loop can hook in here without touching update().
    this.stop();
  }
  stop() {
    for (const voice of [...this._sources.values()]) this.audio._stopSource(voice.source);
    this._sources.clear();
  }

  /**
   * Compute music intensity from game state.
   * Rally length and score tension carry the arc: a long exchange or a
   * close/deuce score builds intensity; the hush between points releases it.
   */
  computeIntensity(gameState) {
    const g = gameState || {};
    let intensity = 0;

    // Rally length adds intensity
    if (g.rally) {
      intensity += clamp(g.rally / 15, 0, 0.5);
    }

    // Ball speed adds intensity
    if (g.ball && g.ball.v) {
      const speed = V3.len(g.ball.v) || 0;
      intensity += clamp((speed - 5) / 25, 0, 0.3);
    }

    // Spin adds intensity
    if (g.ball && g.ball.w) {
      const spin = V3.len(g.ball.w) || 0;
      intensity += clamp(spin / 500, 0, 0.2);
    }

    // Is the player in control?
    if (g.settings && g.settings.assist !== undefined) {
      // Less assist = more tension
      intensity += (1 - g.settings.assist) * 0.1;
    }

    // Momentum
    if (g.momentum && g.momentum.current) {
      intensity += g.momentum.current * 0.15;
    }

    // Score tension: near the target or level late, the match itself is loud
    if (typeof g.scoreTarget === 'number' && Array.isArray(g.score)) {
      const [p, a] = g.score, t = g.scoreTarget;
      if (p + a > 0) {
        const high = Math.max(p, a), lead = Math.abs(p - a);
        // one point from the target, or level from 9-9 on: the room tightens
        if (high >= t - 1) intensity += 0.25;
        else if (p >= t - 3 && a >= t - 3 && lead <= 1) intensity += 0.15;
        // a close match keeps a floor of tension even in short rallies
        if (high >= t - 3 && lead <= 2) intensity = Math.max(intensity, 0.35);
      }
    }

    // The hush between points: a dead ball or the POINT banner drops the bed
    if (g.state === GS.POINT || (g.ball && g.ball.live === false)) {
      intensity = Math.min(intensity, 0.15);
    }

    return clamp(intensity, 0, 1);
  }

  /**
   * Determine music state from game state.
   * Deuce and match point are named dramatic states, not just loud rallies:
   * the score alone can push the music to CLIMAX even in a short exchange.
   */
  determineState(gameState) {
    const g = gameState;

    if (!g || g.state === GS.MENU || g.state === GS.MATCH_END) {
      return MUSIC_STATE.IDLE;
    }

    if (g.state === GS.SERVE_READY || g.state === GS.SERVE_TOSS) {
      // Serving at deuce or match point keeps the tension, not the calm
      return this.isScoreClimax(g) ? MUSIC_STATE.CLIMAX : MUSIC_STATE.CALM;
    }

    if (g.state === GS.POINT) {
      if (g.lastPoint && g.lastPoint.who > 0) {
        return MUSIC_STATE.RESOLUTION_WIN;
      }
      return MUSIC_STATE.RESOLUTION_LOSE;
    }

    if (g.state === GS.RALLY) {
      if (this.isScoreClimax(g)) {
        return MUSIC_STATE.CLIMAX;
      }
      const intensity = this.intensity;
      if (intensity > 0.7) {
        return MUSIC_STATE.CLIMAX;
      }
      if (intensity > 0.4) {
        return MUSIC_STATE.INTENSE;
      }
      return MUSIC_STATE.BUILDING;
    }

    return MUSIC_STATE.CALM;
  }

  /** Deuce (level at target-1 or beyond) or any match point. */
  isScoreClimax(gameState) {
    const g = gameState || {};
    if (typeof g.scoreTarget !== 'number' || !Array.isArray(g.score) || g.freePlay) return false;
    const [p, a] = g.score, t = g.scoreTarget;
    if (p + a === 0) return false;
    const high = Math.max(p, a), low = Math.min(p, a);
    // match point for either side, or deuce: level at t-1 or beyond
    return high >= t - 1 && (high > low || high === low);
  }

  /**
   * Handle state transition.
   */
  _onStateTransition(newState) {
    // Trigger resolution sounds on point end
    if (newState === MUSIC_STATE.RESOLUTION_WIN || newState === MUSIC_STATE.RESOLUTION_LOSE) {
      this._playResolution(newState);
    }

    // Trigger climax effect
    if (newState === MUSIC_STATE.CLIMAX) {
      this._triggerClimax();
    }
  }

  /**
   * Update layer gains based on state.
   */
  _updateLayerGains(gameState) {
    const state = this.state;

    // Layer gains are now pure parameters for visuals/emotion — nothing
    // audible renders from them. The values keep the shape they had when
    // the pad existed (low base ≤0.40 so a future bed cannot hum, tension
    // carrying the build), so getParams() consumers see the same arc.
    this.targetLayerGain.base = state === MUSIC_STATE.CALM ? 0.40 : 0.35;

    // Tension layer — builds with intensity, with a floor so even a quiet
    // rally reads as a deliberate step rather than silence.
    if (state === MUSIC_STATE.BUILDING || state === MUSIC_STATE.INTENSE || state === MUSIC_STATE.CLIMAX) {
      const intensity = this.intensity;
      this.targetLayerGain.tension = Math.max(0.5, intensity * 0.9);
    } else {
      this.targetLayerGain.tension = 0;
    }

    // Climax — spikes on big moments
    this.targetLayerGain.climax = 0;
    if (state === MUSIC_STATE.CLIMAX) {
      this.targetLayerGain.climax = 0.6;
    }

    // Resolution — plays on point end, fades
    if (state === MUSIC_STATE.RESOLUTION_WIN || state === MUSIC_STATE.RESOLUTION_LOSE) {
      this.targetLayerGain.resolution = 0.5;
    } else {
      // Fade out resolution
      this.targetLayerGain.resolution = lerp(this.currentLayerGain.resolution, 0, 0.05);
    }

    // Smooth interpolation
    for (const key of Object.keys(this.currentLayerGain)) {
      this.currentLayerGain[key] = lerp(
        this.currentLayerGain[key],
        this.targetLayerGain[key],
        0.03
      );
    }
  }

  /**
   * Play resolution sound (win/lose).
   */
  _playResolution(state) {
    // No musical point stingers: keep the table/ball audio unobstructed.
  }

  /**
   * Intensity remains available for visuals, never a synthesized beep.
   */
  _triggerClimax() {
    // Deliberately silent, including calls from EmotionalSystem.
  }

  /**
   * Драматургия очка (фронт 1): намеренная музыкальная ступень, а не
   * интенсивность из кадра. CLIMAX — матчбол, RESOLUTION — дьюс, BUILD —
   * серия ×3+. Ступень держится hold секунд МАТЧ-времени (слоу-мо её не
   * растягивает), затем состояние снова вычисляется из игры.
   */
  trigger(kind, hold = 2.2) {
    if (!this._initialized) return;
    const map = { build: MUSIC_STATE.BUILDING, intense: MUSIC_STATE.INTENSE,
      climax: MUSIC_STATE.CLIMAX, resolution: MUSIC_STATE.RESOLUTION_WIN };
    const state = map[kind];
    if (!state) return;
    this._forced = { state, hold: Math.max(0.2, hold), startedAt: undefined };
    this.state = state;
    this._onStateTransition(state);
  }

  /** Absolute-time expiry: the first frame with game time starts the clock. */
  _consumeForced(time) {
    const f = this._forced;
    if (!f) return;
    if (!Number.isFinite(time)) return;
    if (!Number.isFinite(f.startedAt)) { f.startedAt = time; return; }
    if (time - f.startedAt >= f.hold) this._forced = null;
  }

  /**
   * Get current music parameters for external use (e.g., visualization).
   */
  getParams() {
    return {
      state: this.state,
      intensity: this.intensity,
      baseGain: this.currentLayerGain.base,
      tensionGain: this.currentLayerGain.tension,
      climaxGain: this.currentLayerGain.climax,
      resolutionGain: this.currentLayerGain.resolution,
    };
  }
}
