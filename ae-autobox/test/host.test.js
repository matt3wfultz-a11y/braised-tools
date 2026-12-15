'use strict';
// AutoBox 3.1: the panel's actions and everything around them (the box's
// motion is in engine.test.js). Layers are compared by name (sameLayer), never
// with assert.equal on the mock objects: a failure would print the whole comp.

const test = require('node:test');
const acorn = require('acorn');
const {
  assert, fs, createHost, Prop, SCRIPT_PATH, features, TRACK_MATTE, smooth,
  near, bounds, settings, scene, create, keys, slide, rect, items, item, enabled, expressions, oldApi, oldScene,
  layerNamed, sameLayer, listNames, switchOf, keySwitch, autoKeys,
} = require('./helpers');

// The Effect Controls of a 3.1 box, in order (before its list).
const CONTROL_NAMES = ['Padding', 'Extra Top', 'Extra Right', 'Extra Bottom', 'Extra Left', 'Min Width', 'Min Height',
  'Box Anchor', 'Follow Every Frame', 'Grow From', 'When Empty', 'Morph Time', 'Morph Ease', 'Freeze'];
const ES3 = { ecmaVersion: 3, allowReserved: false };

const effectNames = (layer) => layer.effectsState.children.map((e) => e.name);
const effectOf = (layer, name) => layer.effectsState.children.find((e) => e.name === name);
// A switch's keys as [time, 0 | 1].
const switchKeys = (layer) => switchOf(layer).s.keys.map((k) => [Math.round(k.t * 1000) / 1000, Math.round(k.v)]);
const selectedNames = (comp) => comp.selectedLayers.map((l) => l.name).sort();
const lastAlert = (host) => host.alerts[host.alerts.length - 1] || '';
const state = (host, input) => JSON.parse(host.api.hostRun('state', input || {}));
const boxExpression = (box) => box.rectShapes()[0].children[0].expression;

// ---------------------------------------------------------------------------
// The script
// ---------------------------------------------------------------------------
test('the script and every expression it writes are plain ES3 (Legacy ExtendScript engine)', () => {
  const host = createHost();
  // allowReserved: false: ES3 also reserves words like short, int and class.
  acorn.parse(fs.readFileSync(SCRIPT_PATH, 'utf8'), ES3);
  // A home names its layer; quotes, backslashes and accents stay plain ES3.
  const home = [[0, 0, 10, 10, 1, 'Say "hi" \\ café, [1] 💬'], [5, 5, 20, 20, 2, 'Plain']];
  for (const kind of ['size', 'position']) {
    acorn.parse(host.api.buildExpression(kind, home), ES3);
    acorn.parse(host.api.buildExpression(kind, null), ES3);
  }
  acorn.parse(host.api.buildAutoKeysProbe(3, home), ES3);
  acorn.parse(host.api.buildAutoKeysProbe(3, null), ES3);
  acorn.parse(host.api.gradientPointExpression(), ES3);
  // And the home reads back as it was written.
  const back = host.api.homeOf(host.api.buildExpression('size', home));
  assert.equal(back.length, 2);
  assert.equal(back[0][5], 'Say "hi" \\ café, [1] 💬');
  near(back[1].slice(0, 5), [5, 5, 20, 20, 2]);
});

test('the engine only reads controls that every box gets', () => {
  const host = createHost();
  assert.deepEqual(host.api.CONTROLS.map((c) => c.name), CONTROL_NAMES);
  for (const expr of [host.api.buildExpression('size'), host.api.buildAutoKeysProbe(3)]) {
    const used = [...expr.matchAll(/ab_ctl(?:At)?\("([^"]+)"/g), ...expr.matchAll(/AB_BOX\.effect\("([^"]+)"/g)].map((m) => m[1]);
    assert.ok(used.length >= 13);
    used.forEach((n) => assert.ok(CONTROL_NAMES.includes(n), `missing control ${n}`));
    assert.doesNotMatch(expr, /Smart Animate|Ignore Hidden/, '3.0 controls are gone');
  }
});

// ---------------------------------------------------------------------------
// Create Box
// ---------------------------------------------------------------------------
test('Create Box puts a box behind the layers and lists them, without parenting them or giving them expressions', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub]);

  assert.equal(box.name, 'AutoBox 1');
  assert.deepEqual(comp._layers.map((l) => l.name), ['Title', 'Subtitle', 'AutoBox 1'], 'one box layer, below its layers');
  sameLayer(title.parent, null, 'the title is not parented');
  sameLayer(sub.parent, null, 'the subtitle is not parented');
  sameLayer(box.parent, null);
  assert.deepEqual(listNames(box), ['Title', 'Subtitle'], 'its list, in its Effect Controls');
  bounds(title.compBounds(), 200, 250, 600, 310, 'title unchanged');
  bounds(sub.compBounds(), 220, 350, 520, 386, 'subtitle unchanged');
  bounds(box.boxCompBounds(), 168, 218, 632, 418, 'box = union + 32px padding');
  near(box.tprop('ADBE Position').value.slice(0, 2), [168, 218], 'box layer sits on its top-left anchor');
  assert.deepEqual(expressions(comp).sort(), [
    'AutoBox 1 > End Point', 'AutoBox 1 > End Point', 'AutoBox 1 > Position', 'AutoBox 1 > Size',
    'AutoBox 1 > Start Point', 'AutoBox 1 > Start Point',
  ], 'only the rect and the gradient points carry expressions');
  assert.ok(box.selected, 'the new box is selected');
  assert.ok(host.undoGroups.includes('AutoBox: Create Box'));
});

test('Create Box gives each layer an In Box switch: a checkbox, on, with no keys when it is in all along', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  create(host, comp, [title, sub]);
  for (const l of [title, sub]) {
    assert.deepEqual(effectNames(l), ['In Box'], `${l.name}: one effect`);
    assert.equal(effectOf(l, 'In Box').matchName, 'ADBE Checkbox Control');
    near(switchOf(l).value, 1, `${l.name} is on`);
    assert.equal(switchOf(l).numKeys, 0, `${l.name} has no keys`);
  }
});

test('Effect Controls: the settings in order (Follow Every Frame, no Smart Animate or Ignore Hidden), then Layer 1, Layer 2...', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub]);
  assert.deepEqual(effectNames(box), [...CONTROL_NAMES, 'Layer 1', 'Layer 2']);
  const fx = box.effectsState.children;
  assert.deepEqual(fx.slice(-2).map((e) => e.matchName), ['ADBE Layer Control', 'ADBE Layer Control']);
  assert.equal(effectOf(box, 'Follow Every Frame').matchName, 'ADBE Checkbox Control');
  assert.deepEqual(effectOf(box, 'Morph Ease').children[0].items, ['Linear', 'Ease In', 'Ease Out', 'Ease In Out']);
  assert.deepEqual(effectOf(box, 'Grow From').children[0].items, ['Motion', 'Box Anchor', 'Snap']);
  assert.deepEqual(effectOf(box, 'When Empty').children[0].items, ['Hold', 'Collapse']);
  near(box.effectValue('Follow Every Frame'), 0, 'off by default');
  near(box.effectValue('Morph Time'), 0.4);
  near(box.effectValue('Freeze'), 0);
  // The panel's Follow every frame.
  const box2 = create(host, comp, [title], { followAll: 1 });
  near(box2.effectValue('Follow Every Frame'), 1);
});

test('layers that all share one parent: the box rides it too, and their parenting stays', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const ctrl = comp.layers.addNull({ name: 'Ctrl', position: [100, 100] });
  title.parent = ctrl;
  sub.parent = ctrl;
  const box = create(host, comp, [title, sub]);
  sameLayer(box.parent, ctrl, 'the box rides the controller');
  sameLayer(title.parent, ctrl);
  sameLayer(sub.parent, ctrl);
  bounds(box.boxCompBounds(), 168, 218, 632, 418);
  // The controller moves: they all move together.
  ctrl.tprop('ADBE Position').s.value = [300, 100, 0];
  bounds(box.boxCompBounds(), 368, 218, 832, 418);
  // Different parents: the box isn't parented.
  sub.parent = null;
  const other = create(host, comp, [title, sub]);
  sameLayer(other.parent, null);
});

test('a layer can be in two boxes, with one switch', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  create(host, comp, [title, sub]);
  const b = create(host, comp, [title]);
  assert.deepEqual(listNames(b), ['Title']);
  assert.deepEqual(effectNames(title), ['In Box']);
  bounds(b.boxCompBounds(), 168, 218, 632, 342);
});

test('Create Box and Add to Box run Auto Keys only for layers whose switch has no keys yet', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  slide(title, [[1, 0, 200, smooth], [1.5, 0, 0]]);
  slide(sub, [[1, 0, 200, smooth], [1.5, 0, 0]]);
  const box = create(host, comp, [title]);
  keySwitch(title, [[0, 1], [5, 0]]);
  // A second box around the title (keyed by hand) and the subtitle (not yet).
  comp.select(title, sub);
  const r = host.api.hostRun('create', settings(host));
  assert.equal(r, 'ok:In Box keyed from the animation of Subtitle.');
  assert.deepEqual(switchKeys(title), [[0, 1], [5, 0]], 'the hand-made keys stay');
  assert.ok(switchOf(sub).numKeys > 0, 'the subtitle got keys');
  // Add to Box: the subtitle has keys now, a new note has none.
  keySwitch(sub, [[0, 0], [4, 1]]);
  const note = comp.layers.addText('Note', { position: [200, 450], rect: { left: 0, top: -30, width: 200, height: 36 } });
  slide(note, [[2, 0, 200, smooth], [2.5, 0, 0]]);
  comp.select(box, sub, note);
  assert.equal(host.api.hostRun('add', settings(host)), 'ok:In Box keyed from the animation of Note.');
  assert.deepEqual(switchKeys(sub), [[0, 0], [4, 1]], 'the subtitle\'s keys stay');
  assert.ok(switchOf(note).numKeys > 0, 'the note got keys');
  assert.deepEqual(listNames(box).sort(), ['Note', 'Subtitle', 'Title']);
});

test('the box has no motion blur of its own', () => {
  const host = createHost();
  const { comp, title } = scene(host);
  const box = create(host, comp, [title]);
  assert.equal(box.motionBlur, false);
});

// ---------------------------------------------------------------------------
// The look
// ---------------------------------------------------------------------------
test('the look is plain native shape items: strokes above fills, the unused ones switched off', () => {
  const host = createHost();
  const { comp, title } = scene(host);
  const box = create(host, comp, [title], { fillColor: [1, 0.5, 0], radius: 24 });
  assert.deepEqual(enabled(box), ['Box Rect', 'Stroke (off)', 'Gradient Stroke (off)', 'Fill', 'Gradient Fill (off)']);
  assert.deepEqual(items(box).map((c) => c.matchName), ['ADBE Vector Shape - Rect', 'ADBE Vector Graphic - Stroke',
    'ADBE Vector Graphic - G-Stroke', 'ADBE Vector Graphic - Fill', 'ADBE Vector Graphic - G-Fill']);
  near(item(box, 'Fill')('ADBE Vector Fill Color').value, [1, 0.5, 0, 1]);
  near(item(box, 'Fill')('ADBE Vector Fill Opacity').value, 100);
  const roundness = item(box, 'Box Rect')('ADBE Vector Rect Roundness');
  near(roundness.value, 24, 'corner radius is the native Roundness');
  assert.equal(roundness.s.expression, '');
  assert.equal(item(box, 'Fill')('ADBE Vector Fill Color').s.expression, '');
  // A gradient that's off still spans the box, so its eyeball is all it takes.
  near(item(box, 'Gradient Fill')('ADBE Vector Grad Start Pt').s.value, [-50, 0]);
  near(item(box, 'Gradient Fill')('ADBE Vector Grad End Pt').s.value, [50, 0]);
});

