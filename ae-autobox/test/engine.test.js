'use strict';
// AutoBox 3.1: the box over time.
//
// What counts is each listed layer's In Box switch and its in and out points,
// nothing else. The box fits each layer where its keyframes leave it (its rest
// pose) and morphs when a switch flips. Scenarios from the 3.0 suite animate
// first, then run Auto Keys (or make the box after animating): Auto Keys keys
// the switches the way 3.0 read the animation, so the box behaves as it did.
//
// Never assert.equal on layers or boxes: a failure would print the whole comp.

const test = require('node:test');
const {
  assert, createHost, Prop, smooth, near, settings, scene, create, keys, slide, rect, item, titleBox, cut, jumps,
  maxStep, textComp, sameLayer, listNames, switchOf, keySwitch, autoKeys,
} = require('./helpers');

const back = (f) => 1 + 2.7 * Math.pow(f - 1, 3) + 1.7 * Math.pow(f - 1, 2); // easeOutBack
const size = (box, t) => [rect(box, t).w, rect(box, t).h];
const edges = (r) => [r.l, r.t, r.r, r.b];

// The keys on a layer's switch, as [[time, 0 | 1], ...] (times to the frame).
function switchKeys(layer) {
  const p = switchOf(layer);
  assert.ok(p, `${layer.name} has an In Box switch`);
  return p.s.keys.map((k) => [Math.round(k.t * 30) / 30, k.v]);
}
function keyedAs(layer, expected, msg) {
  const got = switchKeys(layer);
  assert.equal(got.length, expected.length, `${msg || layer.name}: ${JSON.stringify(got)}`);
  expected.forEach(([t, v], i) => {
    near(got[i][0], t, `${msg || layer.name}: key ${i + 1} time`);
    assert.equal(got[i][1], v, `${msg || layer.name}: key ${i + 1} value`);
  });
}
// No keys: on (or off) for the layer's whole life.
function unkeyed(layer, on, msg) {
  const p = switchOf(layer);
  assert.ok(p, `${layer.name} has an In Box switch`);
  assert.equal(p.numKeys, 0, `${msg || layer.name}: no keys`);
  assert.equal(p.s.value, on ? 1 : 0, `${msg || layer.name}: ${on ? 'on' : 'off'}`);
}
// The box's comp bounds equal the layers' comp bounds plus padding.
function fits(box, layers, pad, t, msg) {
  const b = box.boxCompBounds(t), u = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity };
  layers.forEach((l) => {
    const c = l.compBounds(t);
    u.l = Math.min(u.l, c.l); u.t = Math.min(u.t, c.t); u.r = Math.max(u.r, c.r); u.b = Math.max(u.b, c.b);
  });
  near(edges(b), [u.l - pad, u.t - pad, u.r + pad, u.b + pad], msg);
}
function errors(box) {
  return box.rectShapes()[0].children.map((c) => c.expressionError).filter(Boolean);
}

// ---------------------------------------------------------------------------
// From the 3.0 suite: animate, then Auto Keys
// ---------------------------------------------------------------------------
test('layers with no keyframes are there from the first frame, and their switch has no keys', () => {
  const { box, title } = titleBox();
  unkeyed(title, true);
  for (const t of [0, 2, 9]) near(size(box, t), [440, 100], `at ${t}`);
});

test('a layer sliding in: Auto Keys switches it on at the slide and off at the exit; the box grows on its curve and holds', () => {
  const { host, comp, box, title } = titleBox();
  slide(title, [[1, 0, 200, smooth], [1.5, 0, 0], [3, 0, 0, smooth], [3.5, 0, -200]]);
  autoKeys(host, comp, box);
  keyedAs(title, [[0, 0], [1, 1], [3, 0]]);
  const full = rect(box, 2);
  near([full.w, full.h], [440, 100]);
  near(size(box, 0.5), [0, 0], 'nothing before it comes in');
  for (const t of [1.1, 1.25, 1.4]) {
    const p = smooth((t - 1) / 0.5);
    near(edges(rect(box, t)), [full.l, full.b - 100 * p, full.r, full.b], `rising from the bottom edge at ${t}`);
  }
  for (const t of [3.2, 3.5, 6]) near(size(box, t), [440, 100], `holds while it leaves (${t})`);
});

test('Grow From: Box Anchor, Snap, and Motion for slides, scale-ins and fades', () => {
  let { host, comp, box, title } = titleBox({ anchor: 4, growFrom: 2 });
  slide(title, [[0, 0, 100], [1, 0, 0]]);
  autoKeys(host, comp, box);
  let full = rect(box, 2), half = rect(box, 0.5);
  near(edges(half), [full.l, full.t + 25, full.l + 220, full.b - 25], 'Box Anchor Left: from the middle of the left edge');
  box.setEffect('Grow From', 3);
  near(size(box, 0), [440, 100], 'Snap: there as the move starts');
  ({ host, comp, box, title } = titleBox());
  slide(title, [[0, -500, 0], [1, 0, 0]]);
  autoKeys(host, comp, box);
  full = rect(box, 2);
  half = rect(box, 0.5);
  near(edges(half), [full.l, full.t, full.l + 220, full.b], 'from the left, for a layer coming from the left');
  ({ host, comp, box, title } = titleBox());
  title.tprop('ADBE Anchor Point').s.value = [100, -30, 0];
  keys(title.tprop('ADBE Scale'), [[0, [0, 0, 100]], [1, [100, 100, 100]]]);
  autoKeys(host, comp, box);
  full = rect(box, 2);
  half = rect(box, 0.5);
  const ax = full.l + 20 + 100, ay = full.t + 20 + 20; // the title's anchor in the box
  near(edges(half), [(ax + full.l) / 2, (ay + full.t) / 2, (ax + full.r) / 2, (ay + full.b) / 2], 'from the point it scales from');
  ({ host, comp, box, title } = titleBox());
  keys(title.tprop('ADBE Opacity'), [[1, 0], [2, 100]]);
  autoKeys(host, comp, box);
  keyedAs(title, [[0, 0], [1, 1]]);
  near(rect(box, 0.99).w, 0);
  near(size(box, 1), [440, 100], 'a fade finds the box already there');
});

test('a layer on screen from the first frame that only leaves is in from the start', () => {
  const { host, comp, box, title } = titleBox();
  slide(title, [[2, 0, 0, smooth], [2.5, 0, -150]]);
  autoKeys(host, comp, box);
  keyedAs(title, [[0, 1], [2, 0]]);
  for (const t of [0, 1, 2.2, 4]) near(size(box, t), [440, 100], `at ${t}`);
});

test('text swap: the incoming layer replaces the outgoing one on its own curve', () => {
  for (const lag of [0, 0.1, -0.1]) {
    const host = createHost();
    const comp = host.newComp({ duration: 10 });
    const b = comp.layers.addText('Second, much longer line', { position: [200, 300], rect: { left: 0, top: -50, width: 700, height: 60 } });
    const a = comp.layers.addText('First', { position: [200, 300], rect: { left: 0, top: -50, width: 300, height: 60 } });
    const box = create(host, comp, [a, b], { padding: 20, anchor: 5 });
    slide(a, [[0, 0, 100, smooth], [0.5, 0, 0], [2, 0, 0, smooth], [2.5, 0, -100]]);
    slide(b, [[2 + lag, 0, 100, smooth], [2.5 + lag, 0, 0]]);
    autoKeys(host, comp, box);
    keyedAs(a, [[0, 1], [2, 0]], `${lag}: A`);
    keyedAs(b, [[0, 0], [2 + lag, 1]], `${lag}: B`);
    near(rect(box, 1).w, 340, `${lag}: A only`);
    near(rect(box, 2 + Math.min(lag, 0)).w, 340, `${lag}: still A as the swap starts`);
    near(rect(box, 2.25 + lag).w, 340 + (740 - 340) * smooth(0.5), `${lag}: halfway on B's curve`);
    near(rect(box, 3).w, 740, `${lag}: B only, A is gone`);
  }
  // A static first line swapped out (on screen from frame 0, no entrance).
  const host = createHost();
  const comp = host.newComp({ duration: 10 });
  const b = comp.layers.addText('B', { position: [200, 300], rect: { left: 0, top: -50, width: 300, height: 60 } });
  const a = comp.layers.addText('A', { position: [200, 300], rect: { left: 0, top: -50, width: 700, height: 60 } });
  const box = create(host, comp, [a, b], { padding: 20, anchor: 1 });
  slide(a, [[2, 0, 0, smooth], [2.5, 0, -100]]);
  slide(b, [[0, 0, 100], [2, 0, 100, smooth], [2.5, 0, 0]]);
  autoKeys(host, comp, box);
  near(rect(box, 1).w, 740, 'A is in from the start');
  near(rect(box, 2.25).w, 740 - 400 * smooth(0.5));
  near(rect(box, 3).w, 340);
});

test('a staggered list builds smoothly, each line on its own curve, and the box holds when they all leave', () => {
  const build = (gap, reverse) => {
    const host = createHost();
    const comp = host.newComp({ duration: 10 });
    const lines = [];
    for (let i = 3; i >= 0; i--) {
      lines.unshift(comp.layers.addText(`Line ${i}`, { position: [200, 300 + i * 50], rect: { left: 0, top: -40, width: 300 + i * 50, height: 40 } }));
    }
    if (reverse) lines.slice().reverse().forEach((l) => l.moveToBeginning());
    const box = create(host, comp, lines, { padding: 10, anchor: 1 });
    lines.forEach((l, i) => slide(l, [[i * gap, -600, 0, smooth], [i * gap + 0.4, 0, 0], [5, 0, 0], [5.4, 600, 0]]));
    autoKeys(host, comp, box);
    return { box, lines };
  };
  // One after the other: the box fits each line as it lands.
  const { box, lines } = build(0.5);
  keyedAs(lines[2], [[0, 0], [1, 1], [5, 0]]);
  for (let i = 0; i < 4; i++) {
    const t = i * 0.5 + 0.4;
    near(size(box, t), [320 + i * 50, 60 + i * 50], `line ${i} in`);
  }
  near(size(box, 6), [470, 210], 'holds after they all leave');
  // Overlapping: no jumps, a landed line is never cut, and the layer order
  // doesn't change anything.
  const a = build(0.15), b = build(0.15, true);
  let prev = rect(a.box, 1 / 30);
  for (let f = 2; f <= 30; f++) {
    const t = f / 30, r = rect(a.box, t), r2 = rect(b.box, t);
    assert.ok(Math.abs(r.w - prev.w) < 60 && Math.abs(r.h - prev.h) < 25, `no jumps (frame ${f})`);
    near(edges(r), edges(r2), `same box whatever the layer order (frame ${f})`);
    a.lines.forEach((l, i) => {
      if (t >= i * 0.15 + 0.4) near(cut(a.box, l, t), 0, `line ${i} inside once landed (frame ${f})`);
    });
    prev = r;
  }
  near(size(a.box, 1), [470, 210], 'all four in');
});

test('a layer that appears without keyframes: the box is ready over Morph Time, with Morph Ease', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  sub.inPoint = 2;
  const box = create(host, comp, [title, sub], { padding: 0, anchor: 1, morphTime: 0.5, morphEase: 1 });
  unkeyed(sub, true, 'its in point is enough');
  near(rect(box, 1).h, 60, 'title only');
  near(rect(box, 1.75).h, 60 + 76 * 0.5, 'linear, halfway');
  near(rect(box, 2).h, 136, 'ready when it appears');
  box.setEffect('Morph Ease', 4);
  near(rect(box, 1.625).h, 60 + 76 * (4 * 0.25 * 0.25 * 0.25), 'ease in out');
  box.setEffect('Morph Time', 0);
  near(rect(box, 1.99).h, 60);
  near(rect(box, 2).h, 136, 'Morph Time 0 snaps');
});

