/* iOS Safari pinch-zoom guard: the shell and the engine iframe must both
 * cancel gesture* events, and the UI must not double-tap zoom. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

function loadBlockPinchZoom() {
  const src = read('src', 'core', 'util.js');
  const start = src.indexOf('function blockPinchZoom(doc)');
  const end = src.indexOf('\n}\n', start) + 3;
  assert.ok(start > 0 && end > start, 'blockPinchZoom must be defined in util.js');
  const context = vm.createContext({});
  vm.runInContext(src.slice(start, end) + '\nglobalThis.blockPinchZoom = blockPinchZoom;', context);
  return context.blockPinchZoom;
}

function fakeDoc() {
  const listeners = new Map();
  return {
    listeners,
    addEventListener(type, fn, opts) { listeners.set(type, { fn, opts }); },
    dispatch(type) {
      const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      listeners.get(type)?.fn(event);
      return event;
    },
  };
}

test('pinch gestures are cancelled on the shell document and passive:false so iOS honours it', () => {
  const blockPinchZoom = loadBlockPinchZoom();
  const doc = fakeDoc();
  assert.equal(blockPinchZoom(doc), true);
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
    assert.ok(doc.listeners.has(type), `${type} listener missing`);
    assert.equal(doc.listeners.get(type).opts.passive, false, `${type} must not be passive`);
    assert.equal(doc.dispatch(type).defaultPrevented, true, `${type} must be cancelled`);
  }
});

test('the guard tolerates a missing document without throwing', () => {
  const blockPinchZoom = loadBlockPinchZoom();
  assert.equal(blockPinchZoom(null), false);
  assert.equal(blockPinchZoom({}), false);
});

test('the shell boot installs the guard; the engine iframe carries the same contract', () => {
  assert.match(read('src', 'main.js'), /blockPinchZoom\(document\)/);
  const engine = read('game', 'tt', 'src', '90_boot.js');
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) assert.ok(engine.includes(`'${type}'`), `engine ${type}`);
  assert.match(engine, /\{ passive: false \}/);
});

test('UI areas disable double-tap zoom via touch-action; the game canvas keeps touch-action:none', () => {
  const base = read('src', 'css', 'base.css');
  const rule = base.slice(base.indexOf('html,body{'), base.indexOf('}', base.indexOf('html,body{')));
  assert.match(rule, /touch-action:pan-x pan-y/);
  assert.doesNotMatch(rule, /manipulation/, 'manipulation allows pinch-zoom and must not come back');
  assert.match(read('game', 'tt', 'src', '05_style.css'), /#gl\{[^}]*touch-action:none/);
});
