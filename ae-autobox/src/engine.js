// AutoBox expression engine (ES3). scripts/build-engine.js writes it into
// AutoBox.jsx as ENGINE. AB_BOX is the box layer; AB_HOME is set before it
// (Auto Keys reads it; the box itself doesn't).
var AB_T = time;
var AB_FD = thisComp.frameDuration;
var AB_HALF = AB_FD / 2;
function ab_ctl(n, d) { try { return AB_BOX.effect(n)(1).value; } catch (err) { return d; } }
function ab_ctlAt(n, t, d) { try { return AB_BOX.effect(n)(1).valueAtTime(t); } catch (err) { return d; } }
var AB_IN = AB_BOX.inPoint;
var AB_OUT = AB_BOX.outPoint;
var AB_ANCHOR = Math.min(8, Math.max(0, Math.round(ab_ctl("Box Anchor", 1)) - 1));
var AB_PAD = ab_ctl("Padding", 0);
var AB_PT = AB_PAD + ab_ctl("Extra Top", 0);
var AB_PR = AB_PAD + ab_ctl("Extra Right", 0);
var AB_PB = AB_PAD + ab_ctl("Extra Bottom", 0);
var AB_PL = AB_PAD + ab_ctl("Extra Left", 0);
var AB_MINW = ab_ctl("Min Width", 0);
var AB_MINH = ab_ctl("Min Height", 0);
// Read where the box starts: switching it mid-shot would make the box jump.
var AB_FOLLOW = ab_ctlAt("Follow Every Frame", AB_IN, 0) > 0;
var AB_GROW = Math.round(ab_ctl("Grow From", 1));
var AB_COLLAPSE = Math.round(ab_ctl("When Empty", 1)) == 2;
// Morph Time and Ease as they are when a morph starts.
function ab_mt(t) { return Math.max(0, ab_ctlAt("Morph Time", t, 0.4)); }
var AB_EZ = {};
function ab_ease(f, t) {
  var e = AB_EZ[t];
  if (e === undefined) e = AB_EZ[t] = Math.round(ab_ctlAt("Morph Ease", t, 4));
  f = Math.max(0, Math.min(1, f));
  if (e == 2) return f * f * f;
  if (e == 3) return 1 - (1 - f) * (1 - f) * (1 - f);
  if (e == 4) return f < 0.5 ? 4 * f * f * f : 1 - Math.pow(-2 * f + 2, 3) / 2;
  return f;
}

// ---- members ---------------------------------------------------------------
// The box's layers are the ones its Layer controls point at (the list in its
// Effect Controls). Parenting, visibility and opacity don't decide anything:
// each layer's In Box switch (a checkbox on the layer) and its in and out
// points do.
function ab_isText(L) { try { return L.text.sourceText !== undefined; } catch (err) { return false; } }
// A live box (a released one keeps its shape but loses its controls).
function ab_isBox(L) { try { L.content("AutoBox"); L.effect("Padding"); return true; } catch (err) { return false; } }
function ab_list() {
  var out = [], seen = {}, fx = AB_BOX("ADBE Effect Parade"), i, L;
  for (i = 1; i <= fx.numProperties; i++) {
    try {
      L = fx(i)("ADBE Layer Control-0001");
      if (!L || L.index == AB_BOX.index || seen[L.index]) continue;
    } catch (err) { continue; }
    seen[L.index] = true;
    out.push(L);
  }
  return out;
}
// Whether the lists of box L (and of the boxes on them) lead back to this box.
function ab_loops(L) {
  var todo = [L], seen = {}, n = 0, i, fx, X, Y;
  while (todo.length && n++ < 50) {
    X = todo.pop();
    if (seen[X.index]) continue;
    seen[X.index] = true;
    try { fx = X("ADBE Effect Parade"); } catch (err) { continue; }
    for (i = 1; i <= fx.numProperties; i++) {
      try {
        Y = fx(i)("ADBE Layer Control-0001");
        if (!Y || Y.index == X.index) continue;
        if (Y.index == AB_BOX.index) return true;
        todo.push(Y);
      } catch (err2) {}
    }
  }
  return false;
}
// L and every layer above it.
function ab_up(L) {
  var c = [L];
  for (var g = 0; g < 50 && c[c.length - 1].hasParent; g++) c.push(c[c.length - 1].parent);
  return c;
}
// The In Box switch, or null (always on).
function ab_switch(L) {
  try { if (!L("ADBE Effect Parade").numProperties) return null; } catch (err) {}
  try { return L.effect("In Box")(1); } catch (err2) { return null; }
}
// Each member with the way into the box's space: up its own chain to the
// first layer it shares with the box (chain), then down the box's (bchain).
function ab_members() {
  var list = ab_list(), up = ab_up(AB_BOX), out = [], i, j, k;
  for (i = 0; i < list.length; i++) {
    try {
      var L = list[i], mine = ab_up(L), chain = [], meet = -1;
      for (j = 0; j < mine.length && meet < 0; j++) {
        for (k = 0; k < up.length; k++) if (up[k].index == mine[j].index) { meet = k; break; }
        if (meet < 0) chain.push(mine[j]);
      }
      var a = L.inPoint, b = L.outPoint;
      // in/out: a time-reversed layer has its in point after its out point.
      var m = { L: L, i: L.index, chain: chain, bchain: meet < 0 ? up : up.slice(0, meet), text: ab_isText(L),
        lin: Math.min(a, b), lout: Math.max(a, b), box: ab_isBox(L), sw: ab_switch(L), cache: {}, own: [] };
      // A camera or light has no size to measure: leave it out.
      for (j = 0; j < chain.length; j++) ab_xf(chain[j], AB_IN);
      // A box listed here that lists this box back (Layer controls pointed by
      // hand) would measure itself forever: leave it out. A layer that can't
      // be measured, too (a box is measured soon enough).
      if (m.box) {
        if (ab_loops(L)) continue;
      } else L.sourceRectAtTime(0, false);
      out.push(m);
    } catch (err) {}
  }
  return out;
}