test('a stroke and gradients from the panel; gradients stretch with the box', () => {
  const host = createHost();
  const { comp, title } = scene(host);
  const box = create(host, comp, [title], { fillType: 2, fillAngle: 0, strokeWidth: 6, strokeType: 3, strokeOpacity: 50 });
  assert.deepEqual(enabled(box), ['Box Rect', 'Stroke (off)', 'Gradient Stroke', 'Fill (off)', 'Gradient Fill']);
  const gf = item(box, 'Gradient Fill'), gs = item(box, 'Gradient Stroke');
  near(gf('ADBE Vector Grad Type').value, 1, 'linear');
  near(gs('ADBE Vector Grad Type').value, 2, 'radial');
  near(gs('ADBE Vector Stroke Width').value, 6);
  near(gs('ADBE Vector Stroke Opacity').value, 50);
  // Start/End Point are % of the box: 0 degrees runs bottom to top.
  near(gf('ADBE Vector Grad Start Pt').s.value, [0, 50]);
  near(gf('ADBE Vector Grad End Pt').s.value, [0, -50]);
  const r = rect(box, 0);
  near(gf('ADBE Vector Grad Start Pt').value, [(r.l + r.r) / 2, r.b]);
  near(gf('ADBE Vector Grad End Pt').value, [(r.l + r.r) / 2, r.t]);
  near(gs('ADBE Vector Grad Start Pt').value, [(r.l + r.r) / 2, (r.t + r.b) / 2], 'radial from the center');
  near(gs('ADBE Vector Grad End Pt').value, [r.r, r.b], 'to the corner');
  box.setEffect('Padding', 50);
  const r2 = rect(box, 0);
  near(gf('ADBE Vector Grad End Pt').value, [(r2.l + r2.r) / 2, r2.t], 'stretches with the box');
  // 45 degrees: corner to corner.
  near(host.api.gradientPoints(2, 45)[0], [-50, 50]);
  near(host.api.gradientPoints(2, 45)[1], [50, -50]);
});

test('gradient colors are never touched (scripts cannot read or set them)', () => {
  const host = createHost();
  const { comp, title } = scene(host);
  const box = create(host, comp, [title], { fillType: 3, strokeType: 2, strokeWidth: 2 });
  comp.select(box);
  host.api.applySettings(settings(host, { fillType: 2 }));
  host.confirmAnswer = true;
  host.api.releaseBoxes();
  // The mock throws on any access to the Colors property; reaching here means none happened.
  assert.deepEqual(host.alerts, []);
});

test('shape items are only ever appended: the mock fails like After Effects after a moveTo', () => {
  const host = createHost();
  const { comp, title } = scene(host);
  const box = create(host, comp, [title]);
  const vec = box.contentsState.children[0].children[0];
  new Prop(vec.children[1]).moveTo(5);
  assert.throws(() => new Prop(box.effectsState).addProperty('ADBE Tint'),
    /internal verification failure, sorry! \{stream at index matchName="ADBE Vector Graphic - G-Stroke" \(mismatch with resultP, expected "ADBE Vector Graphic - Fill"\)\}/);
  // Apply to Box on a box with every item in place never moves one.
  const host2 = createHost();
  const s2 = scene(host2);
  const box2 = create(host2, s2.comp, [s2.title], { strokeWidth: 3 });
  new Prop(items(box2).find((c) => c.name === 'Gradient Stroke')).remove();
  s2.comp.select(box2);
  host2.api.applySettings(settings(host2, { strokeType: 2, strokeWidth: 3 }));
  assert.deepEqual(host2.alerts, []);
  assert.deepEqual(items(box2).map((c) => c.name), ['Box Rect', 'Stroke', 'Fill', 'Gradient Fill', 'Gradient Stroke'],
    'a missing item comes back at the end');
});

test('padding, extra padding and min size are live; min size grows away from Box Anchor', () => {
  const host = createHost();
  const { comp, title } = scene(host);
  const box = create(host, comp, [title], { padding: 10 });
  bounds(box.boxCompBounds(), 190, 240, 610, 320);
  box.setEffect('Extra Left', 30);
  box.setEffect('Extra Bottom', 5);
  bounds(box.boxCompBounds(), 160, 240, 610, 325);
  box.setEffect('Min Width', 600);
  bounds(box.boxCompBounds(), 160, 240, 760, 325, 'Top Left anchor: grows right');
  box.setEffect('Box Anchor', 6);
  bounds(box.boxCompBounds(), 10, 240, 610, 325, 'Right anchor: grows left');
  box.setEffect('Box Anchor', 5);
  box.setEffect('Min Height', 285);
  bounds(box.boxCompBounds(), 85, 140, 685, 425, 'Center: grows both ways');
});

test('a keyframed stroke width keeps the stroke on when Apply sets the panel width to 0', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub], { strokeWidth: 4 });
  keys(item(box, 'Stroke')('ADBE Vector Stroke Width'), [[1, 0], [2, 8]]);
  comp.select(box);
  host.api.applySettings(settings(host, { strokeWidth: 0 }));
  assert.ok(enabled(box).includes('Stroke'), 'still on');
  near(item(box, 'Stroke')('ADBE Vector Stroke Width').valueAtTime(3, false), 8, 'its keys stay');
});

test('a rectangle of your own in the box\'s group is left alone, and Release bakes the box\'s own', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub]);
  const contents = box.contentsState.children.find((c) => c.name === 'AutoBox').children[0];
  const tab = new Prop(contents).addProperty('ADBE Vector Shape - Rect');
  tab.name = 'Tab';
  tab.property('ADBE Vector Rect Size').setValue([80, 20]);
  // First in the group, so the box's own is found by its name.
  const s = contents.children.pop();
  contents.children.unshift(s);
  comp.select(box);
  host.api.applySettings(settings(host, { padding: 10 }));
  assert.deepEqual(host.alerts, []);
  near(tab.property('ADBE Vector Rect Size').value, [80, 20], 'untouched');
  assert.equal(tab.property('ADBE Vector Rect Size').expression, '');
  const size = new Prop(contents.children.find((c) => c.name === 'Box Rect').children[0]);
  near(size.value, [420, 156], 'the box\'s own rect took the new padding');
  host.confirmAnswer = true;
  comp.select(box);
  host.api.releaseBoxes();
  assert.deepEqual(expressions(comp), []);
  near(size.value, [420, 156], 'baked');
  near(tab.property('ADBE Vector Rect Size').value, [80, 20]);
});

// ---------------------------------------------------------------------------
// Apply to Box
// ---------------------------------------------------------------------------
test('Apply to Box pushes the panel onto the box but leaves animated properties alone', () => {
  const host = createHost();
  const { comp, title } = scene(host);
  const box = create(host, comp, [title]);
  const color = item(box, 'Fill')('ADBE Vector Fill Color');
  color.setValueAtTime(0, [1, 0, 0, 1]);
  color.setValueAtTime(1, [0, 0, 1, 1]);
  const pad = effectOf(box, 'Padding').children[0];
  new Prop(pad).setValueAtTime(0, 10);
  comp.select(box);
  host.api.applySettings(settings(host, {
    padding: 50, radius: 40, fillColor: [0, 1, 0], fillOpacity: 60, minWidth: 900, morphTime: 1.5, followAll: 1,
  }));
  assert.deepEqual(host.alerts, []);
  assert.deepEqual(host.confirms, [], 'a 3.1 box needs no converting');
  near(color.valueAtTime(1, false), [0, 0, 1, 1], 'keyframed color kept');
  assert.equal(pad.keys.length, 1, 'keyframed control kept');
  near(item(box, 'Fill')('ADBE Vector Fill Opacity').value, 60);
  near(item(box, 'Box Rect')('ADBE Vector Rect Roundness').value, 40);
  near(box.effectValue('Min Width'), 900);
  near(box.effectValue('Morph Time'), 1.5);
  near(box.effectValue('Follow Every Frame'), 1);
  assert.deepEqual(listNames(box), ['Title'], 'the list stays');
  // Freeze isn't a panel setting: Apply never touches it.
  box.setEffect('Freeze', 1);
  host.api.applySettings(settings(host));
  near(box.effectValue('Freeze'), 1);
  assert.ok(host.undoGroups.includes('AutoBox: Apply Settings'));
});

test('Apply to Box gives a listed layer its switch back if it lost it, and works with one of its layers selected', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub]);
  new Prop(effectOf(sub, 'In Box')).remove();
  assert.equal(switchOf(sub), null);
  comp.select(title);
  host.api.applySettings(settings(host, { padding: 10 }));
  assert.deepEqual(host.alerts, []);
  near(box.effectValue('Padding'), 10, 'the box of the selected layer');
  assert.ok(switchOf(sub), 'the switch is back');
  near(switchOf(sub).value, 1, 'on');
  assert.deepEqual(effectNames(sub), ['In Box']);
});

// ---------------------------------------------------------------------------
// Add to Box and Remove
// ---------------------------------------------------------------------------
test('Add to Box puts layers on the list with a switch, without parenting them; the box stays behind them', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title]);
  bounds(box.boxCompBounds(), 168, 218, 632, 342);
  assert.deepEqual(comp._layers.map((l) => l.name), ['Title', 'AutoBox 1', 'Subtitle']);
  comp.select(box, sub);
  assert.equal(host.api.hostRun('add', settings(host)), 'ok');
  assert.deepEqual(host.alerts, []);
  assert.deepEqual(listNames(box), ['Title', 'Subtitle']);
  assert.deepEqual(effectNames(box).slice(-2), ['Layer 1', 'Layer 2']);
  sameLayer(sub.parent, null, 'not parented');
  near(switchOf(sub).value, 1);
  bounds(sub.compBounds(), 220, 350, 520, 386, 'the layer does not move');
  bounds(box.boxCompBounds(), 168, 218, 632, 418, 'the box wraps it');
  assert.deepEqual(comp._layers.map((l) => l.name), ['Title', 'Subtitle', 'AutoBox 1'], 'the box moved below it');
  assert.deepEqual(expressions(comp).filter((n) => !n.startsWith('AutoBox')), []);
  assert.ok(host.undoGroups.includes('AutoBox: Add to Box'));
});

test('Remove takes layers off the list and keeps their parenting and position; the switch goes once in no box', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const ctrl = comp.layers.addNull({ name: 'Ctrl', position: [100, 100] });
  sub.parent = ctrl;
  const box = create(host, comp, [title, sub]);
  sameLayer(box.parent, null);
  comp.select(sub);
  assert.equal(host.api.hostRun('remove', {}), 'ok');
  assert.deepEqual(host.alerts, []);
  assert.deepEqual(listNames(box), ['Title']);
  sameLayer(sub.parent, ctrl, 'still on its controller');
  bounds(sub.compBounds(), 220, 350, 520, 386, 'where it was');
  bounds(box.boxCompBounds(), 168, 218, 632, 342, 'the box fits the title only');
  assert.equal(switchOf(sub), null, 'no switch: it is in no box');
  assert.deepEqual(effectNames(sub), []);
  assert.ok(switchOf(title), 'the title keeps its switch');
  assert.ok(host.undoGroups.includes('AutoBox: Remove from Box'));
});

test('Remove with a box selected takes the layers off that box only; otherwise off every box that lists them', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const a = create(host, comp, [title, sub]);
  const b = create(host, comp, [title]);
  comp.select(a, title);
  host.api.removeFromBox();
  assert.deepEqual(host.alerts, []);
  assert.deepEqual(listNames(a), ['Subtitle'], 'off the selected box');
  assert.deepEqual(listNames(b), ['Title'], 'still on the other box');
  assert.ok(switchOf(title), 'keeps its switch: another box lists it');
  // No box selected: off every box.
  comp.select(a, title);
  host.api.addToBox();
  assert.deepEqual(listNames(a), ['Subtitle', 'Title']);
  comp.select(title);
  host.api.removeFromBox();
  assert.deepEqual(listNames(a), ['Subtitle']);
  assert.deepEqual(listNames(b), []);
  assert.equal(switchOf(title), null);
});

