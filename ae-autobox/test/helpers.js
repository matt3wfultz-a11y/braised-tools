'use strict';
// Shared helpers for the AutoBox tests (test/ae-mock.js stands in for After
// Effects). Compare layers by name (sameLayer), never with assert.equal on the
// layer objects: a failing assertion would print the whole mock comp.

const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createHost, Prop, SCRIPT_PATH, features, TRACK_MATTE } = require('./ae-mock');

const FIXTURES = path.join(__dirname, 'fixtures');
const smooth = (f) => f * f * (3 - 2 * f);
function near(actual, expected, msg) {
  if (Array.isArray(expected)) {
    assert.equal(actual.length, expected.length, msg);
    expected.forEach((e, i) => near(actual[i], e, `${msg || ''}[${i}]`));
    return;
  }
  assert.ok(Math.abs(actual - expected) < 1e-4, `${msg || 'value'}: expected ${expected}, got ${actual}`);
}

function bounds(b, l, t, r, bot, msg) {
  near([b.l, b.t, b.r, b.b], [l, t, r, bot], msg);
}

function settings(host, overrides) {
  return Object.assign({}, host.api.DEFAULTS, overrides);
}

// Title (layer 1) above Subtitle (layer 2), both left-aligned point text with
// the anchor on the baseline, like fresh text layers in After Effects.
function scene(host, opts = {}) {
  const comp = host.newComp(Object.assign({ duration: 10 }, opts.comp));
  const sub = comp.layers.addText('Subtitle', { position: [220, 380], rect: { left: 0, top: -30, width: 300, height: 36 } });
  const title = comp.layers.addText('Title', { position: [200, 300], rect: { left: 0, top: -50, width: 400, height: 60 } });
  return { comp, title, sub };
}

function create(host, comp, layers, overrides) {
  comp.select(...layers);
  host.api.createBox(settings(host, overrides));
  assert.deepEqual(host.alerts, [], 'no alerts');
  assert.equal(host.undoDepth, 0, 'undo groups balanced');
  return comp._layers.find((l) => l.name.indexOf('AutoBox') === 0 && l.selected);
}

// Keyframes straight into the mock: [time, value, ease?] (ease shapes the
// segment that starts at that key).
function keys(prop, list) {
  const s = prop instanceof Prop ? prop.s : prop;
  s.keys = list.map(([t, v, ease]) => ({ t, v: Array.isArray(v) ? v.slice() : v, ease, hold: ease === 'hold' }));
  s.keys.forEach((k) => { if (k.ease === 'hold') delete k.ease; });
}

// Slide a layer's position: offsets [[time, dx, dy, ease?], ...] from where it is.
function slide(layer, list) {
  const pos = layer.tprop('ADBE Position');
  const v = pos.valueAtTime(0, true);
  keys(pos, list.map(([t, dx, dy, ease]) => [t, [v[0] + dx, v[1] + dy, v[2] || 0], ease]));
}

// The box's rect at time t, in its own layer space.
function rect(box, t) {
  return box.boxRect(t);
}

function items(box) {
  return box.contentsState.children.find((c) => c.name === 'AutoBox').children[0].children;
}

function item(box, name) {
  const c = items(box).find((x) => x.name === name);
  if (!c) throw new Error(`no ${name} in ${box.name}`);
  return (mn) => new Prop(c.children.find((x) => x.matchName === mn));
}

function enabled(box) {
  return items(box).map((c) => `${c.name}${c.enabled ? '' : ' (off)'}`);
}

// Every expression in the comp, as "Layer > Property".
function expressions(comp) {
  const out = [];
  const walk = (l, s) => {
    if (s.expression) out.push(`${l.name} > ${s.name}`);
    s.children.forEach((c) => walk(l, c));
  };
  comp._layers.forEach((l) => walk(l, l.root));
  return out;
}

function oldApi(file) {
  globalThis.AUTOBOX_TEST = {};
  vm.runInThisContext(fs.readFileSync(path.join(FIXTURES, file), 'utf8'));
  return globalThis.AUTOBOX_TEST.api;
}

function oldScene(file, opts) {
  const host = createHost();
  const old = oldApi(file);
  const comp = host.newComp();
  const ctrl = opts && opts.controller ? comp.layers.addNull({ name: 'Ctrl', position: [100, 100] }) : null;
  const sub = comp.layers.addText('Subtitle', { position: [220, 380], rect: { left: 0, top: -30, width: 300, height: 36 } });
  const title = comp.layers.addText('Title', { position: [200, 300], rect: { left: 0, top: -50, width: 400, height: 60 } });
  if (ctrl) sub.parent = ctrl;
  comp.select(title, sub);
  old.createBox(Object.assign({}, old.DEFAULTS, opts && opts.settings));
  const box = comp.layer('AutoBox 1');
  host.alerts.length = 0;
  return { host, comp, box, title, sub, ctrl };
}

