'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');
// 75_music.js reads the GS enum at module level: the test context supplies it.
const GS_VALUES = { MENU: 'MENU', MATCH_END: 'MATCH_END', SERVE_READY: 'SERVE_READY', SERVE_TOSS: 'SERVE_TOSS',
  POINT: 'POINT', RALLY: 'RALLY' };
const { MusicSystem, TT_AUDIO_LEVELS, TT_AUDIO_MANIFEST, MUSIC_TEXTURE_PEAK } =
  load(['10_math.js', '50_audio.js', '75_music.js'],
    ['MusicSystem', 'TT_AUDIO_LEVELS', 'TT_AUDIO_MANIFEST', 'MUSIC_TEXTURE_PEAK'], { GS: GS_VALUES });
const GS = GS_VALUES;

function system() {
  const m = new MusicSystem({ ok: true, canPlay: () => true, musicBus: {}, setVolume() {}, ctx: { currentTime: 0 } });
  m._initialized = true;
  return m;
}
// What 69_game_loop passes each frame: game time included — the forced state
// lives on match time, so slow-motion cannot stretch it.
const frame = (time, extra = {}) => ({ time, state: GS.RALLY, rally: 2, ball: null, settings: {}, ...extra });

test('trigger drives an intentional CLIMAX state past the usual intensity rules', () => {
  const m = system();
  m.update(frame(10));                        // rally 2 → low intensity → BUILDING
  assert.equal(m.state, 'building');
  m.trigger('climax');                        // default hold 2.2 s
  assert.equal(m.state, 'climax', 'match point jumps straight to CLIMAX');
  m.update(frame(10.5));                      // 0.5 s into the hold: state sticks
  assert.equal(m.state, 'climax');
  m.update(frame(13));                        // hold expired: the game's own state returns
  assert.equal(m.state, 'building');
});

test('deuce resolution expires back to the rally state and the layer gains follow', () => {
  const m = system();
  m.trigger('resolution');
  assert.equal(m.state, 'resolution_win');
  m.update(frame(30));                        // first frame after the trigger sets the clock
  assert.equal(m.state, 'resolution_win');
  m.update(frame(33));                        // 3 s of match time: hold (2.2 s) is over
  assert.equal(m.state, 'building');
  assert.equal(m._forced, null);
  m.trigger('build');
  assert.equal(m.state, 'building');
  assert.ok(m._forced, 'the build step is armed');
});

test('an unknown trigger kind is ignored and an uninitialized system never arms', () => {
  const m = system();
  m.trigger('bogus');
  assert.equal(m.state, 'idle');
  assert.equal(m._forced, null);
  const fresh = new MusicSystem({});
  fresh.trigger('climax');
  assert.equal(fresh.state, 'idle');
  assert.equal(fresh._forced, null);
});

test('a second trigger replaces the pending hold instead of stacking', () => {
  const m = system();
  m.update(frame(1));
  m.trigger('climax', 5);
  m.trigger('build', 2);
  assert.equal(m.state, 'building');
  m.update(frame(2.5));                       // first frame with time: the replaced hold starts its clock here
  assert.equal(m.state, 'building');
  m.update(frame(4));                         // 1.5 s into the 2 s hold: still forced
  assert.equal(m.state, 'building');
  m.update(frame(5));                         // 2.5 s: hold over — the game's own state decides again
  assert.equal(m.state, 'building', 'forced step gone; rally 2 intensity keeps the state calm');
});

test('match time drives the hold: slow motion does not stretch the step', () => {
  const m = system();
  m.update(frame(100));
  m.trigger('climax', 2.2);
  // timeScale 0.05: 40 rendered frames carry only 1.0 s of match time
  for (let i = 1; i <= 40; i++) m.update(frame(100 + i * 0.025));
  assert.equal(m.state, 'climax', '1 s of match time is still inside the 2.2 s hold');
  for (let i = 41; i <= 120; i++) m.update(frame(100 + i * 0.025));
  assert.equal(m.state, 'building', '3 s of match time have fully passed');
});

test('the score-driven mix is audible: music peaks at least a third of the contact samples', () => {
  // Loud rally at match point: intensity saturates, base and tension layers
  // settle at their designed gains (lerp 0.03/frame — 400 frames is enough).
  const loud = (t) => frame(t, {
    rally: 15, ball: { v: { x: 30, y: 0, z: 0 }, w: { x: 0, y: 0, z: 0 } },
    settings: { assist: 0 }, momentum: { current: 1 }, score: [10, 10], scoreTarget: 11,
  });
  const m = system();
  for (let i = 0; i < 400; i++) m.update(loud(i * 0.05));
  assert.ok(m.currentLayerGain.tension > 0.6, `tension layer never rose: ${m.currentLayerGain.tension}`);

  // Bus peaks on the DEFAULT levels: the loudest contact sample rides the
  // effects bus (gain × effects), the music textures ride the music bus
  // (normalized texture peak × layer gain × music).
  const contactPeak = Math.max(...TT_AUDIO_MANIFEST.map((s) => s.gain)) * TT_AUDIO_LEVELS.effects;
  const basePeak = MUSIC_TEXTURE_PEAK.base * m.currentLayerGain.base * TT_AUDIO_LEVELS.music;
  const tensionPeak = MUSIC_TEXTURE_PEAK.tension * m.currentLayerGain.tension * TT_AUDIO_LEVELS.music;
  assert.ok(basePeak >= contactPeak / 3,
    `base bed ${basePeak.toFixed(3)} sinks below contact/3 ${(contactPeak / 3).toFixed(3)} — the score is inaudible`);
  assert.ok(tensionPeak >= contactPeak / 3,
    `tension layer ${tensionPeak.toFixed(3)} sinks below contact/3 ${(contactPeak / 3).toFixed(3)}`);

  // And the quiet default state (short rally) still carries an audible bed.
  const calm = system();
  for (let i = 0; i < 400; i++) calm.update(frame(i * 0.05));
  const calmPeak = MUSIC_TEXTURE_PEAK.base * calm.currentLayerGain.base * TT_AUDIO_LEVELS.music;
  assert.ok(calmPeak >= contactPeak / 3,
    `calm bed ${calmPeak.toFixed(3)} sinks below contact/3 — no music until the rally heats up`);
});