test('Remove takes its box off as the layer\'s track matte', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub]);
  comp.select(box);
  host.api.matteBoxes();
  sameLayer(sub.trackMatteLayer, box);
  comp.select(sub);
  host.api.removeFromBox();
  sameLayer(sub.trackMatteLayer, null, 'no longer matted to the box it left');
  sameLayer(title.trackMatteLayer, box, 'the others keep it');
});

test('a box can\'t be added to a box it holds', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const inner = create(host, comp, [title]);
  const outer = create(host, comp, [inner, sub]);
  assert.deepEqual(listNames(outer), ['AutoBox 1', 'Subtitle']);
  // The inner box below the outer one, so it is the one Add to Box adds to.
  inner.moveAfter(outer);
  comp.select(inner, outer);
  host.api.addToBox();
  assert.match(lastAlert(host), /Skipped:\s+AutoBox 2 — it holds AutoBox 1/);
  assert.deepEqual(listNames(inner), ['Title'], 'unchanged');
  assert.equal(item(inner, 'Box Rect')('ADBE Vector Rect Size').s.expressionError, '');
});

test('Add to Box and Matte only ever make the box longer; time-reversed layers count', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  title.outPoint = 8;
  sub.outPoint = 8;
  const box = create(host, comp, [title]);
  box.outPoint = 15;
  comp.select(box, sub);
  host.api.addToBox();
  assert.equal(box.outPoint, 15, 'Add kept it');
  comp.select(box);
  host.api.matteBoxes();
  assert.equal(box.outPoint, 15, 'Matte kept it');
  const host2 = createHost();
  const s2 = scene(host2);
  s2.title.outPoint = 3;
  s2.sub.inPoint = 8;
  s2.sub.outPoint = 1;
  const box2 = create(host2, s2.comp, [s2.title, s2.sub]);
  assert.deepEqual([box2.inPoint, box2.outPoint], [0, 8]);
});

// ---------------------------------------------------------------------------
// Matte
// ---------------------------------------------------------------------------
test('Matte makes the box the track matte of its listed layers and keeps it visible; again takes the mattes off', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub]);
  // Parented to a listed layer, but not on the list itself.
  const icon = comp.layers.addShapeMember('Icon', { position: [180, 280], rect: { left: 0, top: 0, width: 10, height: 10 } });
  icon.parent = title;
  comp.select(title);
  assert.equal(host.api.hostRun('matte', {}), 'ok');
  assert.deepEqual(host.alerts, [], 'an opaque fill, no effects: nothing to note (its Layer controls are not effects)');
  for (const l of [title, sub]) {
    sameLayer(l.trackMatteLayer, box, `${l.name} uses the box`);
    assert.equal(l.trackMatteType, TRACK_MATTE.ALPHA);
  }
  sameLayer(icon.trackMatteLayer, null, 'not on the list: no matte');
  assert.equal(box.enabled, true, 'the box still shows as the background');
  assert.ok(host.undoGroups.includes('AutoBox: Matte'));
  comp.select(box);
  host.api.matteBoxes();
  for (const l of [title, sub]) sameLayer(l.trackMatteLayer, null);
  assert.equal(box.enabled, true);
});

test('Matte on several boxes: one click turns them all on (or all off)', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const a = create(host, comp, [title]);
  const b = create(host, comp, [sub]);
  comp.select(a);
  host.api.matteBoxes();
  host.alerts.length = 0;
  comp.select(a, b);
  host.api.matteBoxes();
  sameLayer(title.trackMatteLayer, a);
  sameLayer(sub.trackMatteLayer, b);
  comp.select(a, b);
  host.api.matteBoxes();
  sameLayer(title.trackMatteLayer, null);
  sameLayer(sub.trackMatteLayer, null);
});

test('Matte skips layers it can\'t matte, asks before replacing another matte and covers its layers\' time', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub]);
  // A null put on the list by hand (its Layer control's pick whip).
  const ctrl = comp.layers.addNull({ name: 'Ctrl' });
  const fx = new Prop(box.effectsState);
  fx.addProperty('ADBE Layer Control').name = 'Layer 3';
  fx.property('Layer 3').property(1).setValue(ctrl.index);
  assert.deepEqual(listNames(box), ['Title', 'Subtitle', 'Ctrl']);
  const other = comp.layers.addSolid('Other');
  sub.setTrackMatte(other, TRACK_MATTE.LUMA);
  sub.outPoint = 15;
  comp.select(box);
  host.confirmAnswer = false;
  host.api.matteBoxes();
  assert.match(host.confirms.pop(), /already use another layer[\s\S]*Subtitle \(uses Other\)/);
  sameLayer(title.trackMatteLayer, null, 'declined: nothing changed');
  sameLayer(sub.trackMatteLayer, other);
  host.confirmAnswer = true;
  host.api.matteBoxes();
  sameLayer(sub.trackMatteLayer, box);
  sameLayer(title.trackMatteLayer, box);
  sameLayer(ctrl.trackMatteLayer, null, 'the null gets no matte');
  assert.equal(box.outPoint, 15, 'the box lasts as long as its layers');
});

test('Matte notes what shapes the matte: opacity, a see-through or missing fill, a gradient, effects (not its list)', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub], { fillOpacity: 70 });
  new Prop(box.effectsState).addProperty('ADBE Tint');
  comp.select(box);
  host.api.matteBoxes();
  let note = host.alerts.pop();
  assert.match(note, /its Fill Opacity/);
  assert.match(note, /the Tint effect/);
  assert.doesNotMatch(note, /Layer 1|Layer 2/, 'its list is not an effect');
  // Stroke only.
  comp.select(box);
  host.api.matteBoxes();
  item(box, 'Fill')('ADBE Vector Fill Opacity').s.value = 100;
  new Prop(items(box).find((c) => c.name === 'Fill')).enabled = false;
  host.api.matteBoxes();
  assert.match(host.alerts.pop(), /no fill, so its layers only show under its stroke/);
  // A gradient fill.
  const host2 = createHost();
  const s2 = scene(host2);
  const box2 = create(host2, s2.comp, [s2.title], { fillType: 2, fillOpacity: 40 });
  s2.comp.select(box2);
  host2.api.matteBoxes();
  note = host2.alerts.pop();
  assert.match(note, /Gradient Fill Opacity/);
  assert.match(note, /color stops/);
});

test('Matte explains when After Effects is older than 2023', () => {
  const host = createHost();
  const { comp, title } = scene(host);
  const box = create(host, comp, [title]);
  features.setTrackMatte = false;
  try {
    comp.select(box);
    host.api.matteBoxes();
    assert.match(host.alerts.pop(), /After Effects 2023/);
    sameLayer(title.trackMatteLayer, null);
  } finally {
    features.setTrackMatte = true;
  }
});

test('Matte off also clears a layer that left the list but still uses the box', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub]);
  comp.select(box);
  host.api.matteBoxes();
  // Off the list by hand: its Layer control set to None.
  new Prop(effectOf(box, 'Layer 2')).property(1).setValue(0);
  assert.deepEqual(listNames(box), ['Title', null]);
  sameLayer(sub.trackMatteLayer, box);
  comp.select(box);
  host.api.matteBoxes();
  sameLayer(title.trackMatteLayer, null);
  sameLayer(sub.trackMatteLayer, null);
});

// ---------------------------------------------------------------------------
// Release
// ---------------------------------------------------------------------------
test('Release bakes the box\'s size and gradients, removes its controls, its list and the switches, and keeps the look', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub], { fillType: 2, anchor: 5 });
  keySwitch(sub, [[0, 0], [2, 1]]);
  const times = [0, 1.8, 2, 3];
  const live = times.map((t) => rect(box, t));
  assert.ok(live[0].h < live[3].h, 'the box grows when the subtitle comes in');
  const grad = times.map((t) => item(box, 'Gradient Fill')('ADBE Vector Grad End Pt').valueAtTime(t, false));
  comp.select(box);
  host.confirmAnswer = true;
  assert.equal(host.api.hostRun('release', {}), 'ok');
  assert.match(host.confirms.pop(), /Release 1 box/);
  assert.deepEqual(effectNames(box), [], 'controls and list gone');
  assert.deepEqual(effectNames(title), [], 'switch removed');
  assert.deepEqual(effectNames(sub), [], 'switch removed');
  assert.deepEqual(expressions(comp), []);
  times.forEach((t, i) => {
    const r = rect(box, t);
    near([r.l, r.t, r.r, r.b], [live[i].l, live[i].t, live[i].r, live[i].b], `baked at ${t}`);
  });
  times.forEach((t, i) => near(item(box, 'Gradient Fill')('ADBE Vector Grad End Pt').valueAtTime(t, false), grad[i]));
  assert.deepEqual(enabled(box), ['Box Rect', 'Stroke (off)', 'Gradient Stroke (off)', 'Fill (off)', 'Gradient Fill']);
  assert.deepEqual(host.alerts, []);
});

test('Release keeps the switch of a layer another box lists; a locked layer keeps it and Release says so', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const a = create(host, comp, [title, sub]);
  const note = comp.layers.addText('Note', { position: [200, 450], rect: { left: 0, top: -30, width: 200, height: 36 } });
  comp.select(a, note);
  host.api.addToBox();
  create(host, comp, [title]);
  note.locked = true;
  comp.select(a);
  host.confirmAnswer = true;
  host.api.releaseBoxes();
  assert.ok(switchOf(title), 'the title is still in AutoBox 2');
  assert.equal(switchOf(sub), null, 'the subtitle is in no box');
  assert.ok(switchOf(note), 'locked: kept');
  assert.match(lastAlert(host), /Skipped \(locked\): Note — they keep their In Box switch/);
  assert.equal(note.locked, true);
  assert.equal(host.undoDepth, 0);
});

test('Release stops on a broken expression instead of changing the box', () => {
  const host = createHost();
  const { comp, title } = scene(host);
  const box = create(host, comp, [title]);
  const size = item(box, 'Box Rect')('ADBE Vector Rect Size');
  size.s.expression = 'thisComp.layer("Nope").position;';
  comp.select(box);
  host.confirmAnswer = true;
  host.api.releaseBoxes();
  assert.match(host.alerts.pop(), /expression has an error, so Release would change its shape/);
  assert.deepEqual(effectNames(box), [...CONTROL_NAMES, 'Layer 1'], 'nothing released');
  assert.ok(switchOf(title));
});

test('Release asks first: declining changes nothing', () => {
  const host = createHost();
  const { comp, title } = scene(host);
  const box = create(host, comp, [title]);
  comp.select(box);
  host.confirmAnswer = false;
  host.api.releaseBoxes();
  assert.equal(host.confirms.length, 1);
  assert.deepEqual(effectNames(box), [...CONTROL_NAMES, 'Layer 1']);
  assert.equal(expressions(comp).length, 6);
});

test('Release of a box in a box: the outer box still wraps it', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const icon = comp.layers.addShapeMember('Icon', { position: [150, 280], rect: { left: 0, top: -30, width: 30, height: 30 } });
  const inner = create(host, comp, [icon, title], { padding: 30, strokeWidth: 4 });
  const outer = create(host, comp, [inner, sub], { padding: 20 });
  const before = outer.boxCompBounds(1);
  comp.select(inner);
  host.confirmAnswer = true;
  host.api.releaseBoxes();
  assert.deepEqual(listNames(outer), ['AutoBox 1', 'Subtitle'], 'still on the outer box\'s list');
  const after = outer.boxCompBounds(1);
  near([after.l, after.t, after.r, after.b], [before.l, before.t, before.r, before.b]);
  assert.equal(item(outer, 'Box Rect')('ADBE Vector Rect Size').s.expressionError, '');
});

