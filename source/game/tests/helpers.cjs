const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
function load(files, names, extra = {}) {
  if (!process.env.TT_TEST_REF && files.some(f => ['40_swipe.js', '55_ai.js', '70_game.js'].includes(f)) && !files.includes('13_stamina.js')) {
    files = [...files]; files.splice(Math.max(0, files.indexOf('10_math.js') + 1), 0, '13_stamina.js');
  }
  if (!process.env.TT_TEST_REF && files.some(f => ['38_paddle_motion.js', '40_swipe.js', '56_rig.js', '70_game.js'].includes(f)) && !files.includes('37_stroke_motion_data.js')) {
    files = [...files];
    const index = files.findIndex(f => ['38_paddle_motion.js', '40_swipe.js', '56_rig.js', '70_game.js'].includes(f));
    files.splice(index, 0, '37_stroke_motion_data.js');
  }
  if (!process.env.TT_TEST_REF && files.includes('37_stroke_motion_data.js') && !files.includes('30_physics.js')) {
    files = [...files]; files.splice(files.indexOf('37_stroke_motion_data.js'), 0, '30_physics.js');
  }
  if (!process.env.TT_TEST_REF && files.some(f => ['40_swipe.js', '56_rig.js', '70_game.js'].includes(f)) && !files.includes('38_paddle_motion.js')) {
    files = [...files];
    const index = files.findIndex(f => ['40_swipe.js', '56_rig.js', '70_game.js'].includes(f));
    files.splice(index, 0, '38_paddle_motion.js');
  }
  if (!process.env.TT_TEST_REF && files.some(f => ['60_scene.js', '70_game.js'].includes(f)) && !files.includes('62_arena.js')) {
    files = [...files]; files.splice(files.findIndex(f => ['60_scene.js', '70_game.js'].includes(f)), 0, '62_arena.js');
  }
  if (!process.env.TT_TEST_REF && files.includes('60_scene.js') && !files.includes('63_arena_set.js')) {
    files = [...files]; files.splice(files.indexOf('60_scene.js') + 1, 0, '63_arena_set.js');
  }
  if (!process.env.TT_TEST_REF && files.includes('70_game.js') && !files.includes('61_particles.js')) {
    files = [...files]; files.splice(files.indexOf('70_game.js'), 0, '61_particles.js');
  }
  if (!process.env.TT_TEST_REF && files.includes('70_game.js') && !files.includes('65_game_render.js')) {
    files = [...files]; files.splice(files.indexOf('70_game.js'), 0, '65_game_render.js');
  }
  if (!process.env.TT_TEST_REF && files.includes('70_game.js') && !files.includes('66_match_flow.js')) {
    files = [...files]; files.splice(files.indexOf('70_game.js'), 0, '66_match_flow.js');
  }
  if (!process.env.TT_TEST_REF && files.includes('70_game.js') && !files.includes('67_player_input.js')) {
    files = [...files]; files.splice(files.indexOf('70_game.js'), 0, '67_player_input.js');
  }
  if (!process.env.TT_TEST_REF && files.includes('70_game.js') && !files.includes('68_player_paddle.js')) {
    files = [...files]; files.splice(files.indexOf('70_game.js'), 0, '68_player_paddle.js');
  }
  if (!process.env.TT_TEST_REF && files.includes('70_game.js') && !files.includes('69_game_loop.js')) {
    files = [...files]; files.splice(files.indexOf('70_game.js'), 0, '69_game_loop.js');
  }
  if (!process.env.TT_TEST_REF && files.includes('70_game.js') && !files.includes('69_player_hit.js')) {
    files = [...files]; files.splice(files.indexOf('70_game.js'), 0, '69_player_hit.js');
  }
  if (!process.env.TT_TEST_REF && files.includes('65_train.js') && !files.includes('64_training_data.js')) {
    files = [...files]; files.splice(files.indexOf('65_train.js'), 0, '64_training_data.js');
  }
  if (!process.env.TT_TEST_REF && files.some(f => ['70_game.js', '80_ui.js'].includes(f)) && !files.includes('12_match_rules.js')) {
    files = [...files]; files.splice(Math.max(0, files.indexOf('10_math.js') + 1), 0, '12_match_rules.js');
  }
  if (!process.env.TT_TEST_REF && files.some(f => ['70_game.js', '80_ui.js'].includes(f)) && !files.includes('42_shot_diagnostics.js')) {
    files = [...files]; const index = files.findIndex(f => ['70_game.js', '80_ui.js'].includes(f));
    files.splice(index, 0, '42_shot_diagnostics.js');
  }
  if (!process.env.TT_TEST_REF && files.some(f => ['70_game.js', '80_ui.js'].includes(f)) && !files.includes('43_input_telemetry.js')) {
    files = [...files]; const index = files.findIndex(f => ['70_game.js', '80_ui.js'].includes(f));
    files.splice(index, 0, '43_input_telemetry.js');
  }
  if (!process.env.TT_TEST_REF && files.some(f => ['12_match_rules.js', '30_physics.js', '38_paddle_motion.js', '40_swipe.js', '70_game.js'].includes(f))) {
    files = ['05_stroke_config.js', '06_calibration.js', ...files.filter(f => !['05_stroke_config.js', '06_calibration.js'].includes(f))];
  }
  if (!process.env.TT_TEST_REF && files.some(f => ['06_calibration.js', '25_career.js', '27_network.js', '40_swipe.js',
    '42_shot_diagnostics.js', '55_ai.js', '57_camera.js', '58_coach.js', '64_training_data.js', '65_train.js',
    '65_game_render.js', '66_match_flow.js', '66_training_preview.js', '67_player_input.js', '68_player_paddle.js', '69_game_loop.js', '69_player_hit.js', '70_game.js', '76_emotion.js', '80_ui.js', '84_career_ui.js', '86_meta.js',
    '90_boot.js', '92_embed.js'].includes(f))) {
    files = ['03_i18n.js', ...files.filter(f => f !== '03_i18n.js')];
  }
  const saved = new Map();
  const context = vm.createContext({ console, setInterval, clearInterval, URLSearchParams,
    localStorage: { getItem: k => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v), removeItem: k => saved.delete(k) },
    ...extra });
  const source = files.map(f => process.env.TT_TEST_REF
    ? execFileSync('git', ['show', `${process.env.TT_TEST_REF}:tt/src/${f}`], { cwd: root, encoding: 'utf8' })
    : fs.readFileSync(path.join(root, 'tt/src', f), 'utf8')).join('\n');
  vm.runInContext(source + '\n;globalThis.api = {' + names.join(',') + '};', context);
  return { ...context.api, context, saved };
}
// Tests use the same complete application as play/index.html, freshly built
// in a temporary directory without overwriting the published artifact.
const repo = path.resolve(root, '../..');
let builtApp;
function appPage() {
  if (builtApp) return builtApp;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'topspin-app-'));
  process.once('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  const out = path.join(dir, 'index.html');
  execFileSync('python3', [path.join(repo, 'source/build.py'), out],
    { stdio: 'pipe', env: { ...process.env, TT_API_BASE: '' } });
  return (builtApp = out);
}
async function appFrame(page, { appPath = appPage(), match = {} } = {}) {
  await page.goto(pathToFileURL(appPath).href + '?s=match', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof GameHost !== 'undefined', { timeout: 45000 });
  await page.evaluate(() => GameHost.ensure());
  await page.waitForFunction(() => GameHost.ready, { timeout: 45000 });
  // Let the real screen finish its intro before it can restart a test fixture.
  await page.waitForSelector('.mx.live', { timeout: 45000 });
  await page.evaluate(options => {
    GameHost.send('match', { diff: 2, target: 11, free: false, sessionKind: 'practice', ...options });
    GameHost.show(true);
    // startMatch() alone does not leave the bridge's cinematic lobby camera.
    GameHost.send('live');
  }, match);
  await page.waitForFunction(() => GameHost.matchSnapshot && GameHost.calibrationReady, { timeout: 45000 });
  const frame = await (await page.$('#gamelayer iframe')).contentFrame();
  await frame.waitForFunction(() => window.__game && window.__game.state !== GS.MENU &&
    !window.__game.lobbyScene?.active && window.__game.R.drawCalls > 0, { timeout: 45000 });
  await frame.evaluate(() => { window.__game.updateCamera(4); window.__game.updateCamera(0); });
  return frame;
}
module.exports = { load, root, repo, appPage, appFrame };
