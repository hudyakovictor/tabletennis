/* =====================================================================
 *  AUDIO - recorded contact/swing/audience samples (see
 *  source/src/sounds/SOUNDS.md for provenance and licenses).
 *  No oscillator/noise synthesis anywhere: when a sample is unavailable
 *  the event is simply silent. Playback uses the audio clock, never
 *  simulation time or its RNG.
 * ===================================================================== */
'use strict';

const TT_AUDIO_LEVELS = Object.freeze({ master: 0.8, effects: 0.9, music: 0.25, ambient: 0.2 });
// Offsets/durations are in gapless-decoded seconds of the trimmed CC0
// recordings. ball2 (a real table-tennis bounce) carries the table tick,
// the net (slowed) and the edge (brightened); ball1/ball3 are the two
// racket-contact variants (ball3 pitched down 8% in preparation, duller).
// Spin variants reuse the racket recordings at different rates: topspin
// brushes (brighter, rate 1.18), backspin digs (duller, rate 0.86) — the
// same physical wood-and-rubber body, a different timbre. The applause
// recording serves full reactions ('applause') and short milestone
// snippets ('rallyCheer'). Gains leave headroom for MP3 overshoot; the
// swing is deliberately quieter.
const TT_AUDIO_MANIFEST = Object.freeze([
  Object.freeze({ key: 'ball1', events: Object.freeze(['hitRacket']), offset: 0, duration: 0.2, gain: 0.62, rate: 1 }),
  Object.freeze({ key: 'ball2', events: Object.freeze(['hitTable']), offset: 0, duration: 0.115, gain: 0.55, rate: 1 }),
  Object.freeze({ key: 'ball3', events: Object.freeze(['hitRacket']), offset: 0, duration: 0.21, gain: 0.58, rate: 1 }),
  Object.freeze({ key: 'swing', events: Object.freeze(['whoosh']), offset: 0, duration: 0.34, gain: 0.22, rate: 1 }),
  Object.freeze({ key: 'ball1', events: Object.freeze(['hitRacketTopspin']), offset: 0, duration: 0.2, gain: 0.62, rate: 1.18 }),
  Object.freeze({ key: 'ball3', events: Object.freeze(['hitRacketBackspin']), offset: 0, duration: 0.21, gain: 0.58, rate: 0.86 }),
  Object.freeze({ key: 'ball2', events: Object.freeze(['hitNet']), offset: 0, duration: 0.1, gain: 0.42, rate: 0.72 }),
  Object.freeze({ key: 'ball2', events: Object.freeze(['hitEdge']), offset: 0, duration: 0.09, gain: 0.58, rate: 1.45 }),
  Object.freeze({ key: 'ball1', events: Object.freeze(['winner']), offset: 0, duration: 0.2, gain: 0.5, rate: 1.3 }),
  Object.freeze({ key: 'ball1', events: Object.freeze(['out']), offset: 0, duration: 0.2, gain: 0.4, rate: 0.8 }),
  Object.freeze({ key: 'ball2', events: Object.freeze(['hitFloor']), offset: 0, duration: 0.11, gain: 0.34, rate: 0.8 }),
  Object.freeze({ key: 'applause', events: Object.freeze(['applause']), offset: 0, duration: 3.0, gain: 0.5, rate: 1 }),
  Object.freeze({ key: 'applause', events: Object.freeze(['rallyCheer']), offset: 0.35, duration: 0.7, gain: 0.16, rate: 1 }),
]);

