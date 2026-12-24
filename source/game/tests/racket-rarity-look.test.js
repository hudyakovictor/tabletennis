const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');

/* Front 4 / factor C2: rarity must be VISIBLE without touching the physics.
 * The look (accent + rim) is derived from the same tier the shop prices,
 * accents use the shell's rarity palette, and the starter gear stays matte. */
const lib = load(['10_math.js', '12_match_rules.js', '30_physics.js', '84_racket.js'],
  ['PH', 'Equipment', 'tierLook', 'ITEM_LIST'],
  { window: { addEventListener() {} }, document: { addEventListener() {}, body: { style: {}, classList: { toggle() {} } } } });

/* VM-loaded modules create arrays in another realm; compare local copies. */
test('every catalogue item carries a rarity look matching its tier', () => {
  for (const it of lib.ITEM_LIST) {
    assert.ok(it.look, it.id + ' has no look');
    assert.deepEqual([...it.look.accent], [...lib.tierLook(it.tier).accent], it.id + ' accent must follow tier');
    assert.equal(it.look.rim, lib.tierLook(it.tier).rim, it.id + ' rim must follow tier');
  }
});

test('tier accents use the shell rarity palette, rim grows with tier', () => {
  const tiers = [0, 1, 2, 3].map((t) => lib.tierLook(t));
  assert.deepEqual([...tiers[0].accent], [0.576, 0.651, 0.800]); // #93A6CC common
  assert.deepEqual([...tiers[1].accent], [0.200, 0.714, 1.000]); // #33B6FF rare
  assert.deepEqual([...tiers[2].accent], [0.690, 0.380, 1.000]); // #B061FF epic
  assert.deepEqual([...tiers[3].accent], [1.000, 0.698, 0.118]); // #FFB21E legendary
  for (let t = 1; t < tiers.length; t++) assert.ok(tiers[t].rim > tiers[t - 1].rim);
});

test('tierLook clamps out-of-range tiers', () => {
  assert.deepEqual(lib.tierLook(-5).accent, lib.tierLook(0).accent);
  assert.deepEqual(lib.tierLook(99).accent, lib.tierLook(3).accent);
});

test('Equipment.identity() is the look of the highest-tier part — never the physics', () => {
  const { Equipment } = lib;
  const starter = new Equipment();
  assert.equal(starter.identity().tier, 0);
  assert.equal(starter.identity().rim, 0); // starter gear stays calm

  const hero = new Equipment('b_hero', 'r_hero', 'r_hero');
  assert.equal(hero.identity().tier, 3);
  assert.deepEqual([...hero.identity().accent], [...lib.tierLook(3).accent]);

  /* one legendary rubber is enough to carry the accent, a defensive build
   * with an attacking face takes the top tier of the mix */
  const mixed = new Equipment('b_base', 'r_hero', 'r_base');
  assert.equal(mixed.identity().tier, 3);

  /* identity must not move a single physical parameter */
  for (const key of ['eK', 'muK', 'etK', 'dampK', 'sweetK', 'vmagK']) {
    assert.equal(starter.blade.phys[key], lib.ITEM_LIST.find((i) => i.id === 'b_base').phys[key]);
  }
  const budget = (it) => Object.values(it.s).reduce((a, b) => a + b, 0);
  for (const it of lib.ITEM_LIST) assert.ok(Math.abs(budget(it) - 258) < 0.5, it.id + ' left the stat budget');
  assert.deepEqual([...Equipment.dominatingPairs()], []);
});

test('Equipment.audit() still passes with the look fields present', () => {
  const { Equipment } = lib;
  const a = Equipment.audit();
  assert.equal(a.worst, 0, 'audit: ' + a.ids.join(','));
});