// ---- geometry --------------------------------------------------------------
// A layer's transform at time T (cached).
var AB_TM = {};
function ab_xf(X, T) {
  var key = X.index + "@" + T;
  if (AB_TM[key]) return AB_TM[key];
  var tr = X.transform, r = tr.rotation.valueAtTime(T) * Math.PI / 180;
  var q = { a: tr.anchorPoint.valueAtTime(T), s: tr.scale.valueAtTime(T), p: tr.position.valueAtTime(T), c: Math.cos(r), sn: Math.sin(r) };
  AB_TM[key] = q;
  return q;
}
function ab_map(q, x, y) {
  var dx = (x - q.a[0]) * q.s[0] / 100, dy = (y - q.a[1]) * q.s[1] / 100;
  return [q.p[0] + dx * q.c - dy * q.sn, q.p[1] + dx * q.sn + dy * q.c];
}
// The other way: from the parent's space into the layer's.
function ab_unmap(q, x, y) {
  var dx = x - q.p[0], dy = y - q.p[1], sx = q.s[0], sy = q.s[1];
  if (Math.abs(sx) < 1e-6) sx = 1e-6;
  if (Math.abs(sy) < 1e-6) sy = 1e-6;
  return [(dx * q.c + dy * q.sn) * 100 / sx + q.a[0], (dy * q.c - dx * q.sn) * 100 / sy + q.a[1]];
}
// A point of the member's at time T, in the box's space as the box is now:
// a layer that rides with the box keeps its place in it.
function ab_toBox(m, T, x, y) {
  var p = [x, y], j;
  for (j = 0; j < m.chain.length; j++) p = ab_map(ab_xf(m.chain[j], T), p[0], p[1]);
  for (j = m.bchain.length - 1; j >= 0; j--) p = ab_unmap(ab_xf(m.bchain[j], AB_T), p[0], p[1]);
  return p;
}
// sourceRectAtTime reads its time as the layer's own time: convert.
function ab_rect(m, t) {
  var lt = t;
  try { lt = m.L.sourceTime(t); } catch (err) { lt = t - m.L.startTime; }
  return m.L.sourceRectAtTime(lt, !m.text);
}
// A member's bounds in box space, placed where it is at time T.
function ab_geom(m, T) {
  var key = "g" + T;
  if (m.cache[key]) return m.cache[key];
  var sr = ab_rect(m, T), xs = [sr.left, sr.left + sr.width], ys = [sr.top, sr.top + sr.height];
  // An empty box in this one adds nothing (its stroke alone would).
  if (m.box) {
    var core = m.L.sourceRectAtTime(T - m.L.startTime, false);
    if (core.width < 0.01 && core.height < 0.01) xs = ys = [0, 0];
  }
  var g = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity };
  for (var k = 0; k < 4; k++) {
    var p = ab_toBox(m, T, xs[k % 2], ys[Math.floor(k / 2)]);
    g.l = Math.min(g.l, p[0]); g.t = Math.min(g.t, p[1]); g.r = Math.max(g.r, p[0]); g.b = Math.max(g.b, p[1]);
  }
  m.cache[key] = g;
  return g;
}
function ab_area(g) { return Math.max(0, g.r - g.l) * Math.max(0, g.b - g.t); }
function ab_overlap(a, b) {
  return Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
}
function ab_padded(g) { return { l: g.l - AB_PL, t: g.t - AB_PT, r: g.r + AB_PR, b: g.b + AB_PB }; }
// Clear of each other (a little overlap allowed).
function ab_apart(a, b) { return ab_overlap(a, b) <= 0.05 * Math.min(ab_area(a), ab_area(b)) + 1e-9; }
// Opaque enough and not scaled away at t. Only where the box grows from
// reads this (a layer that fades in finds the box there); whether a layer
// counts is its switch's business. A move's end is read just inside the
// layer's life.
function ab_shownAt(m, t) { return ab_shown(m, Math.max(m.lin, Math.min(t, m.lout - AB_FD))); }
function ab_shown(m, t) {
  var key = "p" + t;
  if (m.cache[key] !== undefined) return m.cache[key];
  var on = true;
  try { on = m.L.transform.opacity.valueAtTime(t) > 1; } catch (err) {}
  if (on && m.hide) on = ab_textVis(m, t) > 0.01;
  for (var j = 0; on && j < m.chain.length; j++) {
    var s = ab_xf(m.chain[j], t).s;
    if (Math.abs(s[0]) < 0.5 || Math.abs(s[1]) < 0.5) on = false;
  }
  m.cache[key] = on;
  return on;
}

