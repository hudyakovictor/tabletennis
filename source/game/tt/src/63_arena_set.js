/* =====================================================================
 *  ARENA SET — the small tournament hall around the table.
 *
 *  The calibrated play space is only the table and the floor directly
 *  around it. Everything around it is atmosphere, built in this order:
 *
 *    crowd banks   four leaning banks with a procedural head texture
 *    LED ribbon    a lit strip where the stands meet the mat
 *    surrounds     low sponsor boards that fence the court
 *    court mat     vinyl floor with boundary lines (the ground the game
 *                  is actually played on; the hall floor under it is
 *                  only visible beyond the mat)
 *    rig           two trusses, four lamp bodies, lenses and halos
 *
 *  It is procedural (nothing to decode), static (a handful of draw calls,
 *  no per-frame work) and deliberately dim — the ball has to stay the
 *  brightest thing on screen. The set is dressing, not collision: every
 *  piece sits outside the legal play volume and none of it enters the
 *  shadow pass.
 * ===================================================================== */
'use strict';

/* ------------------------------ textures ---------------------------- */

/** Dark panelled wall behind the stands. Sepia-free, cool, low contrast. */
function texArenaWall() {
  const W = 512, H = 512, c = cv(W, H), g = c.getContext('2d');
  const random = surfaceRandom(0x2f19b3a1);
  const lg = g.createLinearGradient(0, 0, 0, H);
  lg.addColorStop(0, '#070c15');
  lg.addColorStop(0.55, '#0a111d');
  lg.addColorStop(1, '#05080e');
  g.fillStyle = lg; g.fillRect(0, 0, W, H);
  // horizontal panel seams
  for (let y = 64; y < H; y += 64) {
    g.fillStyle = 'rgba(130,165,205,0.055)'; g.fillRect(0, y, W, 1);
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, y + 1, W, 2);
  }
  // vertical seams, offset every other course
  for (let row = 0; row < 8; row++) for (let x = (row % 2) * 64; x < W; x += 128) {
    g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(x, row * 64, 1, 64);
    g.fillStyle = 'rgba(120,150,190,0.04)'; g.fillRect(x + 1, row * 64, 1, 64);
  }
  // grime
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = i % 3 ? 'rgba(190,210,235,0.022)' : 'rgba(0,0,0,0.10)';
    g.fillRect(random() * W, random() * H, 1 + random() * 3, 1 + random() * 2);
  }
  // a soft pool of cool light where the fixtures hang
  const rg = g.createRadialGradient(W * 0.5, H * 0.15, 8, W * 0.5, H * 0.15, H * 0.85);
  rg.addColorStop(0, 'rgba(120,180,255,0.10)');
  rg.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = rg; g.fillRect(0, 0, W, H);
  return c;
}

/** Stand crowd: rows of seated silhouettes with a few phone lights. Reads as
 *  a stand at 8 m, where the head dots of the old wall texture dissolved into
 *  noise. */