test('a layer\'s out point takes it out (the box holds); the next layer in replaces it', () => {
  const host = createHost();
  const comp = host.newComp({ duration: 10 });
  const b = comp.layers.addText('B', { position: [200, 300], rect: { left: 0, top: -50, width: 700, height: 60 }, inPoint: 4 });
  const a = comp.layers.addText('A', { position: [200, 300], rect: { left: 0, top: -50, width: 300, height: 60 }, outPoint: 3 });
  const box = create(host, comp, [a, b], { padding: 0, anchor: 1, morphTime: 0.5, morphEase: 1 });
  unkeyed(b, true);
  near(rect(box, 1).w, 300);
  near(rect(box, 3.4).w, 300, 'A is gone, the box holds');
  near(rect(box, 3.75).w, 500, 'gets ready for B');
  near(rect(box, 5).w, 700);
});

test('When Empty: Collapse shrinks the box away with the last layer out, the way it leaves', () => {
  const { host, comp, box, title } = titleBox({ whenEmpty: 2 });
  slide(title, [[0, 0, 100], [0.5, 0, 0], [3, 0, 0, smooth], [3.5, 0, -150]]);
  autoKeys(host, comp, box);
  keyedAs(title, [[0, 1], [3, 0]]);
  const full = rect(box, 2);
  const r = rect(box, 3.25), p = smooth(0.5);
  near(edges(r), [full.l, full.t, full.r, full.b - 100 * p], 'shrinks toward the top, the way it leaves');
  near(rect(box, 4).h, 0);
});

test('Auto Keys gives a layer that is in until its out point no keys', () => {
  const host = createHost();
  const comp = host.newComp({ duration: 10 });
  const b = comp.layers.addText('B', { position: [200, 400], rect: { left: 0, top: -50, width: 300, height: 60 } });
  const a = comp.layers.addText('A', { position: [200, 300], rect: { left: 0, top: -50, width: 300, height: 60 }, outPoint: 3 });
  create(host, comp, [a, b], { padding: 0, anchor: 1 });
  unkeyed(a, true);
});

test('a box trimmed to start later is there from its first frame', () => {
  const { box, title } = titleBox({ morphTime: 0.5, morphEase: 1 });
  box.inPoint = 2;
  near(size(box, 2), [440, 100], 'on since before the box: there at once');
  keySwitch(title, [[0, 0], [2, 1]]);
  near(size(box, 2), [440, 100], 'on as the box starts: there at once');
});

test('moves while on (a nudge, a pulse, a slow drift) reposition the box; back-to-back keys stay separate', () => {
  let { host, comp, box, title } = titleBox({ anchor: 1 });
  // in 0..0.5, nudge 60px right at 2..3, out 6..6.5
  slide(title, [[0, 0, 100], [0.5, 0, 0], [2, 0, 0, smooth], [3, 60, 0], [6, 60, 0], [6.5, 60, -200]]);
  autoKeys(host, comp, box);
  keyedAs(title, [[0, 1], [6, 0]]);
  const a = rect(box, 1);
  near(rect(box, 4).l - a.l, 60, 'follows the nudge');
  near(rect(box, 2.5).l - a.l, 60 * smooth(0.5), 'on its curve');
  near(rect(box, 7).l, a.l + 60, 'holds after the exit');
  // A pulse while in: the box breathes with it.
  ({ host, comp, box, title } = titleBox());
  title.tprop('ADBE Anchor Point').s.value = [200, -20, 0];
  keys(title.tprop('ADBE Scale'), [[2, [100, 100, 100]], [2.2, [120, 120, 100]], [2.4, [100, 100, 100]]]);
  autoKeys(host, comp, box);
  unkeyed(title, true, 'a pulse is no entrance');
  near(rect(box, 1).w, 440);
  near(rect(box, 2.2).w, 520);
  near(rect(box, 3).w, 440);
  // A slow drift that starts after the box is up: the box drifts along.
  ({ host, comp, box, title } = titleBox({ anchor: 1 }));
  slide(title, [[1, 0, 0], [9, 120, 0]]);
  autoKeys(host, comp, box);
  unkeyed(title, true, 'a drift is no entrance');
  near(rect(box, 0).w, 440);
  near(rect(box, 5).l - rect(box, 0).l, 60);
  near(rect(box, 9.5).l - rect(box, 0).l, 120);
  // Keys back to back: in 0..0.5, a push 0.5..3, out 3..3.5.
  ({ host, comp, box, title } = titleBox({ anchor: 1 }));
  slide(title, [[0, 0, 100], [0.5, 0, 0], [3, 30, 0], [3.5, 30, -200]]);
  autoKeys(host, comp, box);
  keyedAs(title, [[0, 1], [3, 0]]);
  near(size(box, 0.5), [440, 100], 'in after the slide, not after the whole chain');
  near(rect(box, 3).l - rect(box, 0.5).l, 30);
  near(rect(box, 4).l - rect(box, 0.5).l, 30, 'out at 3: holds');
});

test('a layer switching off while another is still coming in drops out of that morph', () => {
  const host = createHost();
  const comp = host.newComp({ duration: 10 });
  const b = comp.layers.addText('B', { position: [200, 360], rect: { left: 0, top: -40, width: 200, height: 40 } });
  const a = comp.layers.addText('A', { position: [200, 300], rect: { left: 0, top: -40, width: 600, height: 40 } });
  const box = create(host, comp, [a, b], { padding: 0, anchor: 1 });
  slide(a, [[0, 0, 100], [0.5, 0, 0], [2.8, 0, 0], [3.3, 0, -300]]);
  slide(b, [[1, 0, 300], [3, 0, 0]]);
  autoKeys(host, comp, box);
  keyedAs(a, [[0, 1], [2.8, 0]]);
  keyedAs(b, [[0, 0], [1, 1]]);
  near(rect(box, 2).w, 600, 'A is still there: the box keeps it while B comes in');
  near(rect(box, 3.5).w, 200, 'B only, once A has gone');
  assert.ok(rect(box, 2.9).w < 600 && rect(box, 2.9).w > 200, 'refits on what is left of B\'s curve');
});

test('overshoot in a layer\'s curve can enlarge the box but never cut a layer', () => {
  const host = createHost();
  const comp = host.newComp({ duration: 10 });
  const b = comp.layers.addText('B', { position: [200, 300], rect: { left: 0, top: -50, width: 200, height: 60 } });
  const a = comp.layers.addText('A', { position: [200, 300], rect: { left: 0, top: -50, width: 600, height: 60 } });
  const box = create(host, comp, [a, b], { padding: 0, anchor: 1 });
  slide(a, [[0, 0, 0], [2, 0, 0, smooth], [2.5, 0, -100]]);
  slide(b, [[0, 0, 100], [2, 0, 100, back], [2.6, 0, 0]]);
  autoKeys(host, comp, box);
  for (let f = 60; f <= 80; f++) {
    const t = f / 30;
    assert.ok(rect(box, t).w >= 200 - 1e-6, `B (200 wide) never cut at ${t.toFixed(2)}`);
  }
  near(rect(box, 3).w, 200);
});

test('overshoot in the layer\'s curve: a scale pop', () => {
  const { host, comp, box, title } = titleBox();
  title.tprop('ADBE Anchor Point').s.value = [200, -20, 0];
  keys(title.tprop('ADBE Scale'), [[0, [0, 0, 100]], [0.3, [110, 110, 100]], [0.5, [100, 100, 100]]]);
  autoKeys(host, comp, box);
  near(rect(box, 0.3).w, 400 * 1.1 + 40, 'fits the layer at its biggest');
  near(rect(box, 1).w, 440);
});

test('a hold-key jump in: Auto Keys switches it on at the jump; the box is ready when it lands', () => {
  const { host, comp, box, title } = titleBox({ anchor: 1, morphTime: 0.5, morphEase: 1 });
  slide(title, [[1, 0, 300, 'hold'], [2, 0, 0]]);
  autoKeys(host, comp, box);
  keyedAs(title, [[0, 0], [2, 1]]);
  near(rect(box, 1.4).w, 0, 'nothing yet');
  near(rect(box, 1.75).w, 220, 'growing over Morph Time');
  near(size(box, 2), [440, 100], 'ready as it lands');
});

test('keyframed Source Text: the box makes room for the new text', () => {
  const host = createHost();
  const comp = host.newComp({ duration: 10 });
  const title = comp.layers.addText('Title', {
    position: [200, 300], textKeys: [0, 2],
    rect: (t) => (t < 2 ? { left: 0, top: -50, width: 400, height: 60 } : { left: 0, top: -50, width: 600, height: 60 }),
  });
  const box = create(host, comp, [title], { padding: 0, anchor: 1, morphTime: 0.5, morphEase: 1 });
  unkeyed(title, true, 'a text change is no entrance');
  near(rect(box, 1).w, 400);
  near(rect(box, 1.75).w, 500, 'grows ahead of the new text');
  near(rect(box, 2).w, 600);
  // Slid 1s along the timeline: still measured at the right time.
  title.startTime = 1;
  title.rect = (t) => (t < 3 ? { left: 0, top: -50, width: 400, height: 60 } : { left: 0, top: -50, width: 600, height: 60 });
  title.textKeys = [1, 3];
  near(rect(box, 2).w, 400);
  near(rect(box, 3).w, 600);
  // Shrinking text: the box waits for the change, then shrinks.
  title.startTime = 0;
  title.textKeys = [0, 2];
  title.rect = (t) => (t < 2 ? { left: 0, top: -50, width: 600, height: 60 } : { left: 0, top: -50, width: 400, height: 60 });
  near(rect(box, 1.9).w, 600);
  near(rect(box, 2.25).w, 500);
});

test('a text animator reveal drives the box, from the start of the line', () => {
  const { host, comp, box, title } = titleBox({ anchor: 1 });
  const sel = title.addAnimator();
  keys(sel.end, [[1, 0, smooth], [2, 100]]);
  autoKeys(host, comp, box);
  keyedAs(title, [[0, 0], [1, 1]]);
  near(rect(box, 0.5).w, 0);
  const full = rect(box, 3), r = rect(box, 1.5);
  near(edges(r), [full.l, full.t, full.l + 440 * smooth(0.5), full.b]);
});

test('layers moved by expressions are followed frame by frame', () => {
  const { box, title } = titleBox({ anchor: 1 });
  title.tprop('ADBE Position').s.expression = '[value[0] + time * 10, value[1]]';
  near(rect(box, 3).l - rect(box, 0).l, 30);
  for (const t of [0, 1.5, 7]) fits(box, [title], 20, t, `wraps it at ${t}`);
});

test('separated position dimensions: a Y Position slide comes in on its curve', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub], { padding: 0, anchor: 1 });
  const pos = sub.tprop('ADBE Position');
  pos.dimensionsSeparated = true;
  const y = sub.tprop('ADBE Position_1').value;
  keys(sub.tprop('ADBE Position_1'), [[1, y + 300, smooth], [2, y]]);
  autoKeys(host, comp, box);
  keyedAs(sub, [[0, 0], [1, 1]]);
  near(rect(box, 0.5).h, 60, 'subtitle not in yet');
  near(rect(box, 1.5).h, 60 + 76 * smooth(0.5));
  near(rect(box, 3).h, 136);
});