// ---- moves: what a member's keyframes do -----------------------------------
function ab_d2(a, b) {
  if (typeof a == "number") return (a - b) * (a - b);
  var d = 0;
  for (var i = 0; i < a.length; i++) d += (a[i] - b[i]) * (a[i] - b[i]);
  return d;
}
// Changing keyframe segments of P. A hold key's jump is instantaneous.
// kind: 0 position/anchor (px), 1 scale (%), 2 rotation, 3 opacity, 4 text reveal.
function ab_segs(P, kind, out) {
  var n = P.numKeys;
  if (n < 2) return;
  var ta = P.key(1).time, va = P.valueAtTime(ta);
  for (var i = 2; i <= n; i++) {
    var tb = P.key(i).time, vb = P.valueAtTime(tb);
    if (ab_d2(va, vb) > 1e-6) {
      var late = P.valueAtTime(Math.max(ta, tb - AB_HALF)), mid = P.valueAtTime((ta + tb) / 2);
      if (ab_d2(mid, va) < 1e-6 && ab_d2(late, va) < 1e-6) out.push({ s: tb, e: tb, P: null, kind: kind });
      else out.push({ s: ta, e: tb, P: P, kind: kind, a: va, b: vb });
    }
    ta = tb;
    va = vb;
  }
}
// The member's own moves: its transform, opacity and text, and those of the
// layers above it (a null it rides) on the way to the box's space.
function ab_moves(m) {
  var segs = [], j, i;
  for (j = 0; j < m.chain.length; j++) {
    var tr = m.chain[j].transform;
    var props = [[tr.position, 0], [tr.scale, 1], [tr.rotation, 2], [tr.anchorPoint, 0]];
    if (!tr.position.numKeys) {
      try { props.push([tr.xPosition, 0], [tr.yPosition, 0]); } catch (err) {}
    }
    for (i = 0; i < props.length; i++) {
      try {
        // Tracking data or baked wiggle: too many keys to read as moves.
        if (props[i][0].numKeys > 24) m.dense = true;
        else ab_segs(props[i][0], props[i][1], segs);
      } catch (err2) {}
    }
  }
  try { ab_segs(m.L.transform.opacity, 3, segs); } catch (err3) {}
  if (m.text) {
    try {
      var st = m.L.text.sourceText;
      for (i = 2; i <= st.numKeys; i++) segs.push({ s: st.key(i).time, e: st.key(i).time, P: null, kind: 5 });
    } catch (err4) {}
    // Text animators: their Range Selectors' Start / End / Offset.
    try {
      var A = m.L("ADBE Text Properties")("ADBE Text Animators");
      for (i = 1; i <= A.numProperties; i++) {
        var S = A(i)("ADBE Text Selectors");
        for (j = 1; j <= S.numProperties; j++) {
          var names = ["ADBE Text Percent Start", "ADBE Text Percent End", "ADBE Text Percent Offset",
            "ADBE Text Index Start", "ADBE Text Index End", "ADBE Text Index Offset"];
          for (var n = 0; n < names.length; n++) {
            try { ab_segs(S(j)(names[n]), 4, segs); } catch (err5) {}
          }
          try { ab_segs(S(j)("ADBE Text Range Advanced")("ADBE Text Selector Max Amount"), 4, segs); } catch (err7) {}
        }
        // An animator's own Opacity or Scale keyed: a reveal too.
        try { ab_segs(A(i)("ADBE Text Animator Properties")("ADBE Text Opacity"), 4, segs); } catch (err8) {}
        try { ab_segs(A(i)("ADBE Text Animator Properties")("ADBE Text Scale 3D"), 4, segs); } catch (err9) {}
      }
    } catch (err6) {}
  }
  for (i = 0; i < segs.length; i++) segs[i].n = i;
  segs.sort(function (x, y) { return x.s - y.s || x.e - y.e || x.kind - y.kind || x.n - y.n; });
  // Segments that start together and end about together are one move (X and
  // Y, or a slide with a fade). Back-to-back segments stay separate moves.
  var moves = [];
  for (i = 0; i < segs.length; i++) {
    var g = segs[i], mv = null;
    for (j = moves.length - 1; j >= 0 && !mv; j--) {
      var c = moves[j], shorter = Math.min(c.e - c.s, g.e - g.s);
      if (Math.abs(c.s - g.s) <= AB_HALF && Math.abs(c.e - g.e) <= Math.max(0.25, shorter / 2)) mv = c;
    }
    if (!mv) {
      mv = { s: g.s, e: g.e, segs: [] };
      moves.push(mv);
    }
    mv.segs.push(g);
    if (g.e > mv.e) mv.e = g.e;
  }
  for (i = 0; i < moves.length; i++) {
    // s0: when to look at where it was (just before a jump).
    moves[i].s0 = moves[i].e - moves[i].s < AB_HALF ? moves[i].s - AB_HALF : moves[i].s;
    ab_driver(m, moves[i]);
  }
  for (i = 0; i < moves.length; i++) moves[i].n = i;
  moves.sort(function (x, y) { return x.s - y.s || x.e - y.e || x.n - y.n; });
  return moves;
}
// The curve the box borrows: the segment with the biggest effect on the
// member's size or place (a fade or a text reveal only if nothing moves).
function ab_driver(m, mv) {
  mv.d = null;
  mv.txt = true;
  mv.reveal = false;
  var best = 0, g = ab_geom(m, mv.e), size = Math.max(1, ((g.r - g.l) + (g.b - g.t)) / 2);
  for (var i = 0; i < mv.segs.length; i++) {
    var sg = mv.segs[i];
    if (sg.kind != 5) mv.txt = false;
    if (sg.kind == 4) mv.reveal = true;
    if (!sg.P) continue;
    var d = Math.sqrt(ab_d2(sg.a, sg.b)), w = 0;
    if (sg.kind == 0) w = d;
    else if (sg.kind == 1) w = d / 100 * size;
    else if (sg.kind == 2) w = d * Math.PI / 180 * size;
    else w = d * 1e-3;
    if (d >= 1 && w > best) {
      best = w;
      mv.d = { P: sg.P, a: sg.a, b: sg.b };
    }
  }
}
// Whether a move changes where the member is or how big it is.
function ab_moved(m, v) {
  var a = ab_geom(m, v.s0), b = ab_geom(m, v.e);
  return Math.abs(a.l - b.l) + Math.abs(a.t - b.t) + Math.abs(a.r - b.r) + Math.abs(a.b - b.b) > 0.5;
}
// How far along a curve is at t: the value projected onto the line from a to
// b, so the box keeps the layer's easing, overshoot and bounce.
function ab_proj(d, t) {
  var v = d.P.valueAtTime(t), p;
  if (typeof v == "number") p = (v - d.a) / (d.b - d.a);
  else {
    var num = 0, den = 0;
    for (var i = 0; i < v.length; i++) {
      num += (v[i] - d.a[i]) * (d.b[i] - d.a[i]);
      den += (d.b[i] - d.a[i]) * (d.b[i] - d.a[i]);
    }
    p = num / den;
  }
  return Math.max(-0.5, Math.min(1.5, p));
}