function texStandCrowd() {
  const W = 2048, H = 512, c = cv(W, H), g = c.getContext('2d');
  const random = surfaceRandom(0x51de9c07);
  const lg = g.createLinearGradient(0, 0, 0, H);
  lg.addColorStop(0, '#05080f');
  lg.addColorStop(0.55, '#080d17');
  lg.addColorStop(1, '#02040a');
  g.fillStyle = lg; g.fillRect(0, 0, W, H);
  // rows of seats: a dark band, a lighter lip, and an aisle every 8 m
  for (let y = 0; y < H; y += 26) {
    g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(0, y, W, 9);
    g.fillStyle = 'rgba(98,128,170,0.11)'; g.fillRect(0, y + 9, W, 1.5);
    g.fillStyle = 'rgba(255,255,255,0.012)'; g.fillRect(0, y + 10, W, 3);
  }
  for (let x = 0; x < W; x += 512) {
    g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(x, 0, 16, H);
    g.fillStyle = 'rgba(120,160,210,0.10)'; g.fillRect(x + 16, 0, 2, H);
  }
  /* Shirt-colour patches: clumps of supporters sitting together. Without
   * them the heads average into TV static; a few muted team blocks give
   * the stand the large-scale structure a real crowd has. Drawn under the
   * heads and kept dim - the ball still has to win. */
  const shirts = ['rgba(150,60,52,', 'rgba(52,86,140,', 'rgba(150,140,110,', 'rgba(70,120,96,', 'rgba(120,110,160,'];
  for (let i = 0; i < 150; i++) {
    const w = 26 + random() * 110, h = 7 + random() * 15;
    g.fillStyle = shirts[(random() * shirts.length) | 0] + (0.05 + random() * 0.06) + ')';
    g.fillRect(random() * W, H * 0.16 + random() * H * 0.80, w, h);
  }
  // heads, denser toward the front (bottom) rows
  for (let i = 0; i < 30000; i++) {
    const y = H * 0.10 + Math.pow(random(), 0.66) * H * 0.90;
    const front = 0.55 + 0.85 * (y / H);
    const v = (18 + random() * 70) * front;
    const warm = random() < 0.18;
    g.fillStyle = `rgba(${(v * (warm ? 1.45 : 1.0)) | 0},${(v * (warm ? 1.15 : 1.28)) | 0},${(v * (warm ? 0.9 : 1.85)) | 0},${0.5 + random() * 0.5})`;
    const r = (random() < 0.16 ? 4.2 : 2.8) * (0.78 + 0.55 * (y / H));
    g.fillRect(random() * W, y, r, r * 0.8);
  }
  // phone screens and camera flashes
  for (let i = 0; i < 520; i++) {
    const x = random() * W, y = H * 0.18 + random() * H * 0.76;
    const warm = random() < 0.25;
    g.fillStyle = warm ? `rgba(255,220,170,${0.55 + random() * 0.4})` : `rgba(200,230,255,${0.5 + random() * 0.45})`;
    g.fillRect(x, y, 1.6, 1.6);
  }
  /* Back rows fall into the hall's dark: a top gradient over the finished
   * crowd so the stand recedes instead of ending at a hard bright band. */
  const shade = g.createLinearGradient(0, 0, 0, H * 0.34);
  shade.addColorStop(0, 'rgba(3,5,9,0.62)');
  shade.addColorStop(1, 'rgba(3,5,9,0)');
  g.fillStyle = shade; g.fillRect(0, 0, W, H * 0.34);
  return c;
}

/** LED ribbon: a repeating strip of light dashes and sponsor colours. */
function texArenaLed() {
  const W = 1024, H = 32, c = cv(W, H), g = c.getContext('2d');
  g.fillStyle = '#061019'; g.fillRect(0, 0, W, H);
  const blocks = ['#2ee6ff', '#ff7449', '#b3b0ff', '#3bf5a0'];
  let x = 0, i = 0;
  while (x < W) {
    const w = 46 + (i * 37) % 70;
    const col = blocks[i % blocks.length];
    g.fillStyle = col; g.globalAlpha = 0.22; g.fillRect(x + 3, 7, w - 6, H - 14);
    g.globalAlpha = 0.85; g.fillRect(x + 3, 7, w - 6, 2);
    g.globalAlpha = 1;
    // dashes inside
    g.fillStyle = 'rgba(0,0,0,0.55)';
    for (let d = x + 8; d < x + w - 8; d += 12) g.fillRect(d, 12, 6, H - 24);
    x += w; i++;
  }
  return c;
}

/* ------------------------------ geometry ---------------------------- */
/* All vertices are authored in world space: the set never moves, so there
   is no matrix to compose and no chance of a parallax bug. */