class AudioEngine {
  constructor() {
    this.levels = { ...TT_AUDIO_LEVELS }; this.volume = this.levels.master;
    this.ok = false; this.muted = false; this.quiet = false; this.master = null; this.ctx = null;
    this._effectSources = new Set(); this._musicSources = new Set(); this._ambientSources = new Set();
    this._audienceSources = new Set(); this._audienceBus = null;
    this._sourceNodes = new Map(); this._sampleBuffers = new Map(); this._sampleDecodes = new Map();
    this._sampleRotation = Object.create(null); this._eventIds = new Map(); this._decodeEpoch = 0;
    this._randomState = 0x51a7d10; this._unlockTarget = null; this._unlockHandler = null; this._unlocked = false;
    this._lastApplause = -Infinity; this._lastReaction = -Infinity; this._rallyMilestone = 0;
    this._crowdAmount = 0.5;
    this._lastWhoosh = -Infinity; this._lastEdge = -Infinity;
    this._lastTableT = -Infinity; this._lastFloorT = -Infinity;
  }
  init() {
    if (this.ok && this.ctx && this.ctx.state !== 'closed') return true;
    if (this.ctx) this.dispose();
    const w = typeof window === 'undefined' ? globalThis : window;
    const AC = w.AudioContext || w.webkitAudioContext;
    if (!AC) return false;
    try {
      const c = this.ctx = new AC({ latencyHint: 'interactive' });
      this.master = c.createGain();
      this.comp = c.createDynamicsCompressor();
      this.comp.threshold.value = -16; this.comp.knee.value = 24; this.comp.ratio.value = 7;
      this.comp.attack.value = 0.003; this.comp.release.value = 0.22;
      this.conv = c.createConvolver(); this.conv.buffer = this._makeIR(0.55, 3.1);
      this.wet = c.createGain(); this.wet.gain.value = 0.08;
      this.dry = c.createGain(); this.dry.gain.value = 1;
      // bus remains the effects output used by existing callers.
      this.bus = c.createGain(); this.tableBus = c.createGain(); this.musicBus = c.createGain(); this.ambientBus = c.createGain();
      this.bus.connect(this.dry); this.dry.connect(this.comp);
      this.bus.connect(this.conv); this.conv.connect(this.wet); this.wet.connect(this.comp);
      this.tableBus.connect(this.comp); // dry contacts retain the effects volume, without a room tail
      this.musicBus.connect(this.comp); this.ambientBus.connect(this.comp);
      this.comp.connect(this.master); this.master.connect(c.destination);
      this.ok = true; this._applyLevels();
      if (c.state !== 'running') this._watchUnlock();
      return true;
    } catch (_) { this.dispose(); return false; }
  }
  resume() {
    if (!this.init()) return Promise.resolve(false);
    const c = this.ctx;
    let resumed;
    try { if (c.state !== 'running' && c.resume) resumed = c.resume(); }
    catch (_) { if (this.ctx === c && c.state !== 'closed') this._watchUnlock(); return Promise.resolve(false); }
    this.preloadSamples();
    return Promise.resolve(resumed).then(() => {
      if (this.ctx !== c || c.state === 'closed') return false;
      this._unlocked = !c.state || c.state === 'running';
      if (this._unlocked) { this._removeUnlock(); this._applyLevels(); }
      else this._watchUnlock();
      return this._unlocked;
    }, () => { if (this.ctx === c && c.state !== 'closed') this._watchUnlock(); return false; });
  }
  unlock() { return this.resume(); }
  _watchUnlock() {
    if (!this.ok || !this.ctx || this.ctx.state === 'closed' || this._unlockHandler ||
        typeof window === 'undefined' || !window.addEventListener) return;
    this._unlockTarget = window;
    this._unlockHandler = e => { if (!e || e.isTrusted !== false) this.resume(); };
    for (const event of ['pointerdown', 'touchstart', 'keydown'])
      window.addEventListener(event, this._unlockHandler, { capture: true, passive: true });
  }
  _removeUnlock() {
    if (this._unlockTarget && this._unlockTarget.removeEventListener)
      for (const event of ['pointerdown', 'touchstart', 'keydown'])
        this._unlockTarget.removeEventListener(event, this._unlockHandler, true);
    this._unlockTarget = null; this._unlockHandler = null;
  }
  setMuted(m) { this.muted = !!m; this._applyLevels(); }
  setQuiet(q) { this.quiet = !!q; this._applyLevels(); }
  setVolume(v) { this.setLevels({ master: v }); }
  setLevels(values) {
    if (values && typeof values === 'object') for (const key of Object.keys(TT_AUDIO_LEVELS)) {
      if (Number.isFinite(values[key])) this.levels[key] = Math.max(0, Math.min(1, values[key]));
    }
    this.volume = this.levels.master; this._applyLevels();
    return { ...this.levels };
  }
  _applyLevels() {
    const silent = this.muted || this.quiet || this.volume === 0;
    if (this.master) this.master.gain.value = silent ? 0 : this.volume;
    if (this.bus) this.bus.gain.value = this.levels.effects;
    if (this.tableBus) this.tableBus.gain.value = this.levels.effects;
    if (this.musicBus) this.musicBus.gain.value = this.levels.music;
    if (this.ambientBus) this.ambientBus.gain.value = this.levels.ambient;
    if (silent || this.levels.effects === 0) this.stopEffects();
    if (silent || this.levels.music === 0) this.stopMusic();
    if (silent || this.levels.ambient === 0) { this.stopAudience(); this._stopAmbient(); }
  }
  canPlay(channel = 'effects') {
    const key = channel === 'audience' ? 'ambient' : channel;
    return this.ok && !!this.ctx && this.ctx.state !== 'closed' &&
      (!this.ctx.state || this.ctx.state === 'running' || typeof this.ctx.startRendering === 'function') &&
      !this.muted && !this.quiet && this.volume > 0 && this.levels[key] > 0;
  }
  preloadSamples() {
    if (!this.ok) return Promise.resolve([]);
    return Promise.all(TT_AUDIO_MANIFEST.map(sample => this._decodeSample(sample.key)));
  }
  _decodeSample(key) {
    if (this._sampleDecodes.has(key)) return this._sampleDecodes.get(key);
    const bank = typeof TT_AUDIO_SAMPLES === 'undefined' ? null : TT_AUDIO_SAMPLES;
    const encoded = bank && bank[key], c = this.ctx, epoch = this._decodeEpoch;
    const promise = new Promise(resolve => {
      let settled = false;
      const finish = buffer => {
        if (settled) return;
        settled = true;
        if (epoch !== this._decodeEpoch || !buffer || !Number.isFinite(buffer.duration) || buffer.duration <= 0) buffer = null;
        if (buffer) this._sampleBuffers.set(key, buffer);
        resolve(buffer);
      };
      try {
        if (typeof encoded !== 'string' || !encoded || !c || !c.decodeAudioData) { finish(null); return; }
        const binary = atob(encoded), bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        // Support both callback-only Safari and promise-returning decoders.
        const decoding = c.decodeAudioData(bytes.buffer, finish, () => finish(null));
        if (decoding && decoding.then) decoding.then(finish, () => finish(null));
      } catch (_) { finish(null); }
    });
    this._sampleDecodes.set(key, promise);
    return promise;
  }
  _once(event, id) {
    if (!(typeof id === 'string' || Number.isFinite(id))) return true;
    const key = event + ':' + typeof id + ':' + id;
    if (this._eventIds.has(key)) return false;
    this._eventIds.set(key, true);
    if (this._eventIds.size > 128) this._eventIds.delete(this._eventIds.keys().next().value);
    return true;
  }
  _playSample(event, level, pan = 0, callerRate = 1) {
    const variants = TT_AUDIO_MANIFEST.filter(sample => sample.events.includes(event));
    for (const sample of variants) this._decodeSample(sample.key);
    const ready = variants.filter(sample => {
      const buffer = this._sampleBuffers.get(sample.key);
      return buffer && Math.min(sample.duration, buffer.duration - sample.offset) > 0.005;
    });
    if (!ready.length) return false; // no replay when a pending decode finishes
    const index = this._sampleRotation[event] ?? 0, sample = ready[index % ready.length];
    this._sampleRotation[event] = index + 1;
    const c = this.ctx, buffer = this._sampleBuffers.get(sample.key);
    // A variant's own rate sets its timbre; an explicit caller rate (boost)
    // multiplies on top of it.
    const rate = sample.rate * callerRate, duration = Math.min(sample.duration, buffer.duration - sample.offset), t = c.currentTime;
    const audience = event === 'applause' || event === 'rallyCheer';
    let source;
    try {
      source = c.createBufferSource(); source.buffer = buffer;
      if (rate !== 1) source.playbackRate.value = rate;
      const gain = c.createGain(), nodes = [gain], volume = sample.gain * level;
      const end = t + duration / rate;
      const output = event === 'hitTable' ? this.tableBus : audience ? this._audienceOutput() : this.bus;
      // Short fades at both ends: hard cuts on a transient click/crackle.
      const fadeIn = Math.min(0.002, duration * 0.2), fadeOut = Math.min(0.01, duration * 0.3);
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(volume, t + fadeIn);
      gain.gain.setValueAtTime(volume, Math.max(t + fadeIn, end - fadeOut));
      gain.gain.linearRampToValueAtTime(0, end);
      source.connect(gain);
      if (pan !== 0 && c.createStereoPanner) {
        const p = c.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); nodes.push(p);
        gain.connect(p); p.connect(output);
      } else gain.connect(output);
      this._trackSource(source, nodes, audience ? 'audience' : 'effects');
      source.start(t, sample.offset, duration);
      return true;
    } catch (_) { if (source) this._stopSource(source); return false; }
  }
  _trackSource(source, nodes, channel = 'effects', onEnded) {
    const sources = channel === 'music' ? this._musicSources : channel === 'audience' ? this._audienceSources :
      channel === 'ambient' ? this._ambientSources : this._effectSources;
    const limit = channel === 'effects' ? 24 : channel === 'audience' ? 40 : channel === 'music' ? 2 : 1;
    while (sources.size >= limit) this._stopSource(sources.values().next().value);
    while (this._sourceNodes.size >= 64) this._stopSource(this._sourceNodes.keys().next().value);
    let ended = false;
    const cleanup = () => {
      if (ended) return;
      ended = true; source.onended = null; sources.delete(source); this._sourceNodes.delete(source);
      for (const node of [source, ...nodes]) { try { node.disconnect(); } catch (_) {} }
      if (onEnded) onEnded();
    };
    sources.add(source); this._sourceNodes.set(source, cleanup); source.onended = cleanup;
  }
  _stopSource(source) {
    const cleanup = this._sourceNodes.get(source);
    try { source.stop(); } catch (_) {}
    if (cleanup) cleanup();
    else {
      for (const sources of [this._effectSources, this._musicSources, this._audienceSources, this._ambientSources]) sources.delete(source);
      try { source.disconnect(); } catch (_) {}
    }
  }
  stopEffects() {
    for (const source of [...this._effectSources]) this._stopSource(source);
    this._eventIds.clear(); this._lastWhoosh = -Infinity; this._lastEdge = -Infinity;
    this._lastTableT = -Infinity; this._lastFloorT = -Infinity;
  }
  stopMusic() { for (const source of [...this._musicSources]) this._stopSource(source); }
  _stopAmbient() {
    for (const source of [...this._ambientSources]) this._stopSource(source);
  }
  dispose() {
    this._removeUnlock(); this.stopEffects(); this.stopMusic(); this.stopAudience(); this._stopAmbient();
    for (const key of ['master', 'bus', 'tableBus', 'musicBus', 'ambientBus', 'comp', 'conv', 'wet', 'dry', '_audienceBus']) {
      if (this[key]) { try { this[key].disconnect(); } catch (_) {} }
      this[key] = null;
    }
    const c = this.ctx; this.ctx = null; this.ok = false; this._unlocked = false;
    this._decodeEpoch++; this._sampleBuffers.clear(); this._sampleDecodes.clear();
    try { if (c && c.close && c.state !== 'closed') Promise.resolve(c.close()).catch(() => {}); } catch (_) {}
  }
  _random() {
    this._randomState = (Math.imul(1664525, this._randomState) + 1013904223) >>> 0;
    return this._randomState / 4294967296;
  }

  // Room reverb impulse: processing applied to the recordings, not a sound
  // event of its own. (The only generated buffer left in the engine.)
  _makeIR(sec, decay) {
    const c = this.ctx, n = Math.floor(c.sampleRate * sec);
    const b = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < n; i++) {
        const t = i / n;
        d[i] = (this._random() * 2 - 1) * Math.pow(1 - t, decay) * (i < 300 ? i / 300 : 1);
      }
    }
    return b;
  }

  /* ---------------- gameplay events ---------------- */
  hitTable(speed, position, eventId) {
    if (!this.canPlay() || !this._once('hitTable', eventId)) return;
    // Id-less retriggers (a settling ball micro-bouncing after the point)
    // machine-gun the tick into a crackle: drop repeats inside 40 ms.
    if (!(typeof eventId === 'string' || Number.isFinite(eventId))) {
      const now = this.ctx.currentTime;
      if (now - this._lastTableT < 0.04) return;
      this._lastTableT = now;
    }
    const v = clamp((Number.isFinite(speed) ? Math.abs(speed) : 0) / 7, 0.08, 1.4);
    const x = Number.isFinite(position?.x) ? position.x : 0, z = Number.isFinite(position?.z) ? position.z : 0;
    // Symmetric court depth: at most 5% gain variation, no distance filtering.
    const positionGain = 1 - 0.025 * Math.min(2, Math.hypot(x, z)), pan = clamp(x * 0.28, -0.22, 0.22);
    this._playSample('hitTable', (0.45 + v * 0.5) * positionGain, pan);
  }
  /** Contact speed sets level.
   *  boost > 0: higher playback rate and louder (strong clean hit).
   *  spin: 'topspin' | 'backspin' | 'sidespin*' | 'flat' (see spinTypeOf) —
   *  picks the timbre variant; sidespin adds the recorded swing whoosh as
   *  a lateral brush over the contact body. The dedup key stays
   *  'hitRacket' regardless of spin. Slip no longer shapes anything (it
   *  only ever drove the removed synthesized fallback). */
  hitRacket(speed, slip, soft, eventId, boost = 0, spin = 'flat') {
    if (!this.canPlay() || !this._once('hitRacket', eventId)) return;
    const v = clamp((Number.isFinite(speed) ? Math.abs(speed) : 0) / 13, 0.1, 1.5);
    const rate = 1 + boost * 0.25; // up to 1.25× pitch for a clean power hit
    const event = spin === 'topspin' ? 'hitRacketTopspin' : spin === 'backspin' ? 'hitRacketBackspin' : 'hitRacket';
    if (this._playSample(event, (0.45 + v * 0.5) * (soft ? 0.8 : 1) * (1 + boost * 0.4), 0, rate) &&
        typeof spin === 'string' && spin.startsWith('sidespin'))
      this._playSample('whoosh', 0.3 * v);
  }
  hitNet(eventId) {
    if (!this.canPlay() || !this._once('hitNet', eventId)) return;
    this._playSample('hitNet', 0.7);
  }
  hitEdge(eventId) {
    if (!this.canPlay() || !this._once('hitEdge', eventId)) return;
    const t = this.ctx.currentTime;
    if (!(typeof eventId === 'string' || Number.isFinite(eventId)) && t - this._lastEdge < 0.18) return;
    this._lastEdge = t;
    this._playSample('hitEdge', 0.8);
  }
  hitFloor(speed, eventId) {
    if (!this.canPlay() || !this._once('hitFloor', eventId)) return;
    if (!(typeof eventId === 'string' || Number.isFinite(eventId))) {
      const now = this.ctx.currentTime;
      if (now - this._lastFloorT < 0.04) return;
      this._lastFloorT = now;
    }
    const v = clamp((Number.isFinite(speed) ? Math.abs(speed) : 0) / 6, 0.05, 1);
    this._playSample('hitFloor', 0.35 + v * 0.45);
  }
  whoosh(power, swingId) {
    if (!this.canPlay() || !this._once('whoosh', swingId)) return;
    const now = this.ctx.currentTime;
    if (!(typeof swingId === 'string' || Number.isFinite(swingId)) && now - this._lastWhoosh < 0.09) return;
    this._lastWhoosh = now;
    const v = clamp(Number.isFinite(power) ? power : 0, 0.1, 1.4);
    this._playSample('whoosh', 0.45 + v * 0.5);
  }
  point(won) {
    if (!this.canPlay() && !this.canPlay('ambient')) return;
    if (this.canPlay()) this._playSample(won ? 'winner' : 'out', 0.5);
    if (won) this.applause(0.35);
  }
  gameOver(won) {
    if (!this.canPlay() && !this.canPlay('ambient')) return;
    this.applause(won ? 1.6 : 0.3);
  }
  ui(kind) {
    // Synthesized UI tones were removed with the rest of the procedural
    // audio: interface feedback is carried by haptics and visuals.
  }
  _audienceOutput() {
    if (!this._audienceBus) {
      this._audienceBus = this.ctx.createGain();
      this._audienceBus.gain.value = 1;
      this._audienceBus.connect(this.ambientBus);
    }
    return this._audienceBus;
  }
  applause(amount) {
    if (!this.canPlay('ambient') || !Number.isFinite(amount) || amount <= 0) return;
    const now = this.ctx.currentTime;
    if (now - this._lastApplause < 0.8) return;
    this._lastApplause = now;
    const level = clamp(amount / 1.6, 0.12, 1) * (0.6 + 0.4 * this._crowdAmount);
    this._playSample('applause', level);
  }
  resetRally() { this._rallyMilestone = 0; }
  onRallyHit(hits) {
    if (!this.canPlay('ambient') || !Number.isFinite(hits) || hits < 4) return;
    const milestone = Math.floor(hits / 4);
    if (milestone <= this._rallyMilestone) return;
    this._rallyMilestone = milestone;
    const t = this.ctx.currentTime;
    if (t - this._lastReaction < 3.2) return; // never cover every ball impact
    this._lastReaction = t;
    this._playSample('rallyCheer', hits >= 12 ? 0.9 : 0.6);
  }
  stopAudience() {
    for (const source of [...this._audienceSources]) this._stopSource(source);
    this._rallyMilestone = 0; this._lastReaction = -Infinity; this._lastApplause = -Infinity;
  }
  setCrowd(level) {
    // No continuous synthesized crowd bed any more: the level only scales
    // how present the recorded applause reactions sound.
    if (!Number.isFinite(level)) return;
    this._crowdAmount = clamp(level, 0, 1);
  }
}