// ---------------------------------------------------------------------------
// Select Members, messages, what can be boxed
// ---------------------------------------------------------------------------
test('Select Members selects the layers on the box\'s list, and only those', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub]);
  const icon = comp.layers.addShapeMember('Icon', { position: [180, 280] });
  icon.parent = title;
  comp.select(box);
  assert.equal(host.api.hostRun('select', {}), 'ok');
  assert.deepEqual(selectedNames(comp), ['Subtitle', 'Title']);
  // From one of its layers.
  comp.select(sub);
  host.api.selectMembers();
  assert.deepEqual(selectedNames(comp), ['Subtitle', 'Title']);
});

test('nothing selected, or no box, gives a friendly message', () => {
  const host = createHost();
  const { comp, title } = scene(host);
  comp.select();
  host.api.createBox(settings(host));
  assert.match(host.alerts.pop(), /Select the layers you want to put in a box/);
  for (const action of ['apply', 'select', 'matte', 'release']) {
    comp.select(title);
    assert.equal(host.api.hostRun(action, {}), 'ok');
    assert.match(host.alerts.pop(), /Select a box layer \(or one of its layers\) first/, action);
  }
  for (const action of ['on', 'off']) {
    comp.select();
    host.api.hostRun(action, {});
    assert.match(host.alerts.pop(), /Select layers in a box first/, action);
    comp.select(title);
    host.api.hostRun(action, {});
    assert.match(host.alerts.pop(), /Title — it isn't in a box/, action);
  }
  comp.select(title);
  host.api.hostRun('autokeys', {});
  assert.match(host.alerts.pop(), /Select a box, or layers in a box, first/);
  comp.select(title);
  host.api.addToBox();
  assert.match(host.alerts.pop(), /Select a box layer and the layers you want to add to it/);
  comp.select();
  host.api.removeFromBox();
  assert.match(host.alerts.pop(), /Select the layers you want to take out of their box/);
  assert.deepEqual(host.alerts, []);
  assert.equal(host.undoDepth, 0);
  assert.equal(comp.numLayers, 2, 'nothing made');
});

test('cameras, nulls and adjustment layers are skipped; a camera parented to a box can\'t break it', () => {
  const host = createHost();
  const { comp, title } = scene(host);
  const cam = comp.layers.addCamera('Camera 1');
  const nul = comp.layers.addNull();
  const adj = comp.layers.addSolid('Adjust', { adjustmentLayer: true });
  comp.select(title, cam, nul, adj);
  host.api.createBox(settings(host));
  const msg = host.alerts.pop();
  for (const name of ['Camera 1', 'Null 1', 'Adjust']) assert.match(msg, new RegExp(`${name} — cameras, lights, nulls`));
  const box = layerNamed(comp, 'AutoBox 1');
  assert.deepEqual(listNames(box), ['Title']);
  for (const l of [cam, nul, adj]) assert.deepEqual(effectNames(l), [], `${l.name}: no switch`);
  cam.parent = box;
  bounds(box.boxCompBounds(), 168, 218, 632, 342);
  assert.equal(item(box, 'Box Rect')('ADBE Vector Rect Size').s.expressionError, '');
  // Only things that can't be boxed: no box at all.
  comp.select(cam, nul);
  host.api.createBox(settings(host));
  assert.match(host.alerts.pop(), /Skipped/);
  assert.equal(comp._layers.filter((l) => /^AutoBox/.test(l.name)).length, 1);
});

test('editing text, renaming and reordering keep the list; a duplicate is not on it; a deleted layer drops off', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub]);
  title.sourceText = 'A much longer title';
  title.setText({ left: 0, top: -50, width: 700, height: 60 });
  bounds(box.boxCompBounds(), 168, 218, 932, 418, 'follows the edited text');
  sub.name = 'Renamed';
  sub.moveToBeginning();
  assert.deepEqual(listNames(box), ['Title', 'Renamed']);
  bounds(box.boxCompBounds(), 168, 218, 932, 418, 'reordering changes nothing');
  const copy = sub.duplicate();
  copy.name = 'Copy';
  copy.tprop('ADBE Position').s.value = [220, 600, 0];
  assert.deepEqual(listNames(box), ['Title', 'Renamed'], 'the copy is not on the list');
  bounds(box.boxCompBounds(), 168, 218, 932, 418, 'and does not count');
  sub.remove();
  bounds(box.boxCompBounds(), 168, 218, 932, 342, 'a deleted layer drops off');
  assert.equal(item(box, 'Box Rect')('ADBE Vector Rect Size').s.expressionError, '');
  comp.select(box);
  assert.deepEqual(state(host).box.layers.map((l) => l.name), ['Title']);
});

// ---------------------------------------------------------------------------
// Locked layers
// ---------------------------------------------------------------------------
test('locked boxes: Apply, Release and Matte skip them and say so', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub]);
  box.locked = true;
  comp.select(title);
  host.api.applySettings(settings(host, { padding: 50 }));
  assert.match(host.alerts.pop(), /Skipped \(locked\): AutoBox 1/);
  near(box.effectValue('Padding'), 32);
  host.confirmAnswer = true;
  comp.select(box);
  host.api.releaseBoxes();
  assert.match(host.alerts.pop(), /Skipped \(locked\): AutoBox 1/);
  assert.equal(listNames(box).length, 2, 'not released');
  comp.select(box);
  host.api.matteBoxes();
  assert.match(host.alerts.pop(), /Skipped \(locked\): AutoBox 1/);
  sameLayer(title.trackMatteLayer, null);
  comp.select(box, comp.layers.addSolid('Extra'));
  host.api.addToBox();
  assert.match(host.alerts.pop(), /AutoBox 1 is locked/);
  assert.equal(listNames(box).length, 2);
  assert.deepEqual(host.alerts, []);
  assert.equal(host.undoDepth, 0);
});

test('locked layers: Create, Add, Remove, Matte, Apply and the switch buttons skip them and say so', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  sub.locked = true;
  comp.select(title, sub);
  host.api.createBox(settings(host));
  assert.match(host.alerts.pop(), /Subtitle — layer is locked/);
  const box = layerNamed(comp, 'AutoBox 1');
  assert.deepEqual(listNames(box), ['Title']);
  comp.select(box, sub);
  host.api.addToBox();
  assert.match(host.alerts.pop(), /Subtitle — layer is locked/);
  assert.deepEqual(listNames(box), ['Title']);
  // On the list, then locked.
  sub.locked = false;
  comp.select(box, sub);
  host.api.addToBox();
  sub.locked = true;
  host.alerts.length = 0;
  comp.select(box);
  host.api.applySettings(settings(host, { padding: 10 }));
  assert.deepEqual(host.alerts, [], 'Apply has nothing to change on the locked layer');
  near(box.effectValue('Padding'), 10);
  host.api.matteBoxes();
  sameLayer(title.trackMatteLayer, box);
  sameLayer(sub.trackMatteLayer, null);
  assert.match(host.alerts.pop(), /Skipped \(locked\): Subtitle/);
  comp.time = 2;
  comp.select(title, sub);
  host.api.switchOff();
  assert.match(host.alerts.pop(), /Skipped:\s+Subtitle — layer is locked/);
  near(switchOf(title).valueAtTime(3, false), 0, 'the title is keyed off');
  assert.equal(switchOf(sub).numKeys, 0, 'the subtitle is not');
  comp.select(sub);
  assert.equal(host.api.hostRun('toggle', { index: sub.index }), 'Unlock Subtitle to change its In Box switch.');
  assert.equal(switchOf(sub).numKeys, 0);
  comp.select(title, sub);
  host.api.removeFromBox();
  assert.deepEqual(listNames(box), ['Subtitle'], 'the title is off, the locked subtitle stays');
  assert.match(host.alerts.pop(), /Skipped \(locked\): Subtitle/);
  assert.equal(host.undoDepth, 0);
});

// ---------------------------------------------------------------------------
// The ScriptUI panel and the CEP entry point
// ---------------------------------------------------------------------------
test('the ScriptUI panel builds, remembers settings and its buttons work', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  slide(title, [[1, 0, 200, smooth], [1.5, 0, 0]]);
  const panel = new globalThis.Panel();
  host.api.buildUI(panel);
  const find = (pred) => panel.find(pred);
  const all = [];
  panel.find((c) => { all.push(c); return false; });
  assert.ok(!all.some((c) => /Ignore Hidden|Smart Animate/i.test(`${c.text} ${c.helpTip || ''}`)), 'no 3.0 settings');
  const radius = find((c) => c.type === 'edittext' && /Corner radius/.test(c.helpTip));
  radius.text = '24';
  radius.onChange.call(radius);
  const morph = find((c) => c.type === 'slider' && /Morph Time/.test(c.helpTip));
  morph.value = 1.234;
  morph.onChange.call(morph);
  const ease = find((c) => c.type === 'dropdownlist' && c.items.length === 4 && c.items[0].text === 'Linear');
  ease.selection = 0;
  ease.onChange.call(ease);
  const follow = find((c) => c.type === 'checkbox' && c.text === 'Follow every frame');
  assert.equal(follow.value, false, 'off by default');
  follow.value = true;
  follow.onClick.call(follow);

  const button = (label) => {
    const b = find((c) => c.type === 'button' && c.text === label);
    assert.ok(b, `a ${label} button`);
    return b;
  };
  for (const label of ['Create Box', 'Add to Box', 'Remove', 'Apply to Box', 'Select Members', 'Matte', 'Auto Keys',
    'In Box On', 'In Box Off', 'Release', '?']) button(label);
  const status = () => find((c) => c.type === 'statictext' && /In Box keyed|Nothing to key/.test(c.text));
  comp.select(title, sub);
  button('Create Box').onClick();
  assert.deepEqual(host.alerts, []);
  const box = layerNamed(comp, 'AutoBox 1');
  assert.ok(box, 'a box');
  near(item(box, 'Box Rect')('ADBE Vector Rect Roundness').value, 24);
  near(box.effectValue('Morph Time'), 1.23);
  near(box.effectValue('Morph Ease'), 1);
  near(box.effectValue('Follow Every Frame'), 1);
  assert.equal(status().text, 'In Box keyed from the animation of Title.', 'the note shows in the status line');

  button('Select Members').onClick();
  assert.deepEqual(selectedNames(comp), ['Subtitle', 'Title']);
  comp.select(sub);
  comp.time = 2;
  button('In Box Off').onClick();
  assert.deepEqual(switchKeys(sub), [[0, 1], [2, 0]]);
  comp.time = 4;
  button('In Box On').onClick();
  assert.deepEqual(switchKeys(sub), [[0, 1], [2, 0], [4, 1]]);
  comp.time = 0;
  comp.select(box);
  host.confirmAnswer = true;
  button('Auto Keys').onClick();
  assert.match(host.confirms.pop(), /Replace the In Box keys of Title, Subtitle|Replace the In Box keys of Subtitle, Title/);
  assert.equal(switchOf(sub).numKeys, 0, 'the subtitle is in all along again');
  assert.ok(status(), 'a note');
  comp.select(box);
  button('Matte').onClick();
  sameLayer(title.trackMatteLayer, box);
  button('?').onClick();
  const help = host.alerts.pop();
  assert.match(help, /AutoBox 3\.1\.0/);
  assert.match(help, /IN BOX/);
  assert.match(help, /AUTO KEYS/);
  assert.doesNotMatch(help, /SMART ANIMATE|Ignore Hidden/i);

  const panel2 = new globalThis.Panel();
  host.api.buildUI(panel2);
  assert.equal(panel2.find((c) => c.type === 'edittext' && /Corner radius/.test(c.helpTip)).text, '24');
  assert.equal(panel2.find((c) => c.type === 'checkbox' && c.text === 'Follow every frame').value, true, 'remembered');
  const swatch = panel2.find((c) => c.type === 'button' && /^Fill color/.test(c.helpTip));
  swatch.onDraw();
  swatch.onClick();
  comp.select(box);
  panel2.find((c) => c.type === 'button' && c.text === 'Apply to Box').onClick();
  near(item(box, 'Fill')('ADBE Vector Fill Color').value, [0x33 / 255, 0x66 / 255, 0x99 / 255, 1]);
  assert.deepEqual(host.alerts, []);
  // Something breaking says so.
  comp.layers.addShape = () => { throw new Error('boom'); };
  comp.select(title);
  panel2.find((c) => c.type === 'button' && c.text === 'Create Box').onClick();
  assert.match(host.alerts.pop(), /Something went wrong:\s+Error: boom/);
  assert.equal(host.undoDepth, 0);
});

