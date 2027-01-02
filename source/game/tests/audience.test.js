const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');
const { AudioEngine } = load(['10_math.js', '50_audio.js'], ['AudioEngine']);

// The audience is a recorded applause sample now: no synthesized claps,
// no oscillator "oh"s, no crowd-noise bed. These tests pin the reaction
// triggers (milestones/cooldowns/mute) and that everything audible goes
// through the 'applause'/'rallyCheer' sample events.
function stubbed() {
  const a = new AudioEngine(), calls = [];
  a.ok = true; a.ctx = { currentTime: 10 };
  a._playSample = (event, level) => { calls.push([event, level]); return true; };
  return { a, calls };
}

test('rally reactions fire on milestones only, with a cooldown, and honor mute', () => {
  const { a, calls } = stubbed();
  for (let hit = 1; hit <= 3; hit++) a.onRallyHit(hit);
  assert.equal(calls.length, 0, 'no reaction before the first milestone');
  a.onRallyHit(4);
  assert.deepEqual(calls, [['rallyCheer', 0.6]]);
  a.onRallyHit(8);                       // milestone, but inside the 3.2 s cooldown
  assert.equal(calls.length, 1);
  a.ctx.currentTime = 14; a.onRallyHit(12);
  assert.deepEqual(calls[1], ['rallyCheer', 0.9]);
  a.onRallyHit(12);                      // same milestone never repeats
  assert.equal(calls.length, 2);
  a.resetRally(); a.ctx.currentTime = 18; a.onRallyHit(4);
  assert.equal(calls.length, 3, 'resetRally re-arms the milestone ladder');
  a.setMuted(true); a.ctx.currentTime = 22; a.onRallyHit(8);
  assert.equal(calls.length, 3, 'muted engine stays silent');
});

test('applause plays the recorded sample with a bounded level, cooldown and mute', () => {
  const { a, calls } = stubbed();
  a.applause(1.6);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'applause');
  assert.ok(calls[0][1] > 0 && calls[0][1] <= 1, `level ${calls[0][1]} must stay bounded`);
  a.applause(1.6);                       // cooldown: cannot pile up
  assert.equal(calls.length, 1);
  a.ctx.currentTime = 12; a.applause(0.3);
  assert.equal(calls.length, 2);
  assert.ok(calls[1][1] < calls[0][1], 'a small reaction is quieter than a big one');
  a.setMuted(true); a.ctx.currentTime = 16; a.applause(1.6);
  assert.equal(calls.length, 2, 'muted engine does not applaud');
});

test('stopping the audience cancels playing recorded reactions', () => {
  const a = new AudioEngine(); let stopped = 0;
  a._audienceSources.add({ stop() { stopped++; } }); a._audienceSources.add({ stop() { stopped++; } });
  a.stopAudience(); assert.equal(stopped, 2); assert.equal(a._audienceSources.size, 0);
});

test('no synthesized audience machinery remains on the engine', () => {
  const a = new AudioEngine();
  for (const name of ['_tone', '_noise', '_makeNoise', '_clap', '_spectatorOh', '_startCrowd'])
    assert.equal(typeof a[name], 'undefined', `${name} must be gone`);
  assert.equal(a._noiseBuf, undefined);
});