test('Freeze holds the box, then eases back; Freeze with no keys locks the settled box', () => {
  const { box, title } = titleBox({ anchor: 1, morphTime: 0.5, morphEase: 1 });
  const freeze = box.effectsState.children.find((e) => e.name === 'Freeze').children[0];
  title.textKeys = [0, 2];
  title.rect = (t) => (t < 2 ? { left: 0, top: -50, width: 400, height: 60 } : { left: 0, top: -50, width: 600, height: 60 });
  keys(freeze, [[0, 0], [1, 1], [3, 0]]);
  near(rect(box, 2.6).w, 440, 'frozen at its 1s shape');
  near(rect(box, 3.25).w, 440 + 200 * 0.5, 'eases back over Morph Time');
  near(rect(box, 4).w, 640);
  // Two runs close together: no jump.
  keys(freeze, [[0, 0], [1, 1], [2.1, 0], [2.3, 1], [3, 0]]);
  let prev = rect(box, 2).w;
  for (let f = 61; f <= 100; f++) {
    const w = rect(box, f / 30).w;
    assert.ok(Math.abs(w - prev) < 40, `no jump at frame ${f}`);
    prev = w;
  }
  // Frozen from the start: holds the shape it has when Freeze turns off.
  keys(freeze, [[0, 1], [2.5, 0]]);
  near(rect(box, 0.5).w, 640);
  // No keys: the box is locked at its settled shape.
  slide(title, [[1, 0, 200], [1.5, 0, 0]]);
  keys(freeze, []);
  freeze.value = 1;
  for (const t of [0, 1.2, 5]) near(rect(box, t).w, 640, `locked at ${t}`);
});

test('Freeze holds through a switch flip, then eases to the layers that are on', () => {
  const host = createHost();
  const { comp, L } = textComp(host, [['A', 200, 300, 300, 60], ['B', 200, 300, 700, 60]]);
  const box = create(host, comp, [L.A, L.B], { padding: 0, anchor: 1, morphTime: 0.5, morphEase: 1 });
  keySwitch(L.A, [[0, 1], [2, 0]]);
  keySwitch(L.B, [[0, 0], [2, 1]]);
  near(rect(box, 3).w, 700, 'without Freeze: B');
  box.setEffect('Freeze', 0);
  keys(new Prop(box.effectsState.children.find((e) => e.name === 'Freeze').children[0]), [[0, 0], [1, 1], [4, 0]]);
  near(rect(box, 3).w, 300, 'frozen at A');
  near(rect(box, 4.25).w, 500, 'eases back');
  near(rect(box, 5).w, 700);
});

test('Freeze with no keys holds the box as it is at the end, whatever the current time', () => {
  const host = createHost();
  const { comp, L } = textComp(host, [['Title', 600, 300, 400, 60]]);
  const box = create(host, comp, [L.Title], { padding: 20, anchor: 1 });
  L.Title.tprop('ADBE Position').s.expression = '[value[0] + time * 10, value[1]]';
  box.setEffect('Freeze', 1);
  const end = rect(box, 10);
  assert.ok(Math.abs(end.l - 100) < 1, `near the layer's last place (${end.l})`);
  for (const t of [0, 5]) near([rect(box, t).l, rect(box, t).w], [end.l, end.w], `same at ${t}`);
});

test('nested boxes: a box listed in a box is followed frame by frame, on its layers\' curves', () => {
  const host = createHost();
  const comp = host.newComp({ duration: 10 });
  const sub = comp.layers.addText('Subtitle', { position: [220, 380], rect: { left: 0, top: -30, width: 100, height: 36 } });
  const icon = comp.layers.addShapeMember('Icon', { position: [200, 280], rect: { left: 0, top: -40, width: 40, height: 40 } });
  const title = comp.layers.addText('Title', { position: [260, 280], rect: { left: 0, top: -40, width: 300, height: 40 } });
  const inner = create(host, comp, [icon, title], { padding: 10, anchor: 1, strokeWidth: 4 });
  const outer = create(host, comp, [inner, sub], { padding: 20, anchor: 1 });
  assert.deepEqual(listNames(outer), [inner.name, 'Subtitle']);
  assert.equal(inner.parent, null, 'nothing is parented');
  assert.equal(icon.parent, null);
  const ib = inner.boxCompBounds(1), ob = outer.boxCompBounds(1);
  near([ob.l, ob.t, ob.r], [ib.l - 2 - 20, ib.t - 2 - 20, ib.r + 2 + 20], 'outer = inner + its stroke + padding');
  // The title slides into the inner box: both boxes grow on its curve.
  slide(title, [[1, 0, 100, smooth], [2, 0, 0]]);
  comp.select(title);
  host.confirmAnswer = true;
  assert.match(host.api.hostRun('autokeys', {}), /^ok:In Box keyed from the animation of Title/);
  const iw = (t) => inner.boxRect(t).w, ow = (t) => outer.boxRect(t).w;
  near(iw(1.25) - iw(1), 320 * smooth(0.25), 'the inner box grows on the title\'s curve');
  near(ow(2) - iw(2), 44);
  for (let f = 15; f <= 75; f += 5) {
    const i2 = inner.boxCompBounds(f / 30), o2 = outer.boxCompBounds(f / 30);
    near([o2.l, o2.r], [Math.min(i2.l - 2, sub.compBounds(f / 30).l) - 20, Math.max(i2.r + 2, sub.compBounds(f / 30).r) + 20], `wraps the inner box every frame (${f})`);
  }
  for (const l of [inner, outer]) assert.deepEqual(errors(l), [], `${l.name} has no expression errors`);
});

test('an empty inner box adds nothing to the outer box', () => {
  const host = createHost();
  const { comp, L } = textComp(host, [['Title', 260, 280, 300, 40], ['Subtitle', 220, 380, 100, 36]]);
  const inner = create(host, comp, [L.Title], { padding: 10, anchor: 1 });
  const outer = create(host, comp, [inner, L.Subtitle], { padding: 20, anchor: 1 });
  keySwitch(L.Title, [[0, 1], [2, 0]]);
  inner.setEffect('When Empty', 2);
  near(outer.boxRect(1).w, 390, 'the inner box and the subtitle');
  near(outer.boxRect(5).w, 140, 'just the subtitle once the inner box has collapsed');
  L.Title.remove();
  near(outer.boxRect(1).w, 140, 'just the subtitle when the inner box lists nothing');
});

test('an empty inner box with a stroke adds nothing to the outer box', () => {
  const host = createHost();
  const { comp, L } = textComp(host, [['Title', 260, 280, 300, 40], ['Subtitle', 220, 380, 100, 36]]);
  const inner = create(host, comp, [L.Title], { padding: 10, anchor: 1, strokeWidth: 4 });
  const outer = create(host, comp, [inner, L.Subtitle], { padding: 20, anchor: 1 });
  L.Title.remove();
  near(outer.boxRect(1).w, 140, 'just the subtitle');
});

test('Auto Keys on a selected nested box keys that box\'s own layers', () => {
  const host = createHost();
  const { comp, L } = textComp(host, [['Title', 200, 300, 300, 40], ['Sub', 200, 380, 100, 36]]);
  const inner = create(host, comp, [L.Title], { padding: 10, anchor: 1 });
  create(host, comp, [inner, L.Sub], { padding: 20, anchor: 1 });
  slide(L.Title, [[1, 0, 100, smooth], [2, 0, 0]]);
  autoKeys(host, comp, inner);
  keyedAs(L.Title, [[0, 0], [1, 1]]);
});

test('scaled members, and a box layer you scale or turn: the rect still fits its layers, in the box\'s own space', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  sub.remove();
  title.tprop('ADBE Scale').s.value = [50, 50, 100];
  const box = create(host, comp, [title], { padding: 10, anchor: 1 });
  near(size(box, 0), [220, 50]);
  // The title isn't parented to the box: scaling the box scales its padding,
  // not the title, so the rect shrinks to fit the same title.
  box.tprop('ADBE Scale').s.value = [200, 200, 100];
  near(size(box, 0), [120, 35], 'the title in the box\'s space, plus padding');
  near(cut(box, title, 0), 0);
  box.tprop('ADBE Rotate Z').s.value = 30;
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
  near(size(box, 0), [(200 * c + 30 * s) / 2 + 20, (200 * s + 30 * c) / 2 + 20], 'the turned title\'s bounds, in the box\'s space');
  near(cut(box, title, 0), 0);
  assert.deepEqual(errors(box), []);
});

test('tracking data (dense keyframes) is followed frame by frame', () => {
  const { box, title } = titleBox({ anchor: 1 });
  const home = title.tprop('ADBE Position').valueAtTime(0, true);
  const list = [];
  for (let f = 0; f <= 60; f++) list.push([f / 30, [home[0] + 40 * Math.sin(f / 5), home[1], 0]]);
  keys(title.tprop('ADBE Position'), list);
  for (const t of [0, 0.5, 1.2, 2]) fits(box, [title], 20, t, `wraps it at ${t}`);
});

// ---------------------------------------------------------------------------
// From the 3.0 suite: cases from the final review
// ---------------------------------------------------------------------------
test('a fade, scale or axis shorter than the slide it comes with: fitted where the layer settles', () => {
  for (const kind of ['fade', 'scale', 'axis']) {
    const host = createHost();
    const { comp, L } = textComp(host, [['Title', 200, 300, 400, 60]]);
    const t = L.Title;
    const box = create(host, comp, [t], { padding: 20, anchor: 1 });
    if (kind === 'axis') {
      t.tprop('ADBE Position').dimensionsSeparated = true;
      keys(t.tprop('ADBE Position_0'), [[0, -700, smooth], [0.4, 200]]);
      keys(t.tprop('ADBE Position_1'), [[0, 700, smooth], [0.8, 300]]);
    } else {
      slide(t, [[0, 0, 400, smooth], [0.667, 0, 0]]);
      if (kind === 'fade') keys(t.tprop('ADBE Opacity'), [[0, 0], [0.2, 100]]);
      else keys(t.tprop('ADBE Scale'), [[0, [0, 0, 100]], [0.2, [100, 100, 100]]]);
    }
    autoKeys(host, comp, box);
    for (const at of [1, 3]) near(cut(box, t, at), 0, `${kind}: inside at ${at}`);
  }
});

test('an out point takes a layer out even when the next one is elsewhere; Collapse shrinks at the out point', () => {
  for (const whenEmpty of [1, 2]) {
    const host = createHost();
    const { comp, L } = textComp(host, [['A', 200, 300, 700, 60, { outPoint: 3 }], ['B', 200, 500, 300, 60, { inPoint: 4 }]]);
    const box = create(host, comp, [L.A, L.B], { padding: 0, anchor: 1, whenEmpty });
    near(rect(box, 1).w, 700);
    if (whenEmpty === 1) near(rect(box, 3.5).w, 700, 'held');
    else near(rect(box, 3.5).w, 0, 'collapsed');
    for (const t of [5, 8]) near(size(box, t), [300, 60], `B only at ${t}`);
  }
});

test('an entrance through a middle key (two legs, an arc) ends fitted where the layer lands', () => {
  for (const legs of [[[0, -900, 0, smooth], [0.3, -400, 0, smooth], [0.6, 0, 0]], [[0, -600, 300, smooth], [0.4, -300, -80, smooth], [0.8, 0, 0]]]) {
    const host = createHost();
    const { comp, L } = textComp(host, [['Title', 600, 300, 400, 60]]);
    const box = create(host, comp, [L.Title], { padding: 20, anchor: 1 });
    slide(L.Title, legs);
    autoKeys(host, comp, box);
    for (const t of [1, 3]) near(cut(box, L.Title, t), 0, `inside at ${t}`);
    near(size(box, 1), [440, 100]);
  }
});