test('the CEP entry point runs actions by name: "ok", "ok:" and a note, or what went wrong', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  comp.select(title);
  assert.equal(host.api.hostRun('create', { padding: 10, fillColor: [1, 0, 0] }), 'ok');
  const box = layerNamed(comp, 'AutoBox 1');
  near(box.effectValue('Padding'), 10);
  near(box.effectValue('Morph Time'), 0.4, 'what the panel leaves out comes from the defaults');
  near(item(box, 'Fill')('ADBE Vector Fill Color').value, [1, 0, 0, 1]);
  // A note for the status line.
  slide(sub, [[1, 0, 200, smooth], [1.5, 0, 0]]);
  comp.select(box, sub);
  assert.equal(host.api.hostRun('add', { padding: '12' }), 'ok:In Box keyed from the animation of Subtitle.');
  assert.equal(host.api.hostRun('nope', {}), 'Unknown action: nope');
  assert.equal(host.api.hostRun('help', {}), 'ok');
  assert.match(host.alerts.pop(), /AutoBox 3\.1\.0/);
  // An error comes back as text.
  comp.layers.addShape = () => { throw new Error('boom'); };
  comp.select(title);
  assert.equal(host.api.hostRun('create', {}), 'Something went wrong: Error: boom');
  assert.equal(host.undoDepth, 0);
  // No comp.
  host.app.project.activeItem = { not: 'a comp' };
  assert.equal(host.api.hostRun('apply', {}), 'ok');
  assert.match(host.alerts.pop(), /Open a composition/);
  assert.equal(host.api.hostRun('state', {}), '{"box":null}');
  assert.match(host.api.hostRun('toggle', { index: 1 }), /The layers changed/);
  assert.match(host.api.hostRun('pick', { index: 1 }), /The layers changed/);
  assert.deepEqual(host.alerts, [], 'state, toggle and pick never ask anything');
});

// ---------------------------------------------------------------------------
// In Box switches: On, Off, toggle, pick, the panel's state
// ---------------------------------------------------------------------------
test('In Box Off and On key the switch at the current time; the first key holds the old value from the in point', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  create(host, comp, [title, sub]);
  comp.time = 2;
  comp.select(title);
  assert.match(host.api.hostRun('off', {}), /^ok/);
  assert.deepEqual(host.alerts, []);
  assert.deepEqual(switchKeys(title), [[0, 1], [2, 0]]);
  near(switchOf(title).valueAtTime(1, false), 1, 'on until then');
  near(switchOf(title).valueAtTime(3, false), 0, 'off from then');
  assert.ok(host.undoGroups.includes('AutoBox: In Box Off'));
  comp.time = 4;
  assert.equal(host.api.hostRun('on', {}), 'ok');
  assert.deepEqual(switchKeys(title), [[0, 1], [2, 0], [4, 1]]);
  assert.ok(host.undoGroups.includes('AutoBox: In Box On'));
  assert.equal(switchOf(sub).numKeys, 0, 'only the selected layer');
  // A layer that starts later: its first key is at its in point.
  sub.inPoint = 1;
  comp.time = 3;
  comp.select(sub);
  host.api.switchOff();
  assert.deepEqual(switchKeys(sub), [[1, 1], [3, 0]]);
});

test('at or before the in point, a switch with no keys is just set', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  sub.inPoint = 2;
  create(host, comp, [title, sub]);
  comp.time = 2;
  comp.select(sub);
  host.api.switchOff();
  assert.equal(switchOf(sub).numKeys, 0);
  near(switchOf(sub).value, 0, 'off');
  comp.time = 1;
  host.api.switchOn();
  assert.equal(switchOf(sub).numKeys, 0);
  near(switchOf(sub).value, 1, 'on');
  comp.time = 0;
  comp.select(title);
  host.api.switchOff();
  assert.equal(switchOf(title).numKeys, 0);
  near(switchOf(title).value, 0);
});

test('toggle flips one layer\'s switch like its checkbox (no keys: for good; keys: a key now); pick selects only that layer', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub]);
  const loose = comp.layers.addSolid('Loose');
  comp.select(box);
  comp.time = 2;
  // No keys: the switch changes for the layer's whole life, and the box
  // refits at once.
  assert.equal(host.api.hostRun('toggle', { index: title.index }), 'ok');
  assert.equal(switchOf(title).numKeys, 0);
  assert.equal(switchOf(title).s.value, 0);
  near(box.boxRect(0.5).h, 36 + 2 * 32, 'Subtitle only, from the start');
  host.api.hostRun('toggle', { index: title.index });
  assert.equal(switchOf(title).s.value, 1);
  // Keyed: a key at the current time, and the status says the box holds.
  keySwitch(title, [[0, 1], [3, 0]]);
  comp.time = 4;
  assert.equal(host.api.hostRun('toggle', { index: title.index }), 'ok');
  assert.deepEqual(switchKeys(title), [[0, 1], [3, 0], [4, 1]]);
  comp.time = 5;
  assert.match(host.api.hostRun('toggle', { index: title.index }), /^ok:Title is out from here on\. The box keeps its space/);
  assert.deepEqual(switchKeys(title), [[0, 1], [3, 0], [4, 1], [5, 0]]);
  assert.ok(box.selected, 'the selection stays');
  assert.equal(switchOf(sub).numKeys, 0);
  // Not in a box, or no such layer: nothing happens, and the panel is told
  // to look again.
  assert.match(host.api.hostRun('toggle', { index: loose.index }), /The layers changed/);
  assert.deepEqual(effectNames(loose), []);
  assert.match(host.api.hostRun('toggle', { index: 99 }), /The layers changed/);
  assert.deepEqual(host.alerts, []);
  assert.equal(host.api.hostRun('pick', { index: sub.index }), 'ok');
  assert.deepEqual(selectedNames(comp), ['Subtitle']);
  // The panel sends the name it showed: after a reorder, the layer now at
  // that index isn't touched.
  const at = title.index;
  title.moveAfter(box);
  assert.equal(comp.layer(at).name, 'Subtitle', 'another layer at that index now');
  const before = JSON.stringify(switchKeys(comp.layer(at)));
  assert.match(host.api.hostRun('toggle', { index: at, name: 'Title' }), /The layers changed/);
  assert.equal(JSON.stringify(switchKeys(comp.layer(at))), before);
  assert.match(host.api.hostRun('pick', { index: at, name: 'Title' }), /The layers changed/);
  assert.deepEqual(selectedNames(comp), ['Subtitle']);
  assert.equal(host.api.hostRun('toggle', { index: title.index, name: 'Title' }), 'ok');
  assert.equal(host.api.hostRun('pick', { index: title.index, name: 'Title' }), 'ok');
  assert.deepEqual(selectedNames(comp), ['Title']);
});

test('state: the box the selection points at, its layers with their switch at the current time', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub]);
  const other = create(host, comp, [title]);
  keySwitch(sub, [[0, 1], [2, 0]]);
  comp.select();
  assert.deepEqual(state(host), { box: null }, 'nothing selected');
  const loose = comp.layers.addSolid('Loose');
  comp.select(loose);
  assert.deepEqual(state(host), { box: null }, 'a layer in no box');
  comp.select(box);
  comp.time = 1;
  assert.deepEqual(state(host), { box: { index: box.index, name: 'AutoBox 1', layers: [
    { index: title.index, name: 'Title', on: true, keyed: false, here: true, stale: false, selected: false, locked: false },
    { index: sub.index, name: 'Subtitle', on: true, keyed: true, here: true, stale: false, selected: false, locked: false },
  ] } });
  comp.time = 3;
  title.locked = true;
  sub.outPoint = 2.5;
  comp.select(box, sub);
  assert.deepEqual(state(host).box.layers, [
    { index: title.index, name: 'Title', on: true, keyed: false, here: true, stale: false, selected: false, locked: true },
    { index: sub.index, name: 'Subtitle', on: false, keyed: true, here: false, stale: false, selected: true, locked: false },
  ]);
  sub.outPoint = 10;
  // A selected box comes first; else the first box listing a selected layer.
  comp.select(other, sub);
  assert.equal(state(host).box.name, 'AutoBox 2');
  comp.select(sub);
  assert.equal(state(host).box.name, 'AutoBox 1');
  comp.select(title);
  assert.ok(['AutoBox 1', 'AutoBox 2'].includes(state(host).box.name));
  assert.deepEqual(host.alerts, []);
  assert.equal(host.undoDepth, 0);
});

test('state escapes names: quotes, backslashes and accents come back as they are, as plain ASCII JSON', () => {
  const host = createHost();
  const { comp, title } = scene(host);
  title.name = 'Say "hi" \\ café — 💬';
  const box = create(host, comp, [title]);
  box.name = 'Böx "1"';
  comp.select(box);
  const raw = host.api.hostRun('state', {});
  assert.match(raw, /^[\x20-\x7e]*$/, 'ASCII only');
  assert.match(raw, /caf\\u00e9/);
  const s = JSON.parse(raw);
  assert.equal(s.box.name, 'Böx "1"');
  assert.equal(s.box.layers[0].name, 'Say "hi" \\ café — 💬');
});

// ---------------------------------------------------------------------------
// Auto Keys
// ---------------------------------------------------------------------------
test('Auto Keys on a selected box keys its layers\' switches from their animation: off before, on at the entrance, off at the exit', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub]);
  slide(title, [[1, 0, 200, smooth], [1.5, 0, 0], [3, 0, 0, smooth], [3.5, 0, -200]]);
  comp.select(box);
  assert.equal(host.api.hostRun('autokeys', {}), 'ok:In Box keyed from the animation of Title.');
  assert.deepEqual(host.confirms, [], 'nothing to replace: no question');
  const sw = switchOf(title);
  near(sw.valueAtTime(0.5, false), 0, 'off before it comes in');
  near(sw.valueAtTime(1, false), 1, 'on as it comes in');
  near(sw.valueAtTime(2, false), 1);
  near(sw.valueAtTime(3.2, false), 0, 'off as it leaves');
  assert.deepEqual(switchKeys(title).map((k) => k[0]).filter((t) => t > 0), [1, 3], 'keyed where its moves start');
  assert.equal(switchOf(sub).numKeys, 0, 'the subtitle is in all along');
  near(switchOf(sub).value, 1);
  assert.ok(host.undoGroups.includes('AutoBox: Auto Keys'));
});