// One title box, padding 20 (box 440 x 100 around the title), Box Anchor Center.
function titleBox(overrides) {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  sub.remove();
  const box = create(host, comp, [title], Object.assign({ padding: 20, anchor: 5 }, overrides));
  return { host, comp, title, box };
}

// How far a layer sticks out of the box at t (0: inside).
function cut(box, layer, t) {
  const b = box.boxCompBounds(t), l = layer.compBounds(t);
  return Math.max(0, b.l - l.l, l.r - b.r, b.t - l.t, l.b - b.b);
}

// A jump: an edge moving much further in one frame than in the frames
// around it, over [a, b]. Returns the biggest one (0: none).
function jumps(box, a, b) {
  const R = [];
  for (let f = Math.round(a * 30); f <= Math.round(b * 30); f++) R.push(rect(box, f / 30));
  const step = (i) => (R[i].w <= 0.01 || R[i - 1].w <= 0.01 ? 0
    : Math.max(Math.abs(R[i].l - R[i - 1].l), Math.abs(R[i].r - R[i - 1].r), Math.abs(R[i].t - R[i - 1].t), Math.abs(R[i].b - R[i - 1].b)));
  let worst = 0;
  for (let i = 2; i < R.length - 1; i++) {
    const d = step(i);
    if (d > 25 && d > 4 * Math.max(step(i - 1), step(i + 1))) worst = Math.max(worst, d);
  }
  return worst;
}

// Biggest frame-to-frame move of any edge while the box shows, over [a, b].
function maxStep(box, a, b) {
  let prev = null, worst = 0;
  for (let f = Math.round(a * 30); f <= Math.round(b * 30); f++) {
    const r = rect(box, f / 30), vis = r.w > 0.01 && r.h > 0.01;
    if (prev && vis) worst = Math.max(worst, Math.abs(r.l - prev.l), Math.abs(r.r - prev.r), Math.abs(r.t - prev.t), Math.abs(r.b - prev.b));
    prev = vis ? r : null;
  }
  return worst;
}

function textComp(host, list, duration = 10) {
  const comp = host.newComp({ duration });
  const out = {};
  list.slice().reverse().forEach(([name, x, y, w, h, o]) => {
    out[name] = comp.layers.addText(name, Object.assign({ position: [x, y], rect: { left: 0, top: -h + 10, width: w, height: h } }, o));
  });
  return { comp, L: out };
}

// The box layer `create` made, or the comp's layer named `name`.
function layerNamed(comp, name) {
  return comp._layers.find((l) => l.name === name);
}

// Layer a is layer b (by name, so a failure prints names, not the comp).
function sameLayer(a, b, msg) {
  assert.equal(a ? a.name : null, b ? b.name : null, msg);
}

// The names of the layers on a box's list (its Layer controls), in order.
function listNames(box) {
  return box.effectsState.children
    .filter((e) => e.matchName === 'ADBE Layer Control')
    .map((e) => (e.children[0].ref ? e.children[0].ref.name : null));
}

// A layer's In Box switch (its checkbox), as a Prop, or null.
function switchOf(layer) {
  const e = layer.effectsState.children.find((c) => c.name === 'In Box' && c.matchName === 'ADBE Checkbox Control');
  return e ? new Prop(e.children[0]) : null;
}

// Key a layer's In Box switch: [[time, 0 | 1], ...] (checkbox keys hold).
function keySwitch(layer, list) {
  const p = switchOf(layer);
  if (!p) throw new Error(`${layer.name} has no In Box switch`);
  keys(p, list);
}

// Auto Keys on the whole box, answering yes if it asks to replace keys.
function autoKeys(host, comp, box) {
  host.confirmAnswer = true;
  comp.select(box);
  const r = host.api.hostRun('autokeys', {});
  assert.ok(r === 'ok' || r.indexOf('ok:') === 0, r);
  return r;
}

module.exports = {
  assert, fs, path, vm, createHost, Prop, SCRIPT_PATH, features, TRACK_MATTE, FIXTURES, smooth,
  near, bounds, settings, scene, create, keys, slide, rect, items, item, enabled, expressions, oldApi, oldScene,
  titleBox, cut, jumps, maxStep, textComp, layerNamed, sameLayer, listNames, switchOf, keySwitch, autoKeys,
};
