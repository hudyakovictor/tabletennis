/* =====================================================================
 *  MUSIC SYSTEM — dynamic ambient soundtrack
 *
 *  Layers:
 *   1. Base: quiet pad while playing
 *   2. Tension: builds with rally intensity
 *   3. Climax/resolution: visual parameters, no extra impact stingers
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

/* Designed texture loudness, as a normalized full-scale peak of the
 * rendered buffer. The mix budget: with the default levels (music 0.25,
 * effects 0.9) the base bed at its rally layer gain and the tension layer
 * at full intensity must each peak at ≥ ⅓ of the loudest contact sample
 * (0.62 × 0.9) at the bus — measured in tests/music-cue.test.js.
 * Normalizing pins the peak exactly, so audibility on a phone speaker does
 * not depend on how the oscillator phases happen to align. */
const MUSIC_TEXTURE_PEAK = Object.freeze({ base: 1.0, tension: 0.85 });

/** Scale a rendered buffer to an exact full-scale peak. Keeps the designed
 *  texture loudness independent of the oscillator sum's phase alignment. */
function _normalizePeak(buffer, peak) {
  let max = 0;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const d = buffer.getChannelData(ch);
    for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > max) max = a; }
  }
  if (max > 0) {
    const k = peak / max;
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const d = buffer.getChannelData(ch);
      for (let i = 0; i < d.length; i++) d[i] *= k;
    }
  }
  return buffer;
}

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

    // Pre-computed procedural audio buffers (synthesized)
    this._buffers = {};
    this._initialized = false;
    this._texturePromise = null;
    this._sources = new Map();
    this._forced = null;        // драматургическая ступень из playPointCue

    // Music parameters
    this._bpm = 90;
    this._key = 'A_minor';
    this._scale = [0, 2, 3, 5, 7, 8, 10]; // A minor pentatonic + 3
  }

  /**
   * Initialize the music system.
   * Textures are rendered lazily after live audio has been unlocked.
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
   * Create ambient procedural audio textures.
   * Uses oscillators and noise for synthetic but pleasant sounds.
   */
  async _createAmbientTextures() {
    const Offline = typeof OfflineAudioContext !== 'undefined' ? OfflineAudioContext :
      typeof window !== 'undefined' ? window.webkitOfflineAudioContext : null;
    if (!Offline) return;
    const ctx = new Offline(2, 44100 * 2, 44100);

    const baseOscs = [];
    const baseOscNodes = [];
    const baseFreqs = [55, 65, 72.5, 82.5];
    for (let i = 0; i < baseFreqs.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = baseFreqs[i];

      const gain = ctx.createGain();
      gain.gain.value = 0.08 / baseFreqs.length;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 400 + i * 100;

      osc.connect(filter);
      filter.connect(gain);
      baseOscs.push(gain);
      baseOscNodes.push(osc);
    }

    const baseMix = ctx.createGain();
    baseMix.gain.value = 0.7;
    for (const g of baseOscs) {
      g.connect(baseMix);
    }
    baseMix.connect(ctx.destination);

    for (const osc of baseOscNodes) {
      osc.start(0);
      osc.stop(2);
    }

    const baseBuffer = await ctx.startRendering();
    this._buffers.base = _normalizePeak(baseBuffer, MUSIC_TEXTURE_PEAK.base);

    const tensionCtx = new Offline(2, 44100 * 2, 44100);
    const tensionOscs = [];
    const tensionNodes = [];
    const tensionFreqs = [130, 165, 196, 220];
    for (let i = 0; i < tensionFreqs.length; i++) {
      const osc = tensionCtx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = tensionFreqs[i];

      const gain = tensionCtx.createGain();
      gain.gain.value = 0.04 / tensionFreqs.length;

      const lfo = tensionCtx.createOscillator();
      lfo.frequency.value = i % 2 ? 1 : 0.5;
      const lfoGain = tensionCtx.createGain();
      lfoGain.gain.value = 15;
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);

      const filter = tensionCtx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 800;

      osc.connect(filter);
      filter.connect(gain);
      tensionOscs.push(gain);
      tensionNodes.push(osc, lfo);
    }

    const tensionMix = tensionCtx.createGain();
    tensionMix.gain.value = 0.5;
    for (const g of tensionOscs) {
      g.connect(tensionMix);
    }
    tensionMix.connect(tensionCtx.destination);
    for (const node of tensionNodes) {
      node.start(0);
      node.stop(2);
    }

    const tensionBuffer = await tensionCtx.startRendering();
    this._buffers.tension = _normalizePeak(tensionBuffer, MUSIC_TEXTURE_PEAK.tension);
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
    const audio = this.audio;
    if (!audio.ok || !audio.canPlay || !audio.canPlay('music') || !audio.musicBus ||
        this.state === MUSIC_STATE.IDLE || gameState.paused || gameState.preview) {
      this.stop(); return;
    }
    if (!this._texturePromise) this._texturePromise = this._createAmbientTextures().catch(e => {
      console.warn('MusicSystem: textures failed', e);
    });
    for (const key of ['base', 'tension']) {
      const buffer = this._buffers[key], level = this.currentLayerGain[key];
      let voice = this._sources.get(key);
      if (!buffer || (!voice && level < 0.001)) continue;
      if (!voice) {
        const c = audio.ctx, source = c.createBufferSource(), gain = c.createGain();
        source.buffer = buffer; source.loop = true; gain.gain.value = 0;
        source.connect(gain); gain.connect(audio.musicBus);
        voice = { source, gain }; this._sources.set(key, voice);
        audio._trackSource(source, [gain], 'music', () => { this._sources.delete(key); });
        try { source.start(c.currentTime); } catch (_) { audio._stopSource(source); continue; }
      }
      voice.gain.gain.setTargetAtTime(level, audio.ctx.currentTime, 0.3);
    }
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

    // Base layer — always present, slightly louder in calm. The gains place
    // each audible layer at ≥ ⅓ of the contact-sample peak after the music
    // bus (MUSIC_TEXTURE_PEAK × layer × 0.25 vs 0.62 × 0.9).
    this.targetLayerGain.base = state === MUSIC_STATE.CALM ? 0.85 : 0.8;

    // Tension layer — builds with intensity
    if (state === MUSIC_STATE.BUILDING || state === MUSIC_STATE.INTENSE || state === MUSIC_STATE.CLIMAX) {
      const intensity = this.intensity;
      this.targetLayerGain.tension = intensity * 0.9;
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