test('Auto Keys on selected layers keys only those', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  create(host, comp, [title, sub]);
  slide(title, [[1, 0, 200, smooth], [1.5, 0, 0]]);
  slide(sub, [[1, 0, 200, smooth], [1.5, 0, 0]]);
  comp.select(sub);
  assert.equal(host.api.hostRun('autokeys', {}), 'ok:In Box keyed from the animation of Subtitle.');
  assert.ok(switchOf(sub).numKeys > 0);
  assert.equal(switchOf(title).numKeys, 0, 'the title was not selected');
});

test('Auto Keys asks before replacing keys; declining changes nothing', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub]);
  slide(title, [[1, 0, 200, smooth], [1.5, 0, 0]]);
  keySwitch(title, [[0, 1], [5, 0]]);
  comp.select(box);
  host.confirmAnswer = false;
  host.api.hostRun('autokeys', {});
  assert.match(host.confirms.pop(), /Replace the In Box keys of Title with keys read from their animation\?/);
  assert.deepEqual(switchKeys(title), [[0, 1], [5, 0]]);
  host.confirmAnswer = true;
  assert.equal(host.api.hostRun('autokeys', {}), 'ok:In Box keyed from the animation of Title.');
  near(switchOf(title).valueAtTime(0.5, false), 0, 'replaced');
  near(switchOf(title).valueAtTime(6, false), 1);
});

test('Auto Keys: a layer in all along gets no keys (on), one never in gets its switch off', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub]);
  keySwitch(title, [[0, 0], [2, 1]]);
  comp.select(box);
  host.confirmAnswer = true;
  assert.equal(host.api.hostRun('autokeys', {}), 'ok:Nothing to key: those layers are in for their whole time.');
  assert.equal(switchOf(title).numKeys, 0, 'keys gone');
  near(switchOf(title).value, 1, 'on');
  // Never seen: fully transparent all along.
  keys(sub.tprop('ADBE Opacity'), [[0, 0]]);
  comp.select(sub);
  const r = host.api.hostRun('autokeys', {});
  assert.match(r, /^ok:/);
  assert.equal(switchOf(sub).numKeys, 0);
  near(switchOf(sub).value, 0, 'off');
});

// ---------------------------------------------------------------------------
// Boxes made by AutoBox 1.x and 2.x
// ---------------------------------------------------------------------------
const OLD_CONTROLS = ['Layout', 'Gap', 'Align', 'Justify', 'Corner Radius', 'Fill Type', 'Fill Color', 'Fill Color 2',
  'Fill Angle', 'Fill Opacity', 'Stroke Width', 'Stroke Type', 'Stroke Color', 'Stroke Color 2', 'Stroke Angle',
  'Stroke Opacity', 'Fill Tint'];

test('an AutoBox 2 box keeps working; Apply converts it once, keeping its look and its layers in place, and lists them', () => {
  const { host, comp, box, title, sub } = oldScene('AutoBox-2.0.1.jsx', {
    settings: { layout: 2, padding: 20, fillType: 2, fillColor: [1, 0, 0], strokeWidth: 3, strokeColor: [0, 1, 0], radius: 12 },
  });
  assert.deepEqual(comp._layers.map((l) => l.name), ['Title', 'Subtitle', 'AutoBox 1 Stroke', 'AutoBox 1']);
  const before = { title: title.compBounds(), sub: sub.compBounds(), box: box.boxCompBounds() };
  comp.select(box);
  assert.deepEqual(state(host), { box: null, outdated: true }, 'the panel says it needs converting');
  host.api.applySettings(settings(host, { padding: 99 }));
  assert.equal(host.confirms.length, 1);
  assert.match(host.confirms[0], /AutoBox 1 was made with an older AutoBox\. Convert to AutoBox 3\.1\.0\?/);
  assert.equal(host.alerts.length, 1);
  assert.match(host.alerts[0], /Converted to AutoBox 3\.1\.0[\s\S]*its stack is now plain layers[\s\S]*gradient colors are back to white and black/);
  assert.deepEqual(comp._layers.map((l) => l.name), ['Title', 'Subtitle', 'AutoBox 1'], 'stroke layer gone');
  const names = effectNames(box);
  CONTROL_NAMES.forEach((n) => assert.ok(names.includes(n), `has ${n}`));
  OLD_CONTROLS.forEach((n) => assert.ok(!names.includes(n), `${n} removed`));
  assert.deepEqual(listNames(box).sort(), ['Subtitle', 'Title'], 'its layers are listed');
  for (const l of [title, sub]) {
    assert.ok(switchOf(l), `${l.name} has a switch`);
    near(switchOf(l).value, 1);
    sameLayer(l.parent, box, `${l.name} keeps its parenting`);
  }
  near(box.effectValue('Padding'), 20, 'its own settings, not the panel\'s');
  bounds(title.compBounds(), ...Object.values(before.title));
  bounds(sub.compBounds(), ...Object.values(before.sub));
  bounds(box.boxCompBounds(), ...Object.values(before.box));
  assert.deepEqual(expressions(comp).filter((n) => !n.startsWith('AutoBox 1 >')), [], 'no layer expressions left');
  assert.deepEqual(enabled(box), ['Box Rect', 'Stroke', 'Gradient Stroke (off)', 'Fill (off)', 'Gradient Fill']);
  near(item(box, 'Fill')('ADBE Vector Fill Color').value, [1, 0, 0, 1]);
  near(item(box, 'Stroke')('ADBE Vector Stroke Color').value, [0, 1, 0, 1]);
  near(item(box, 'Stroke')('ADBE Vector Stroke Width').value, 3);
  near(item(box, 'Box Rect')('ADBE Vector Rect Roundness').value, 12);
  assert.equal(state(host).box.name, 'AutoBox 1', 'now a 3.1 box');
  // Converted: the next Apply applies the panel.
  host.confirms.length = 0;
  host.alerts.length = 0;
  host.api.applySettings(settings(host, { padding: 40 }));
  assert.deepEqual(host.confirms, []);
  assert.deepEqual(host.alerts, []);
  near(box.effectValue('Padding'), 40);
});

test('converting a 1.x or 2.x box leaves no Ignore Hidden control: 3.1 has none', () => {
  for (const file of ['AutoBox-2.0.1.jsx', 'AutoBox-1.0.0.jsx']) {
    const { host, comp, box } = oldScene(file, { settings: { layout: 2 } });
    comp.select(box);
    host.api.applySettings(settings(host));
    assert.deepEqual(effectNames(box).sort(), [...CONTROL_NAMES, 'Layer 1', 'Layer 2'].sort(), file);
    host.alerts.length = 0;
    comp.select(box);
    host.api.matteBoxes();
    assert.deepEqual(host.alerts, [], `${file}: nothing for Matte to note`);
  }
});

test('declining the conversion leaves an old box untouched', () => {
  const { host, comp, box, title } = oldScene('AutoBox-2.0.1.jsx', { settings: { layout: 2 } });
  const names = effectNames(box);
  const expr = boxExpression(box);
  host.confirmAnswer = false;
  comp.select(box);
  host.api.applySettings(settings(host));
  assert.deepEqual(effectNames(box), names);
  assert.equal(boxExpression(box), expr);
  assert.deepEqual(effectNames(title), [], 'no switch');
  assert.deepEqual(host.alerts, []);
});

test('a box made by AutoBox 1.0 converts, adopting the layers it tracked by name if you say so, and lists them', () => {
  const { host, comp, box, title, sub, ctrl } = oldScene('AutoBox-1.0.0.jsx', {
    controller: true, settings: { layout: 2, padding: 20, fillColor: [1, 0, 0] },
  });
  const before = sub.compBounds();
  comp.select(box);
  assert.deepEqual(state(host), { box: null, outdated: true });
  host.api.applySettings(settings(host));
  assert.equal(host.confirms.length, 2);
  assert.match(host.confirms[1], /AutoBox 1\.0, which left these layers parented to other layers:\s+Subtitle \(parented to Ctrl\)/);
  assert.match(host.alerts[0], /AutoBox 1 \(its stack is now plain layers[^)]*now parented to it: Subtitle\)/);
  sameLayer(sub.parent, box);
  sameLayer(title.parent, box);
  bounds(sub.compBounds(), ...Object.values(before));
  near(item(box, 'Fill')('ADBE Vector Fill Color').value, [1, 0, 0, 1]);
  assert.deepEqual(expressions(comp).filter((n) => !n.startsWith('AutoBox 1 >')), []);
  assert.deepEqual(listNames(box).sort(), ['Subtitle', 'Title']);
  assert.ok(switchOf(title) && switchOf(sub), 'switches');
  assert.deepEqual(effectNames(ctrl), [], 'the controller null is not boxed');
});

test('one Apply converts several old boxes', () => {
  const host = createHost();
  const old = oldApi('AutoBox-2.0.1.jsx');
  const comp = host.newComp();
  const b = comp.layers.addText('B', { position: [200, 600], rect: { left: 0, top: -50, width: 300, height: 60 } });
  const a = comp.layers.addText('A', { position: [200, 300], rect: { left: 0, top: -50, width: 300, height: 60 } });
  comp.select(a);
  old.createBox(Object.assign({}, old.DEFAULTS, { strokeWidth: 2 }));
  comp.select(b);
  old.createBox(Object.assign({}, old.DEFAULTS, { strokeWidth: 2 }));
  const boxes = comp._layers.filter((l) => /^AutoBox \d$/.test(l.name));
  assert.equal(boxes.length, 2);
  comp.select(...boxes);
  host.api.applySettings(settings(host));
  assert.equal(host.confirms.length, 1, 'one question');
  assert.match(host.confirms[0], /AutoBox \d, AutoBox \d were made with an older AutoBox/);
  assert.match(host.alerts.pop(), /Converted to AutoBox 3\.1\.0[\s\S]*AutoBox 1[\s\S]*AutoBox 2|Converted to AutoBox 3\.1\.0[\s\S]*AutoBox 2[\s\S]*AutoBox 1/);
  assert.deepEqual(boxes.map((bx) => listNames(bx)).sort(), [['A'], ['B']], 'each lists its layer');
  assert.equal(comp._layers.filter((l) => /Stroke$/.test(l.name)).length, 0);
});

test('converting a 2.x stack bakes positions that changed over time', () => {
  const host = createHost();
  const old = oldApi('AutoBox-2.0.1.jsx');
  const comp = host.newComp();
  const sub = comp.layers.addText('Subtitle', { position: [220, 380], rect: { left: 0, top: -30, width: 300, height: 36 } });
  const title = comp.layers.addText('Title', {
    position: [200, 300], rect: (t) => (t < 2 ? { left: 0, top: -50, width: 400, height: 60 } : { left: 0, top: -100, width: 400, height: 110 }),
  });
  comp.select(title, sub);
  old.createBox(Object.assign({}, old.DEFAULTS, { layout: 2, gap: 10 }));
  const box = layerNamed(comp, 'AutoBox 1');
  const before = [0, 3].map((t) => sub.compBounds(t));
  comp.select(box);
  host.api.applySettings(settings(host));
  [0, 3].forEach((t, i) => bounds(sub.compBounds(t), ...Object.values(before[i]), `subtitle in place at ${t}`));
  assert.ok(sub.tprop('ADBE Position').numKeys > 0, 'keyed where the stack moved it');
});

test('Create Box with layers inside an old box asks you to convert it first', () => {
  const { host, comp, title } = oldScene('AutoBox-2.0.1.jsx', { settings: { layout: 2 } });
  comp.select(title);
  host.api.createBox(settings(host));
  assert.match(host.alerts.pop(), /made with an older AutoBox\. Select it and click Apply to Box to convert it/);
  assert.equal(comp._layers.filter((l) => /^AutoBox/.test(l.name)).length, 2);
});