// ---- when each member counts -----------------------------------------------
// A morph: over [s, e] on curve d (picked up at p0 when it starts mid-way),
// or instantaneous (Morph Time around s), or a snap. T: when the member is
// measured (-1: live).
var AB_SEQ = 0;
function ab_ev(m, kind, s, mv, T) {
  var ev = { m: m, kind: kind, s: s, e: s, d: null, p0: 0, T: T, snap: false, inst: true, seq: AB_SEQ++, mv: mv, mt: ab_mt(s) };
  if (mv && mv.d && mv.e - s > AB_HALF) {
    var p0 = s > mv.s + 1e-9 ? ab_proj(mv.d, s) : 0;
    if (p0 < 0.95) {
      ev.d = mv.d; ev.p0 = p0; ev.e = mv.e; ev.inst = false;
    }
  }
  if (ev.inst && ev.mt <= 0) ev.snap = true;
  return ev;
}
// Picking a curve up mid-way: start at 0 without amplifying its overshoot.
function ab_renorm(p, p0) {
  if (p < p0) return p - p0;
  if (p <= 1) return (p - p0) / (1 - p0);
  return p;
}
// [on, off) runs: its switch is on and it's between its in and out points.
// Checkbox keys hold.
function ab_runs(m) {
  var runs = [], sw = m.sw, a = m.lin, b = m.lout, i;
  if (!sw || !sw.numKeys) {
    if (!sw || sw.valueAtTime(a) > 0) runs.push([a, b]);
    return runs;
  }
  var on = sw.valueAtTime(a + AB_HALF) > 0, start = a;
  for (i = 1; i <= sw.numKeys; i++) {
    var k = sw.key(i), v = k.value > 0;
    if (k.time <= a + AB_HALF) continue;
    if (k.time >= b) break;
    if (v && !on) start = k.time;
    if (!v && on) runs.push([start, k.time]);
    on = v;
  }
  if (on) runs.push([start, b]);
  return runs;
}
// Switched on at a: borrow a move that's under way or starts within Morph
// Time and ends before the switch goes off (its curve, measured where it
// ends; a fade finds the box there);
// otherwise morph over Morph Time to where it is (or lands, if it jumps
// right then).
function ab_switchOn(m, mv, a, b) {
  var mt = ab_mt(a), T = a, i;
  for (i = 0; i < mv.length; i++) {
    var v = mv[i];
    if (v.s <= a + mt && v.e > a + AB_HALF && v.e <= b + AB_HALF && v.d) return ab_ev(m, 0, Math.max(a, v.s), v, v.e);
  }
  for (i = 0; i < mv.length; i++) if (mv[i].s >= a - AB_HALF && mv[i].s <= a + mt + AB_HALF && mv[i].s < b - AB_HALF && mv[i].e - mv[i].s < AB_HALF) T = Math.max(T, mv[i].e);
  return ab_ev(m, 0, a, null, T);
}
// The member's in/out intervals [{ a, enter, b, leave }] and the moves the box
// follows while it's in (each to where it ends, on its curve).
function ab_timeline(m) {
  var tl = { segs: [], repos: [] }, runs = ab_runs(m), i, j;
  for (i = 0; i < runs.length; i++) {
    var a = runs[i][0], b = runs[i][1];
    var ev = m.live ? ab_ev(m, 0, a, null, -1) : ab_switchOn(m, m.mv, a, b);
    // In at the box's first frame: the box is there from the start.
    if (a <= AB_IN + AB_HALF && !ev.d) ev.snap = true;
    var out = null;
    for (j = 0; j < m.mv.length && b < 1e8; j++) if (Math.abs(m.mv[j].s - b) <= AB_HALF) out = m.mv[j];
    tl.segs.push({ a: a, enter: ev, b: b >= Math.min(AB_OUT, 1e8) - AB_HALF ? 1e9 : b, leave: out });
    if (m.live) continue;
    for (j = 0; j < m.mv.length; j++) {
      var v = m.mv[j];
      // (A move under way as it switches on that goes on after the one it
      // borrowed, like a slide longer than its fade, takes it the rest of
      // the way.)
      // (A move that runs on after it switches off is it leaving: not followed.)
      if (v === ev.mv || v.s >= b - AB_HALF || v.e > b + AB_HALF || !ab_moved(m, v)) continue;
      if (v.s <= Math.max(a, ev.T) + AB_HALF && v.e <= Math.max(a, ev.mv ? ev.e : a, ev.T) + AB_HALF) continue;
      if (v.d || v.e - v.s < AB_HALF || v.txt) tl.repos.push(ab_ev(m, 1, Math.max(a, v.s), v, v.e));
    }
  }
  return ab_jitter(m, tl);
}
// Expressions, not keyframes, move it (wiggle, a counter, a rig, a wiggle on
// top of keys): the box follows it frame by frame. Read by sampling its life
// after its last key, the same on every frame.
function ab_live(m) {
  var j, k, n, end = Math.min(m.lout, AB_OUT, thisComp.duration) - AB_HALF;
  var last = function (P) { return P.numKeys ? P.key(P.numKeys).time : -1e9; };
  var moves = function (get, t0) {
    t0 = Math.max(m.lin, t0);
    var v0 = get(t0);
    for (n = 0; n < 2; n++) {
      var t1 = t0 + (end - t0) * (n ? 0.93 : 0.41);
      if (t1 > t0 + AB_HALF && ab_d2(v0, get(t1)) > 1e-6) return true;
    }
    return false;
  };
  for (j = 0; j < m.chain.length; j++) {
    var tr = m.chain[j].transform, props = [tr.position, tr.scale, tr.rotation, tr.anchorPoint];
    for (k = 0; k < props.length; k++) {
      var P = props[k], t0 = last(P);
// Separated position: its keys are on X and Y.
      if (k == 0) {
        try { t0 = Math.max(t0, last(tr.xPosition), last(tr.yPosition)); } catch (err) {}
      }
      if (moves(function (t) { return P.valueAtTime(t); }, t0)) return true;
    }
  }
  if (m.text) {
// After the last Source Text key, and after the text animators' last
// keys (an animator that moves or scales letters changes the bounds).
    var st = -1e9;
    try { st = last(m.L.text.sourceText); } catch (err2) {}
    try { st = Math.max(st, ab_lastKey(m.L("ADBE Text Properties")("ADBE Text Animators"), 5)); } catch (err3) {}
    var rectAt = function (t) { var r = ab_rect(m, t); return [r.left, r.top, r.width, r.height]; };
    if (moves(rectAt, st)) return true;
  }
  return false;
}
// The time of the last keyframe in a property group, `depth` levels down.
function ab_lastKey(G, depth) {
  var t = -1e9, n = 0, i;
  try { if (G.numKeys) t = G.key(G.numKeys).time; } catch (err) {}
  if (depth > 0) {
    try { n = G.numProperties; } catch (err2) { n = 0; }
    for (i = 1; i <= n; i++) t = Math.max(t, ab_lastKey(G(i), depth - 1));
  }
  return t;
}
// Many little moves (wiggler keys) don't reshape the box: it holds a shape
// that covers every one of them. Source Text changes still reshape it.
function ab_jitter(m, tl) {
  var moved = function (r, sg) { return r.s >= sg.a && r.s < sg.b && !(r.mv && r.mv.txt); };
  for (var i = 0; i < tl.segs.length; i++) {
    var sg = tl.segs[i], Ts = [sg.enter.T], j;
    for (j = 0; j < tl.repos.length; j++) if (moved(tl.repos[j], sg)) Ts.push(tl.repos[j].T);
    if (Ts.length <= 9) continue;
    sg.enter.Ts = Ts;
    var keep = [];
    for (j = 0; j < tl.repos.length; j++) if (!moved(tl.repos[j], sg)) keep.push(tl.repos[j]);
    tl.repos = keep;
  }
  return tl;
}
// Each member's timeline. Moved by expressions or dense keys, or a box
// itself (it morphs on its own): followed frame by frame.
function ab_timelines(members) {
  for (var i = 0; i < members.length; i++) {
    var m = members[i];
    m.mv = ab_moves(m);
    m.live = m.box || m.dense || ab_live(m);
    m.tl = ab_timeline(m);
  }
}