test('a layer whose head is trimmed past its keys is in from its in point', () => {
  const host = createHost();
  const { comp, L } = textComp(host, [['A', 200, 300, 700, 60, { inPoint: 2 }], ['Sub', 200, 400, 300, 36]]);
  const box = create(host, comp, [L.A, L.Sub], { padding: 0, anchor: 1 });
  slide(L.A, [[0, 0, 300, smooth], [0.5, 0, 0]]);
  autoKeys(host, comp, box);
  unkeyed(L.A, true);
  near(rect(box, 1).w, 300, 'not yet');
  for (const t of [2, 3, 6]) near(cut(box, L.A, t), 0, `in at ${t}`);
});

test('a layer that lands before a slower one is never cut', () => {
  // A layer without keys appearing while another slides in slowly.
  let host = createHost();
  let { comp, L } = textComp(host, [['C', 200, 300, 200, 44], ['A', 200, 380, 600, 44], ['B', 200, 460, 400, 44, { inPoint: 1.2 }]], 8);
  let box = create(host, comp, [L.C, L.A, L.B], { padding: 10, anchor: 1 });
  slide(L.A, [[1, -900, 0, smooth], [1.6, 0, 0]]);
  autoKeys(host, comp, box);
  for (const t of [1.2, 1.3, 1.4, 2]) near(cut(box, L.B, t), 0, `B inside at ${t}`);
  near(jumps(box, 0.5, 2), 0, 'no jumps');
  // A fast line landing under a slow one.
  host = createHost();
  ({ comp, L } = textComp(host, [['Line 0', 200, 300, 600, 44], ['Line 1', 200, 370, 300, 44]], 8));
  box = create(host, comp, [L['Line 0'], L['Line 1']], { padding: 10, anchor: 1 });
  slide(L['Line 0'], [[0, -900, 0, smooth], [1.2, 0, 0]]);
  slide(L['Line 1'], [[0.2, -900, 0, smooth], [0.4, 0, 0]]);
  autoKeys(host, comp, box);
  for (const t of [0.4, 0.5, 0.6, 0.8]) near(cut(box, L['Line 1'], t), 0, `Line 1 inside at ${t}`);
});

test('a list rising into place line by line (a matte reveal) fits every line', () => {
  const host = createHost();
  const comp = host.newComp({ duration: 8 });
  const lines = [];
  for (let i = 4; i >= 0; i--) lines.unshift(comp.layers.addText(`Line ${i}`, { position: [700, 300 + i * 70], rect: { left: 0, top: -40, width: 300 + i * 40, height: 44 } }));
  const box = create(host, comp, lines, { padding: 16, anchor: 1 });
  lines.forEach((l, i) => slide(l, [[0.2 + i * 0.4, 0, 60, smooth], [0.6 + i * 0.4, 0, 0]]));
  autoKeys(host, comp, box);
  near(rect(box, 0.1).w, 0, 'nothing in before the first line rises');
  lines.forEach((l, i) => {
    for (const t of [0.61 + i * 0.4, 3, 5]) near(cut(box, l, t), 0, `line ${i} at ${t}`);
  });
});

test('nothing shows before the first layer comes in, even when a later one gets ready early', () => {
  const host = createHost();
  const { comp, L } = textComp(host, [['A', 200, 300, 500, 60], ['B', 200, 400, 300, 36, { inPoint: 1.2 }]]);
  const box = create(host, comp, [L.A, L.B], { padding: 10, anchor: 1, morphTime: 0.4 });
  slide(L.A, [[1, -600, 0, smooth], [1.5, 0, 0]]);
  autoKeys(host, comp, box);
  for (let f = 0; f <= 30; f++) near(rect(box, f / 30).w, 0, `hidden at frame ${f}`);
  assert.ok(rect(box, 1.1).w > 0);
  near(jumps(box, 1, 2), 0, 'grows without jumps');
  near(cut(box, L.B, 1.2), 0, 'ready when B appears');
});

test('Collapse, then a new layer: it grows where the new layer is, without jumps', () => {
  // B appears elsewhere long after; B slides into the same spot while the box is still collapsing.
  let host = createHost();
  let { comp, L } = textComp(host, [['A', 200, 300, 500, 60], ['B', 900, 700, 300, 60, { inPoint: 5 }]]);
  let box = create(host, comp, [L.A, L.B], { padding: 20, anchor: 5, whenEmpty: 2 });
  slide(L.A, [[2, 0, 0, smooth], [2.5, -900, 0]]);
  autoKeys(host, comp, box);
  near(rect(box, 3).w, 0, 'collapsed');
  const at47 = box.boxCompBounds(4.7);
  assert.ok(at47.l > 700 && at47.t > 500, 'grows around B, not where A was');
  near(cut(box, L.B, 5), 0);
  near(jumps(box, 0, 7), 0, 'no jumps');
  host = createHost();
  ({ comp, L } = textComp(host, [['A', 700, 500, 500, 60], ['B', 700, 500, 500, 60]], 8));
  box = create(host, comp, [L.A, L.B], { padding: 20, anchor: 1, whenEmpty: 2 });
  slide(L.A, [[2, 0, 0, smooth], [2.5, 0, -400]]);
  slide(L.B, [[0, 0, 400], [2.2, 0, 400, smooth], [2.7, 0, 0]]);
  autoKeys(host, comp, box);
  assert.ok(maxStep(box, 2, 3) < 25, 'picks up from the collapsing box');
  near(cut(box, L.B, 3), 0);
});

test('typewriter: an animator that hides text tells when it shows; erasing takes it out', () => {
  // On screen from frame 0, erased at 3..4 by an Opacity 0 animator (Start 100 -> 0 selects more).
  let host = createHost();
  let { comp, L } = textComp(host, [['Title', 200, 300, 400, 60]]);
  let box = create(host, comp, [L.Title], { padding: 20, anchor: 1 });
  keys(L.Title.addAnimator({ opacity: 0 }).start, [[0, 100], [3, 100], [4, 0]]);
  autoKeys(host, comp, box);
  keyedAs(L.Title, [[0, 1], [3, 0]]);
  for (const t of [0, 1, 2.9]) near(rect(box, t).w, 440, `in from the start (${t})`);
  // A types on and off, then B types on in the same spot: the box goes from A's size to B's.
  host = createHost();
  ({ comp, L } = textComp(host, [['A', 200, 300, 700, 60], ['B', 200, 300, 300, 60]]));
  box = create(host, comp, [L.A, L.B], { padding: 0, anchor: 1 });
  keys(L.A.addAnimator({ opacity: 0 }).start, [[0, 0], [1, 100], [2, 100], [3, 0]]);
  keys(L.B.addAnimator({ opacity: 0 }).start, [[0, 0], [3, 0], [4, 100]]);
  autoKeys(host, comp, box);
  near(rect(box, 0).w, 0, 'nothing typed yet');
  near(rect(box, 1.5).w, 700);
  near(rect(box, 5).w, 300);
  // Without a hiding animator, a reveal that runs back takes it out too.
  host = createHost();
  ({ comp, L } = textComp(host, [['A', 200, 300, 700, 60], ['B', 200, 300, 300, 60]]));
  box = create(host, comp, [L.A, L.B], { padding: 0, anchor: 1 });
  keys(L.A.addAnimator().end, [[0, 0], [1, 100], [2, 100], [3, 0]]);
  keys(L.B.addAnimator().end, [[3, 0], [4, 100]]);
  autoKeys(host, comp, box);
  near(rect(box, 5).w, 300);
});

test('a layer leaving while an overshooting entrance is under way still refits the box', () => {
  for (const ease of [smooth, back]) {
    const host = createHost();
    const { comp, L } = textComp(host, [['A', 700, 500, 700, 60], ['B', 700, 500, 300, 60]], 8);
    const box = create(host, comp, [L.A, L.B], { padding: 20, anchor: 1 });
    slide(L.B, [[0, 0, 300], [1.8, 0, 300, ease], [2.4, 0, 0]]);
    slide(L.A, [[2.1, 0, 0, smooth], [2.4, 0, -300]]);
    autoKeys(host, comp, box);
    near(rect(box, 5).w, 340);
  }
  // B pops in (no curve to follow) just before A leaves.
  const host = createHost();
  const { comp, L } = textComp(host, [['A', 700, 500, 700, 60], ['B', 700, 500, 300, 60]], 8);
  const box = create(host, comp, [L.A, L.B], { padding: 20, anchor: 1 });
  slide(L.B, [[0, 0, 2000, 'hold'], [1.8, 0, 0]]);
  slide(L.A, [[2, 0, 0, smooth], [2.3, 0, -300]]);
  autoKeys(host, comp, box);
  near(rect(box, 5).w, 340);
  near(jumps(box, 1.5, 3), 0, 'no jumps');
});

test('layers coming in together: the same box whatever their order in the timeline', () => {
  const easeOut = (f) => 1 - Math.pow(1 - f, 3);
  const build = (reverse) => {
    const host = createHost();
    const { comp, L } = textComp(host, [['Title', 200, 300, 300, 60], ['Sub', 200, 380, 600, 36]]);
    if (reverse) L.Sub.moveToBeginning();
    const box = create(host, comp, [L.Title, L.Sub], { padding: 10, anchor: 1 });
    slide(L.Title, [[0.5, -800, 0, easeOut], [1, 0, 0]]);
    slide(L.Sub, [[0.5, 800, 0], [1, 0, 0]]);
    autoKeys(host, comp, box);
    return box;
  };
  const a = build(false), b = build(true);
  for (let f = 15; f <= 30; f++) near(edges(rect(a, f / 30)), edges(rect(b, f / 30)), `frame ${f}`);
});

test('wiggler keys: the box covers every one of them; Source Text keys still reshape it', () => {
  let host = createHost();
  let { comp, L } = textComp(host, [['Title', 600, 300, 400, 60]]);
  let box = create(host, comp, [L.Title], { padding: 20, anchor: 1 });
  const list = [];
  for (let k = 0; k < 20; k++) list.push([1 + k * 0.1, k === 2 ? 70 : (k % 2 ? -20 : 20), 0]);
  slide(L.Title, list);
  autoKeys(host, comp, box);
  unkeyed(L.Title, true);
  for (let f = 0; f <= 120; f += 3) near(cut(box, L.Title, f / 30), 0, `frame ${f}`);
  const held = rect(box, 1.5);
  for (const t of [1.2, 2, 2.6]) near(edges(rect(box, t)), edges(held), `one shape over the wiggle (${t})`);
  host = createHost();
  comp = host.newComp({ duration: 10 });
  const times = [];
  for (let k = 0; k < 16; k++) times.push(1 + k / 15);
  const title = comp.layers.addText('Title', { position: [200, 300], textKeys: [0].concat(times),
    rect: (t) => ({ left: 0, top: -50, width: 30 * times.filter((tk) => t >= tk).length + 1, height: 60 }) });
  box = create(host, comp, [title], { padding: 10, anchor: 1 });
  assert.ok(rect(box, 0.5).w < 30, 'follows the typing');
  for (const t of [1.5, 3, 5]) near(cut(box, title, t), 0, `at ${t}`);
});

test('an expression on top of keyframes is followed too', () => {
  const host = createHost();
  const { comp, L } = textComp(host, [['Title', 600, 300, 400, 60]]);
  const box = create(host, comp, [L.Title], { padding: 20, anchor: 1 });
  slide(L.Title, [[0, 0, 300, smooth], [0.5, 0, 0]]);
  L.Title.tprop('ADBE Position').s.expression = '[value[0] + 60 * Math.sin(time * 3), value[1]]';
  autoKeys(host, comp, box);
  for (let f = 15; f <= 300; f += 7) near(cut(box, L.Title, f / 30), 0, `frame ${f}`);
});