test('Release still bakes an old box in place', () => {
  const { host, comp, box, title, sub } = oldScene('AutoBox-2.0.1.jsx', { settings: { layout: 2, padding: 20 } });
  const before = { title: title.compBounds(), sub: sub.compBounds(), box: box.boxCompBounds() };
  comp.select(box);
  host.confirmAnswer = true;
  host.api.releaseBoxes();
  bounds(title.compBounds(), ...Object.values(before.title));
  bounds(sub.compBounds(), ...Object.values(before.sub));
  bounds(box.boxCompBounds(), ...Object.values(before.box));
  assert.ok(!effectNames(box).includes('Layout'));
  assert.ok(effectNames(box).includes('Fill Color'), '2.x paint controls stay (its stroke layer uses them)');
  assert.deepEqual(expressions(comp).filter((e) => /Title|Subtitle/.test(e)), [], 'layers baked');
});

test('converting an old box with a keyed stroke width (and hold keys) keeps the stroke on', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const old = oldApi('AutoBox-2.0.1.jsx');
  comp.select(title, sub);
  old.createBox(Object.assign({}, old.DEFAULTS));
  const box = comp._layers.find((l) => l.name.indexOf('AutoBox') === 0 && !/Stroke/.test(l.name));
  const ctl = (name) => effectOf(box, name).children[0];
  keys(ctl('Stroke Width'), [[1, 0], [2, 6]]);
  keys(ctl('Corner Radius'), [[0, 0, 'hold'], [2, 30]]);
  comp.select(box);
  host.confirmAnswer = true;
  host.api.applySettings(settings(host));
  assert.ok(enabled(box).includes('Stroke'), 'converted stroke is on');
  near(item(box, 'Stroke')('ADBE Vector Stroke Width').valueAtTime(3, false), 6);
  near(item(box, 'Box Rect')('ADBE Vector Rect Roundness').valueAtTime(1, false), 0, 'hold key kept');
});

test('locked layers in an old box: converting unlocks and relocks; Release bakes them and relocks', () => {
  let host = createHost();
  let s = scene(host);
  let old = oldApi('AutoBox-2.0.1.jsx');
  s.comp.select(s.title, s.sub);
  old.createBox(Object.assign({}, old.DEFAULTS));
  let box = s.comp._layers.find((l) => l.name.indexOf('AutoBox') === 0 && !/Stroke/.test(l.name));
  s.sub.locked = true;
  s.comp.select(s.title);
  host.confirmAnswer = true;
  host.api.applySettings(settings(host));
  assert.ok(!host.alerts.some((a) => /went wrong/.test(a)), host.alerts.join('|'));
  assert.equal(s.sub.locked, true);
  assert.deepEqual(listNames(box).sort(), ['Subtitle', 'Title'], 'converted, the locked layer listed too');
  assert.ok(switchOf(s.sub), 'and given its switch');
  // Release of an old box with a locked layer.
  host = createHost();
  s = scene(host);
  old = oldApi('AutoBox-2.0.1.jsx');
  s.comp.select(s.title, s.sub);
  old.createBox(Object.assign({}, old.DEFAULTS, { layout: 2, gap: 10 }));
  box = layerNamed(s.comp, 'AutoBox 1');
  s.sub.locked = true;
  s.comp.select(box);
  host.confirmAnswer = true;
  assert.equal(host.api.hostRun('release', {}), 'ok');
  assert.equal(s.sub.locked, true, 'locked again');
  assert.deepEqual(expressions(s.comp).filter((e) => /Title|Subtitle/.test(e)), [], 'layers baked');
});

// ---------------------------------------------------------------------------
// Boxes made by AutoBox 3.0 (layers by parenting, In Box menus, Smart Animate)
// ---------------------------------------------------------------------------
// A 3.0 box (padding 20, Top Left) around Title, Subtitle and Note, which 3.0
// parented to it. menu(layer) gives the layer 3.0's In Box menu
// (1 Auto, 2 In, 3 Out, 4 Skip) and returns its value's state.
function v30Scene(overrides) {
  const host = createHost();
  const old = oldApi('AutoBox-3.0.0.jsx');
  const comp = host.newComp({ duration: 10 });
  const note = comp.layers.addText('Note', { position: [200, 450], rect: { left: 0, top: -30, width: 200, height: 36 } });
  const sub = comp.layers.addText('Subtitle', { position: [220, 380], rect: { left: 0, top: -30, width: 300, height: 36 } });
  const title = comp.layers.addText('Title', { position: [200, 300], rect: { left: 0, top: -50, width: 400, height: 60 } });
  comp.select(title, sub, note);
  old.createBox(Object.assign({}, old.DEFAULTS, { padding: 20, anchor: 1 }, overrides));
  const box = layerNamed(comp, 'AutoBox 1');
  assert.deepEqual(host.alerts, []);
  const menu = (l) => {
    comp.select(l);
    old.addInBoxToggles();
    const e = effectOf(l, 'In Box');
    assert.equal(e.matchName, 'ADBE Dropdown Control');
    return e.children[0];
  };
  return { host, old, comp, box, title, sub, note, menu };
}

// The 3.0 scene animated: the title (Auto) slides in at 1s, the subtitle is
// keyed Out then In at 2s, the note is Skip with a dot riding on it, and a
// controller null sits in the box (3.0 sets it to Skip).
function v30Animated(overrides) {
  const s = v30Scene(overrides);
  const { comp, old, box, title, sub, note, menu } = s;
  slide(title, [[1, 0, 200, smooth], [1.5, 0, 0]]);
  keys(menu(sub), [[0, 3], [2, 2]]);
  menu(note).value = 4;
  s.dot = comp.layers.addShapeMember('Dot', { rect: { left: 0, top: 0, width: 10, height: 10 } });
  s.dot.parent = note;
  s.dot.tprop('ADBE Position').s.value = [0, 40, 0];
  s.ctrl = comp.layers.addNull({ name: 'Ctrl', position: [900, 900] });
  s.ctrl.parent = box;
  comp.select(box);
  old.applySettings(Object.assign({}, old.DEFAULTS, { padding: 20, anchor: 1 }, overrides));
  near(effectOf(s.ctrl, 'In Box').children[0].value, 4, '3.0 set the null to Skip');
  s.host.alerts.length = 0;
  return s;
}