// ---- the box over time -----------------------------------------------------
function ab_grow(lo, hi, min, a) {
  var d = min - (hi - lo);
  if (d <= 0) return [lo, hi];
  if (a == 0) return [lo, hi + d];
  if (a == 1) return [lo - d / 2, hi + d / 2];
  return [lo - d, hi];
}
function ab_pad(u) {
  if (!u || u.l > u.r) return null;
  var ax = AB_ANCHOR % 3, ay = Math.floor(AB_ANCHOR / 3);
  var gx = ab_grow(u.l - AB_PL, u.r + AB_PR, AB_MINW, ax), gy = ab_grow(u.t - AB_PT, u.b + AB_PB, AB_MINH, ay);
  return { l: gx[0], t: gy[0], r: gx[1], b: gy[1] };
}
// The box around the members in `set` ([member, T] pairs) at time `now`.
function ab_fit(set, now) {
  var u = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity }, i, k;
  for (i = 0; i < set.length; i++) {
    var m = set[i][0], Ts = set[i][2] || [set[i][1]];
    for (k = 0; k < Ts.length; k++) {
      var g = ab_geom(m, Ts[k] < 0 ? now : Ts[k]);
      if (g.r - g.l < 0.01 && g.b - g.t < 0.01) continue;
      u.l = Math.min(u.l, g.l); u.t = Math.min(u.t, g.t); u.r = Math.max(u.r, g.r); u.b = Math.max(u.b, g.b);
    }
  }
  return ab_pad(u);
}
function ab_point(x, y) { return { l: x, t: y, r: x, b: y }; }
function ab_anchorPt(r) {
  var ax = AB_ANCHOR % 3, ay = Math.floor(AB_ANCHOR / 3);
  return ab_point(r.l + (r.r - r.l) * ax / 2, r.t + (r.b - r.t) * ay / 2);
}
// Where the box grows from (or shrinks to) for event ev around rect R: the
// side a sliding layer comes from (or leaves by), the point a layer scales
// from, the reading start of a text reveal, or else Box Anchor. A layer that
// fades in finds the box already there.
function ab_origin(ev, R, leaving) {
  var mv = ev.mv;
  if (AB_GROW == 2 || !mv || !ev.m) return ab_anchorPt(R);
  var m = ev.m, tOut = leaving ? mv.e : mv.s0, tIn = leaving ? mv.s0 : mv.e, j;
  var a = ab_geom(m, tOut), b = ab_geom(m, tIn);
  var dx = (b.l + b.r - a.l - a.r) / 2, dy = (b.t + b.b - a.t - a.b) / 2, still = Math.abs(dx) < 1 && Math.abs(dy) < 1;
  // Text typed on (or off) in place: from (or to) the start of the line.
  if (mv.reveal && still) return { l: R.l, t: R.t, r: R.l, b: R.b };
  if (!ab_shownAt(m, tOut)) {
    var scaled = false;
    for (j = 0; j < m.chain.length; j++) {
      var sc = ab_xf(m.chain[j], tOut).s;
      if (Math.abs(sc[0]) < 0.5 || Math.abs(sc[1]) < 0.5) scaled = true;
    }
    if (!scaled || !m.chain.length) return leaving ? ab_anchorPt(R) : R;
    // A scale-in grows from the layer's anchor point.
    var q = ab_xf(m.chain[0], tIn), p = ab_toBox(m, tIn, q.a[0], q.a[1]);
    return ab_point(Math.max(R.l, Math.min(R.r, p[0])), Math.max(R.t, Math.min(R.b, p[1])));
  }
  if (still) return ab_anchorPt(R);
  // (dx, dy) runs from where it's out to where it's in: coming in, grow from
  // the side it comes from; leaving, shrink toward the side it leaves by.
  if (Math.abs(dy) >= Math.abs(dx)) return dy < 0 ? { l: R.l, t: R.b, r: R.r, b: R.b } : { l: R.l, t: R.t, r: R.r, b: R.t };
  return dx > 0 ? { l: R.l, t: R.t, r: R.l, b: R.b } : { l: R.r, t: R.t, r: R.r, b: R.b };
}
// Every change of the box, in order: morphs to fit who's in. A layer that
// leaves keeps its space (held) until the next one comes in, unless a layer
// is still on its way in: then that morph refits without it. Morphs that
// start together are ordered by what they do (ab_leads), not by the layers'
// order in the timeline.
function ab_events(members) {
  var items = [], i, j;
  for (i = 0; i < members.length; i++) {
    var M = members[i], tl = M.tl;
    M.own = [];
    for (j = 0; j < tl.segs.length; j++) {
      items.push(tl.segs[j].enter);
      M.own.push(tl.segs[j].enter);
      if (tl.segs[j].b < 1e8 && tl.segs[j].b < AB_OUT) items.push({ m: M, kind: 2, s: tl.segs[j].b, e: tl.segs[j].b, mv: tl.segs[j].leave, seq: AB_SEQ++ });
    }
    for (j = 0; j < tl.repos.length; j++) {
      items.push(tl.repos[j]);
      M.own.push(tl.repos[j]);
    }
    M.own.sort(function (x, y) { return x.s - y.s || x.seq - y.seq; });
  }
// Leaves first, then snaps, then the quicker morph, then the one that leads.
  var rank = function (x) { return x.kind == 2 ? 0 : (x.snap ? 1 : 2); };
  items.sort(function (x, y) {
    return x.s - y.s || rank(x) - rank(y) || x.e - y.e ||
      (x.kind == 2 ? 0 : (ab_leads(x, y) ? -1 : (ab_leads(y, x) ? 1 : 0))) || x.seq - y.seq;
  });
  var ins = [], held = [], E = [], empty = true;
  var find = function (list, m) {
    for (var n = 0; n < list.length; n++) if (list[n][0] === m) return n;
    return -1;
  };
  var snapshot = function (withHeld) { return withHeld ? ins.concat(held) : ins.slice(0); };
  for (i = 0; i < items.length; i++) {
    var it = items[i], at = find(ins, it.m);
    if (it.kind == 2) {
      if (at < 0) continue;
      var entry = ins.splice(at, 1)[0];
// A layer still on its way in (on its curve, or over Morph Time after
// it appeared): that morph refits without the leaver, on what's left
// of it.
      var run = null;
      for (j = E.length - 1; j >= 0; j--) {
        var x = E[j];
        if (x.kind == 0 && x.m !== it.m && !x.snap && x.s <= it.s && it.s < ab_end(x) - AB_HALF && (!run || ab_end(x) > ab_end(run))) run = x;
      }
      if (run && ins.length) {
        held = [];
// (Without a curve to follow, over at least Morph Time.)
        var rf = { m: run.m, kind: 3, s: it.s, e: ab_end(run), d: null, p0: 0, inst: true, post: true, snap: false,
          mt: Math.max(ab_end(run) - it.s, ab_mt(it.s)), set: snapshot(false) };
        if (!run.inst) {
          rf.p0 = ab_proj(run.d, it.s);
          if (rf.p0 < 0.95) {
            rf.d = run.d;
            rf.inst = false;
          }
        }
        E.push(rf);
      } else if (!ins.length && AB_COLLAPSE) {
        held = [];
        empty = true;
        var cl = ab_ev(it.m, 4, it.s, it.mv, 0);
        cl.set = null;
        E.push(cl);
      } else {
        held.push(entry);
      }
      continue;
    }
    if (it.kind == 0) {
      if (at >= 0) ins.splice(at, 1);
      var h = find(held, it.m);
      if (h >= 0) held.splice(h, 1);
      held = [];
      ins.push([it.m, it.T, it.Ts]);
      it.set = snapshot(false);
      it.fresh = empty;
      empty = false;
    } else {
      if (at < 0) continue;
      ins[at] = [it.m, it.T, ins[at][2]];
      it.set = snapshot(true);
    }
    E.push(it);
  }
  return E;
}
// Which of two morphs that start together goes first (and, into an empty
// box, decides where it grows from): a curve over a change with none, then
// the bigger move, the longer one, the bigger layer, the higher one, the one
// further left.
function ab_leads(a, b) {
  if (a.inst != b.inst) return !a.inst;
  var wa = ab_change(a), wb = ab_change(b);
  if (Math.abs(wa - wb) > 0.5) return wa > wb;
  if (Math.abs((a.e - a.s) - (b.e - b.s)) > AB_HALF) return a.e - a.s > b.e - b.s;
  var ga = ab_geom(a.m, a.T < 0 ? a.s : a.T), gb = ab_geom(b.m, b.T < 0 ? b.s : b.T);
  if (Math.abs(ab_area(ga) - ab_area(gb)) > 1) return ab_area(ga) > ab_area(gb);
  if (Math.abs(ga.t - gb.t) > 0.5) return ga.t < gb.t;
  return ga.l < gb.l;
}
function ab_change(ev) {
  if (!ev.mv) return 0;
  var a = ab_geom(ev.m, ev.mv.s0), b = ab_geom(ev.m, ev.mv.e);
  return Math.abs(a.l - b.l) + Math.abs(a.t - b.t) + Math.abs(a.r - b.r) + Math.abs(a.b - b.b);
}
// Progress of morph ev at t on one edge. Overshoot may only make the box
// bigger: a growing edge never goes back past where it started, a
// shrinking one never past where it ends. gate: nothing starts before it.
function ab_prog(ev, t, grows, gate) {
  if (ev.snap) return t >= ev.s ? 1 : 0;
  if (ev.inst) {
// No curve: growing edges get there by the change, shrinking edges after it.
    if (ev.mt <= 0) return t >= ev.s ? 1 : 0;
// (post: a refit runs after its change, whichever way an edge goes.)
    var pre = grows && !ev.post, a = pre ? Math.max(ev.s - ev.mt, gate) : ev.s, d = pre ? ev.s - a : ev.mt;
    if (d <= 0) return t >= ev.s ? 1 : 0;
    return ab_ease((t - a) / d, ev.s);
  }
  if (t <= ev.s) return 0;
  if (t >= ev.e) return 1;
  var p = ab_renorm(ab_proj(ev.d, t), ev.p0);
  return grows ? Math.max(p, 0) : Math.min(p, 1);
}
// When a morph starts changing the box, and when it's done.
function ab_start(ev) { return ev.inst && !ev.snap && !ev.post && ev.kind != 4 ? ev.s - ev.mt : ev.s; }
function ab_end(ev) { return ev.snap ? ev.s : (ev.inst ? ev.s + Math.max(0, ev.mt) : ev.e); }
// One morph's change of the box at t, from rect `from` to rect R.
function ab_step(box, ev, from, R, t, gate, sign) {
  // Without a curve, a change never takes an edge past where it's going
  // (a refit still running and a layer getting ready can't add up).
  var cap = ev.inst && !ev.snap && sign > 0;
  var one = function (v, a, b, grows) {
    var n = v + sign * (b - a) * ab_prog(ev, t, grows, gate);
    if (!cap) return n;
    return b > a ? Math.min(n, Math.max(v, b)) : Math.max(n, Math.min(v, b));
  };
  box.l = one(box.l, from.l, R.l, R.l < from.l);
  box.t = one(box.t, from.t, R.t, R.t < from.t);
  box.r = one(box.r, from.r, R.r, R.r > from.r);
  box.b = one(box.b, from.b, R.b, R.b > from.b);
}
// The box at time t: where it grows from, plus each morph's change on its own
// curve (so morphs that overlap blend instead of restarting). null: nothing
// ever comes in.
function ab_smart(E, t) {
  var r = ab_morphs(E, t);
  if (r.box) ab_cover(E, r.box, t, r.gates);
  return r.box;
}
// The morphs alone. gates: [s, start] of each time the box starts growing
// from nothing (nothing changes it before then).
function ab_morphs(E, t) {
  var box = null, prev = null, gate = -1e9, gates = [], cl = null, i;
  for (i = 0; i < E.length; i++) {
    var ev = E[i], R;
    if (ev.kind == 4) R = prev ? ab_origin(ev, prev, true) : null;
    else R = ab_fit(ev.set, t);
    if (!R) continue;
    var from = prev;
    if (!prev || ev.fresh) {
      from = AB_GROW == 3 ? R : ab_origin(ev, R, false);
// Nothing to show before it starts (a box that doesn't grow just
// appears when the layer does), and nothing else changes it before then.
      var grows = from.l != R.l || from.t != R.t || from.r != R.r || from.b != R.b;
      var start = ev.s - (ev.inst && !ev.snap && grows ? ev.mt : 0);
      gate = start;
      gates.push([ev.s, start]);
      if (t < start) {
        var o = ab_anchorPt(from);
        if (!box) box = o;
        prev = prev || o;
        continue;
      }
      if (!box) box = { l: from.l, t: from.t, r: from.r, b: from.b };
      else if (cl && start < ab_end(cl.ev)) {
// Back while the box is still collapsing: from where it is then.
        ab_step(box, cl.ev, cl.from, cl.R, t, gate, -1);
        ab_step(box, cl.ev, cl.from, cl.R, start, gate, 1);
        from = { l: box.l, t: box.t, r: box.r, b: box.b };
      } else {
// Back after collapsing: start where this one grows from.
        box.l += from.l - prev.l; box.t += from.t - prev.t; box.r += from.r - prev.r; box.b += from.b - prev.b;
      }
      cl = null;
    }
    ab_step(box, ev, from, R, t, gate, 1);
    if (ev.kind == 4) cl = { ev: ev, from: from, R: R };
    prev = R;
  }
  return { box: box, gates: gates };
}
// When a morph is done changing a growing edge.
function ab_done(ev) { return ev.snap || ev.inst ? ev.s : ev.e; }
// Layers that are in are never cut. Morphs add up, so a layer that gets
// there before a slower one still coming in would be short by what the
// slower one has left to go: it makes that up over its own entrance or move,
// and once it's there the box fits it. A layer that had landed and moves
// again is kept in the box as it goes.
function ab_cover(E, box, t, gates) {
  var cur = null, memo = {}, i, k;
  var gateOf = function (x) {
    var g = -1e9;
    for (var n = 0; n < gates.length; n++) if (gates[n][0] <= x + 1e-9) g = gates[n][1];
    return g;
  };
  var started = function (ev) { return Math.max(gateOf(ev.s), ab_start(ev)) <= t; };
  // Who's in now: the set of the latest change that has happened, plus the
  // layers of changes still getting ready (they may add layers, never drop one).
  var sets = [];
  for (i = 0; i < E.length; i++) {
    if (!started(E[i])) continue;
    if (E[i].s <= t + 1e-9) { cur = E[i]; sets = []; }
    if (E[i].set) sets.push(E[i].set);
    else if (E[i].s <= t + 1e-9) sets = [];
  }
  var list = [], seen = [];
  for (i = 0; i < sets.length; i++) for (k = 0; k < sets[i].length; k++) {
    var known = false;
    for (var q = 0; q < seen.length; q++) if (seen[q] === sets[i][k][0]) known = true;
    if (!known) { seen.push(sets[i][k][0]); list.push(sets[i][k]); }
  }
  if (!list.length) return;
  var one = function (m, own, before, nolive) {
    var u = null, c, k2;
    var gate = gateOf(own.s), done = ab_done(own);
    if (!nolive && own.kind == 1 && t < done && before && ab_done(before) <= own.s + AB_HALF && t >= ab_done(before) && ab_area(ab_geom(m, own.mv ? own.mv.s0 : t)) > 0.01) {
      var live = ab_padded(ab_geom(m, t));
      // A jump (no curve): also get ready for where it lands.
      if (own.inst && !own.snap) {
        var ready = one(m, own, before, true);
        if (ready) live = { l: Math.min(live.l, ready.l), t: Math.min(live.t, ready.t), r: Math.max(live.r, ready.r), b: Math.max(live.b, ready.b) };
      }
      return live;
    }
    var p = Math.max(0, Math.min(1, ab_prog(own, t, true, gate)));
    if (p <= 0) return null;
    var Ts = own.Ts || [own.T];
    for (k2 = 0; k2 < Ts.length; k2++) {
      var g = ab_geom(m, Ts[k2] < 0 ? t : Ts[k2]);
      if (g.r - g.l < 0.01 && g.b - g.t < 0.01) continue;
      u = u ? { l: Math.min(u.l, g.l), t: Math.min(u.t, g.t), r: Math.max(u.r, g.r), b: Math.max(u.b, g.b) } : g;
    }
    if (!u) return null;
    c = u = ab_padded(u);
    if (t < done) {
      if (memo[done] === undefined) memo[done] = ab_morphs(E, done).box;
      var at = memo[done];
      if (!at) return null;
      c = {
        l: Math.max(u.l, box.l - Math.max(0, at.l - u.l) * p), t: Math.max(u.t, box.t - Math.max(0, at.t - u.t) * p),
        r: Math.min(u.r, box.r + Math.max(0, u.r - at.r) * p), b: Math.min(u.b, box.b + Math.max(0, u.b - at.b) * p)
      };
    }
    return c;
  };
  var add = function (c) {
    if (!c) return;
    box.l = Math.min(box.l, c.l); box.t = Math.min(box.t, c.t); box.r = Math.max(box.r, c.r); box.b = Math.max(box.b, c.b);
  };
  for (i = 0; i < list.length; i++) {
    var m = list[i][0], own = null, before = null, onNow = false;
    for (k = 0; k < m.tl.segs.length; k++) if (m.tl.segs[k].a <= t && t < m.tl.segs[k].b) onNow = true;
    for (k = 0; k < m.own.length; k++) {
      if (!started(m.own[k])) continue;
      // Getting ready to come back on while it's still on (and landed): not yet.
      if (m.own[k].kind == 0 && t < m.own[k].s && onNow && own) continue;
      before = own;
      own = m.own[k];
    }
    if (!own) continue;
    add(one(m, own, before));
  }
}