function arenaQuadGeo(g, p, uv, n) {
  const a = geoPush(g, p[0][0], p[0][1], p[0][2], n[0], n[1], n[2], uv[0], uv[1]);
  const b = geoPush(g, p[1][0], p[1][1], p[1][2], n[0], n[1], n[2], uv[2], uv[1]);
  const c = geoPush(g, p[2][0], p[2][1], p[2][2], n[0], n[1], n[2], uv[2], uv[3]);
  const d = geoPush(g, p[3][0], p[3][1], p[3][2], n[0], n[1], n[2], uv[0], uv[3]);
  geoQuad(g, a, b, c, d);
}

function arenaBoxGeo(g, cx, cy, cz, sx, sy, sz) {
  const box = makeBox(sx, sy, sz), base = g.nv;
  for (let i = 0; i < box.nv; i++) {
    geoPush(g, box.pos[i * 3] + cx, box.pos[i * 3 + 1] + cy, box.pos[i * 3 + 2] + cz,
      box.nrm[i * 3], box.nrm[i * 3 + 1], box.nrm[i * 3 + 2], box.uv[i * 2], box.uv[i * 2 + 1]);
  }
  for (let i = 0; i < box.ni; i += 3) geoTri(g, base + box.idx[i], base + box.idx[i + 1], base + box.idx[i + 2]);
}

/* Crowd banks: three leaning planes around the court. Their bottom edge
   sits 6 m from the baseline, their top edge leans away, and the UVs wrap
   the head-dot texture three times so the dots read as rows of people. */
function geoArenaCrowd() {
  const g = geoAlloc(64, 96);
  // Back stand in three stepped tiers with dark fascias between them. A
  // single leaning plane reads as a wallpaper of dots; steps give the eye
  // the horizontal structure it expects from seating, and the head texture
  // lines up row-for-row with each tier.
  const tiers = [
    { y0: .30, y1: 1.30, z0: -7.4, z1: -8.24, v0: 0, v1: .40 },
    { y0: 1.40, y1: 1.95, z0: -8.34, z1: -8.80, v0: .44, v1: .68 },
    { y0: 2.05, y1: 2.55, z0: -8.90, z1: -9.32, v0: .72, v1: .96 },
  ];
  for (const t of tiers) {
    arenaQuadGeo(g, [[-13.5, t.y0, t.z0], [13.5, t.y0, t.z0], [13.5, t.y1, t.z1], [-13.5, t.y1, t.z1]],
      [0, t.v0, 2.8, t.v1 - t.v0], [0, .41, .91]);
  }
  // Side banks stop level with the table's far half. Running them past the
  // player puts a grazing, near-black plane across the top corner of a 4:3
  // frame; behind the table they read as stands.
  arenaQuadGeo(g, [[9.0, .30, -8.6], [9.0, .30, 1.6], [10.8, 2.30, 1.6], [10.8, 2.30, -8.6]],
    [0, 0, 1.8, 1], [-.93, .37, 0]);
  arenaQuadGeo(g, [[-9.0, .30, 1.6], [-9.0, .30, -8.6], [-10.8, 2.30, -8.6], [-10.8, 2.30, 1.6]],
    [0, 0, 1.8, 1], [.93, .37, 0]);
  // upper tier behind the back bank: one more row of heads for depth
  arenaQuadGeo(g, [[-14.5, 2.55, -9.3], [14.5, 2.55, -9.3], [14.5, 3.55, -10.8], [-14.5, 3.55, -10.8]],
    [0, 0, 3.0, 1], [0, .41, .91]);
  // near bank behind the player
  arenaQuadGeo(g, [[13.5, .30, 7.6], [-13.5, .30, 7.6], [-13.5, 2.3, 9.5], [13.5, 2.3, 9.5]],
    [0, 0, 2.8, 1], [0, .40, -.92]);
  return g;
}

/* LED ribbon along the front edge of every bank. */
/* Tier fascias: the dark lips that separate one row of seating from the
   next. With no light to model the steps, these bands are what makes the
   stand read as steps instead of a painted slope. */