test('a layer parented to a camera can\'t be measured: it is left out and the box keeps working', () => {
  const host = createHost();
  const { comp, L } = textComp(host, [['Title', 200, 300, 400, 60]]);
  const box = create(host, comp, [L.Title], { padding: 0, anchor: 1 });
  const cam = comp.layers.addCamera('Camera 1');
  const label = comp.layers.addText('Label', { position: [0, 0], rect: { left: 0, top: -20, width: 100, height: 24 } });
  label.parent = cam;
  comp.select(box, label);
  host.api.addToBox();
  assert.deepEqual(listNames(box), ['Title', 'Label']);
  near(size(box, 1), [400, 60], 'the title alone');
  assert.deepEqual(errors(box), []);
});

test('a layer on screen at its in point that moves away at once was in', () => {
  const host = createHost();
  const { comp, L } = textComp(host, [['A', 700, 500, 500, 60], ['B', 700, 500, 300, 60]]);
  const box = create(host, comp, [L.A, L.B], { padding: 20, anchor: 1 });
  slide(L.A, [[0, 0, 0, smooth], [0.5, -1400, 0]]);
  slide(L.B, [[1, 0, 300, smooth], [1.5, 0, 0]]);
  autoKeys(host, comp, box);
  near(rect(box, 0).w, 540, 'around A');
  near(rect(box, 0.4).w, 540, 'holds while A leaves');
  near(rect(box, 2).w, 340, 'then B');
});

// ---------------------------------------------------------------------------
// From the 3.0 suite: second review round
// ---------------------------------------------------------------------------
test('a swap gives the same box whenever you make it: before animating, or after with the playhead on either line', () => {
  for (const [createAt, keysFirst] of [[1, false], [1, true], [3, true]]) {
    const host = createHost();
    const comp = host.newComp({ duration: 6 });
    const B = comp.layers.addText('B', { position: [700, 500], rect: { left: 0, top: -40, width: 700, height: 48 }, inPoint: 2 });
    const A = comp.layers.addText('A', { position: [700, 500], rect: { left: 0, top: -40, width: 300, height: 48 } });
    const anim = () => {
      slide(A, [[2, 0, 0, smooth], [2.5, 0, -120]]);
      slide(B, [[2, 0, 120, smooth], [2.5, 0, 0]]);
    };
    if (keysFirst) anim();
    comp.time = createAt;
    const box = create(host, comp, [A, B], { padding: 12, anchor: 1 });
    if (!keysFirst) {
      anim();
      autoKeys(host, comp, box);
    }
    const tag = `made at ${createAt}${keysFirst ? ' after animating' : ''}`;
    keyedAs(A, [[0, 1], [2, 0]], `${tag}: A`);
    unkeyed(B, true, `${tag}: B, in from its in point`);
    near(cut(box, A, 1), 0, `${tag}: A in before the swap`);
    near(rect(box, 1).w, 324, `${tag}: A's size`);
    for (const t of [3, 5]) near(cut(box, B, t), 0, `${tag}: B in after (${t})`);
    near(rect(box, 3).w, 724, `${tag}: B's size`);
  }
});

test('a layer popping in on the frame another starts sliding: the box still gets ready over Morph Time', () => {
  const host = createHost();
  const { comp, L } = textComp(host, [['Kicker', 200, 300, 200, 44], ['Title', 200, 380, 520, 44], ['Label', 200, 460, 300, 44, { inPoint: 1 }]]);
  const box = create(host, comp, [L.Kicker, L.Title, L.Label], { padding: 10, anchor: 1, morphTime: 0.4 });
  slide(L.Title, [[1, -900, 0, smooth], [1.6, 0, 0]]);
  autoKeys(host, comp, box);
  near(jumps(box, 0.3, 2), 0, 'no jumps');
  assert.ok(maxStep(box, 0.3, 2) < 90, 'no big steps');
  near(cut(box, L.Label, 1), 0, 'ready when it appears');
});

test('a layer leaving while a slower one that started with another is still coming in refits the box', () => {
  const host = createHost();
  const { comp, L } = textComp(host, [['Old', 200, 300, 600, 44], ['Name', 200, 540, 360, 44, { inPoint: 2 }], ['Role', 200, 620, 420, 44, { inPoint: 2 }]], 8);
  const box = create(host, comp, [L.Old, L.Name, L.Role], { padding: 10, anchor: 1 });
  slide(L.Name, [[2, -1400, 0, smooth], [2.4, 0, 0]]);
  slide(L.Role, [[2, 0, 300, smooth], [4, 0, 0]]);
  keys(L.Old.tprop('ADBE Opacity'), [[3, 100], [3.3, 0]]);
  autoKeys(host, comp, box);
  keyedAs(L.Old, [[0, 1], [3, 0]], 'the fade out switches Old off');
  near(size(box, 4.5), [440, 144], 'fits Name and Role');
  for (const t of [4, 6]) near(cut(box, L.Role, t), 0);
});

test('text that fades in through its animator\'s own Opacity comes in', () => {
  const host = createHost();
  const { comp, L } = textComp(host, [['Sub', 200, 300, 200, 44], ['Headline', 200, 400, 700, 44]], 6);
  const box = create(host, comp, [L.Sub, L.Headline], { padding: 10, anchor: 1 });
  L.Headline.addAnimator({ opacity: 0 });
  const animOpacity = L.Headline.textState.children[0].children[0].children[1].children[0];
  keys(animOpacity, [[1, 0], [1.5, 100]]);
  autoKeys(host, comp, box);
  keyedAs(L.Headline, [[0, 0], [1, 1]]);
  near(rect(box, 0.5).w, 220, 'not shown yet');
  for (const t of [2, 4]) near(cut(box, L.Headline, t), 0, `in at ${t}`);
});

test('a landed layer that moves again is kept in; Collapse later on doesn\'t switch that off; no jump to where a layer will be', () => {
  // Lands under a slow line, then nudges while that one is still coming in.
  let host = createHost();
  let { comp, L } = textComp(host, [['Line 0', 200, 300, 600, 44], ['Line 1', 200, 370, 500, 44]], 8);
  let box = create(host, comp, [L['Line 0'], L['Line 1']], { padding: 10, anchor: 1 });
  slide(L['Line 0'], [[0, -900, 0, smooth], [3, 0, 0]]);
  slide(L['Line 1'], [[0.2, -900, 0, smooth], [0.5, 0, 0], [1.0, 0, 0, smooth], [1.4, 20, 0]]);
  autoKeys(host, comp, box);
  for (let f = 16; f <= 60; f += 2) near(cut(box, L['Line 1'], f / 30), 0, `frame ${f}`);
  near(jumps(box, 0.6, 2), 0);
  // With Collapse and a layer coming in after the box collapsed.
  host = createHost();
  ({ comp, L } = textComp(host, [['Line 0', 200, 300, 600, 44], ['Line 1', 200, 370, 300, 44], ['Later', 200, 300, 400, 44, { inPoint: 6 }]], 10));
  box = create(host, comp, [L['Line 0'], L['Line 1'], L.Later], { padding: 10, anchor: 1, whenEmpty: 2 });
  slide(L['Line 0'], [[0, -900, 0, smooth], [1.2, 0, 0], [3, 0, 0, smooth], [3.5, 1500, 0]]);
  slide(L['Line 1'], [[0.2, -900, 0, smooth], [0.4, 0, 0], [3, 0, 0, smooth], [3.5, 1500, 0]]);
  autoKeys(host, comp, box);
  for (const t of [0.4, 0.5, 0.6, 0.8]) near(cut(box, L['Line 1'], t), 0, `Line 1 at ${t}`);
  // A layer that will drift later, with a pop-in getting ready meanwhile.
  host = createHost();
  ({ comp, L } = textComp(host, [['X', 200, 300, 600, 44], ['Z', 200, 380, 200, 44, { inPoint: 2.1 }]], 6));
  box = create(host, comp, [L.X, L.Z], { padding: 10, anchor: 1, morphTime: 0.4 });
  slide(L.X, [[0, 0, 0], [2.05, 0, 0, smooth], [2.6, 300, 0]]);
  autoKeys(host, comp, box);
  near(jumps(box, 1.5, 3), 0);
  near(rect(box, 1.9).r, 620, 'not stretched to where X will be');
});

test('a Ramp Up cascade fade (Offset -100 to 100) comes in on its curve; with Follow Every Frame, the box follows the switch', () => {
  for (const follow of [0, 1]) {
    const host = createHost();
    const { comp, L } = textComp(host, [['Title', 400, 300, 400, 60], ['Subtitle', 400, 380, 300, 36]], 6);
    const box = create(host, comp, [L.Title, L.Subtitle], { padding: 10, anchor: 1, followAll: follow });
    const sel = L.Subtitle.addAnimator({ opacity: 0, shape: 2 });
    keys(sel.offset, [[1.5, -100, smooth], [2.5, 100]]);
    autoKeys(host, comp, box);
    keyedAs(L.Subtitle, [[0, 0], [1.5, 1]], `${follow ? 'follow' : 'morph'}`);
    near(rect(box, 1).h, 80, `${follow ? 'follow' : 'morph'}: not shown yet`);
    near(rect(box, 3).h, 160, `${follow ? 'follow' : 'morph'}: in`);
    if (!follow) {
      near(rect(box, 2).h, 80 + 80 * 0.5, 'on the cascade\'s curve');
      near(jumps(box, 0, 4), 0);
    } else {
      near(rect(box, 1.5).h, 160, 'Follow Every Frame: wraps it as soon as it\'s on');
    }
  }
});

test('letters rising in through an animator are a reveal, not an expression', () => {
  const host = createHost();
  const { comp, L } = textComp(host, [['Title', 400, 300, 400, 60], ['Subtitle', 400, 380, 300, 36]], 6);
  const box = create(host, comp, [L.Title, L.Subtitle], { padding: 10, anchor: 1 });
  const sel = L.Subtitle.addAnimator({ opacity: 0 });
  keys(sel.start, [[1.5, 0], [2.5, 100]]);
  // In After Effects the bounds include letters an animator has moved: here
  // they wait 80px below until the selector reaches them.
  const startAt = (t) => new Prop(sel.start).valueAtTime(t, false);
  L.Subtitle.rect = (t) => {
    const down = Math.max(0, Math.min(1, (100 - startAt(t)) / 100));
    if (down >= 1) return { left: 0, top: 50, width: 300, height: 36 };
    if (down <= 0) return { left: 0, top: -30, width: 300, height: 36 };
    return { left: 0, top: -30, width: 300, height: 116 };
  };
  autoKeys(host, comp, box);
  keyedAs(L.Subtitle, [[0, 0], [1.5, 1]]);
  near(rect(box, 1).h, 80, 'nothing shown yet');
  near(rect(box, 4).h, 156);
  near(jumps(box, 0, 5), 0);
});

// ---------------------------------------------------------------------------
// What counts: the list and the switch, nothing else
// ---------------------------------------------------------------------------
// Title (200..600 x 250..310) above Subtitle (220..520 x 350..386), padding 0:
// the box is 400 x 136 around both.
function pair(overrides) {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const box = create(host, comp, [title, sub], Object.assign({ padding: 0, anchor: 1 }, overrides));
  return { host, comp, title, sub, box };
}
const both = [200, 250, 600, 386];

test('hiding a layer (its eyeball) leaves it in the box', () => {
  const { box, sub } = pair();
  sub.enabled = false;
  for (const t of [0, 1, 5]) near(edges(box.boxCompBounds(t)), both, `at ${t}`);
});