// Follow Every Frame: wrap the members that count right now, where they are.
function ab_wrap(members, t) {
  var set = [], i, j;
  for (i = 0; i < members.length; i++) {
    var runs = ab_runs(members[i]);
    for (j = 0; j < runs.length; j++) {
      if (t >= runs[j][0] - AB_HALF && t < runs[j][1]) {
        set.push([members[i], t]);
        break;
      }
    }
  }
  return set.length ? ab_fit(set, t) : null;
}
// Freeze: runs of the checkbox being on, as [start, end).
function ab_frozen() {
  var F = null, runs = [];
  try { F = AB_BOX.effect("Freeze")(1); } catch (err) { return runs; }
  var on = (F.numKeys ? F.key(1).value : F.value) > 0, start = -1e9;
  for (var i = 1; i <= F.numKeys; i++) {
    var k = F.key(i), v = k.value > 0;
    if (v && !on) start = k.time;
    if (!v && on) runs.push([start, k.time]);
    on = v;
  }
  if (on) runs.push([start, 1e9]);
  return runs;
}
function ab_mix(a, b, p) {
  if (!a || !b) return b || a;
  return { l: a.l + (b.l - a.l) * p, t: a.t + (b.t - a.t) * p, r: a.r + (b.r - a.r) * p, b: a.b + (b.b - a.b) * p };
}
// The box at t, or if it's empty then (collapsed, say), the last shape it
// had with layers in it: what Freeze with no keys holds.
function ab_lastShape(live, E, t) {
  var empty = function (v) { return !v || v.r - v.l < 0.01 || v.b - v.t < 0.01; };
  var v = live(t), k, n;
  if (!empty(v)) return v;
  for (k = E ? E.length - 1 : -1; k >= 0; k--) {
    if (E[k].kind != 4 || E[k].s > t) continue;
    v = live(E[k].s);
    if (!empty(v)) return v;
  }
  for (n = 1; n <= 30; n++) {
    v = live(t - (t - AB_IN) * n / 30);
    if (!empty(v)) return v;
  }
  return live(t);
}
function ab_solve() {
  if (!AB_BOX) return null;
  var members = ab_members(), E = null, i;
  if (!AB_FOLLOW) {
    ab_timelines(members);
    E = ab_events(members);
  }
  var live = function (t) { return AB_FOLLOW ? ab_wrap(members, t) : ab_smart(E, t); };
  // Freeze holds what's shown when it turns on (frozen from the start: what's
  // shown when it turns off, or the box at its last frame), then eases back.
  var runs = ab_frozen(), held = null, rel = -1e9, r;
  var at = function (t) {
    var v = live(t);
    if (held && t >= rel && t < rel + ab_mt(rel)) v = ab_mix(held, v, ab_ease((t - rel) / ab_mt(rel), rel));
    return v;
  };
  for (i = 0; i < runs.length; i++) {
    r = runs[i];
    if (r[0] > AB_T) break;
    var h;
    if (r[0] <= AB_IN + AB_HALF) h = ab_lastShape(live, E, Math.min(r[1], AB_OUT, thisComp.duration) - (r[1] < 1e8 ? 0 : AB_FD));
    else h = at(r[0]);
    if (AB_T < r[1]) return h;
    held = h;
    rel = r[1];
  }
  return at(AB_T);
}