function geoArenaFascia() {
  const g = geoAlloc(16, 24);
  for (const t of [[1.30, -8.24], [1.95, -8.80], [2.55, -9.32]]) {
    arenaQuadGeo(g, [[-13.5, t[0], t[1] + .07], [13.5, t[0], t[1] + .07], [13.5, t[0] + .11, t[1] + .07], [-13.5, t[0] + .11, t[1] + .07]],
      [0, 0, 1, 1], [0, 0, 1]);
  }
  return g;
}

function geoArenaRibbon() {
  const g = geoAlloc(16, 24);
  const y0 = .40, y1 = .58;
  arenaQuadGeo(g, [[-11.4, y0, -7.30], [11.4, y0, -7.30], [11.4, y1, -7.30], [-11.4, y1, -7.30]],
    [0, 0, 4, 1], [0, 0, 1]);
  arenaQuadGeo(g, [[7.10, y0, -7.4], [7.10, y0, 5.4], [7.10, y1, 5.4], [7.10, y1, -7.4]],
    [0, 0, 3, 1], [-1, 0, 0]);
  arenaQuadGeo(g, [[-7.10, y0, 5.4], [-7.10, y0, -7.4], [-7.10, y1, -7.4], [-7.10, y1, 5.4]],
    [0, 0, 3, 1], [1, 0, 0]);
  return g;
}

/* Sponsor board: one seamless panel that repeats along the surround. A single
   brand mark per four metres reads as arena dressing; four different logos
   stretched over the whole side read as wallpaper. */
function texArenaBoard() {
  const W = 512, H = 128, c = cv(W, H), g = c.getContext('2d');
  const lg = g.createLinearGradient(0, 0, 0, H);
  lg.addColorStop(0, '#0f2237'); lg.addColorStop(.55, '#0a1727'); lg.addColorStop(1, '#050b14');
  g.fillStyle = lg; g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(120,230,255,0.9)'; g.fillRect(0, 0, W, 3);
  g.fillStyle = 'rgba(255,255,255,0.05)'; g.fillRect(0, 3, W, 1);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = 'rgba(255,255,255,0.09)'; g.fillRect(28, 26, W - 56, H - 52);
  g.fillStyle = '#dfeaf7';
  g.font = 'italic 900 30px "Arial Black", Arial, sans-serif';
  g.fillText('TT/WTF', W / 2, H * .50);
  g.fillStyle = 'rgba(46,230,255,0.85)';
  g.font = 'italic 700 12px Arial, sans-serif';
  g.fillText('TOPSPIN  ARENA', W / 2, H * .75);
  return c;
}

/* The vinyl court mat. Real tournaments never play on bare hall floor: the mat
   is what makes the foreground read as a court instead of a void, and its
   boundary lines give the player a sense of position. */