test('opacity 0, set or keyed after the box is made, leaves a layer in the box', () => {
  const { box, sub } = pair();
  sub.tprop('ADBE Opacity').s.value = 0;
  for (const t of [0, 3]) near(edges(box.boxCompBounds(t)), both, `opacity 0 (${t})`);
  keys(sub.tprop('ADBE Opacity'), [[2, 100], [3, 0], [5, 0], [6, 100]]);
  unkeyed(sub, true, 'its switch');
  for (const t of [1, 2.5, 4, 5.5, 8]) near(edges(box.boxCompBounds(t)), both, `fading out and back (${t})`);
});

test('parenting a listed layer to a null or to another layer leaves the box as it is', () => {
  const { comp, box, title, sub } = pair();
  const ctrl = comp.layers.addNull({ name: 'Ctrl', position: [900, 700] });
  ctrl.tprop('ADBE Rotate Z').s.value = 15;
  ctrl.tprop('ADBE Scale').s.value = [80, 80, 100];
  sub.parent = ctrl;
  for (const t of [0, 4]) near(edges(box.boxCompBounds(t)), both, `subtitle on a null (${t})`);
  title.parent = sub;
  for (const t of [0, 4]) near(edges(box.boxCompBounds(t)), both, `title on the subtitle (${t})`);
  sub.parent = null;
  title.parent = null;
  near(edges(box.boxCompBounds(1)), both, 'and back');
  assert.deepEqual(errors(box), []);
});

test('a null moving a listed layer: the box follows it to its new rest pose, on the null\'s curve', () => {
  const { comp, box, sub } = pair({ morphTime: 0.4 });
  const ctrl = comp.layers.addNull({ name: 'Ctrl', position: [300, 300] });
  sub.parent = ctrl;
  slide(ctrl, [[2, 0, 0, smooth], [3, 200, 0]]);
  near(edges(box.boxCompBounds(1)), both, 'before the move');
  near(box.boxCompBounds(2.5).r, 600 + (720 - 600) * smooth(0.5), 'on the null\'s curve');
  fits(box, [sub, comp.layer('Title')], 0, 4, 'where it ends');
  near(edges(box.boxCompBounds(4)), [200, 250, 720, 386]);
});

test('a layer parented to a listed layer is not in the box unless it is listed too', () => {
  const { host, comp, box, sub } = pair();
  const icon = comp.layers.addShapeMember('Icon', { position: [0, 0], rect: { left: 0, top: 0, width: 20, height: 20 } });
  icon.parent = sub;
  icon.tprop('ADBE Position').s.value = [-60, -30, 0];
  near(edges(box.boxCompBounds(1)), both, 'the icon sticks out: not in');
  comp.select(box, icon);
  host.api.addToBox();
  assert.deepEqual(listNames(box), ['Title', 'Subtitle', 'Icon']);
  near(edges(box.boxCompBounds(1)), [160, 250, 600, 386], 'listed: in');
  // Listed with an entrance of its own (riding the subtitle): Add to Box keys
  // its switch from it, and it comes in on that.
  comp.select(box, icon);
  host.api.removeFromBox();
  assert.deepEqual(listNames(box), ['Title', 'Subtitle']);
  keys(icon.tprop('ADBE Position'), [[2.5, [900, -30, 0], smooth], [3, [-60, -30, 0]]]);
  comp.time = 4;
  comp.select(box, icon);
  host.api.addToBox();
  keyedAs(icon, [[0, 0], [2.5, 1]]);
  near(edges(box.boxCompBounds(2.2)), both, 'waiting off to the right: not in yet');
  near(edges(box.boxCompBounds(3.5)), [160, 250, 600, 386]);
});

test('a layer parented to the box but not on its list takes no space', () => {
  const { comp, box } = pair();
  const extra = comp.layers.addText('Extra', { position: [900, 900], rect: { left: 0, top: -40, width: 300, height: 40 } });
  extra.parent = box;
  const ctrl = comp.layers.addNull({ name: 'Ctrl', position: [50, 50] });
  ctrl.parent = box;
  near(edges(box.boxCompBounds(1)), both);
});

test('duplicating, renaming and reordering listed layers leave the box as it is', () => {
  const { comp, box, title, sub } = pair();
  slide(sub, [[1, 0, 100, smooth], [1.5, 0, 0]]);
  keySwitch(sub, [[0, 0], [1, 1]]);
  const before = [0.5, 1.25, 3].map((t) => edges(box.boxCompBounds(t)));
  const check = (tag) => [0.5, 1.25, 3].forEach((t, i) => near(edges(box.boxCompBounds(t)), before[i], `${tag} (${t})`));
  const copy = sub.duplicate();
  copy.name = 'Copy';
  copy.tprop('ADBE Position').s.keys.forEach((k) => { k.v = [k.v[0] + 600, k.v[1] + 300, 0]; });
  assert.deepEqual(listNames(box), ['Title', 'Subtitle'], 'the list still points at the original');
  check('a duplicate above it');
  title.name = 'Renamed';
  sub.name = 'Also renamed';
  assert.deepEqual(listNames(box), ['Renamed', 'Also renamed']);
  check('renamed');
  sub.moveToBeginning();
  comp.layers.addSolid('Logo', { position: [100, 100], rect: { left: 0, top: 0, width: 50, height: 50 } });
  check('reordered, with a layer added on top');
});

test('a listed layer that is deleted, or a Layer control set to None, is skipped', () => {
  const { box, title, sub } = pair();
  const ctl = box.effectsState.children.find((e) => e.matchName === 'ADBE Layer Control' && e.children[0].ref === sub);
  new Prop(ctl.children[0]).setValue(0);
  assert.deepEqual(listNames(box), ['Title', null]);
  near(edges(box.boxCompBounds(1)), [200, 250, 600, 310], 'None: the title only');
  title.remove();
  near(rect(box, 1).w, 0, 'nothing left: no box');
  assert.deepEqual(errors(box), []);
});

test('a layer switched off for its whole life never counts; Auto Keys switches off a layer that never shows', () => {
  const { host, comp, box, title, sub } = pair();
  switchOf(sub).setValue(0);
  for (const t of [0, 5]) near(edges(box.boxCompBounds(t)), [200, 250, 600, 310], `title only (${t})`);
  switchOf(sub).setValue(1);
  title.tprop('ADBE Opacity').s.value = 0;
  autoKeys(host, comp, box);
  unkeyed(title, false, 'never shown: off');
  unkeyed(sub, true);
  near(edges(box.boxCompBounds(1)), [220, 350, 520, 386], 'subtitle only');
});

// ---------------------------------------------------------------------------
// Switches over time
// ---------------------------------------------------------------------------
// A (200..900 x 250..310), B (200..500 x 350..390), C (200..700 x 430..470).
function abc(overrides) {
  const host = createHost();
  const { comp, L } = textComp(host, [['A', 200, 300, 700, 60], ['B', 200, 380, 300, 40], ['C', 200, 460, 500, 40]]);
  const box = create(host, comp, [L.A, L.B, L.C], Object.assign({ padding: 0, anchor: 1, morphTime: 0.5, morphEase: 1 }, overrides));
  return { host, comp, box, A: L.A, B: L.B, C: L.C };
}

test('a switch keyed off then on: the box holds while it is off, morphs when another comes on, and grows back', () => {
  const { box, A, C } = abc();
  keySwitch(A, [[0, 1], [2, 0], [5, 1]]);
  keySwitch(C, [[0, 0], [3, 1]]);
  const at = (t) => edges(box.boxCompBounds(t));
  near(at(1), [200, 250, 900, 390], 'A and B');
  near(at(2.5), [200, 250, 900, 390], 'A is off: the box keeps its space');
  near(at(2.75), [200, 250, 900, 430], 'C on with no move: growing edges get there by the switch');
  near(at(3), [200, 250, 900, 470]);
  near(at(3.25), [200, 300, 800, 470], 'then A\'s space goes, after the switch');
  near(at(4), [200, 350, 700, 470], 'B and C');
  near(at(4.75), [200, 300, 800, 470], 'A back on: ready by its switch');
  near(at(5), [200, 250, 900, 470]);
  near(jumps(box, 0, 6), 0, 'no jumps');
});

test('a switch flipping on as a slide starts borrows the slide\'s curve, and measures where it ends', () => {
  const { box, B, C } = abc();
  keySwitch(C, [[0, 0]]);
  const pos = B.tprop('ADBE Position');
  slide(B, [[2, 0, 200, smooth], [2.5, 0, 0]]);
  keySwitch(B, [[0, 0], [2, 1]]);
  const at = (t) => edges(box.boxCompBounds(t));
  near(at(1.9), [200, 250, 900, 310], 'A only');
  near(at(2.25), [200, 250, 900, 310 + 80 * smooth(0.5)], 'halfway on B\'s curve');
  near(at(2.5), [200, 250, 900, 390], 'B landed');
  // Switched on a little before the slide (within Morph Time): waits for it.
  keySwitch(B, [[0, 0], [1.8, 1]]);
  near(at(1.9), [200, 250, 900, 310], 'waits for the slide');
  near(at(2.25), [200, 250, 900, 310 + 80 * smooth(0.5)], 'then rides its curve');
  // A fade that comes with the slide and ends with it: one move, on the slide's curve.
  keys(B.tprop('ADBE Opacity'), [[2, 0], [2.5, 100]]);
  near(at(2.25), [200, 250, 900, 310 + 80 * smooth(0.5)], 'with a fade');
  keys(B.tprop('ADBE Opacity'), []);
  // Switched on halfway through a slide: the rest of its curve.
  keys(pos, []);
  slide(B, [[2, 0, 200], [3, 0, 0]]);
  keySwitch(B, [[0, 0], [2.5, 1]]);
  near(at(2.4), [200, 250, 900, 310]);
  near(at(2.75), [200, 250, 900, 350], 'halfway through what is left');
  near(at(3), [200, 250, 900, 390]);
  // Switched on long before the slide: Morph Time to where it is then (below
  // the box), and the slide moves it later.
  keys(pos, []);
  slide(B, [[2, 0, 200, smooth], [2.5, 0, 0]]);
  keySwitch(B, [[0, 0], [1, 1]]);
  near(at(1), [200, 250, 900, 590], 'measured where it is when it comes on');
  near(at(2.25), [200, 250, 900, 590 - 200 * smooth(0.5)], 'then follows the slide');
  near(at(3), [200, 250, 900, 390]);
});

test('a switch flipping on as a fade starts: into a showing box the box morphs on the fade\'s curve', () => {
  const { box, A, B, C } = abc();
  keySwitch(C, [[0, 0]]);
  keys(B.tprop('ADBE Opacity'), [[2, 0], [3, 100]]);
  keySwitch(B, [[0, 0], [2, 1]]);
  const at = (t) => edges(box.boxCompBounds(t));
  near(at(1.9), [200, 250, 900, 310], 'A only');
  near(at(2.5), [200, 250, 900, 350], 'halfway through the fade');
  near(at(3), [200, 250, 900, 390]);
  keySwitch(A, [[0, 0]]);
  near(rect(box, 1.9).w, 0, 'into an empty box...');
  near(at(2), [200, 350, 500, 390], '...a fade finds the box there');
});

test('a switch flipping on with no move nearby: the box is ready by the switch, over Morph Time with Morph Ease', () => {
  const { box, A, B, C } = abc();
  keySwitch(C, [[0, 0]]);
  keySwitch(A, [[0, 0]]);
  keySwitch(B, [[0, 1]]);
  keySwitch(A, [[0, 0], [4, 1]]);
  const at = (t) => edges(box.boxCompBounds(t));
  near(at(3.4), [200, 350, 500, 390], 'B only');
  near(at(3.75), [200, 300, 700, 390], 'halfway there');
  near(at(4), [200, 250, 900, 390], 'ready when A comes on');
  box.setEffect('Morph Ease', 2);
  near(box.boxCompBounds(3.75).r, 500 + 400 * 0.125, 'Ease In');
  box.setEffect('Morph Time', 0);
  near(at(3.99), [200, 350, 500, 390]);
  near(at(4), [200, 250, 900, 390], 'Morph Time 0 snaps');
});

