/* Equipment wiring: shell catalog -> save -> host -> embed -> engine physics.
 * The catalog lives shell-side, the parts engine-side; this test pins the
 * seam so neither side can drift: every purchasable racket names a real
 * engine build, its card stats are the engine's racketStats for that build,
 * no build dominates another, locales name every item, and the equip
 * message path forwards part ids (never legacy slots). */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, root, repo } = require('./helpers.cjs');

const lib = load(['10_math.js', '30_physics.js', '84_racket.js'],
  ['Equipment', 'ITEMS', 'racketStats']);
const { Equipment, ITEMS, racketStats } = lib;

const shell = (rel) => fs.readFileSync(path.join(repo, rel), 'utf8');
const catalogSrc = shell('source/src/data/catalog.js');
const ITEM_RE = /id: '([^']+)', nk: 'item\.([^']+)', kind: 'racket'.*st: \[(\d+), (\d+), (\d+)\], build: \{ blade: '([^']+)', fh: '([^']+)', bh: '([^']+)' \}/g;

function catalogRackets() {
  const out = [];
  for (const m of catalogSrc.matchAll(ITEM_RE)) {
    out.push({
      id: m[1], st: [+m[3], +m[4], +m[5]],
      build: { blade: m[6], fh: m[7], bh: m[8] },
    });
  }
  return out;
}

test('every catalog racket is a real engine build with honest card stats', () => {
  const rackets = catalogRackets();
  assert.ok(rackets.length >= 8, `expected the full racket line, parsed ${rackets.length}`);
  const ids = rackets.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length, 'duplicate catalog ids');
  for (const r of rackets) {
    const b = ITEMS[r.build.blade], fh = ITEMS[r.build.fh], bh = ITEMS[r.build.bh];
    assert.ok(b && b.kind === 'blade', `${r.id}: '${r.build.blade}' is not an engine blade`);
    assert.ok(fh && fh.kind === 'rubber', `${r.id}: '${r.build.fh}' is not an engine rubber`);
    assert.ok(bh && bh.kind === 'rubber', `${r.id}: '${r.build.bh}' is not an engine rubber`);
    const s = racketStats(r.build.blade, r.build.fh, r.build.bh);
    assert.deepEqual(r.st, [s.speed, s.spin, s.control],
      `${r.id}: card stats must equal the engine racketStats of its build`);
  }
});

test('starter is the base build; the pan build is face-symmetric', () => {
  const byId = Object.fromEntries(catalogRackets().map((r) => [r.id, r]));
  assert.deepEqual(byId['r-standard'].build, { blade: 'b_base', fh: 'r_base', bh: 'r_base' });
  /* The pan mesh is single-faced and the engine pins the player's active
   * face to forehand for it; a symmetric build keeps that honest — the
   * physics face and the drawn face can never disagree. */
  assert.equal(byId['r-pan'].build.fh, byId['r-pan'].build.bh,
    'r-pan must fit the same rubber on both faces');
});

test('no catalog build dominates another on speed/spin/control/feel', () => {
  const rackets = catalogRackets();
  const stats = rackets.map((r) => racketStats(r.build.blade, r.build.fh, r.build.bh));
  const K = ['speed', 'spin', 'control', 'feel'];
  for (let i = 0; i < rackets.length; i++) for (let j = 0; j < rackets.length; j++) {
    if (i === j) continue;
    const dominates = K.every((k) => stats[i][k] >= stats[j][k]) && K.some((k) => stats[i][k] > stats[j][k]);
    assert.equal(dominates, false, `${rackets[i].id} must not dominate ${rackets[j].id}`);
  }
});

test('builds change the impact physics the player actually feels', () => {
  const base = new Equipment('b_base', 'r_base', 'r_base');
  const loop = new Equipment('b_loop', 'r_tops', 'r_tops');
  const control = new Equipment('b_ctl', 'r_soft', 'r_ctl');
  assert.ok(loop.fhParams.et > base.fhParams.et * 1.1,
    `loop build must grip harder (et ${loop.fhParams.et} vs base ${base.fhParams.et})`);
  assert.ok(control.fhParams.damp < base.fhParams.damp,
    'control build must swallow pace (damp below base)');
  assert.notDeepEqual(loop.fhParams, base.fhParams);
  assert.notDeepEqual(control.bhParams, loop.bhParams, 'backhand builds differ too');
});

test('Equipment.set degrades bogus part ids to the base part, never crashes', () => {
  const eq = new Equipment('nope', 'also-nope', null);
  assert.equal(eq.bladeId, 'b_base');
  assert.equal(eq.fhId, 'r_base');
  assert.equal(eq.bhId, 'r_base');
  eq.set('b_loop', 'r_tops', 'r_tops');
  assert.equal(eq.bladeId, 'b_loop');
  eq.set(undefined, undefined, undefined);
  assert.equal(eq.fhId, 'r_base');
});

test('every catalog racket is named in both locales, descriptions exist', () => {
  const ru = shell('source/src/locales/ru.js'), en = shell('source/src/locales/en.js');
  for (const r of catalogRackets()) {
    assert.ok(ru.includes(`'item.${r.id}':`), `ru locale misses item.${r.id}`);
    assert.ok(en.includes(`'item.${r.id}':`), `en locale misses item.${r.id}`);
  }
  for (const src of [ru, en]) {
    assert.ok(src.includes("'shop.racketDesc':"), 'generic racket description must exist in both locales');
  }
});

test('the equip message path forwards builds and never legacy slots', () => {
  const embed = shell('source/game/tt/src/92_embed.js');
  assert.match(embed, /eq\.build && typeof eq\.build === 'object'/, 'embed must read the build object');
  assert.match(embed, /g\.equip\.set\(build\.blade, build\.fh, build\.bh\)/, 'embed must fit the sent parts');
  for (const legacy of ['eq.rubber', 'eq.blade', 'eq.trail', 'eq.table']) {
    assert.ok(!embed.includes(legacy), `embed must not honour retired field ${legacy}`);
  }
  const host = shell('source/src/services/game_host.js');
  assert.match(host, /Catalog\.equipPayload\(\)/, 'host sync must send the enriched payload');
  const ui = shell('source/src/ui/ui.js');
  assert.match(ui, /Catalog\.equipPayload\(\)/, 'UI equip must send the enriched payload');
  assert.match(catalogSrc, /equipPayload\(\) \{/, 'catalog must define the payload builder');
});

test('save repair keeps any owned racket equipped, rejects the rest', () => {
  const state = shell('source/src/core/state.js');
  assert.ok(!state.includes("selected === 'r-pan'"), 'the old pan-only whitelist must be gone');
  assert.match(state, /s\.owned\.includes\(selected\)/,
    'equipped must validate against ownership, not a hardcoded id');
});