function texCourtMat() {
  const W = 1024, H = 1024, c = cv(W, H), g = c.getContext('2d');
  g.fillStyle = '#0a141f'; g.fillRect(0, 0, W, H);
  const random = surfaceRandom(0xc04a1e11);
  for (let i = 0; i < 24000; i++) {
    const v = 8 + random() * 26;
    g.fillStyle = `rgba(${v | 0},${(v * 1.35) | 0},${(v * 1.6) | 0},${0.16 + random() * 0.26})`;
    g.fillRect(random() * W, random() * H, 2 + random() * 5, 1 + random() * 2);
  }
  for (let i = 0; i < 90; i++) {
    const x = random() * W, y = random() * H, r = 40 + random() * 150;
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, `rgba(70,130,170,${0.03 + random() * 0.04})`);
    rg.addColorStop(1, 'rgba(70,130,170,0)');
    g.fillStyle = rg; g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill();
  }
  /* Baked rig light: the mat is one clamped quad, so the lamp pool can be
   * painted once instead of lit per frame - a cool ellipse under the table
   * falling off to a near-black apron at the mat edge. This is what stops
   * the foreground reading as a void at portrait aspect, where the bottom
   * third of the frame is floor. Pools go down BEFORE the boundary lines
   * so the lines stay crisp over the light. */
  const pool = g.createRadialGradient(W * 0.5, H * 0.46, H * 0.08, W * 0.5, H * 0.46, H * 0.60);
  pool.addColorStop(0, 'rgba(155,205,242,0.21)');
  pool.addColorStop(0.55, 'rgba(120,175,220,0.09)');
  pool.addColorStop(1, 'rgba(120,175,220,0)');
  g.fillStyle = pool; g.fillRect(0, 0, W, H);
  const core = g.createRadialGradient(W * 0.5, H * 0.47, 0, W * 0.5, H * 0.47, H * 0.33);
  core.addColorStop(0, 'rgba(190,226,252,0.15)');
  core.addColorStop(1, 'rgba(190,226,252,0)');
  g.fillStyle = core; g.fillRect(0, 0, W, H);
  const vig = g.createRadialGradient(W * 0.5, H * 0.47, H * 0.42, W * 0.5, H * 0.47, H * 0.78);
  vig.addColorStop(0, 'rgba(2,6,10,0)');
  vig.addColorStop(1, 'rgba(2,6,10,0.42)');
  g.fillStyle = vig; g.fillRect(0, 0, W, H);
  g.strokeStyle = 'rgba(214,230,246,0.85)'; g.lineWidth = 6;
  g.strokeRect(150, 60, 724, 904);
  return c;
}

function geoArenaBarrier() {
  const g = geoAlloc(32, 48);
  const y0 = .02, y1 = .80;
  arenaQuadGeo(g, [[-3.4, y0, -5.2], [3.4, y0, -5.2], [3.4, y1, -5.2], [-3.4, y1, -5.2]],
    [0, 0, 1.6, 1], [0, 0, 1]);
  for (const sx of [-1, 1]) {
    const x = sx * 4.2;
    if (sx > 0) arenaQuadGeo(g, [[x, y0, -5.2], [x, y0, 3.6], [x, y1, 3.6], [x, y1, -5.2]], [0, 0, 2.2, 1], [-1, 0, 0]);
    else arenaQuadGeo(g, [[x, y0, 3.6], [x, y0, -5.2], [x, y1, -5.2], [x, y1, 3.6]], [0, 0, 2.2, 1], [1, 0, 0]);
  }
  return g;
}

function geoCourtMat() {
  const g = geoAlloc(8, 12);
  arenaQuadGeo(g, [[-4.8, .006, 5.9], [4.8, .006, 5.9], [4.8, .006, -5.9], [-4.8, .006, -5.9]],
    [0, 0, 1, 1], [0, 1, 0]);
  return g;
}

/* Overhead rig: two truss beams, four hangers and four lamp bodies. */
function geoArenaRig() {
  const g = geoAlloc(24 * 10, 36 * 10);
  for (const z of [-2.9, 2.9]) {
    arenaBoxGeo(g, 0, 4.62, z, 11.6, .13, .13);
    for (const x of [-5.7, 5.7]) arenaBoxGeo(g, x, 5.0, z, .07, .78, .07);
  }
  for (const x of [-5.7, 5.7]) arenaBoxGeo(g, x, 4.62, 0, .10, .10, 5.8);
  for (const x of [-2.65, 2.65]) for (const z of [-2.3, 2.3]) {
    arenaBoxGeo(g, x, 4.40, z, .46, .18, .30);
    arenaBoxGeo(g, x, 4.30, z, .34, .05, .22);
  }
  return g;
}

/* Downward glowing lenses under the four lamps. */
function geoArenaLenses() {
  const g = geoAlloc(16, 24);
  for (const x of [-2.65, 2.65]) for (const z of [-2.3, 2.3]) {
    arenaQuadGeo(g, [[x - .16, 4.267, z + .10], [x + .16, 4.267, z + .10], [x + .16, 4.267, z - .10], [x - .16, 4.267, z - .10]],
      [0, 0, 1, 1], [0, -1, 0]);
  }
  return g;
}