test('a switch flipping on as the layer jumps in on a hold key: the box gets ready for where it lands', () => {
  const { box, B, C } = abc();
  keySwitch(C, [[0, 0]]);
  slide(B, [[0, 0, 900, 'hold'], [2, 0, 0]]);
  keySwitch(B, [[0, 0], [2, 1]]);
  const at = (t) => edges(box.boxCompBounds(t));
  near(at(1.75), [200, 250, 900, 350], 'growing toward where it lands, not where it was');
  near(at(2), [200, 250, 900, 390]);
});

test('the out point ends a layer like a switch going off', () => {
  const build = (useOut) => {
    const s = abc();
    if (useOut) s.A.outPoint = 2;
    else keySwitch(s.A, [[0, 1], [2, 0]]);
    keySwitch(s.C, [[0, 0], [3, 1]]);
    return s.box;
  };
  const a = build(true), b = build(false);
  for (let f = 0; f <= 180; f += 5) near(edges(rect(a, f / 30)), edges(rect(b, f / 30)), `frame ${f}`);
  near(edges(a.boxCompBounds(2.5)), [200, 250, 900, 390], 'held after the out point');
});

test('a time-reversed layer counts between its in and out points', () => {
  const { box, A, C } = abc();
  keySwitch(C, [[0, 0]]);
  A.inPoint = 6;
  A.outPoint = 2;
  near(edges(box.boxCompBounds(1)), [200, 350, 500, 390], 'not yet');
  near(edges(box.boxCompBounds(4)), [200, 250, 900, 390], 'in between 2 and 6');
});

test('When Empty: Collapse with switches: the last switch off shrinks the box to Box Anchor; the next one grows it back', () => {
  const { box, title } = titleBox({ whenEmpty: 2, morphTime: 0.5, morphEase: 1 });
  keySwitch(title, [[0, 1], [2, 0], [4, 1]]);
  near(size(box, 1.9), [440, 100]);
  near(size(box, 2.25), [220, 50], 'halfway to the centre');
  near(size(box, 3), [0, 0], 'gone');
  near(size(box, 3.75), [220, 50], 'growing back from the centre, ready by the switch');
  near(size(box, 4), [440, 100]);
  // Two layers: only the last one out collapses it.
  const s = abc({ whenEmpty: 2 });
  keySwitch(s.C, [[0, 0]]);
  keySwitch(s.A, [[0, 1], [2, 0]]);
  keySwitch(s.B, [[0, 1], [3, 0]]);
  near(edges(s.box.boxCompBounds(2.6)), [200, 250, 900, 390], 'A out: held');
  near(rect(s.box, 4).w, 0, 'B out too: collapsed');
});

test('Grow From with switches: Motion grows from the side a layer slides in from; Box Anchor and Snap', () => {
  const { box, A, B, C } = abc();
  keySwitch(A, [[0, 0]]);
  keySwitch(C, [[0, 0]]);
  slide(B, [[2, 600, 0, smooth], [2.5, 0, 0]]);
  keySwitch(B, [[0, 0], [2, 1]]);
  const at = (t) => edges(box.boxCompBounds(t));
  near(at(2.25), [500 - 300 * smooth(0.5), 350, 500, 390], 'Motion: from the right, the side it comes from');
  box.setEffect('Grow From', 2);
  near(at(2.25), [200, 350, 200 + 300 * smooth(0.5), 350 + 40 * smooth(0.5)], 'Box Anchor (top left): from that corner');
  box.setEffect('Grow From', 3);
  near(rect(box, 1.99).w, 0);
  near(at(2), [200, 350, 500, 390], 'Snap: whole as it comes on');
});

// ---------------------------------------------------------------------------
// Rest pose: the box goes where each move ends
// ---------------------------------------------------------------------------
test('a layer jumping while on (a hold key): the box is ready before and lets go after, not frame by frame', () => {
  const { box, title } = titleBox({ anchor: 1, morphTime: 0.4, morphEase: 1 });
  slide(title, [[0, 0, 0, 'hold'], [2, 100, 0]]);
  const r0 = rect(box, 1);
  near(edges(rect(box, 1.8)), [r0.l, r0.t, r0.r + 50, r0.b], 'the right edge is on its way before the jump');
  near(edges(rect(box, 2)), [r0.l, r0.t, r0.r + 100, r0.b]);
  near(edges(rect(box, 2.2)), [r0.l + 50, r0.t, r0.r + 100, r0.b], 'the left edge follows after');
  near(edges(rect(box, 3)), [r0.l + 100, r0.t, r0.r + 100, r0.b]);
  for (let f = 0; f <= 120; f += 3) near(cut(box, title, f / 30), 0, `never cut (frame ${f})`);
});

test('a slide that overshoots while on: the box follows its curve to where it ends and never cuts it', () => {
  const { box, title } = titleBox({ anchor: 1 });
  slide(title, [[2, 0, 0, back], [2.6, 150, 0]]);
  const r0 = rect(box, 1);
  for (let f = 60; f <= 80; f++) near(cut(box, title, f / 30), 0, `frame ${f}`);
  near(edges(rect(box, 3)), [r0.l + 150, r0.t, r0.r + 150, r0.b], 'where it ends');
  assert.ok(rect(box, 2.4).r > r0.r + 150, 'the overshoot enlarges the box');
});

test('a parent null moved by an expression: the box follows the layer frame by frame', () => {
  const { comp, box, sub } = pair();
  const ctrl = comp.layers.addNull({ name: 'Ctrl', position: [300, 300] });
  sub.parent = ctrl;
  ctrl.tprop('ADBE Position').s.expression = '[value[0] + 40 * Math.sin(time * 2), value[1]]';
  for (const t of [0, 0.7, 1.9, 4]) fits(box, [comp.layer('Title'), sub], 0, t, `at ${t}`);
});

// ---------------------------------------------------------------------------
// The box layer's own transform
// ---------------------------------------------------------------------------
test('layers not parented to the box: moving, animating or turning the box layer keeps the rect around them', () => {
  const { box, title } = titleBox({ anchor: 1 });
  const p = box.tprop('ADBE Position').s.value.slice();
  box.tprop('ADBE Position').s.value = [p[0] + 100, p[1] + 50, 0];
  fits(box, [title], 20, 1, 'moved');
  keys(box.tprop('ADBE Position'), [[0, p], [2, [p[0] - 300, p[1] + 200, 0]]]);
  for (const t of [0, 1, 2, 3]) fits(box, [title], 20, t, `the box layer sliding (${t})`);
  keys(box.tprop('ADBE Position'), []);
  box.tprop('ADBE Rotate Z').s.value = 30;
  for (const t of [0, 3]) near(cut(box, title, t), 0, `turned (${t})`);
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
  near(size(box, 1), [400 * c + 60 * s + 40, 400 * s + 60 * c + 40], 'the title\'s bounds in the box\'s space');
  assert.deepEqual(errors(box), []);
});

test('layers parented under the box keep their place in it when the box moves, turns or scales', () => {
  const { box, title } = titleBox({ anchor: 1 });
  title.parent = box;
  const r0 = rect(box, 1);
  box.tprop('ADBE Rotate Z').s.value = 30;
  box.tprop('ADBE Scale').s.value = [150, 150, 100];
  slide(box, [[0, 0, 0], [2, 300, 100]]);
  for (const t of [0, 1, 3]) {
    near(edges(rect(box, t)), edges(r0), `the same rect (${t})`);
    near(cut(box, title, t), 0, `the title turns with it (${t})`);
  }
});

test('a box made around layers on one parent rides it: turning and scaling the parent keeps the rect', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const ctrl = comp.layers.addNull({ name: 'Ctrl', position: [400, 300] });
  title.parent = ctrl;
  sub.parent = ctrl;
  const box = create(host, comp, [title, sub], { padding: 10, anchor: 1 });
  sameLayer(box.parent, ctrl, 'the box rides the null');
  const r0 = rect(box, 1);
  near([r0.w, r0.h], [420, 156]);
  ctrl.tprop('ADBE Rotate Z').s.value = 25;
  keys(ctrl.tprop('ADBE Scale'), [[0, [100, 100, 100]], [3, [60, 60, 100]]]);
  for (const t of [1, 3]) {
    near(edges(rect(box, t)), edges(r0), `the same rect (${t})`);
    for (const l of [title, sub]) near(cut(box, l, t), 0, `${l.name} inside (${t})`);
  }
});

// ---------------------------------------------------------------------------
// Follow Every Frame
// ---------------------------------------------------------------------------
test('Follow Every Frame: the box wraps the layers that are on, where they are, every frame', () => {
  const { box, title } = titleBox({ anchor: 1, followAll: 1 });
  slide(title, [[1, 0, 200], [2, 0, 0], [3, 0, 0], [4, 300, 0]]);
  const at = (t) => rect(box, t);
  near(at(0.5).t - at(2).t, 200, 'wraps the layer where it is');
  near(at(3.5).l - at(2).l, 150);
  for (const t of [0.5, 1.5, 3.5]) fits(box, [title], 20, t, `at ${t}`);
  // Switches: in and out at once, no morph and no hold.
  const s = abc({ followAll: 1 });
  keySwitch(s.C, [[0, 0]]);
  keySwitch(s.B, [[0, 0], [2, 1], [4, 0]]);
  s.A.enabled = false;
  const e = (t) => edges(s.box.boxCompBounds(t));
  near(e(1.9), [200, 250, 900, 310], 'A only (hidden, but on)');
  near(e(2), [200, 250, 900, 390], 'B from its switch');
  near(e(3.9), [200, 250, 900, 390]);
  near(e(4), [200, 250, 900, 310], 'and gone with it');
  keySwitch(s.A, [[0, 0]]);
  near(rect(s.box, 5).w, 0, 'nothing on: no box');
});

// ---------------------------------------------------------------------------
// Never cut: the cover pass, with switches
// ---------------------------------------------------------------------------
test('a layer switched on that lands while a slower morph runs is never cut', () => {
  // B pops on (no move) while A slides in slowly.
  let host = createHost();
  let { comp, L } = textComp(host, [['C', 200, 300, 200, 44], ['A', 200, 380, 600, 44], ['B', 200, 460, 400, 44]], 8);
  let box = create(host, comp, [L.C, L.A, L.B], { padding: 10, anchor: 1 });
  slide(L.A, [[1, -900, 0, smooth], [2.5, 0, 0]]);
  keySwitch(L.A, [[0, 0], [1, 1]]);
  keySwitch(L.B, [[0, 0], [1.2, 1]]);
  for (let f = 36; f <= 90; f += 2) near(cut(box, L.B, f / 30), 0, `B inside (frame ${f})`);
  near(jumps(box, 0.5, 3), 0, 'no jumps');
  // A fast line switched on under a slow one.
  host = createHost();
  ({ comp, L } = textComp(host, [['Line 0', 200, 300, 600, 44], ['Line 1', 200, 370, 300, 44]], 8));
  box = create(host, comp, [L['Line 0'], L['Line 1']], { padding: 10, anchor: 1 });
  slide(L['Line 0'], [[0.5, -900, 0, smooth], [2, 0, 0]]);
  slide(L['Line 1'], [[0.7, -900, 0, smooth], [0.9, 0, 0]]);
  keySwitch(L['Line 0'], [[0, 0], [0.5, 1]]);
  keySwitch(L['Line 1'], [[0, 0], [0.7, 1]]);
  for (let f = 27; f <= 66; f += 3) near(cut(box, L['Line 1'], f / 30), 0, `Line 1 inside (frame ${f})`);
  near(jumps(box, 0, 3), 0, 'no jumps');
});