test('an AutoBox 3.0 box: Apply converts it: its layers by parenting go on the list, minus Skip and nulls; parenting stays', () => {
  const { host, comp, box, title, sub, note, dot, ctrl } = v30Animated();
  comp.select(box);
  assert.deepEqual(state(host), { box: null, outdated: true }, 'the panel says it needs converting');
  comp.select(title);
  assert.deepEqual(state(host), { box: null, outdated: true });
  comp.select(box);
  host.api.applySettings(settings(host, { padding: 99 }));
  assert.equal(host.confirms.length, 1);
  assert.match(host.confirms[0], /AutoBox 1 was made with an older AutoBox\. Convert to AutoBox 3\.1\.0\?/);
  assert.equal(host.alerts.length, 1);
  assert.match(host.alerts[0], /Converted to AutoBox 3\.1\.0:\s+AutoBox 1 \(In Box keyed from the animation of Title; its layers are now listed/);
  assert.deepEqual(listNames(box).sort(), ['Dot', 'Subtitle', 'Title'], 'not the Skip note, not the null');
  for (const l of [title, sub, note, ctrl]) sameLayer(l.parent, box, `${l.name} keeps its parent`);
  sameLayer(dot.parent, note);
  near(box.effectValue('Padding'), 20, 'its own settings, not the panel\'s');
  assert.deepEqual(expressions(comp).filter((n) => !n.startsWith('AutoBox 1 >')), [], 'no layer expressions');
  assert.equal(state(host).box.name, 'AutoBox 1', 'now a 3.1 box');
  host.confirms.length = 0;
  host.alerts.length = 0;
  host.api.applySettings(settings(host, { padding: 40 }));
  assert.deepEqual(host.confirms, [], 'converted once');
  assert.deepEqual(host.alerts, []);
  near(box.effectValue('Padding'), 40);
});

test('converting a 3.0 box: Ignore Hidden and Smart Animate go, Follow Every Frame is off where Smart Animate was on', () => {
  const { host, comp, box } = v30Animated();
  assert.ok(effectNames(box).includes('Smart Animate'));
  comp.select(box);
  host.api.applySettings(settings(host));
  const names = effectNames(box);
  assert.deepEqual(names.filter((n) => !/^Layer \d+$/.test(n)).sort(), CONTROL_NAMES.slice().sort());
  assert.deepEqual(names.filter((n) => /^Layer \d+$/.test(n)), ['Layer 1', 'Layer 2', 'Layer 3']);
  near(box.effectValue('Follow Every Frame'), 0);
  near(box.effectValue('Freeze'), 0);
});

test('a converted box gets its Effect Controls in the usual order', () => {
  const s = v30Animated();
  s.comp.select(s.box);
  s.host.api.applySettings(settings(s.host));
  assert.deepEqual(effectNames(s.box), [...CONTROL_NAMES, 'Layer 1', 'Layer 2', 'Layer 3'], '3.0');
  const o = oldScene('AutoBox-2.0.1.jsx', { settings: { layout: 2 } });
  o.comp.select(o.box);
  o.host.api.applySettings(settings(o.host));
  assert.deepEqual(effectNames(o.box).filter((n) => n !== 'Ignore Hidden'), [...CONTROL_NAMES, 'Layer 1', 'Layer 2'], '2.x');
});

test('converting a 3.0 box: In Box menus become switches with the same keys; Auto layers get Auto Keys', () => {
  const { host, comp, box, title, sub, note, dot, ctrl } = v30Animated();
  comp.select(box);
  host.api.applySettings(settings(host));
  for (const l of [title, sub, dot]) {
    assert.deepEqual(effectNames(l), ['In Box'], `${l.name}: one switch`);
    assert.equal(effectOf(l, 'In Box').matchName, 'ADBE Checkbox Control', `${l.name}: a checkbox`);
  }
  // Out then In at 2s: off, then on at 2s.
  assert.deepEqual(switchKeys(sub), [[0, 0], [2, 1]]);
  // Auto, sliding in at 1s: keyed from its animation.
  near(switchOf(title).valueAtTime(0.5, false), 0, 'title off before it comes in');
  near(switchOf(title).valueAtTime(1, false), 1, 'title on as it comes in');
  // Auto, still: in all along.
  assert.equal(switchOf(dot).numKeys, 0);
  near(switchOf(dot).value, 1);
  // Not on the list: no switch made for them.
  for (const l of [note, ctrl]) assert.equal(switchOf(l), null, `${l.name}: no switch`);
});

test('converting a 3.0 box keeps the box moving as it did', () => {
  const { host, comp, box } = v30Animated();
  const times = [0.5, 1.25, 1.6, 2.5, 4, 8];
  const before = times.map((t) => rect(box, t));
  assert.ok(before[0].h < before[3].h, 'the box grows when the subtitle comes in');
  comp.select(box);
  host.api.applySettings(settings(host));
  times.forEach((t, i) => {
    const r = rect(box, t);
    near([r.l, r.t, r.r, r.b], [before[i].l, before[i].t, before[i].r, before[i].b], `at ${t}`);
  });
});

test('a 3.0 box with Smart Animate off converts to Follow Every Frame on, with no Auto Keys', () => {
  const { host, comp, box, title, sub } = v30Scene({ smartAnimate: 0 });
  slide(title, [[1, 0, 200, smooth], [1.5, 0, 0]]);
  comp.select(box);
  host.api.applySettings(settings(host));
  near(box.effectValue('Follow Every Frame'), 1);
  assert.ok(!effectNames(box).includes('Smart Animate'));
  assert.doesNotMatch(host.alerts.pop(), /In Box keyed/);
  for (const l of [title, sub]) {
    assert.equal(switchOf(l).numKeys, 0, `${l.name}: no keys`);
    near(switchOf(l).value, 1);
  }
  assert.deepEqual(listNames(box).sort(), ['Note', 'Subtitle', 'Title']);
});

test('a 3.0 box: In and Out without keys become a switch on and off; both stay on the list', () => {
  const { host, comp, box, sub, note, menu } = v30Scene();
  menu(sub).value = 2;
  menu(note).value = 3;
  comp.select(box);
  host.api.applySettings(settings(host));
  assert.deepEqual(listNames(box).sort(), ['Note', 'Subtitle', 'Title']);
  assert.equal(switchOf(sub).numKeys, 0);
  near(switchOf(sub).value, 1, 'In: on');
  assert.equal(switchOf(note).numKeys, 0);
  near(switchOf(note).value, 0, 'Out: off');
});

test('declining the conversion leaves a 3.0 box untouched', () => {
  const { host, comp, box, sub, menu } = v30Scene();
  keys(menu(sub), [[0, 3], [2, 2]]);
  const names = effectNames(box);
  const expr = boxExpression(box);
  host.confirmAnswer = false;
  comp.select(box);
  host.api.applySettings(settings(host));
  assert.equal(host.confirms.length, 1);
  assert.deepEqual(effectNames(box), names);
  assert.equal(boxExpression(box), expr);
  assert.equal(effectOf(sub, 'In Box').matchName, 'ADBE Dropdown Control', 'its menu stays');
  assert.deepEqual(host.alerts, []);
  comp.select(box);
  assert.deepEqual(state(host), { box: null, outdated: true });
});

test('Add to Box on a 3.0 box converts it first, then adds the layers', () => {
  const { host, comp, box, title } = v30Scene();
  const extra = comp.layers.addText('Extra', { position: [200, 520], rect: { left: 0, top: -30, width: 200, height: 36 } });
  comp.select(box, extra);
  host.confirmAnswer = true;
  host.api.addToBox();
  assert.equal(host.confirms.length, 1);
  assert.match(host.confirms[0], /made with an older AutoBox/);
  assert.match(lastAlert(host), /Converted to AutoBox 3\.1\.0/);
  assert.deepEqual(listNames(box).sort(), ['Extra', 'Note', 'Subtitle', 'Title']);
  sameLayer(extra.parent, null, 'the new layer is not parented');
  sameLayer(title.parent, box, '3.0 parenting stays');
  assert.ok(switchOf(extra));
  // Declined: nothing is added.
  const s = v30Scene();
  const more = s.comp.layers.addSolid('More');
  s.comp.select(s.box, more);
  s.host.confirmAnswer = false;
  s.host.api.addToBox();
  assert.deepEqual(listNames(s.box), []);
  assert.deepEqual(effectNames(more), []);
});

test('Select Members on an unconverted 3.0 box selects its layers by parenting, as 3.0 did', () => {
  const s = v30Animated();
  s.comp.select(s.box);
  s.old.selectMembers();
  const was = selectedNames(s.comp);
  assert.ok(was.includes('Title') && was.includes('Subtitle') && was.includes('Dot'), was.join());
  s.comp.select(s.box);
  s.host.api.selectMembers();
  assert.deepEqual(selectedNames(s.comp), was);
  assert.deepEqual(s.host.confirms, [], 'no converting');
  assert.deepEqual(listNames(s.box), []);
});

test('Remove on an unconverted 3.0 box unparents the layer, which stays where it is, as 3.0 did', () => {
  const { host, comp, box, title, sub } = v30Scene();
  const before = sub.compBounds();
  comp.select(sub);
  assert.equal(host.api.hostRun('remove', {}), 'ok');
  sameLayer(sub.parent, null, 'out of the box (it had no parent of its own)');
  bounds(sub.compBounds(), ...Object.values(before));
  sameLayer(title.parent, box);
  assert.deepEqual(host.confirms, [], 'no converting');
  assert.deepEqual(listNames(box), []);
  assert.deepEqual(host.alerts, []);
});

test('Matte, Create Box and In Box On/Off on an unconverted 3.0 box ask you to convert it first', () => {
  const { host, comp, box, title, sub } = v30Scene();
  comp.select(box);
  host.api.matteBoxes();
  assert.match(host.alerts.pop(), /AutoBox 1 was made with an older AutoBox\. Click Apply to Box to convert it first/);
  sameLayer(title.trackMatteLayer, null);
  comp.select(title, sub);
  host.api.createBox(settings(host));
  assert.match(host.alerts.pop(), /AutoBox 1 was made with an older AutoBox\. Select it and click Apply to Box to convert it, then try again/);
  assert.equal(comp._layers.filter((l) => /^AutoBox/.test(l.name)).length, 1);
  comp.time = 2;
  comp.select(title);
  host.api.switchOff();
  assert.match(host.alerts.pop(), /Title — its box was made with an older AutoBox \(Apply to Box converts it\)/);
  assert.deepEqual(effectNames(title), [], 'no switch made');
  assert.deepEqual(host.confirms, []);
  assert.deepEqual(listNames(box), []);
  assert.deepEqual(host.alerts, []);
});

test('Release of an unconverted 3.0 box bakes it in place and takes the In Box menus off its layers', () => {
  const { host, comp, box, title, sub, menu } = v30Scene();
  keys(menu(sub), [[0, 3], [2, 2]]);
  const times = [0.5, 1.8, 2.5];
  const live = times.map((t) => rect(box, t));
  comp.select(box);
  host.confirmAnswer = true;
  host.api.releaseBoxes();
  assert.deepEqual(effectNames(box), [], 'its controls, Ignore Hidden and Smart Animate included');
  assert.deepEqual(effectNames(sub), [], 'menu removed');
  assert.deepEqual(expressions(comp), []);
  times.forEach((t, i) => {
    const r = rect(box, t);
    near([r.l, r.t, r.r, r.b], [live[i].l, live[i].t, live[i].r, live[i].b], `baked at ${t}`);
  });
  sameLayer(title.parent, box, 'parenting is left as it is');
});

test('Auto Keys on an unconverted 3.0 box says to convert it first', () => {
  const { host, comp, box, title } = v30Scene();
  for (const sel of [box, title]) {
    comp.select(sel);
    host.api.hostRun('autokeys', {});
    assert.match(host.alerts.pop(), /older AutoBox[\s\S]*Apply to Box/, sel.name);
  }
  assert.deepEqual(listNames(box), []);
});

// ---------------------------------------------------------------------------
// Found while writing these tests
// ---------------------------------------------------------------------------
test('Matte on a box that is in another box doesn\'t note its own In Box switch as an effect', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const inner = create(host, comp, [title]);
  create(host, comp, [inner, sub]);
  assert.deepEqual(effectNames(inner).slice(-1), ['In Box']);
  comp.select(inner);
  host.api.matteBoxes();
  sameLayer(title.trackMatteLayer, inner);
  assert.deepEqual(host.alerts, [], 'an opaque fill and no effects: nothing to note');
});

test('Auto Keys and Release name a layer that is in two boxes once', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const a = create(host, comp, [title, sub]);
  const b = create(host, comp, [title]);
  slide(title, [[1, 0, 200, smooth], [1.5, 0, 0]]);
  comp.select(title);
  assert.equal(host.api.hostRun('autokeys', {}), 'ok:In Box keyed from the animation of Title.');
  title.locked = true;
  comp.select(a, b);
  host.confirmAnswer = true;
  host.api.releaseBoxes();
  assert.equal(lastAlert(host), 'Skipped (locked): Title — they keep their In Box switch.');
});

test('Remove with only a box that is on another box\'s list selected takes it off that list', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const inner = create(host, comp, [title]);
  const outer = create(host, comp, [inner, sub]);
  comp.select(inner);
  host.api.removeFromBox();
  assert.deepEqual(host.alerts, []);
  assert.deepEqual(listNames(outer), ['Subtitle']);
  assert.deepEqual(listNames(inner), ['Title'], 'its own list stays');
});

test('Auto Keys with a selected box that is on another box\'s list keys the selected box\'s layers', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const inner = create(host, comp, [title]);
  create(host, comp, [inner, sub]);
  slide(title, [[1, 0, 200, smooth], [1.5, 0, 0]]);
  comp.select(inner);
  assert.equal(host.api.hostRun('autokeys', {}), 'ok:In Box keyed from the animation of Title.');
  near(switchOf(title).valueAtTime(0.5, false), 0);
});

test('state: a layer that animates but has no In Box keys is stale; a selected duplicate with a switch but on no list is an orphan', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub]);
  slide(title, [[0.5, 0, 100], [1, 0, 0]]);
  comp.select(box);
  let rows = state(host).box.layers;
  assert.deepEqual(rows.map((r) => [r.name, r.stale]), [['Title', true], ['Subtitle', false]]);
  autoKeys(host, comp, box);
  rows = state(host).box.layers;
  assert.deepEqual(rows.map((r) => [r.name, r.stale]), [['Title', false], ['Subtitle', false]]);
  // A parent that moves counts too.
  const ctrl = comp.layers.addNull({ name: 'Ctrl' });
  keys(ctrl.tprop('ADBE Position'), [[0, [0, 0, 0]], [1, [50, 0, 0]]]);
  sub.parent = ctrl;
  assert.equal(state(host).box.layers[1].stale, true);
  // A duplicate carries the switch but isn't on the list.
  const copy = sub.duplicate();
  copy.name = 'Subtitle 2';
  comp.select(copy);
  assert.deepEqual(state(host), { box: null, orphans: ['Subtitle 2'] });
  comp.select(box, copy);
  assert.deepEqual(state(host).orphans, ['Subtitle 2']);
  comp.select(box);
  assert.equal(state(host).orphans, undefined);
});

test('Off at the playhead says the box keeps the layer\'s space; Remove skips a locked box', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub]);
  comp.time = 3;
  comp.select(sub);
  assert.match(host.api.hostRun('off', {}), /^ok:Subtitle is out from here on\. The box keeps its space until another layer comes in/);
  assert.equal(host.api.hostRun('on', {}), 'ok');
  // At its in point, Off just sets the switch: nothing held, no note.
  comp.time = 0;
  comp.select(title);
  assert.equal(host.api.hostRun('off', {}), 'ok');
  box.locked = true;
  comp.select(sub);
  assert.equal(host.api.hostRun('remove', {}), 'ok');
  assert.deepEqual(host.alerts, ['Skipped (locked): AutoBox 1\n\nUnlock it to change it.']);
  box.locked = false;
  assert.deepEqual(listNames(box), ['Title', 'Subtitle']);
});

test('a deleted layer leaves its Layer control at None; the next change to the box drops it', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const extra = comp.layers.addText('Extra', { position: [200, 450], rect: { left: 0, top: -30, width: 200, height: 36 } });
  const box = create(host, comp, [title, sub, extra]);
  extra.remove();
  assert.deepEqual(listNames(box), [null, 'Title', 'Subtitle'], 'None until the box is touched');
  near(box.boxRect(1).h, 136 + 2 * 32 - 60 + 60, 'the box still fits the others');
  comp.select(box);
  host.api.hostRun('apply', settings(host));
  assert.deepEqual(listNames(box), ['Title', 'Subtitle']);
  const c = comp.layers.addText('C', { position: [200, 450], rect: { left: 0, top: -30, width: 200, height: 36 } });
  const d = comp.layers.addText('D', { position: [200, 500], rect: { left: 0, top: -30, width: 200, height: 36 } });
  comp.select(box, c, d);
  host.api.hostRun('add', settings(host));
  c.remove();
  comp.select(box, d);
  host.api.hostRun('remove', {});
  assert.deepEqual(listNames(box), ['Title', 'Subtitle']);
});
