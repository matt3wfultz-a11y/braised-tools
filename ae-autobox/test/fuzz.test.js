'use strict';
// Random scenes against the In Box model's promises: whatever the layers do,
// the box never jumps while Morph Time is on, it fits the layers that are in
// once nothing is changing, and a layer that has come to rest is never cut.
// Seeded, so a failure names the scene that broke and reproduces.

const { test } = require('node:test');
const { assert, createHost, create, slide, keySwitch, cut, jumps, smooth } = require('./helpers');

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DUR = 8;
const PAD = 10;

// Two to four text layers, each with up to two slides, maybe an in or out
// point and maybe a switch that goes off and on again.
function build(seed) {
  const r = rng(seed);
  const pick = (a, b) => a + (b - a) * r();
  const host = createHost();
  const comp = host.newComp({ duration: DUR });
  const n = 2 + Math.floor(r() * 3);
  const layers = [];
  const spec = [];
  for (let i = 0; i < n; i++) {
    const w = Math.round(pick(120, 700)), h = Math.round(pick(30, 90));
    const o = {
      position: [Math.round(pick(100, 900)), Math.round(pick(150, 900))],
      rect: { left: 0, top: -h + 10, width: w, height: h },
    };
    if (r() < 0.3) o.inPoint = Math.round(pick(0.5, 3) * 30) / 30;
    if (r() < 0.3) o.outPoint = Math.round(pick(5, 7.5) * 30) / 30;
    layers.push(comp.layers.addText(`L${i}`, o));
    spec.push({ in: o.inPoint || 0, out: o.outPoint || DUR, moves: [], sw: [] });
  }
  const box = create(host, comp, layers, {
    padding: PAD, anchor: 1 + Math.floor(r() * 9), morphTime: Math.round(pick(0.2, 0.8) * 30) / 30, morphEase: 1 + Math.floor(r() * 4),
  });
  layers.forEach((l, i) => {
    const s = spec[i];
    let t = s.in;
    const list = [[0, 0, 0]];
    let x = 0, y = 0;
    for (let k = Math.floor(r() * 3); k > 0; k--) {
      const a = Math.round(pick(t, t + 2.5) * 30) / 30, d = Math.round(pick(0.2, 1) * 30) / 30;
      if (a + d > DUR - 1) break;
      const ease = r() < 0.5 ? smooth : undefined;
      list.push([a, x, y, ease]);
      x += Math.round(pick(-250, 250));
      y += Math.round(pick(-150, 150));
      list.push([a + d, x, y]);
      s.moves.push([a, a + d]);
      t = a + d + 0.1;
    }
    if (list.length > 1) slide(l, list.slice(1));
    if (r() < 0.35) {
      const off = Math.round(pick(s.in + 0.5, 5) * 30) / 30, on = Math.round(pick(off + 0.5, 7) * 30) / 30;
      keySwitch(l, [[0, 1], [off, 0], [on, 1]]);
      s.sw = [off, on];
    }
  });
  return { box, layers, spec, mt: box.effectValue('Morph Time') };
}

function on(s, t) {
  const sw = s.sw.length ? !(t >= s.sw[0] && t < s.sw[1]) : true;
  return sw && t >= s.in && t < s.out;
}

// Some layer went off since the last one came on: the box keeps its space
// (Hold) until another layer switches on, so it may be bigger than a fit.
function holding(spec, t) {
  let lastOn = -1, lastOff = -1;
  spec.forEach((s) => {
    // (Only changes while the layer is between its in and out points count.)
    const live = (x) => x >= s.in && x < s.out;
    const ons = [s.in].concat(s.sw.slice(1)).filter((x) => x > 0 && x <= t && live(x) && on(s, x));
    const offs = [s.out].concat(s.sw.slice(0, 1).filter(live)).filter((x) => x < DUR && x <= t && on(s, x - 1e-6));
    ons.forEach((x) => { lastOn = Math.max(lastOn, x); });
    offs.forEach((x) => { lastOff = Math.max(lastOff, x); });
  });
  return lastOff >= 0 && lastOff >= lastOn;
}

// Nothing starts, stops, moves or switches within Morph Time (plus a frame) of t.
function settled(spec, mt, t) {
  const m = mt + 2 / 30;
  return spec.every((s) => {
    const marks = [s.in, s.out].concat(s.sw);
    if (marks.some((x) => x > 0 && x < DUR && Math.abs(x - t) <= m)) return false;
    return s.moves.every(([a, b]) => t < a - m || t > b + m);
  });
}

function check(seed) {
  const { box, layers, spec, mt } = build(seed);
  const tag = `seed ${seed}`;
  assert.equal(jumps(box, 0, DUR - 1 / 30), 0, `${tag}: a jump`);
  for (let f = 0; f < DUR * 30; f += 3) {
    const t = f / 30;
    const inBox = layers.filter((l, i) => on(spec[i], t));
    if (!inBox.length) continue;
    // A layer that has landed is never cut.
    layers.forEach((l, i) => {
      if (!on(spec[i], t) || spec[i].moves.some(([a, b]) => t > a - 1 / 30 && t < b + 1 / 30)) return;
      if (!settled([spec[i]], mt, t)) return;
      assert.ok(cut(box, l, t) < 0.5, `${tag}: ${l.name} cut by ${cut(box, l, t).toFixed(2)} at ${t.toFixed(3)}`);
    });
    // Nothing changing: the box fits exactly the layers that are in (or,
    // holding a layer's space, at least covers them).
    if (!settled(spec, mt, t)) continue;
    const b = box.boxCompBounds(t);
    const u = inBox.map((l) => l.compBounds(t)).reduce((a, c) => ({
      l: Math.min(a.l, c.l), t: Math.min(a.t, c.t), r: Math.max(a.r, c.r), b: Math.max(a.b, c.b),
    }));
    const fit = [u.l - PAD, u.t - PAD, u.r + PAD, u.b + PAD];
    const got = [b.l, b.t, b.r, b.b];
    const say = `${tag}: at ${t.toFixed(3)} the box is ${got.map((v) => v.toFixed(1))}, the layers in need ${fit.map((v) => v.toFixed(1))}`;
    if (holding(spec, t)) assert.ok(got[0] <= fit[0] + 0.5 && got[1] <= fit[1] + 0.5 && got[2] >= fit[2] - 0.5 && got[3] >= fit[3] - 0.5, say);
    else assert.ok(got.every((v, k) => Math.abs(v - fit[k]) < 0.5), say);
  }
}

test('random scenes: no jumps, a landed layer is never cut, and the box fits once things settle', () => {
  const first = Number(process.env.AUTOBOX_FUZZ_SEED || 1);
  const count = Number(process.env.AUTOBOX_FUZZ_COUNT || 60);
  for (let seed = first; seed < first + count; seed++) check(seed);
});