// ---------------------------------------------------------------------------
// Swaps: A goes off as B comes on, in every order
// ---------------------------------------------------------------------------
test('swaps: A off and B on at the same or different times, with or without slides: no jumps, B fitted at the end', () => {
  for (const lag of [-0.2, 0, 0.2, 1]) {
    for (const slideA of [false, true]) {
      for (const slideB of [false, true]) {
        const tag = `B on ${lag >= 0 ? '+' : ''}${lag}s${slideA ? ', A slides out' : ''}${slideB ? ', B slides in' : ''}`;
        const host = createHost();
        const { comp, L } = textComp(host, [['A', 700, 500, 700, 60], ['B', 700, 500, 300, 60]], 6);
        const box = create(host, comp, [L.A, L.B], { padding: 20, anchor: 1 });
        const on = 2 + lag;
        if (slideA) slide(L.A, [[2, 0, 0, smooth], [2.5, 0, -200]]);
        if (slideB) slide(L.B, [[on, 0, 200, smooth], [on + 0.5, 0, 0]]);
        keySwitch(L.A, [[0, 1], [2, 0]]);
        keySwitch(L.B, [[0, 0], [on, 1]]);
        fits(box, [L.A], 20, 1, `${tag}: A before`);
        near(jumps(box, 0, 5), 0, `${tag}: no jumps`);
        const landed = on + (slideB ? 0.5 : 0);
        for (let t = Math.ceil(landed * 30) / 30; t <= 5; t += 0.2) near(cut(box, L.B, t), 0, `${tag}: B inside at ${t.toFixed(2)}`);
        fits(box, [L.B], 20, 5, `${tag}: B at the end`);
      }
    }
  }
});

// ---------------------------------------------------------------------------
// Auto Keys tells entrances from exits by where layers were when the box was
// made (by name): changes to the comp before it runs don't change its keys
// ---------------------------------------------------------------------------
test('adding a layer above, reordering, renaming or boxing another layer before Auto Keys: the same keys and box', () => {
  const build = () => {
    const host = createHost();
    const comp = host.newComp({ duration: 8 });
    const rows = [];
    for (let i = 3; i >= 0; i--) rows.unshift(comp.layers.addShapeMember(`Row ${i}`, { position: [700, 300 + i * 70], rect: { left: -200, top: -22, width: 400, height: 44 } }));
    const box = create(host, comp, rows, { padding: 12, anchor: 1 });
    rows.forEach((l, i) => slide(l, [[0.5 + i * 0.5, 0, 60, smooth], [0.9 + i * 0.5, 0, 0], [6, 0, 0, smooth], [6.4, 0, 60]]));
    return { host, comp, rows, box };
  };
  const check = (s, tag) => {
    autoKeys(s.host, s.comp, s.box);
    s.rows.forEach((r, i) => {
      keyedAs(r, [[0, 0], [0.5 + i * 0.5, 1], [6, 0]], `${tag}: row ${i}`);
      for (const t of [0.91 + i * 0.5, 3, 5]) near(cut(s.box, r, t), 0, `${tag}: row ${i} at ${t}`);
    });
  };
  check(build(), 'as made');
  let s = build();
  s.comp.layers.addSolid('Logo', { position: [100, 100], rect: { left: 0, top: 0, width: 50, height: 50 } });
  check(s, 'a layer added on top');
  s = build();
  s.rows[3].moveToBeginning();
  check(s, 'reordered');
  s = build();
  s.rows.forEach((l, i) => { l.name = `Item ${i}`; });
  s.comp.layers.addSolid('Logo', { position: [100, 100], rect: { left: 0, top: 0, width: 50, height: 50 } });
  check(s, 'renamed, with a layer added on top');
  s = build();
  const head = s.comp.layers.addText('Heading', { position: [700, 150], rect: { left: 0, top: -40, width: 300, height: 44 } });
  create(s.host, s.comp, [head]);
  check(s, 'another box made above');
});

test('a layer named with quotes, backslashes and accents is keyed and fitted like any other', () => {
  const host = createHost();
  const comp = host.newComp({ duration: 4 });
  const odd = comp.layers.addText('Odd', { position: [200, 300], rect: { left: 0, top: -40, width: 300, height: 44 } });
  odd.name = 'Say "hi" \\ café, [1] 💬';
  const box = create(host, comp, [odd], { padding: 10, anchor: 1 });
  slide(odd, [[1, 0, 200, smooth], [1.5, 0, 0]]);
  autoKeys(host, comp, box);
  keyedAs(odd, [[0, 0], [1, 1]]);
  near(rect(box, 0.5).w, 0);
  near(cut(box, odd, 2), 0);
  assert.deepEqual(errors(box), []);
});

test('a stacked lower third sliding in and out (no fade) is keyed in, then out, wherever the box is made', () => {
  // Title (60 tall) above Subtitle (36 tall), 100px apart: rising by 100 the
  // Title passes over the Subtitle's spot, which isn't a swap.
  for (const [dy, subDy] of [[100, 100], [60, 60], [150, 150], [-100, -100], [100, 0], [0, 100]]) {
    for (const at of [0, 2, 0.75]) {
      const host = createHost();
      const { comp, title, sub } = scene(host);
      if (dy) slide(title, [[0.5, 0, dy, smooth], [1, 0, 0], [4, 0, 0, smooth], [4.5, 0, dy]]);
      if (subDy) slide(sub, [[0.7, 0, subDy, smooth], [1.2, 0, 0], [4.1, 0, 0, smooth], [4.6, 0, subDy]]);
      comp.time = at;
      const box = create(host, comp, [title, sub], { padding: 20, anchor: 1 });
      const tag = `rise ${dy}/${subDy}, made at ${at}`;
      if (dy) keyedAs(title, [[0, 0], [0.5, 1], [4, 0]], `${tag}: Title`);
      else unkeyed(title, true, `${tag}: Title`);
      if (subDy) keyedAs(sub, [[0, 0], [0.7, 1], [4.1, 0]], `${tag}: Subtitle`);
      else unkeyed(sub, true, `${tag}: Subtitle`);
      const b2 = box.boxCompBounds(2);
      near([b2.l, b2.t, b2.r, b2.b], [180, 230, 620, 406], `${tag}: both in at 2`);
      near(cut(box, title, 2) + cut(box, sub, 2), 0, `${tag}: nothing cut`);
    }
  }
});

test('Auto Keys after the box was made at 0:00, before the entrances: the same keys as made in place', () => {
  for (const [dx, dy] of [[0, 200], [-400, 0], [0, 400]]) {
    const host = createHost();
    const { comp, title, sub } = scene(host);
    sub.remove();
    slide(title, [[0.5, dx, dy, smooth], [1, 0, 0], [4, 0, 0, smooth], [4.5, dx, dy]]);
    const box = create(host, comp, [title], { padding: 20, anchor: 1 });
    keyedAs(title, [[0, 0], [0.5, 1], [4, 0]], `from ${dx},${dy}: made at 0`);
    comp.time = 2;
    autoKeys(host, comp, box);
    keyedAs(title, [[0, 0], [0.5, 1], [4, 0]], `from ${dx},${dy}: Auto Keys at 2`);
    near(rect(box, 0.2).w, 0, 'nothing before it comes in');
  }
});

// From an adversarial review: switch keys that overlap other morphs.
test('switch flips overlapping other morphs: no early pop, no landed layer cut, no overshoot', () => {
  const abc = (o) => {
    const host = createHost();
    const { comp, L } = textComp(host, [['A', 200, 300, 700, 60], ['B', 200, 380, 300, 40], ['C', 200, 460, 500, 40]]);
    const box = create(host, comp, [L.A, L.B, L.C], Object.assign({ padding: 0, anchor: 1, morphTime: 0.5, morphEase: 1 }, o));
    return { box, A: L.A, B: L.B, C: L.C };
  };
  // Switched on at 2, jumping home on a hold key at 2.3: nothing before it can count.
  let s = abc({ morphTime: 0.8 });
  keySwitch(s.C, [[0, 0]]);
  slide(s.B, [[0, 600, 0, 'hold'], [2.3, 0, 0]]);
  keySwitch(s.B, [[0, 0], [2, 1]]);
  near(jumps(s.box, 0, 4), 0, 'no pop at 1.5');
  near(s.box.boxCompBounds(1.4).r, 900, 'A only before it gets ready');
  // A layer that has landed stays in while its own switch blinks.
  s = abc({ morphTime: 0.8 });
  slide(s.C, [[1, 0, 600, smooth], [3, 0, 0]]);
  keySwitch(s.C, [[0, 0], [1, 1]]);
  keySwitch(s.B, [[0, 0], [1.1, 1], [2, 0], [2.0334, 1]]);
  for (let f = 37; f <= 60; f++) near(cut(s.box, s.B, f / 30), 0, `B inside at frame ${f}`);
  // A text swap while another layer slides in: the box never goes past both.
  const host = createHost();
  const { comp, L } = textComp(host, [['A', 200, 300, 500, 60], ['X', 200, 380, 800, 40], ['Y', 200, 380, 750, 40], ['C', 200, 460, 400, 40]], 6);
  const box = create(host, comp, [L.A, L.X, L.Y, L.C], { padding: 0, anchor: 1, morphTime: 0.5, morphEase: 1 });
  slide(L.C, [[1.5, 0, 600, smooth], [3, 0, 0]]);
  keySwitch(L.C, [[0, 0], [1.5, 1]]);
  keySwitch(L.X, [[0, 1], [2.1, 0]]);
  keySwitch(L.Y, [[0, 0], [2.2, 1]]);
  for (let f = 50; f <= 100; f++) assert.ok(box.boxCompBounds(f / 30).r <= 1000.5, `no overshoot at frame ${f}`);
  near(box.boxCompBounds(4).r, 950, 'Y at the end');
});

test('Freeze with no keys and When Empty: Collapse holds the last shape that had layers in it', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  slide(title, [[0.5, -600, 0, smooth], [1, 0, 0], [4, 0, 0, smooth], [4.5, 600, 0]]);
  slide(sub, [[0.7, -600, 0, smooth], [1.2, 0, 0], [4.1, 0, 0, smooth], [4.6, 600, 0]]);
  comp.time = 2;
  const box = create(host, comp, [title, sub], { padding: 20, anchor: 1, whenEmpty: 2 });
  near(rect(box, 9).w, 0, 'collapsed at the end');
  box.setEffect('Freeze', 1);
  for (const t of [0, 2, 5, 9]) {
    const b = box.boxCompBounds(t);
    near([b.l, b.t, b.r, b.b], [180, 230, 620, 406], `held at ${t}`);
  }
});

test('two boxes pointed at each other by hand leave each other out instead of measuring forever', () => {
  const host = createHost();
  const { comp, title, sub } = scene(host);
  const a = create(host, comp, [title], { padding: 10 });
  const b = create(host, comp, [sub], { padding: 10 });
  a.effectsState.children.find((e) => e.name === 'Layer 1').children[0].ref = b;
  b.effectsState.children.find((e) => e.name === 'Layer 1').children[0].ref = a;
  // Each lists only the other: nothing to fit, no error.
  near(rect(a, 1).w, 0);
  near(rect(b, 1).w, 0);
});