/* ------------------------------- set -------------------------------- */

class ArenaSet {
  constructor(R) {
    this.R = R;
    this.tex = {
      wall: R.texFromCanvas(texArenaWall(), { wrap: 'repeat' }),
      crowd: R.texFromCanvas(texStandCrowd(), { wrap: 'repeat' }),
      led: R.texFromCanvas(texArenaLed(), { wrap: 'repeat' }),
      board: R.texFromCanvas(texArenaBoard(), { wrap: 'repeat' }),
      mat: R.texFromCanvas(texCourtMat(), { wrap: 'clamp' }),
    };
    this.mesh = {
      crowd: R.mesh(geoArenaCrowd()),
      ribbon: R.mesh(geoArenaRibbon()),
      barrier: R.mesh(geoArenaBarrier()),
      fascia: R.mesh(geoArenaFascia()),
      mat: typeof geoCourtMat === 'function' ? R.mesh(geoCourtMat()) : null,
      rig: R.mesh(geoArenaRig()),
      lenses: R.mesh(geoArenaLenses()),
    };
    this.mat = {
      // The hall wall is a backdrop, not an object: at 4:3 the camera sees
      // its upper corner, and any real contrast there reads as a stray shape.
      wall: { color: [.34, .38, .44], tex: this.tex.wall, rough: 1, emissive: [.002, .003, .005] },
      crowd: { color: [.80, .84, .94], tex: this.tex.crowd, rough: 1, emissive: [.006, .008, .011], doubleSided: true },
      ribbon: { color: [1, 1, 1], tex: this.tex.led, emissive: [.070, .34, .46], rough: .55, doubleSided: true },
      board: { color: [1, 1, 1], tex: this.tex.board, rough: .8, emissive: [.030, .042, .058], doubleSided: true },
      fascia: { color: [.22, .27, .36], rough: .7, emissive: [.022, .034, .052] },
      mat: { color: [.66, .74, .82], tex: this.tex.mat, rough: .68 },
      rig: { color: [.075, .085, .10], rough: .52, metal: .55 },
      lens: { color: [1, 1, 1], emissive: [.95, .78, .48], unlit: true, rough: 1, doubleSided: true },
    };
    this.M = { I: M4.create() };
    this.light = 1;
  }

  /** Mood light: the ribbon and the score wall dim with the session. */
  setLight(level, tint) {
    const l = Number.isFinite(level) ? level : 1;
    const t = tint || [1, 1, 1];
    this.light = l;
    this.mat.ribbon.emissive = [.055 * l * t[0], .30 * l * t[1], .42 * l * t[2]];
    this.mat.crowd.color = [.80 * t[0], .84 * t[1], .94 * t[2]];
  }

  /** Static geometry: walls are already drawn by the scene, this is the set. */
  draw(R) {
    R.draw(this.mesh.crowd, this.M.I, this.mat.crowd);
    R.draw(this.mesh.fascia, this.M.I, this.mat.fascia);
    R.draw(this.mesh.barrier, this.M.I, this.mat.board);
    if (this.mesh.mat) R.draw(this.mesh.mat, this.M.I, this.mat.mat);
    R.draw(this.mesh.ribbon, this.M.I, this.mat.ribbon);
    R.draw(this.mesh.rig, this.M.I, this.mat.rig);
    R.draw(this.mesh.lenses, this.M.I, this.mat.lens);
  }

}

if (typeof globalThis !== 'undefined') {
  globalThis.texArenaWall = texArenaWall;
  globalThis.texStandCrowd = texStandCrowd;
  globalThis.texArenaLed = texArenaLed;
  globalThis.texArenaBoard = texArenaBoard;
  globalThis.ArenaSet = ArenaSet;
}
