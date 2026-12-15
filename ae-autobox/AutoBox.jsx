/*
 * AutoBox.jsx — Braised Tools
 *
 * Auto-sizing background boxes for Adobe After Effects 2020 (17.0.1) or newer.
 * A box wraps the layers on its list with padding and rounded corners. Each
 * layer has an In Box switch you can keyframe; when one flips, the box morphs
 * to fit the layers that are in, borrowing their keyframe curves, and it
 * fits each layer where it comes to rest, so it can be their track matte.
 * Works with both the JavaScript and the Legacy ExtendScript expression
 * engines.
 *
 * Install
 *   Install dist/AutoBox.zxp with ZXP Installer (Window > Extensions > AutoBox),
 *   or copy this file into After Effects' "Scripts/ScriptUI Panels" folder,
 *   restart After Effects, then open Window > AutoBox.jsx.
 *
 * Use
 *   1. Select the layers you want boxed (text, shapes, footage, precomps).
 *   2. Set padding, corner radius, fill and stroke, then click "Create Box".
 *   3. Animate the layers as usual. Style the box in its Contents; its layout
 *      and animation settings are in its Effect Controls.
 */

(function AutoBoxPanel(thisObj) {
    var SCRIPT_NAME = "AutoBox";
    var VERSION = "3.1.0";
    var SETTINGS_SECTION = "BraisedAutoBox";
    var RIG_GROUP = "AutoBox";
    var RECT_NAME = "Box Rect";
    var EXPR_TAG = "// AutoBox";
    var PAINT_TAG = EXPR_TAG + " paint";
    // A layer's In Box switch: a checkbox on the layer. Keyframe it to say
    // when the layer counts.
    var IN_BOX = "In Box";
    // The box's list of layers: Layer controls named "Layer 1", "Layer 2"...
    var LIST_MATCH = "ADBE Layer Control";
    var LIST_NAME = "Layer ";
    // AutoBox 2.x drew the stroke on a layer of its own, with this group.
    var OLD_STROKE_GROUP = "AutoBox Stroke";

    var ANCHORS = ["Top Left", "Top", "Top Right", "Left", "Center", "Right", "Bottom Left", "Bottom", "Bottom Right"];
    var EASES = ["Linear", "Ease In", "Ease Out", "Ease In Out"];
    var GROW_FROM = ["Motion", "Box Anchor", "Snap"];
    var WHEN_EMPTY = ["Hold", "Collapse"];
    var PAINT_TYPES = ["Solid", "Linear Gradient", "Radial Gradient"];

    // Effect Controls added to every box layer, in order. ENGINE reads them by
    // name. A control without a key isn't a panel setting: it starts at
    // `initial` and Apply to Box leaves it alone.
    var CONTROLS = [
        { key: "padding", name: "Padding", type: "slider" },
        { key: "extraTop", name: "Extra Top", type: "slider" },
        { key: "extraRight", name: "Extra Right", type: "slider" },
        { key: "extraBottom", name: "Extra Bottom", type: "slider" },
        { key: "extraLeft", name: "Extra Left", type: "slider" },
        { key: "minWidth", name: "Min Width", type: "slider" },
        { key: "minHeight", name: "Min Height", type: "slider" },
        { key: "anchor", name: "Box Anchor", type: "dropdown", items: ANCHORS },
        { key: "followAll", name: "Follow Every Frame", type: "checkbox" },
        { key: "growFrom", name: "Grow From", type: "dropdown", items: GROW_FROM },
        { key: "whenEmpty", name: "When Empty", type: "dropdown", items: WHEN_EMPTY },
        { key: "morphTime", name: "Morph Time", type: "slider" },
        { key: "morphEase", name: "Morph Ease", type: "dropdown", items: EASES },
        { name: "Freeze", type: "checkbox", initial: 0 }
    ];

    // Controls of AutoBox 1.x / 2.x that 3.x doesn't use. Converting a box
    // reads its look from them, then removes them.
    var OLD_CONTROLS = ["Layout", "Gap", "Align", "Justify", "Corner Radius", "Fill Type", "Fill Color", "Fill Color 2",
        "Fill Angle", "Fill Opacity", "Stroke Width", "Stroke Type", "Stroke Color", "Stroke Color 2", "Stroke Angle", "Stroke Opacity"];
    // Controls of AutoBox 3.0 that 3.1 doesn't use.
    var V30_CONTROLS = ["Ignore Hidden", "Smart Animate"];

    var CONTROL_MATCH = {
        slider: "ADBE Slider Control",
        color: "ADBE Color Control",
        checkbox: "ADBE Checkbox Control",
        angle: "ADBE Angle Control",
        dropdown: "ADBE Dropdown Control"
    };

    var DEFAULTS = {
        anchor: 1,
        padding: 32,
        extraTop: 0,
        extraRight: 0,
        extraBottom: 0,
        extraLeft: 0,
        radius: 16,
        minWidth: 0,
        minHeight: 0,
        followAll: 0,
        growFrom: 1,
        whenEmpty: 1,
        morphTime: 0.4,
        morphEase: 4,
        fillType: 1,
        fillColor: [27 / 255, 54 / 255, 67 / 255],
        fillAngle: 90,
        fillOpacity: 100,
        strokeType: 1,
        strokeColor: [0, 166 / 255, 105 / 255],
        strokeAngle: 90,
        strokeWidth: 0,
        strokeOpacity: 100
    };

    // ------------------------------------------------------------------
    // Expression engine (src/engine.js, written in here by
    // scripts/build-engine.js)
    //
    // A box's layers are the ones on its list: Layer controls in its Effect
    // Controls, which follow a layer through renames, reordering and text
    // edits. Parenting, visibility and opacity don't decide anything: each
    // layer's In Box switch (a checkbox on the layer) and its in and out
    // points do. Layers never get expressions; only the box's rect reads
    // them.
    //
    // The box doesn't follow its layers frame by frame. It fits each layer
    // that's in where it comes to rest, and morphs when a switch flips, on
    // the curve of a move that starts there (else over Morph Time). A layer
    // switched off keeps its space until another one switches on. So the box
    // can be the track matte of the layers it holds.
    //
    // ANALYSIS (src/analysis.js) is Auto Keys: it reads the layers'
    // animation to suggest when each switch should be on. Only a probe the
    // panel runs uses it.
    //
    // Written in ES3 so it runs on the Legacy ExtendScript engine as well as
    // the JavaScript engine.
    // ------------------------------------------------------------------
    var ENGINE = [
        'var AB_T = time;',
        'var AB_FD = thisComp.frameDuration;',
        'var AB_HALF = AB_FD / 2;',
        'function ab_ctl(n, d) { try { return AB_BOX.effect(n)(1).value; } catch (err) { return d; } }',
        'function ab_ctlAt(n, t, d) { try { return AB_BOX.effect(n)(1).valueAtTime(t); } catch (err) { return d; } }',
        'var AB_IN = AB_BOX.inPoint;',
        'var AB_OUT = AB_BOX.outPoint;',
        'var AB_ANCHOR = Math.min(8, Math.max(0, Math.round(ab_ctl("Box Anchor", 1)) - 1));',
        'var AB_PAD = ab_ctl("Padding", 0);',
        'var AB_PT = AB_PAD + ab_ctl("Extra Top", 0);',
        'var AB_PR = AB_PAD + ab_ctl("Extra Right", 0);',
        'var AB_PB = AB_PAD + ab_ctl("Extra Bottom", 0);',
        'var AB_PL = AB_PAD + ab_ctl("Extra Left", 0);',
        'var AB_MINW = ab_ctl("Min Width", 0);',
        'var AB_MINH = ab_ctl("Min Height", 0);',
        // Read where the box starts: switching it mid-shot would make the box jump.
        'var AB_FOLLOW = ab_ctlAt("Follow Every Frame", AB_IN, 0) > 0;',
        'var AB_GROW = Math.round(ab_ctl("Grow From", 1));',
        'var AB_COLLAPSE = Math.round(ab_ctl("When Empty", 1)) == 2;',
        // Morph Time and Ease as they are when a morph starts.
        'function ab_mt(t) { return Math.max(0, ab_ctlAt("Morph Time", t, 0.4)); }',
        'var AB_EZ = {};',
        'function ab_ease(f, t) {',
        '  var e = AB_EZ[t];',
        '  if (e === undefined) e = AB_EZ[t] = Math.round(ab_ctlAt("Morph Ease", t, 4));',
        '  f = Math.max(0, Math.min(1, f));',
        '  if (e == 2) return f * f * f;',
        '  if (e == 3) return 1 - (1 - f) * (1 - f) * (1 - f);',
        '  if (e == 4) return f < 0.5 ? 4 * f * f * f : 1 - Math.pow(-2 * f + 2, 3) / 2;',
        '  return f;',
        '}',
        // ---- members
        // The box's layers are the ones its Layer controls point at (the list in its
        // Effect Controls). Parenting, visibility and opacity don't decide anything:
        // each layer's In Box switch (a checkbox on the layer) and its in and out
        // points do.
        'function ab_isText(L) { try { return L.text.sourceText !== undefined; } catch (err) { return false; } }',
        // A live box (a released one keeps its shape but loses its controls).
        'function ab_isBox(L) { try { L.content("AutoBox"); L.effect("Padding"); return true; } catch (err) { return false; } }',
        'function ab_list() {',
        '  var out = [], seen = {}, fx = AB_BOX("ADBE Effect Parade"), i, L;',
        '  for (i = 1; i <= fx.numProperties; i++) {',
        '    try {',
        '      L = fx(i)("ADBE Layer Control-0001");',
        '      if (!L || L.index == AB_BOX.index || seen[L.index]) continue;',
        '    } catch (err) { continue; }',
        '    seen[L.index] = true;',
        '    out.push(L);',
        '  }',
        '  return out;',
        '}',
        // Whether the lists of box L (and of the boxes on them) lead back to this box.
        'function ab_loops(L) {',
        '  var todo = [L], seen = {}, n = 0, i, fx, X, Y;',
        '  while (todo.length && n++ < 50) {',
        '    X = todo.pop();',
        '    if (seen[X.index]) continue;',
        '    seen[X.index] = true;',
        '    try { fx = X("ADBE Effect Parade"); } catch (err) { continue; }',
        '    for (i = 1; i <= fx.numProperties; i++) {',
        '      try {',
        '        Y = fx(i)("ADBE Layer Control-0001");',
        '        if (!Y || Y.index == X.index) continue;',
        '        if (Y.index == AB_BOX.index) return true;',
        '        todo.push(Y);',
        '      } catch (err2) {}',
        '    }',
        '  }',
        '  return false;',
        '}',
        // L and every layer above it.
        'function ab_up(L) {',
        '  var c = [L];',
        '  for (var g = 0; g < 50 && c[c.length - 1].hasParent; g++) c.push(c[c.length - 1].parent);',
        '  return c;',
        '}',
        // The In Box switch, or null (always on).
        'function ab_switch(L) {',
        '  try { if (!L("ADBE Effect Parade").numProperties) return null; } catch (err) {}',
        '  try { return L.effect("In Box")(1); } catch (err2) { return null; }',
        '}',
        // Each member with the way into the box's space: up its own chain to the
        // first layer it shares with the box (chain), then down the box's (bchain).
        'function ab_members() {',
        '  var list = ab_list(), up = ab_up(AB_BOX), out = [], i, j, k;',
        '  for (i = 0; i < list.length; i++) {',
        '    try {',
        '      var L = list[i], mine = ab_up(L), chain = [], meet = -1;',
        '      for (j = 0; j < mine.length && meet < 0; j++) {',
        '        for (k = 0; k < up.length; k++) if (up[k].index == mine[j].index) { meet = k; break; }',
        '        if (meet < 0) chain.push(mine[j]);',
        '      }',
        '      var a = L.inPoint, b = L.outPoint;',
        // in/out: a time-reversed layer has its in point after its out point.
        '      var m = { L: L, i: L.index, chain: chain, bchain: meet < 0 ? up : up.slice(0, meet), text: ab_isText(L),',
        '        lin: Math.min(a, b), lout: Math.max(a, b), box: ab_isBox(L), sw: ab_switch(L), cache: {}, own: [] };',
        // A camera or light has no size to measure: leave it out.
        '      for (j = 0; j < chain.length; j++) ab_xf(chain[j], AB_IN);',
        // A box listed here that lists this box back (Layer controls pointed by
        // hand) would measure itself forever: leave it out. A layer that can't
        // be measured, too (a box is measured soon enough).
        '      if (m.box) {',
        '        if (ab_loops(L)) continue;',
        '      } else L.sourceRectAtTime(0, false);',
        '      out.push(m);',
        '    } catch (err) {}',
        '  }',
        '  return out;',
        '}',
        // ---- geometry
        // A layer's transform at time T (cached).
        'var AB_TM = {};',
        'function ab_xf(X, T) {',
        '  var key = X.index + "@" + T;',
        '  if (AB_TM[key]) return AB_TM[key];',
        '  var tr = X.transform, r = tr.rotation.valueAtTime(T) * Math.PI / 180;',
        '  var q = { a: tr.anchorPoint.valueAtTime(T), s: tr.scale.valueAtTime(T), p: tr.position.valueAtTime(T), c: Math.cos(r), sn: Math.sin(r) };',
        '  AB_TM[key] = q;',
        '  return q;',
        '}',
        'function ab_map(q, x, y) {',
        '  var dx = (x - q.a[0]) * q.s[0] / 100, dy = (y - q.a[1]) * q.s[1] / 100;',
        '  return [q.p[0] + dx * q.c - dy * q.sn, q.p[1] + dx * q.sn + dy * q.c];',
        '}',
        // The other way: from the parent's space into the layer's.
        'function ab_unmap(q, x, y) {',
        '  var dx = x - q.p[0], dy = y - q.p[1], sx = q.s[0], sy = q.s[1];',
        '  if (Math.abs(sx) < 1e-6) sx = 1e-6;',
        '  if (Math.abs(sy) < 1e-6) sy = 1e-6;',
        '  return [(dx * q.c + dy * q.sn) * 100 / sx + q.a[0], (dy * q.c - dx * q.sn) * 100 / sy + q.a[1]];',
        '}',
        // A point of the member's at time T, in the box's space as the box is now:
        // a layer that rides with the box keeps its place in it.
        'function ab_toBox(m, T, x, y) {',
        '  var p = [x, y], j;',
        '  for (j = 0; j < m.chain.length; j++) p = ab_map(ab_xf(m.chain[j], T), p[0], p[1]);',
        '  for (j = m.bchain.length - 1; j >= 0; j--) p = ab_unmap(ab_xf(m.bchain[j], AB_T), p[0], p[1]);',
        '  return p;',
        '}',
        // sourceRectAtTime reads its time as the layer's own time: convert.
        'function ab_rect(m, t) {',
        '  var lt = t;',
        '  try { lt = m.L.sourceTime(t); } catch (err) { lt = t - m.L.startTime; }',
        '  return m.L.sourceRectAtTime(lt, !m.text);',
        '}',
        // A member's bounds in box space, placed where it is at time T.
        'function ab_geom(m, T) {',
        '  var key = "g" + T;',
        '  if (m.cache[key]) return m.cache[key];',
        '  var sr = ab_rect(m, T), xs = [sr.left, sr.left + sr.width], ys = [sr.top, sr.top + sr.height];',
        // An empty box in this one adds nothing (its stroke alone would).
        '  if (m.box) {',
        '    var core = m.L.sourceRectAtTime(T - m.L.startTime, false);',
        '    if (core.width < 0.01 && core.height < 0.01) xs = ys = [0, 0];',
        '  }',
        '  var g = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity };',
        '  for (var k = 0; k < 4; k++) {',
        '    var p = ab_toBox(m, T, xs[k % 2], ys[Math.floor(k / 2)]);',
        '    g.l = Math.min(g.l, p[0]); g.t = Math.min(g.t, p[1]); g.r = Math.max(g.r, p[0]); g.b = Math.max(g.b, p[1]);',
        '  }',
        '  m.cache[key] = g;',
        '  return g;',
        '}',
        'function ab_area(g) { return Math.max(0, g.r - g.l) * Math.max(0, g.b - g.t); }',
        'function ab_overlap(a, b) {',
        '  return Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));',
        '}',
        'function ab_padded(g) { return { l: g.l - AB_PL, t: g.t - AB_PT, r: g.r + AB_PR, b: g.b + AB_PB }; }',
        // Clear of each other (a little overlap allowed).
        'function ab_apart(a, b) { return ab_overlap(a, b) <= 0.05 * Math.min(ab_area(a), ab_area(b)) + 1e-9; }',
        // Opaque enough and not scaled away at t. Only where the box grows from
        // reads this (a layer that fades in finds the box there); whether a layer
        // counts is its switch's business. A move's end is read just inside the
        // layer's life.
        'function ab_shownAt(m, t) { return ab_shown(m, Math.max(m.lin, Math.min(t, m.lout - AB_FD))); }',
        'function ab_shown(m, t) {',
        '  var key = "p" + t;',
        '  if (m.cache[key] !== undefined) return m.cache[key];',
        '  var on = true;',
        '  try { on = m.L.transform.opacity.valueAtTime(t) > 1; } catch (err) {}',
        '  if (on && m.hide) on = ab_textVis(m, t) > 0.01;',
        '  for (var j = 0; on && j < m.chain.length; j++) {',
        '    var s = ab_xf(m.chain[j], t).s;',
        '    if (Math.abs(s[0]) < 0.5 || Math.abs(s[1]) < 0.5) on = false;',
        '  }',
        '  m.cache[key] = on;',
        '  return on;',
        '}',
        // ---- moves: what a member's keyframes do
        'function ab_d2(a, b) {',
        '  if (typeof a == "number") return (a - b) * (a - b);',
        '  var d = 0;',
        '  for (var i = 0; i < a.length; i++) d += (a[i] - b[i]) * (a[i] - b[i]);',
        '  return d;',
        '}',
        // Changing keyframe segments of P. A hold key's jump is instantaneous.
        // kind: 0 position/anchor (px), 1 scale (%), 2 rotation, 3 opacity, 4 text reveal.
        'function ab_segs(P, kind, out) {',
        '  var n = P.numKeys;',
        '  if (n < 2) return;',
        '  var ta = P.key(1).time, va = P.valueAtTime(ta);',
        '  for (var i = 2; i <= n; i++) {',
        '    var tb = P.key(i).time, vb = P.valueAtTime(tb);',
        '    if (ab_d2(va, vb) > 1e-6) {',
        '      var late = P.valueAtTime(Math.max(ta, tb - AB_HALF)), mid = P.valueAtTime((ta + tb) / 2);',
        '      if (ab_d2(mid, va) < 1e-6 && ab_d2(late, va) < 1e-6) out.push({ s: tb, e: tb, P: null, kind: kind });',
        '      else out.push({ s: ta, e: tb, P: P, kind: kind, a: va, b: vb });',
        '    }',
        '    ta = tb;',
        '    va = vb;',
        '  }',
        '}',
        // The member's own moves: its transform, opacity and text, and those of the
        // layers above it (a null it rides) on the way to the box's space.
        'function ab_moves(m) {',
        '  var segs = [], j, i;',
        '  for (j = 0; j < m.chain.length; j++) {',
        '    var tr = m.chain[j].transform;',
        '    var props = [[tr.position, 0], [tr.scale, 1], [tr.rotation, 2], [tr.anchorPoint, 0]];',
        '    if (!tr.position.numKeys) {',
        '      try { props.push([tr.xPosition, 0], [tr.yPosition, 0]); } catch (err) {}',
        '    }',
        '    for (i = 0; i < props.length; i++) {',
        '      try {',
        // Tracking data or baked wiggle: too many keys to read as moves.
        '        if (props[i][0].numKeys > 24) m.dense = true;',
        '        else ab_segs(props[i][0], props[i][1], segs);',
        '      } catch (err2) {}',
        '    }',
        '  }',
        '  try { ab_segs(m.L.transform.opacity, 3, segs); } catch (err3) {}',
        '  if (m.text) {',
        '    try {',
        '      var st = m.L.text.sourceText;',
        '      for (i = 2; i <= st.numKeys; i++) segs.push({ s: st.key(i).time, e: st.key(i).time, P: null, kind: 5 });',
        '    } catch (err4) {}',
        // Text animators: their Range Selectors' Start / End / Offset.
        '    try {',
        '      var A = m.L("ADBE Text Properties")("ADBE Text Animators");',
        '      for (i = 1; i <= A.numProperties; i++) {',
        '        var S = A(i)("ADBE Text Selectors");',
        '        for (j = 1; j <= S.numProperties; j++) {',
        '          var names = ["ADBE Text Percent Start", "ADBE Text Percent End", "ADBE Text Percent Offset",',
        '            "ADBE Text Index Start", "ADBE Text Index End", "ADBE Text Index Offset"];',
        '          for (var n = 0; n < names.length; n++) {',
        '            try { ab_segs(S(j)(names[n]), 4, segs); } catch (err5) {}',
        '          }',
        '          try { ab_segs(S(j)("ADBE Text Range Advanced")("ADBE Text Selector Max Amount"), 4, segs); } catch (err7) {}',
        '        }',
        // An animator's own Opacity or Scale keyed: a reveal too.
        '        try { ab_segs(A(i)("ADBE Text Animator Properties")("ADBE Text Opacity"), 4, segs); } catch (err8) {}',
        '        try { ab_segs(A(i)("ADBE Text Animator Properties")("ADBE Text Scale 3D"), 4, segs); } catch (err9) {}',
        '      }',
        '    } catch (err6) {}',
        '  }',
        '  for (i = 0; i < segs.length; i++) segs[i].n = i;',
        '  segs.sort(function (x, y) { return x.s - y.s || x.e - y.e || x.kind - y.kind || x.n - y.n; });',
        // Segments that start together and end about together are one move (X and
        // Y, or a slide with a fade). Back-to-back segments stay separate moves.
        '  var moves = [];',
        '  for (i = 0; i < segs.length; i++) {',
        '    var g = segs[i], mv = null;',
        '    for (j = moves.length - 1; j >= 0 && !mv; j--) {',
        '      var c = moves[j], shorter = Math.min(c.e - c.s, g.e - g.s);',
        '      if (Math.abs(c.s - g.s) <= AB_HALF && Math.abs(c.e - g.e) <= Math.max(0.25, shorter / 2)) mv = c;',
        '    }',
        '    if (!mv) {',
        '      mv = { s: g.s, e: g.e, segs: [] };',
        '      moves.push(mv);',
        '    }',
        '    mv.segs.push(g);',
        '    if (g.e > mv.e) mv.e = g.e;',
        '  }',
        '  for (i = 0; i < moves.length; i++) {',
        // s0: when to look at where it was (just before a jump).
        '    moves[i].s0 = moves[i].e - moves[i].s < AB_HALF ? moves[i].s - AB_HALF : moves[i].s;',
        '    ab_driver(m, moves[i]);',
        '  }',
        '  for (i = 0; i < moves.length; i++) moves[i].n = i;',
        '  moves.sort(function (x, y) { return x.s - y.s || x.e - y.e || x.n - y.n; });',
        '  return moves;',
        '}',
        // The curve the box borrows: the segment with the biggest effect on the
        // member's size or place (a fade or a text reveal only if nothing moves).
        'function ab_driver(m, mv) {',
        '  mv.d = null;',
        '  mv.txt = true;',
        '  mv.reveal = false;',
        '  var best = 0, g = ab_geom(m, mv.e), size = Math.max(1, ((g.r - g.l) + (g.b - g.t)) / 2);',
        '  for (var i = 0; i < mv.segs.length; i++) {',
        '    var sg = mv.segs[i];',
        '    if (sg.kind != 5) mv.txt = false;',
        '    if (sg.kind == 4) mv.reveal = true;',
        '    if (!sg.P) continue;',
        '    var d = Math.sqrt(ab_d2(sg.a, sg.b)), w = 0;',
        '    if (sg.kind == 0) w = d;',
        '    else if (sg.kind == 1) w = d / 100 * size;',
        '    else if (sg.kind == 2) w = d * Math.PI / 180 * size;',
        '    else w = d * 1e-3;',
        '    if (d >= 1 && w > best) {',
        '      best = w;',
        '      mv.d = { P: sg.P, a: sg.a, b: sg.b };',
        '    }',
        '  }',
        '}',
        // Whether a move changes where the member is or how big it is.
        'function ab_moved(m, v) {',
        '  var a = ab_geom(m, v.s0), b = ab_geom(m, v.e);',
        '  return Math.abs(a.l - b.l) + Math.abs(a.t - b.t) + Math.abs(a.r - b.r) + Math.abs(a.b - b.b) > 0.5;',
        '}',
        // How far along a curve is at t: the value projected onto the line from a to
        // b, so the box keeps the layer's easing, overshoot and bounce.
        'function ab_proj(d, t) {',
        '  var v = d.P.valueAtTime(t), p;',
        '  if (typeof v == "number") p = (v - d.a) / (d.b - d.a);',
        '  else {',
        '    var num = 0, den = 0;',
        '    for (var i = 0; i < v.length; i++) {',
        '      num += (v[i] - d.a[i]) * (d.b[i] - d.a[i]);',
        '      den += (d.b[i] - d.a[i]) * (d.b[i] - d.a[i]);',
        '    }',
        '    p = num / den;',
        '  }',
        '  return Math.max(-0.5, Math.min(1.5, p));',
        '}',
        // ---- when each member counts
        // A morph: over [s, e] on curve d (picked up at p0 when it starts mid-way),
        // or instantaneous (Morph Time around s), or a snap. T: when the member is
        // measured (-1: live).
        'var AB_SEQ = 0;',
        'function ab_ev(m, kind, s, mv, T) {',
        '  var ev = { m: m, kind: kind, s: s, e: s, d: null, p0: 0, T: T, snap: false, inst: true, seq: AB_SEQ++, mv: mv, mt: ab_mt(s) };',
        '  if (mv && mv.d && mv.e - s > AB_HALF) {',
        '    var p0 = s > mv.s + 1e-9 ? ab_proj(mv.d, s) : 0;',
        '    if (p0 < 0.95) {',
        '      ev.d = mv.d; ev.p0 = p0; ev.e = mv.e; ev.inst = false;',
        '    }',
        '  }',
        '  if (ev.inst && ev.mt <= 0) ev.snap = true;',
        '  return ev;',
        '}',
        // Picking a curve up mid-way: start at 0 without amplifying its overshoot.
        'function ab_renorm(p, p0) {',
        '  if (p < p0) return p - p0;',
        '  if (p <= 1) return (p - p0) / (1 - p0);',
        '  return p;',
        '}',
        // [on, off) runs: its switch is on and it's between its in and out points.
        // Checkbox keys hold.
        'function ab_runs(m) {',
        '  var runs = [], sw = m.sw, a = m.lin, b = m.lout, i;',
        '  if (!sw || !sw.numKeys) {',
        '    if (!sw || sw.valueAtTime(a) > 0) runs.push([a, b]);',
        '    return runs;',
        '  }',
        '  var on = sw.valueAtTime(a + AB_HALF) > 0, start = a;',
        '  for (i = 1; i <= sw.numKeys; i++) {',
        '    var k = sw.key(i), v = k.value > 0;',
        '    if (k.time <= a + AB_HALF) continue;',
        '    if (k.time >= b) break;',
        '    if (v && !on) start = k.time;',
        '    if (!v && on) runs.push([start, k.time]);',
        '    on = v;',
        '  }',
        '  if (on) runs.push([start, b]);',
        '  return runs;',
        '}',
        // Switched on at a: borrow a move that's under way or starts within Morph
        // Time and ends before the switch goes off (its curve, measured where it
        // ends; a fade finds the box there);
        // otherwise morph over Morph Time to where it is (or lands, if it jumps
        // right then).
        'function ab_switchOn(m, mv, a, b) {',
        '  var mt = ab_mt(a), T = a, i;',
        '  for (i = 0; i < mv.length; i++) {',
        '    var v = mv[i];',
        '    if (v.s <= a + mt && v.e > a + AB_HALF && v.e <= b + AB_HALF && v.d) return ab_ev(m, 0, Math.max(a, v.s), v, v.e);',
        '  }',
        '  for (i = 0; i < mv.length; i++) if (mv[i].s >= a - AB_HALF && mv[i].s <= a + mt + AB_HALF && mv[i].s < b - AB_HALF && mv[i].e - mv[i].s < AB_HALF) T = Math.max(T, mv[i].e);',
        '  return ab_ev(m, 0, a, null, T);',
        '}',
        // The member's in/out intervals [{ a, enter, b, leave }] and the moves the box
        // follows while it's in (each to where it ends, on its curve).
        'function ab_timeline(m) {',
        '  var tl = { segs: [], repos: [] }, runs = ab_runs(m), i, j;',
        '  for (i = 0; i < runs.length; i++) {',
        '    var a = runs[i][0], b = runs[i][1];',
        '    var ev = m.live ? ab_ev(m, 0, a, null, -1) : ab_switchOn(m, m.mv, a, b);',
        // In at the box's first frame: the box is there from the start.
        '    if (a <= AB_IN + AB_HALF && !ev.d) ev.snap = true;',
        '    var out = null;',
        '    for (j = 0; j < m.mv.length && b < 1e8; j++) if (Math.abs(m.mv[j].s - b) <= AB_HALF) out = m.mv[j];',
        '    tl.segs.push({ a: a, enter: ev, b: b >= Math.min(AB_OUT, 1e8) - AB_HALF ? 1e9 : b, leave: out });',
        '    if (m.live) continue;',
        '    for (j = 0; j < m.mv.length; j++) {',
        '      var v = m.mv[j];',
        // (A move under way as it switches on that goes on after the one it
        // borrowed, like a slide longer than its fade, takes it the rest of
        // the way.)
        // (A move that runs on after it switches off is it leaving: not followed.)
        '      if (v === ev.mv || v.s >= b - AB_HALF || v.e > b + AB_HALF || !ab_moved(m, v)) continue;',
        '      if (v.s <= Math.max(a, ev.T) + AB_HALF && v.e <= Math.max(a, ev.mv ? ev.e : a, ev.T) + AB_HALF) continue;',
        '      if (v.d || v.e - v.s < AB_HALF || v.txt) tl.repos.push(ab_ev(m, 1, Math.max(a, v.s), v, v.e));',
        '    }',
        '  }',
        '  return ab_jitter(m, tl);',
        '}',
        // Expressions, not keyframes, move it (wiggle, a counter, a rig, a wiggle on
        // top of keys): the box follows it frame by frame. Read by sampling its life
        // after its last key, the same on every frame.
        'function ab_live(m) {',
        '  var j, k, n, end = Math.min(m.lout, AB_OUT, thisComp.duration) - AB_HALF;',
        '  var last = function (P) { return P.numKeys ? P.key(P.numKeys).time : -1e9; };',
        '  var moves = function (get, t0) {',
        '    t0 = Math.max(m.lin, t0);',
        '    var v0 = get(t0);',
        '    for (n = 0; n < 2; n++) {',
        '      var t1 = t0 + (end - t0) * (n ? 0.93 : 0.41);',
        '      if (t1 > t0 + AB_HALF && ab_d2(v0, get(t1)) > 1e-6) return true;',
        '    }',
        '    return false;',
        '  };',
        '  for (j = 0; j < m.chain.length; j++) {',
        '    var tr = m.chain[j].transform, props = [tr.position, tr.scale, tr.rotation, tr.anchorPoint];',
        '    for (k = 0; k < props.length; k++) {',
        '      var P = props[k], t0 = last(P);',
        // Separated position: its keys are on X and Y.
        '      if (k == 0) {',
        '        try { t0 = Math.max(t0, last(tr.xPosition), last(tr.yPosition)); } catch (err) {}',
        '      }',
        '      if (moves(function (t) { return P.valueAtTime(t); }, t0)) return true;',
        '    }',
        '  }',
        '  if (m.text) {',
        // After the last Source Text key, and after the text animators' last
        // keys (an animator that moves or scales letters changes the bounds).
        '    var st = -1e9;',
        '    try { st = last(m.L.text.sourceText); } catch (err2) {}',
        '    try { st = Math.max(st, ab_lastKey(m.L("ADBE Text Properties")("ADBE Text Animators"), 5)); } catch (err3) {}',
        '    var rectAt = function (t) { var r = ab_rect(m, t); return [r.left, r.top, r.width, r.height]; };',
        '    if (moves(rectAt, st)) return true;',
        '  }',
        '  return false;',
        '}',
        // The time of the last keyframe in a property group, `depth` levels down.
        'function ab_lastKey(G, depth) {',
        '  var t = -1e9, n = 0, i;',
        '  try { if (G.numKeys) t = G.key(G.numKeys).time; } catch (err) {}',
        '  if (depth > 0) {',
        '    try { n = G.numProperties; } catch (err2) { n = 0; }',
        '    for (i = 1; i <= n; i++) t = Math.max(t, ab_lastKey(G(i), depth - 1));',
        '  }',
        '  return t;',
        '}',
        // Many little moves (wiggler keys) don't reshape the box: it holds a shape
        // that covers every one of them. Source Text changes still reshape it.
        'function ab_jitter(m, tl) {',
        '  var moved = function (r, sg) { return r.s >= sg.a && r.s < sg.b && !(r.mv && r.mv.txt); };',
        '  for (var i = 0; i < tl.segs.length; i++) {',
        '    var sg = tl.segs[i], Ts = [sg.enter.T], j;',
        '    for (j = 0; j < tl.repos.length; j++) if (moved(tl.repos[j], sg)) Ts.push(tl.repos[j].T);',
        '    if (Ts.length <= 9) continue;',
        '    sg.enter.Ts = Ts;',
        '    var keep = [];',
        '    for (j = 0; j < tl.repos.length; j++) if (!moved(tl.repos[j], sg)) keep.push(tl.repos[j]);',
        '    tl.repos = keep;',
        '  }',
        '  return tl;',
        '}',
        // Each member's timeline. Moved by expressions or dense keys, or a box
        // itself (it morphs on its own): followed frame by frame.
        'function ab_timelines(members) {',
        '  for (var i = 0; i < members.length; i++) {',
        '    var m = members[i];',
        '    m.mv = ab_moves(m);',
        '    m.live = m.box || m.dense || ab_live(m);',
        '    m.tl = ab_timeline(m);',
        '  }',
        '}',
        // ---- the box over time
        'function ab_grow(lo, hi, min, a) {',
        '  var d = min - (hi - lo);',
        '  if (d <= 0) return [lo, hi];',
        '  if (a == 0) return [lo, hi + d];',
        '  if (a == 1) return [lo - d / 2, hi + d / 2];',
        '  return [lo - d, hi];',
        '}',
        'function ab_pad(u) {',
        '  if (!u || u.l > u.r) return null;',
        '  var ax = AB_ANCHOR % 3, ay = Math.floor(AB_ANCHOR / 3);',
        '  var gx = ab_grow(u.l - AB_PL, u.r + AB_PR, AB_MINW, ax), gy = ab_grow(u.t - AB_PT, u.b + AB_PB, AB_MINH, ay);',
        '  return { l: gx[0], t: gy[0], r: gx[1], b: gy[1] };',
        '}',
        // The box around the members in `set` ([member, T] pairs) at time `now`.
        'function ab_fit(set, now) {',
        '  var u = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity }, i, k;',
        '  for (i = 0; i < set.length; i++) {',
        '    var m = set[i][0], Ts = set[i][2] || [set[i][1]];',
        '    for (k = 0; k < Ts.length; k++) {',
        '      var g = ab_geom(m, Ts[k] < 0 ? now : Ts[k]);',
        '      if (g.r - g.l < 0.01 && g.b - g.t < 0.01) continue;',
        '      u.l = Math.min(u.l, g.l); u.t = Math.min(u.t, g.t); u.r = Math.max(u.r, g.r); u.b = Math.max(u.b, g.b);',
        '    }',
        '  }',
        '  return ab_pad(u);',
        '}',
        'function ab_point(x, y) { return { l: x, t: y, r: x, b: y }; }',
        'function ab_anchorPt(r) {',
        '  var ax = AB_ANCHOR % 3, ay = Math.floor(AB_ANCHOR / 3);',
        '  return ab_point(r.l + (r.r - r.l) * ax / 2, r.t + (r.b - r.t) * ay / 2);',
        '}',
        // Where the box grows from (or shrinks to) for event ev around rect R: the
        // side a sliding layer comes from (or leaves by), the point a layer scales
        // from, the reading start of a text reveal, or else Box Anchor. A layer that
        // fades in finds the box already there.
        'function ab_origin(ev, R, leaving) {',
        '  var mv = ev.mv;',
        '  if (AB_GROW == 2 || !mv || !ev.m) return ab_anchorPt(R);',
        '  var m = ev.m, tOut = leaving ? mv.e : mv.s0, tIn = leaving ? mv.s0 : mv.e, j;',
        '  var a = ab_geom(m, tOut), b = ab_geom(m, tIn);',
        '  var dx = (b.l + b.r - a.l - a.r) / 2, dy = (b.t + b.b - a.t - a.b) / 2, still = Math.abs(dx) < 1 && Math.abs(dy) < 1;',
        // Text typed on (or off) in place: from (or to) the start of the line.
        '  if (mv.reveal && still) return { l: R.l, t: R.t, r: R.l, b: R.b };',
        '  if (!ab_shownAt(m, tOut)) {',
        '    var scaled = false;',
        '    for (j = 0; j < m.chain.length; j++) {',
        '      var sc = ab_xf(m.chain[j], tOut).s;',
        '      if (Math.abs(sc[0]) < 0.5 || Math.abs(sc[1]) < 0.5) scaled = true;',
        '    }',
        '    if (!scaled || !m.chain.length) return leaving ? ab_anchorPt(R) : R;',
        // A scale-in grows from the layer's anchor point.
        '    var q = ab_xf(m.chain[0], tIn), p = ab_toBox(m, tIn, q.a[0], q.a[1]);',
        '    return ab_point(Math.max(R.l, Math.min(R.r, p[0])), Math.max(R.t, Math.min(R.b, p[1])));',
        '  }',
        '  if (still) return ab_anchorPt(R);',
        // (dx, dy) runs from where it's out to where it's in: coming in, grow from
        // the side it comes from; leaving, shrink toward the side it leaves by.
        '  if (Math.abs(dy) >= Math.abs(dx)) return dy < 0 ? { l: R.l, t: R.b, r: R.r, b: R.b } : { l: R.l, t: R.t, r: R.r, b: R.t };',
        '  return dx > 0 ? { l: R.l, t: R.t, r: R.l, b: R.b } : { l: R.r, t: R.t, r: R.r, b: R.b };',
        '}',
        // Every change of the box, in order: morphs to fit who's in. A layer that
        // leaves keeps its space (held) until the next one comes in, unless a layer
        // is still on its way in: then that morph refits without it. Morphs that
        // start together are ordered by what they do (ab_leads), not by the layers'
        // order in the timeline.
        'function ab_events(members) {',
        '  var items = [], i, j;',
        '  for (i = 0; i < members.length; i++) {',
        '    var M = members[i], tl = M.tl;',
        '    M.own = [];',
        '    for (j = 0; j < tl.segs.length; j++) {',
        '      items.push(tl.segs[j].enter);',
        '      M.own.push(tl.segs[j].enter);',
        '      if (tl.segs[j].b < 1e8 && tl.segs[j].b < AB_OUT) items.push({ m: M, kind: 2, s: tl.segs[j].b, e: tl.segs[j].b, mv: tl.segs[j].leave, seq: AB_SEQ++ });',
        '    }',
        '    for (j = 0; j < tl.repos.length; j++) {',
        '      items.push(tl.repos[j]);',
        '      M.own.push(tl.repos[j]);',
        '    }',
        '    M.own.sort(function (x, y) { return x.s - y.s || x.seq - y.seq; });',
        '  }',
        // Leaves first, then snaps, then the quicker morph, then the one that leads.
        '  var rank = function (x) { return x.kind == 2 ? 0 : (x.snap ? 1 : 2); };',
        '  items.sort(function (x, y) {',
        '    return x.s - y.s || rank(x) - rank(y) || x.e - y.e ||',
        '      (x.kind == 2 ? 0 : (ab_leads(x, y) ? -1 : (ab_leads(y, x) ? 1 : 0))) || x.seq - y.seq;',
        '  });',
        '  var ins = [], held = [], E = [], empty = true;',
        '  var find = function (list, m) {',
        '    for (var n = 0; n < list.length; n++) if (list[n][0] === m) return n;',
        '    return -1;',
        '  };',
        '  var snapshot = function (withHeld) { return withHeld ? ins.concat(held) : ins.slice(0); };',
        '  for (i = 0; i < items.length; i++) {',
        '    var it = items[i], at = find(ins, it.m);',
        '    if (it.kind == 2) {',
        '      if (at < 0) continue;',
        '      var entry = ins.splice(at, 1)[0];',
        // A layer still on its way in (on its curve, or over Morph Time after
        // it appeared): that morph refits without the leaver, on what's left
        // of it.
        '      var run = null;',
        '      for (j = E.length - 1; j >= 0; j--) {',
        '        var x = E[j];',
        '        if (x.kind == 0 && x.m !== it.m && !x.snap && x.s <= it.s && it.s < ab_end(x) - AB_HALF && (!run || ab_end(x) > ab_end(run))) run = x;',
        '      }',
        '      if (run && ins.length) {',
        '        held = [];',
        // (Without a curve to follow, over at least Morph Time.)
        '        var rf = { m: run.m, kind: 3, s: it.s, e: ab_end(run), d: null, p0: 0, inst: true, post: true, snap: false,',
        '          mt: Math.max(ab_end(run) - it.s, ab_mt(it.s)), set: snapshot(false) };',
        '        if (!run.inst) {',
        '          rf.p0 = ab_proj(run.d, it.s);',
        '          if (rf.p0 < 0.95) {',
        '            rf.d = run.d;',
        '            rf.inst = false;',
        '          }',
        '        }',
        '        E.push(rf);',
        '      } else if (!ins.length && AB_COLLAPSE) {',
        '        held = [];',
        '        empty = true;',
        '        var cl = ab_ev(it.m, 4, it.s, it.mv, 0);',
        '        cl.set = null;',
        '        E.push(cl);',
        '      } else {',
        '        held.push(entry);',
        '      }',
        '      continue;',
        '    }',
        '    if (it.kind == 0) {',
        '      if (at >= 0) ins.splice(at, 1);',
        '      var h = find(held, it.m);',
        '      if (h >= 0) held.splice(h, 1);',
        '      held = [];',
        '      ins.push([it.m, it.T, it.Ts]);',
        '      it.set = snapshot(false);',
        '      it.fresh = empty;',
        '      empty = false;',
        '    } else {',
        '      if (at < 0) continue;',
        '      ins[at] = [it.m, it.T, ins[at][2]];',
        '      it.set = snapshot(true);',
        '    }',
        '    E.push(it);',
        '  }',
        '  return E;',
        '}',
        // Which of two morphs that start together goes first (and, into an empty
        // box, decides where it grows from): a curve over a change with none, then
        // the bigger move, the longer one, the bigger layer, the higher one, the one
        // further left.
        'function ab_leads(a, b) {',
        '  if (a.inst != b.inst) return !a.inst;',
        '  var wa = ab_change(a), wb = ab_change(b);',
        '  if (Math.abs(wa - wb) > 0.5) return wa > wb;',
        '  if (Math.abs((a.e - a.s) - (b.e - b.s)) > AB_HALF) return a.e - a.s > b.e - b.s;',
        '  var ga = ab_geom(a.m, a.T < 0 ? a.s : a.T), gb = ab_geom(b.m, b.T < 0 ? b.s : b.T);',
        '  if (Math.abs(ab_area(ga) - ab_area(gb)) > 1) return ab_area(ga) > ab_area(gb);',
        '  if (Math.abs(ga.t - gb.t) > 0.5) return ga.t < gb.t;',
        '  return ga.l < gb.l;',
        '}',
        'function ab_change(ev) {',
        '  if (!ev.mv) return 0;',
        '  var a = ab_geom(ev.m, ev.mv.s0), b = ab_geom(ev.m, ev.mv.e);',
        '  return Math.abs(a.l - b.l) + Math.abs(a.t - b.t) + Math.abs(a.r - b.r) + Math.abs(a.b - b.b);',
        '}',
        // Progress of morph ev at t on one edge. Overshoot may only make the box
        // bigger: a growing edge never goes back past where it started, a
        // shrinking one never past where it ends. gate: nothing starts before it.
        'function ab_prog(ev, t, grows, gate) {',
        '  if (ev.snap) return t >= ev.s ? 1 : 0;',
        '  if (ev.inst) {',
        // No curve: growing edges get there by the change, shrinking edges after it.
        '    if (ev.mt <= 0) return t >= ev.s ? 1 : 0;',
        // (post: a refit runs after its change, whichever way an edge goes.)
        '    var pre = grows && !ev.post, a = pre ? Math.max(ev.s - ev.mt, gate) : ev.s, d = pre ? ev.s - a : ev.mt;',
        '    if (d <= 0) return t >= ev.s ? 1 : 0;',
        '    return ab_ease((t - a) / d, ev.s);',
        '  }',
        '  if (t <= ev.s) return 0;',
        '  if (t >= ev.e) return 1;',
        '  var p = ab_renorm(ab_proj(ev.d, t), ev.p0);',
        '  return grows ? Math.max(p, 0) : Math.min(p, 1);',
        '}',
        // When a morph starts changing the box, and when it's done.
        'function ab_start(ev) { return ev.inst && !ev.snap && !ev.post && ev.kind != 4 ? ev.s - ev.mt : ev.s; }',
        'function ab_end(ev) { return ev.snap ? ev.s : (ev.inst ? ev.s + Math.max(0, ev.mt) : ev.e); }',
        // One morph's change of the box at t, from rect `from` to rect R.
        'function ab_step(box, ev, from, R, t, gate, sign) {',
        // Without a curve, a change never takes an edge past where it's going
        // (a refit still running and a layer getting ready can't add up).
        '  var cap = ev.inst && !ev.snap && sign > 0;',
        '  var one = function (v, a, b, grows) {',
        '    var n = v + sign * (b - a) * ab_prog(ev, t, grows, gate);',
        '    if (!cap) return n;',
        '    return b > a ? Math.min(n, Math.max(v, b)) : Math.max(n, Math.min(v, b));',
        '  };',
        '  box.l = one(box.l, from.l, R.l, R.l < from.l);',
        '  box.t = one(box.t, from.t, R.t, R.t < from.t);',
        '  box.r = one(box.r, from.r, R.r, R.r > from.r);',
        '  box.b = one(box.b, from.b, R.b, R.b > from.b);',
        '}',
        // The box at time t: where it grows from, plus each morph's change on its own
        // curve (so morphs that overlap blend instead of restarting). null: nothing
        // ever comes in.
        'function ab_smart(E, t) {',
        '  var r = ab_morphs(E, t);',
        '  if (r.box) ab_cover(E, r.box, t, r.gates);',
        '  return r.box;',
        '}',
        // The morphs alone. gates: [s, start] of each time the box starts growing
        // from nothing (nothing changes it before then).
        'function ab_morphs(E, t) {',
        '  var box = null, prev = null, gate = -1e9, gates = [], cl = null, i;',
        '  for (i = 0; i < E.length; i++) {',
        '    var ev = E[i], R;',
        '    if (ev.kind == 4) R = prev ? ab_origin(ev, prev, true) : null;',
        '    else R = ab_fit(ev.set, t);',
        '    if (!R) continue;',
        '    var from = prev;',
        '    if (!prev || ev.fresh) {',
        '      from = AB_GROW == 3 ? R : ab_origin(ev, R, false);',
        // Nothing to show before it starts (a box that doesn't grow just
        // appears when the layer does), and nothing else changes it before then.
        '      var grows = from.l != R.l || from.t != R.t || from.r != R.r || from.b != R.b;',
        '      var start = ev.s - (ev.inst && !ev.snap && grows ? ev.mt : 0);',
        '      gate = start;',
        '      gates.push([ev.s, start]);',
        '      if (t < start) {',
        '        var o = ab_anchorPt(from);',
        '        if (!box) box = o;',
        '        prev = prev || o;',
        '        continue;',
        '      }',
        '      if (!box) box = { l: from.l, t: from.t, r: from.r, b: from.b };',
        '      else if (cl && start < ab_end(cl.ev)) {',
        // Back while the box is still collapsing: from where it is then.
        '        ab_step(box, cl.ev, cl.from, cl.R, t, gate, -1);',
        '        ab_step(box, cl.ev, cl.from, cl.R, start, gate, 1);',
        '        from = { l: box.l, t: box.t, r: box.r, b: box.b };',
        '      } else {',
        // Back after collapsing: start where this one grows from.
        '        box.l += from.l - prev.l; box.t += from.t - prev.t; box.r += from.r - prev.r; box.b += from.b - prev.b;',
        '      }',
        '      cl = null;',
        '    }',
        '    ab_step(box, ev, from, R, t, gate, 1);',
        '    if (ev.kind == 4) cl = { ev: ev, from: from, R: R };',
        '    prev = R;',
        '  }',
        '  return { box: box, gates: gates };',
        '}',
        // When a morph is done changing a growing edge.
        'function ab_done(ev) { return ev.snap || ev.inst ? ev.s : ev.e; }',
        // Layers that are in are never cut. Morphs add up, so a layer that gets
        // there before a slower one still coming in would be short by what the
        // slower one has left to go: it makes that up over its own entrance or move,
        // and once it's there the box fits it. A layer that had landed and moves
        // again is kept in the box as it goes.
        'function ab_cover(E, box, t, gates) {',
        '  var cur = null, memo = {}, i, k;',
        '  var gateOf = function (x) {',
        '    var g = -1e9;',
        '    for (var n = 0; n < gates.length; n++) if (gates[n][0] <= x + 1e-9) g = gates[n][1];',
        '    return g;',
        '  };',
        '  var started = function (ev) { return Math.max(gateOf(ev.s), ab_start(ev)) <= t; };',
        // Who's in now: the set of the latest change that has happened, plus the
        // layers of changes still getting ready (they may add layers, never drop one).
        '  var sets = [];',
        '  for (i = 0; i < E.length; i++) {',
        '    if (!started(E[i])) continue;',
        '    if (E[i].s <= t + 1e-9) { cur = E[i]; sets = []; }',
        '    if (E[i].set) sets.push(E[i].set);',
        '    else if (E[i].s <= t + 1e-9) sets = [];',
        '  }',
        '  var list = [], seen = [];',
        '  for (i = 0; i < sets.length; i++) for (k = 0; k < sets[i].length; k++) {',
        '    var known = false;',
        '    for (var q = 0; q < seen.length; q++) if (seen[q] === sets[i][k][0]) known = true;',
        '    if (!known) { seen.push(sets[i][k][0]); list.push(sets[i][k]); }',
        '  }',
        '  if (!list.length) return;',
        '  var one = function (m, own, before, nolive) {',
        '    var u = null, c, k2;',
        '    var gate = gateOf(own.s), done = ab_done(own);',
        '    if (!nolive && own.kind == 1 && t < done && before && ab_done(before) <= own.s + AB_HALF && t >= ab_done(before) && ab_area(ab_geom(m, own.mv ? own.mv.s0 : t)) > 0.01) {',
        '      var live = ab_padded(ab_geom(m, t));',
        // A jump (no curve): also get ready for where it lands.
        '      if (own.inst && !own.snap) {',
        '        var ready = one(m, own, before, true);',
        '        if (ready) live = { l: Math.min(live.l, ready.l), t: Math.min(live.t, ready.t), r: Math.max(live.r, ready.r), b: Math.max(live.b, ready.b) };',
        '      }',
        '      return live;',
        '    }',
        '    var p = Math.max(0, Math.min(1, ab_prog(own, t, true, gate)));',
        '    if (p <= 0) return null;',
        '    var Ts = own.Ts || [own.T];',
        '    for (k2 = 0; k2 < Ts.length; k2++) {',
        '      var g = ab_geom(m, Ts[k2] < 0 ? t : Ts[k2]);',
        '      if (g.r - g.l < 0.01 && g.b - g.t < 0.01) continue;',
        '      u = u ? { l: Math.min(u.l, g.l), t: Math.min(u.t, g.t), r: Math.max(u.r, g.r), b: Math.max(u.b, g.b) } : g;',
        '    }',
        '    if (!u) return null;',
        '    c = u = ab_padded(u);',
        '    if (t < done) {',
        '      if (memo[done] === undefined) memo[done] = ab_morphs(E, done).box;',
        '      var at = memo[done];',
        '      if (!at) return null;',
        '      c = {',
        '        l: Math.max(u.l, box.l - Math.max(0, at.l - u.l) * p), t: Math.max(u.t, box.t - Math.max(0, at.t - u.t) * p),',
        '        r: Math.min(u.r, box.r + Math.max(0, u.r - at.r) * p), b: Math.min(u.b, box.b + Math.max(0, u.b - at.b) * p)',
        '      };',
        '    }',
        '    return c;',
        '  };',
        '  var add = function (c) {',
        '    if (!c) return;',
        '    box.l = Math.min(box.l, c.l); box.t = Math.min(box.t, c.t); box.r = Math.max(box.r, c.r); box.b = Math.max(box.b, c.b);',
        '  };',
        '  for (i = 0; i < list.length; i++) {',
        '    var m = list[i][0], own = null, before = null, onNow = false;',
        '    for (k = 0; k < m.tl.segs.length; k++) if (m.tl.segs[k].a <= t && t < m.tl.segs[k].b) onNow = true;',
        '    for (k = 0; k < m.own.length; k++) {',
        '      if (!started(m.own[k])) continue;',
        // Getting ready to come back on while it's still on (and landed): not yet.
        '      if (m.own[k].kind == 0 && t < m.own[k].s && onNow && own) continue;',
        '      before = own;',
        '      own = m.own[k];',
        '    }',
        '    if (!own) continue;',
        '    add(one(m, own, before));',
        '  }',
        '}',
        // Follow Every Frame: wrap the members that count right now, where they are.
        'function ab_wrap(members, t) {',
        '  var set = [], i, j;',
        '  for (i = 0; i < members.length; i++) {',
        '    var runs = ab_runs(members[i]);',
        '    for (j = 0; j < runs.length; j++) {',
        '      if (t >= runs[j][0] - AB_HALF && t < runs[j][1]) {',
        '        set.push([members[i], t]);',
        '        break;',
        '      }',
        '    }',
        '  }',
        '  return set.length ? ab_fit(set, t) : null;',
        '}',
        // Freeze: runs of the checkbox being on, as [start, end).
        'function ab_frozen() {',
        '  var F = null, runs = [];',
        '  try { F = AB_BOX.effect("Freeze")(1); } catch (err) { return runs; }',
        '  var on = (F.numKeys ? F.key(1).value : F.value) > 0, start = -1e9;',
        '  for (var i = 1; i <= F.numKeys; i++) {',
        '    var k = F.key(i), v = k.value > 0;',
        '    if (v && !on) start = k.time;',
        '    if (!v && on) runs.push([start, k.time]);',
        '    on = v;',
        '  }',
        '  if (on) runs.push([start, 1e9]);',
        '  return runs;',
        '}',
        'function ab_mix(a, b, p) {',
        '  if (!a || !b) return b || a;',
        '  return { l: a.l + (b.l - a.l) * p, t: a.t + (b.t - a.t) * p, r: a.r + (b.r - a.r) * p, b: a.b + (b.b - a.b) * p };',
        '}',
        // The box at t, or if it's empty then (collapsed, say), the last shape it
        // had with layers in it: what Freeze with no keys holds.
        'function ab_lastShape(live, E, t) {',
        '  var empty = function (v) { return !v || v.r - v.l < 0.01 || v.b - v.t < 0.01; };',
        '  var v = live(t), k, n;',
        '  if (!empty(v)) return v;',
        '  for (k = E ? E.length - 1 : -1; k >= 0; k--) {',
        '    if (E[k].kind != 4 || E[k].s > t) continue;',
        '    v = live(E[k].s);',
        '    if (!empty(v)) return v;',
        '  }',
        '  for (n = 1; n <= 30; n++) {',
        '    v = live(t - (t - AB_IN) * n / 30);',
        '    if (!empty(v)) return v;',
        '  }',
        '  return live(t);',
        '}',
        'function ab_solve() {',
        '  if (!AB_BOX) return null;',
        '  var members = ab_members(), E = null, i;',
        '  if (!AB_FOLLOW) {',
        '    ab_timelines(members);',
        '    E = ab_events(members);',
        '  }',
        '  var live = function (t) { return AB_FOLLOW ? ab_wrap(members, t) : ab_smart(E, t); };',
        // Freeze holds what's shown when it turns on (frozen from the start: what's
        // shown when it turns off, or the box at its last frame), then eases back.
        '  var runs = ab_frozen(), held = null, rel = -1e9, r;',
        '  var at = function (t) {',
        '    var v = live(t);',
        '    if (held && t >= rel && t < rel + ab_mt(rel)) v = ab_mix(held, v, ab_ease((t - rel) / ab_mt(rel), rel));',
        '    return v;',
        '  };',
        '  for (i = 0; i < runs.length; i++) {',
        '    r = runs[i];',
        '    if (r[0] > AB_T) break;',
        '    var h;',
        '    if (r[0] <= AB_IN + AB_HALF) h = ab_lastShape(live, E, Math.min(r[1], AB_OUT, thisComp.duration) - (r[1] < 1e8 ? 0 : AB_FD));',
        '    else h = at(r[0]);',
        '    if (AB_T < r[1]) return h;',
        '    held = h;',
        '    rel = r[1];',
        '  }',
        '  return at(AB_T);',
        '}'
    ].join("\n");

    var ANALYSIS = [
        // ---- text that shows: animators that hide what they select
        // Text animators that hide what they select (Opacity or Scale near 0, at
        // the start or at any of their keys): with these, how much of the text shows
        // can be read off their Range Selectors and how much they hide.
        'function ab_hiders(L) {',
        '  var out = [], i, j, k;',
        '  var low = function (P, scale) {',
        '    var v = [P.valueAtTime(AB_IN)];',
        '    for (k = 1; k <= P.numKeys; k++) v.push(P.key(k).value);',
        '    for (k = 0; k < v.length; k++) {',
        '      if (scale ? Math.abs(v[k][0]) < 1 || Math.abs(v[k][1]) < 1 : v[k] < 50) return true;',
        '    }',
        '    return false;',
        '  };',
        '  try {',
        '    var A = L("ADBE Text Properties")("ADBE Text Animators");',
        '    for (i = 1; i <= A.numProperties; i++) {',
        '      var P = A(i)("ADBE Text Animator Properties"), op = null, sc = null;',
        '      try { op = P("ADBE Text Opacity"); if (!low(op, false)) op = null; } catch (err) { op = null; }',
        '      try { sc = P("ADBE Text Scale 3D"); if (!low(sc, true)) sc = null; } catch (err2) { sc = null; }',
        '      if (!op && !sc) continue;',
        // Range Selectors that add to the selection; any other Mode, and what
        // shows can't be told this way (then a reveal is read as coming in).
        '      var S = A(i)("ADBE Text Selectors"), sel = [], plain = true;',
        '      for (j = 1; j <= S.numProperties; j++) {',
        '        var adv = null, mode = 1;',
        '        try { S(j)("ADBE Text Percent Start"); } catch (err3) { continue; }',
        '        try { adv = S(j)("ADBE Text Range Advanced"); mode = Math.round(adv("ADBE Text Selector Mode").valueAtTime(AB_IN)); } catch (err5) {}',
        '        if (mode != 1) plain = false;',
        '        sel.push({ S: S(j), adv: adv, op: op, sc: sc });',
        '      }',
        '      if (plain) out = out.concat(sel);',
        '    }',
        '  } catch (err4) {}',
        '  return out.length ? out : null;',
        '}',
        // How much of the text shows at t (0..1), going by its hiding animators.
        'function ab_textVis(m, t) {',
        '  var hidden = 0, i;',
        '  for (i = 0; i < m.hide.length; i++) {',
        '    var H = m.hide[i], S = H.S, f = 0, how = 0;',
        // How much its animator hides what it selects, now.
        '    try { if (H.op) how = Math.max(how, 1 - Math.max(0, Math.min(100, H.op.valueAtTime(t))) / 100); } catch (err4) {}',
        '    try {',
        '      if (H.sc) {',
        '        var sv = H.sc.valueAtTime(t);',
        '        how = Math.max(how, 1 - Math.max(0, Math.min(100, Math.min(Math.abs(sv[0]), Math.abs(sv[1])))) / 100);',
        '      }',
        '    } catch (err5) {}',
        '    try {',
        '      var adv = H.adv, units = 1, amt = 100, shape = 1, a, b;',
        '      try { units = Math.round(adv("ADBE Text Range Units").valueAtTime(t)); } catch (err) {}',
        '      try { amt = adv("ADBE Text Selector Max Amount").valueAtTime(t); } catch (err2) {}',
        '      try { shape = Math.round(adv("ADBE Text Range Shape").valueAtTime(t)); } catch (err6) {}',
        // The selected range, in percent of the line.
        '      if (units == 2) {',
        '        var len = Math.max(1, String(m.L.text.sourceText.valueAtTime(t)).length);',
        '        var io = S("ADBE Text Index Offset").valueAtTime(t);',
        '        a = (S("ADBE Text Index Start").valueAtTime(t) + io) / len * 100;',
        '        b = (S("ADBE Text Index End").valueAtTime(t) + io) / len * 100;',
        '      } else {',
        '        var o = S("ADBE Text Percent Offset").valueAtTime(t);',
        '        a = S("ADBE Text Percent Start").valueAtTime(t) + o;',
        '        b = S("ADBE Text Percent End").valueAtTime(t) + o;',
        '      }',
        '      f = ab_selected(shape, Math.min(a, b), Math.max(a, b)) * Math.max(0, Math.min(100, amt)) / 100 * how;',
        '    } catch (err3) { f = 0; }',
        '    hidden = Math.max(hidden, f);',
        '  }',
        '  return 1 - hidden;',
        '}',
        // How much of a line a Range Selector selects, 0..1, from its Shape (1
        // Square, 2 Ramp Up, 3 Ramp Down, 4 Triangle, 5 Round, 6 Smooth) over the
        // range lo..hi (percent, may run past either end).
        'function ab_selected(shape, lo, hi) {',
        '  if (shape == 1 || shape < 1 || shape > 6) return (Math.max(0, Math.min(100, hi)) - Math.max(0, Math.min(100, lo))) / 100;',
        '  var sum = 0, n = 50;',
        '  for (var k = 0; k < n; k++) {',
        '    var x = (k + 0.5) * 100 / n, u = hi > lo ? (x - lo) / (hi - lo) : (x < lo ? -1 : 2), v;',
        '    if (shape == 2) v = Math.max(0, Math.min(1, u));',
        '    else if (shape == 3) v = Math.max(0, Math.min(1, 1 - u));',
        '    else if (u < 0 || u >= 1) v = 0;',
        '    else if (shape == 4) v = 1 - Math.abs(2 * u - 1);',
        '    else if (shape == 5) v = Math.sqrt(1 - (2 * u - 1) * (2 * u - 1));',
        '    else v = 0.5 - 0.5 * Math.cos(2 * Math.PI * u);',
        '    sum += v;',
        '  }',
        '  return sum / n;',
        '}',
        // ---- coming in or going out?
        // Is the member in before its first move? Out if it isn't shown, or it's
        // moving in as it appears; in if it never really goes anywhere, or its
        // first big move hides it. Otherwise that move is ambiguous (coming in, or
        // leaving?). Then, in turn: the reading where it always comes back to the
        // same spot; a box made before the layer's entrance (at 0:00, say), which
        // finds it waiting; there and back again (out, in, out); the pose where it
        // was when the box was made; the pose nearer the other layers; the one
        // inside the frame; and last, a layer that sat still for a second or more
        // was already in. Moves over before its in point (a trimmed head) don't
        // count: it appears where they left it.
        'function ab_startsIn(m, mv, H) {',
        '  if (!ab_shownAt(m, m.lin)) return false;',
        '  var tr = [], i;',
        '  for (i = 0; i < mv.length; i++) if (mv[i].e > m.lin + AB_HALF && ab_trans(m, mv[i])) tr.push(mv[i]);',
        '  if (!tr.length) return true;',
        '  var first = tr[0], d;',
        // Moving as it appears: coming in, unless it moves off its own home.
        '  if (first.s <= m.lin + AB_HALF) return ab_leavesHome(m, ab_geom(m, first.s0), ab_geom(m, first.e));',
        '  if (!ab_shownAt(m, first.e)) return true;',
        // A reveal by an animator that doesn't hide what it selects: read as coming in.
        '  if (first.reveal && !m.hide) return false;',
        '  var a = true, b = true;',
        '  if (tr.length > 1) {',
        '    var poses = [ab_geom(m, first.s0)], j;',
        '    for (i = 0; i < tr.length; i++) poses.push(ab_geom(m, tr[i].e));',
        '    for (i = 0; i < poses.length; i++) {',
        '      for (j = i + 2; j < poses.length; j += 2) {',
        '        if (ab_apart(ab_padded(poses[i]), poses[j])) {',
        '          if (i % 2) b = false;',
        '          else a = false;',
        '        }',
        '      }',
        '    }',
        '    if (a && !b) return true;',
        '    if (b && !a) return false;',
        '  }',
        '  var gs = ab_geom(m, first.s0), ge = ab_geom(m, first.e);',
        '  var own = AB_HOME ? ab_ownHome(m, gs, ge) : null, at = ab_homeTime(m, own);',
        // Measured before it moved, and it moves within a second of appearing:
        // that's its entrance, and the box was made before it (at 0:00, say). (And
        // back where it came from, its second move is its exit.)
        '  if (at !== null && at < first.s - AB_HALF && first.s - m.lin < 1) {',
        '    if (tr.length == 2) m.exit = tr[1];',
        '    return false;',
        '  }',
        // There and back to the same spot: out, in, out, unless the box was made
        // away from the middle and it sat still for a second or more first, for
        // longer than it stays in the middle (in, out, in again).
        '  if (tr.length == 2 && (at !== null || !own)) {',
        '    var back = (at === null || at < first.e - AB_HALF || at > tr[1].s + AB_HALF) && first.s - m.lin >= 1 && first.s - m.lin > tr[1].s - first.e;',
        // (Out, in, out: its second move is its exit, wherever the box was made.)
        '    if (!back) m.exit = tr[1];',
        '    return back;',
        '  }',
        '  d = ab_moreIn(m, gs, ge, H);',
        '  if (d) return d < 0;',
        '  return first.s - m.lin >= 1;',
        '}',
        // Is pose ge more in than pose gs (1), less in (-1), or can't tell (0)? By
        // where the layer was when the box was made (unless that was before it came
        // in: noHome), then nearness to the other layers (H), then how much is
        // inside the frame.
        'function ab_moreIn(m, gs, ge, H, noHome) {',
        '  var fs, fe;',
        '  if (AB_HOME && !noHome) {',
        '    var own = ab_ownHome(m, gs, ge);',
        '    fs = ab_onHome(gs, own);',
        '    fe = ab_onHome(ge, own);',
        '    if (fe - fs > 0.25) return own && ab_swap(ge, gs, own) ? -1 : 1;',
        '    if (fs - fe > 0.25) return own && ab_swap(gs, ge, own) ? 1 : -1;',
        '  }',
        '  if (H) {',
        '    fs = ab_gap(gs, H);',
        '    fe = ab_gap(ge, H);',
        '    if (fs - fe > 5) return 1;',
        '    if (fe - fs > 5) return -1;',
        '  }',
        '  fs = ab_inFrame(gs);',
        '  fe = ab_inFrame(ge);',
        '  if (fe - fs > 0.25) return 1;',
        '  if (fs - fe > 0.25) return -1;',
        '  return 0;',
        '}',
        // The home written for this layer ([l, t, r, b, index, name, time]): the one with
        // its name (its index tells apart layers of the same name), else the only
        // one of its size (renamed, or a text layer whose text was edited). null:
        // go by all of them. An index alone means nothing: layers move in the stack.
        'function ab_ownHome(m, gs, ge) {',
        '  var named = [], same = [], i, nm = m.L.name;',
        '  var fits = function (h, g) {',
        '    var w = g.r - g.l, ht = g.b - g.t;',
        '    return Math.abs(h[2] - h[0] - w) <= 2 + 0.02 * w && Math.abs(h[3] - h[1] - ht) <= 2 + 0.02 * ht;',
        '  };',
        '  for (i = 0; i < AB_HOME.length; i++) if (AB_HOME[i].length > 5 && AB_HOME[i][5] === nm) named.push(AB_HOME[i]);',
        '  if (named.length == 1) return named[0];',
        '  for (i = 0; i < named.length; i++) if (named[i][4] == m.L.index) return named[i];',
        '  var list = named.length ? named : AB_HOME;',
        '  for (i = 0; i < list.length; i++) if (fits(list[i], gs) || fits(list[i], ge)) same.push(list[i]);',
        '  if (same.length < 2) return same.length ? same[0] : null;',
        // Several of its size: the one it sits on in either pose, if clearly so.
        '  var best = null, top = 0, next = 0;',
        '  for (i = 0; i < same.length; i++) {',
        '    var o = Math.max(ab_onHome(gs, same[i]), ab_onHome(ge, same[i]));',
        '    if (o > top) { next = top; top = o; best = same[i]; } else if (o > next) next = o;',
        '  }',
        '  return top >= 0.5 && top - next >= 0.1 ? best : null;',
        '}',
        // When the layer's home was measured, if that's where its animation has it
        // then: a snapshot of the animation, which a box made before the layer came
        // in (or after it left) can't trust. null: no time, or the layer was laid
        // out there before it was animated (box first, keys after), which can.
        'function ab_homeTime(m, own) {',
        '  if (!own || own.length < 7 || own[6] < m.lin - AB_HALF || own[6] > m.lout) return null;',
        '  var g = ab_geom(m, own[6]), tol = function (a, b) { return Math.abs(a - b) <= 2 + 0.01 * Math.abs(own[2] - own[0]); };',
        '  return tol(g.l, own[0]) && tol(g.t, own[1]) && tol(g.r, own[2]) && tol(g.b, own[3]) ? own[6] : null;',
        '}',
        // Moving as it appears, it was on screen on its own home when the box was
        // made and moves off it: it was in, and is going.
        'function ab_leavesHome(m, gs, ge) {',
        '  if (!AB_HOME) return false;',
        '  var own = ab_ownHome(m, gs, ge);',
        '  if (!own || ab_inFrame({ l: own[0], t: own[1], r: own[2], b: own[3] }) < 0.5) return false;',
        '  return ab_onHome(gs, own) >= 0.75 && ab_onHome(ge, own) <= 0.25 && !ab_swap(gs, ge, own);',
        '}',
        // The layer was at pose `was` when the box was made, but its other pose `to`
        // is right in another layer's slot then, and `was` isn't: a swap, so `to`
        // is the pose that's in (the box was made before or after the swap). Only
        // overlapping a neighbour isn't a swap: stacked lines that slide in together
        // pass over each other's spots.
        'function ab_swap(was, to, own) {',
        '  var on = function (g) {',
        '    for (var i = 0; i < AB_HOME.length; i++) {',
        '      var h = AB_HOME[i];',
        '      if (h !== own && ab_slot(g, { l: h[0], t: h[1], r: h[2], b: h[3] })) return true;',
        '    }',
        '    return false;',
        '  };',
        '  return on(to) && !on(was);',
        '}',
        // Two rects in the same slot: the same row (sharing most of the taller
        // one's height), lined up on the left, the right or the center.
        'function ab_slot(g, r) {',
        '  var hg = g.b - g.t, hr = r.b - r.t, tol = 2 + 0.05 * Math.max(g.r - g.l, r.r - r.l);',
        '  if (Math.min(g.b, r.b) - Math.max(g.t, r.t) < 0.8 * Math.max(hg, hr)) return false;',
        '  return Math.abs(g.l - r.l) <= tol || Math.abs(g.r - r.r) <= tol || Math.abs(g.l + g.r - r.l - r.r) / 2 <= tol;',
        '}',
        // How much of a rect lies on its home (or, without one, where any of the
        // layers were when the box was made).
        'function ab_onHome(g, own) {',
        '  var o = 0, list = own ? [own] : AB_HOME;',
        '  for (var i = 0; i < list.length; i++) {',
        '    var h = list[i];',
        '    o += ab_overlap(g, { l: h[0], t: h[1], r: h[2], b: h[3] });',
        '  }',
        '  return Math.min(1, o / Math.max(1e-9, ab_area(g)));',
        '}',
        // Distance between two rects (0 when they touch or overlap).
        'function ab_gap(a, b) {',
        '  var dx = Math.max(0, a.l - b.r, b.l - a.r), dy = Math.max(0, a.t - b.b, b.t - a.b);',
        '  return Math.sqrt(dx * dx + dy * dy);',
        '}',
        // How much of a box-space rect is inside the comp frame.
        'function ab_inFrame(g) {',
        '  var xs = [], ys = [], k;',
        '  for (k = 0; k < 4; k++) {',
        '    var c = AB_BOX.toComp([k % 2 ? g.r : g.l, k < 2 ? g.t : g.b], AB_T);',
        '    xs.push(c[0]); ys.push(c[1]);',
        '  }',
        '  var f = { l: Math.min(xs[0], xs[1], xs[2], xs[3]), t: Math.min(ys[0], ys[1], ys[2], ys[3]), r: Math.max(xs[0], xs[1], xs[2], xs[3]), b: Math.max(ys[0], ys[1], ys[2], ys[3]) };',
        '  return ab_overlap(f, { l: 0, t: 0, r: thisComp.width, b: thisComp.height }) / Math.max(1e-9, ab_area(f));',
        '}',
        // A move that takes the member somewhere else entirely (clear of where it
        // was: a slide by its own height reveals it through a matte), shows or
        // hides it, or reveals its text.
        'function ab_trans(m, mv) {',
        '  if (mv.trans !== undefined) return mv.trans;',
        '  var ps = ab_shownAt(m, mv.s0), pe = ab_shownAt(m, mv.e);',
        '  mv.trans = ps != pe || mv.reveal || ab_apart(ab_geom(m, mv.s0), ab_geom(m, mv.e));',
        '  return mv.trans;',
        '}',
        // Where a member sits once it's in: for the others' "is it in?" question.
        // Where its first big move takes it if it makes that move as it appears, or
        // within a second of it, or appears with it; else where it appears.
        'function ab_home(m, mv) {',
        '  for (var i = 0; i < mv.length; i++) {',
        '    if (mv[i].e <= m.lin + AB_HALF || !ab_trans(m, mv[i])) continue;',
        '    if (mv[i].s < m.lin + 1 || !ab_shownAt(m, m.lin)) return ab_geom(m, mv[i].e);',
        '    break;',
        '  }',
        '  return ab_geom(m, m.lin);',
        '}',
        // Automatic: in/out intervals [{ a, enter, b, leave }] and repositions.
        // While a layer is in, a move that hides it, or clears where it was and
        // takes it less in, takes it out. A move under way while it comes in (a
        // fade shorter than its slide), or straight after (a second leg, an arc
        // through a middle key), is the rest of the way in unless it goes less in.
        // Its out point takes it out.
        'function ab_auto(m, mv, H) {',
        '  var tl = { segs: [], repos: [] }, cur = null, last = null, until = -1e9, rev = null, i;',
        '  var open = function (s, ev, T) {',
        '    cur = { a: s, enter: ev, b: 1e9, leave: null };',
        '    tl.segs.push(cur);',
        '    last = ab_geom(m, T);',
        '    until = ev.e;',
        '  };',
        '  if (ab_startsIn(m, mv, H)) open(m.lin, ab_ev(m, 0, m.lin, null, m.lin), m.lin);',
        '  for (i = 0; i < mv.length; i++) {',
        '    var v = mv[i];',
        '    if (v.e <= m.lin + AB_HALF || v.s >= m.lout) continue;',
        '    if (!cur) {',
        '      if (ab_trans(m, v) && ab_shownAt(m, v.e)) {',
        '        var s = Math.max(m.lin, v.s);',
        '        open(s, ab_ev(m, 0, s, v, v.e), v.e);',
        '        until = Math.max(until, v.e);',
        '        rev = v.reveal ? v.d : null;',
        '      }',
        '      continue;',
        '    }',
        '    var gs = ab_geom(m, v.s0), ge = ab_geom(m, v.e), at = AB_HOME ? ab_homeTime(m, ab_ownHome(m, gs, ge)) : null;',
        '    var dir = ab_moreIn(m, gs, ge, H, at !== null && at < cur.a - AB_HALF);',
        '    var more = v.s < until - AB_HALF || (v.s <= until + AB_HALF ? dir >= 0 : dir > 0);',
        '    if (v === m.exit || !ab_shownAt(m, v.e) || ab_unreveal(m, v, rev) || (!more && ab_apart(ab_padded(last), ge))) {',
        // (Leaving the moment it's in: still in for that moment.)
        '      cur.b = Math.max(v.s, cur.a + AB_HALF);',
        '      cur.leave = v;',
        '      cur = null;',
        '      rev = null;',
        '      continue;',
        '    }',
        '    if (more) until = Math.max(until, v.e);',
        '    if (v.d || v.e - v.s < AB_HALF || v.txt) {',
        '      tl.repos.push(ab_ev(m, 1, v.s, v, v.e));',
        '      last = ge;',
        '    }',
        '  }',
        '  if (cur && m.lout < AB_OUT - AB_HALF) cur.b = m.lout;',
        '  return tl;',
        '}',
        // Without animators that hide text (then whether it shows tells), a reveal
        // that runs back the way the layer's entrance revealed it takes it out.
        'function ab_unreveal(m, v, rev) {',
        '  if (!rev || m.hide || !v.reveal) return false;',
        '  for (var i = 0; i < v.segs.length; i++) {',
        '    var sg = v.segs[i];',
        '    if (sg.P === rev.P && (sg.b - sg.a) * (rev.b - rev.a) < 0) return true;',
        '  }',
        '  return false;',
        '}',
        // Every member's suggested in/out intervals, going by its animation alone.
        'function ab_analyse(members) {',
        '  var homes = [], i, j;',
        '  for (i = 0; i < members.length; i++) {',
        '    var m = members[i];',
        '    if (m.text) m.hide = ab_hiders(m.L);',
        '    m.mv = ab_moves(m);',
        '    m.live = m.box || m.dense || ab_live(m);',
        '    homes.push(ab_home(m, m.mv));',
        '  }',
        '  for (i = 0; i < members.length; i++) {',
        '    var H = null;',
        '    for (j = 0; j < members.length; j++) {',
        '      if (j == i) continue;',
        '      var h = homes[j];',
        '      H = H ? { l: Math.min(H.l, h.l), t: Math.min(H.t, h.t), r: Math.max(H.r, h.r), b: Math.max(H.b, h.b) } : h;',
        '    }',
        '    members[i].auto = members[i].live ? { segs: [{ a: members[i].lin, b: 1e9 }], repos: [] } : ab_auto(members[i], members[i].mv, H);',
        '  }',
        '}',
        // Layer idx's suggested switches: [time, 1 on / 0 off], in order.
        'function ab_switchesOf(idx) {',
        '  var members = ab_members(), sw = [], i, j;',
        '  ab_analyse(members);',
        '  for (i = 0; i < members.length; i++) {',
        '    if (members[i].i != idx) continue;',
        '    var segs = members[i].auto.segs;',
        '    for (j = 0; j < segs.length; j++) {',
        '      sw.push([segs[j].a, 1]);',
        '      if (segs[j].b < 1e8) sw.push([segs[j].b, 0]);',
        '    }',
        '  }',
        '  return sw;',
        '}',
        // What Auto Keys writes, for every layer: "index:time,1;time,0|index:...".
        'function ab_suggest() {',
        '  var members = ab_members(), out = [], i, j;',
        '  ab_analyse(members);',
        '  for (i = 0; i < members.length; i++) {',
        '    var m = members[i], segs = m.auto.segs, sw = [];',
        '    for (j = 0; j < segs.length; j++) {',
        '      sw.push(segs[j].a + ",1");',
        // Its out point ends it anyway; leaving the moment it's in, it's in
        // for that frame.
        '      if (segs[j].b < 1e8 && segs[j].b < m.lout - AB_HALF) sw.push(Math.max(segs[j].b, segs[j].a + AB_FD) + ",0");',
        '    }',
        '    out.push(members[i].i + ":" + sw.join(";"));',
        '  }',
        '  return out.join("|");',
        '}'
    ].join("\n");

    // An empty box sits far off-canvas, so a stroke can't leave a dot.
    var TAILS = {
        size: 'var ab_r = ab_solve();\n(ab_r && ab_r.r - ab_r.l > 0.01 && ab_r.b - ab_r.t > 0.01) ? [ab_r.r - ab_r.l, ab_r.b - ab_r.t] : [0, 0];',
        position: 'var ab_r = ab_solve();\n(ab_r && ab_r.r - ab_r.l > 0.01 && ab_r.b - ab_r.t > 0.01) ? [(ab_r.l + ab_r.r) / 2, (ab_r.t + ab_r.b) / 2] : [-100000, -100000];'
    };

    // AB_HOME: where each layer was (in the box's space) when the box was
    // made around it, as [l, t, r, b, layer index, layer name, time]. It
    // settles whether a layer that sits still and then makes one big move is
    // coming in or leaving. The engine finds a layer's own home by its name.
    function homeLine(home) {
        if (!home || !home.length) return "var AB_HOME = null;";
        var r = function (v) { return Math.round(v * 100) / 100; }, parts = [];
        for (var i = 0; i < home.length; i++) {
            var vals = [];
            for (var k = 0; k < home[i].length; k++) vals.push(typeof home[i][k] == "string" ? quote(home[i][k]) : r(home[i][k]));
            parts.push("[" + vals.join(", ") + "]");
        }
        return "var AB_HOME = [" + parts.join(", ") + "];";
    }

    // A string as an ES3 literal that stays on one line.
    function quote(text) {
        var out = '"';
        for (var i = 0; i < text.length; i++) {
            var c = text.charAt(i), code = text.charCodeAt(i);
            if (c == '"' || c == "\\") out += "\\" + c;
            else if (code < 32 || code == 0x2028 || code == 0x2029 || code > 126) out += "\\u" + ("000" + code.toString(16)).slice(-4);
            else out += c;
        }
        return out + '"';
    }

    // kind: "size" | "position" (the box's rect).
    function buildExpression(kind, home) {
        return EXPR_TAG + " box: sized from the layers parented to it. Change it in Effect Controls.\n" +
            "var AB_BOX = thisLayer;\n" + homeLine(home) + "\n" + ENGINE + "\n" + TAILS[kind];
    }

    var HOME_RE = /var AB_HOME = (\[.*\]);/;

    // The layout a box was made around, as its expression says: a list of
    // [numbers..., "name"] entries (homeLine's output, read back).
    function homeOf(expression) {
        var m = HOME_RE.exec(expression || ""), out = [], cur = null, s, i = 1, c;
        if (!m) return null;
        s = m[1];
        while (i < s.length - 1) {
            c = s.charAt(i);
            if (c == "[") cur = [];
            else if (c == "]") {
                if (cur && cur.length >= 4) out.push(cur);
                cur = null;
            } else if (c == '"' && cur) {
                var text = "";
                for (i++; i < s.length && s.charAt(i) != '"'; i++) {
                    if (s.charAt(i) == "\\") {
                        i++;
                        if (s.charAt(i) == "u") {
                            text += String.fromCharCode(parseInt(s.substr(i + 1, 4), 16));
                            i += 4;
                        } else text += s.charAt(i);
                    } else text += s.charAt(i);
                }
                cur.push(text);
            } else if (/[-0-9.]/.test(c) && cur) {
                var j = i;
                while (j < s.length && /[-0-9.eE+]/.test(s.charAt(j))) j++;
                cur.push(parseFloat(s.substring(i, j)));
                i = j - 1;
            }
            i++;
        }
        return out.length ? out : null;
    }

    // Where each of `layers` is now, in the box's space, with its index,
    // name and the time. A layer that isn't showing now (outside its in and
    // out points, or transparent) has no home.
    function homesOf(comp, box, layers) {
        var out = [], t = comp.time;
        for (var i = 0; i < layers.length; i++) {
            var L = layers[i], shown = t >= Math.min(L.inPoint, L.outPoint) && t < Math.max(L.inPoint, L.outPoint);
            try { if (L.property("ADBE Transform Group").property("ADBE Opacity").valueAtTime(t, false) <= 1) shown = false; } catch (err) {}
            if (!shown) continue;
            var b = measure(comp, box, [L], box);
            if (b.r > b.l) out.push([b.l, b.t, b.r, b.b, L.index, L.name, t]);
        }
        return out;
    }

    // Auto Keys' probe: an expression (for a temporary text layer's Source
    // Text) that returns what it suggests for each layer of box number
    // boxIndex, as "index:time,1;time,0|index:...".
    function buildAutoKeysProbe(boxIndex, home) {
        return "var AB_BOX = thisComp.layer(" + boxIndex + ");\n" + homeLine(home) + "\n" + ENGINE + "\n" + ANALYSIS + "\n" +
            "ab_suggest();";
    }

    // Gradient Start / End Point: the native value is a percentage of the box,
    // so the gradient stretches with it. 0,0 is the center, -50,0 the left
    // edge, 50,50 the bottom-right corner.
    function gradientPointExpression() {
        return [
            PAINT_TAG + ": Start/End Point are % of the box (0,0 = center, -50,0 = left edge, 50,50 = bottom right).",
            'var ab_rect = thisLayer.content("' + RIG_GROUP + '").content("' + RECT_NAME + '");',
            "var ab_s = ab_rect.size.value, ab_p = ab_rect.position.value;",
            "[ab_p[0] + value[0] / 100 * ab_s[0], ab_p[1] + value[1] / 100 * ab_s[1]];"
        ].join("\n");
    }

    // Native Start / End Point percentages for a gradient type (2 linear,
    // 3 radial) and angle (0 = up, 90 = left to right), for a box of size
    // w x h (the angle is true for that shape).
    function gradientPoints(type, angle, w, h) {
        if (type == 3) return [[0, 0], [50, 50]];
        var a = angle * Math.PI / 180, dx = Math.sin(a), dy = -Math.cos(a);
        if (w > 0 && h > 0) {
            dx /= w;
            dy /= h;
        }
        var half = 50 / Math.max(Math.abs(dx), Math.abs(dy));
        var round = function (v) { return Math.round(v * 1000) / 1000; };
        return [[round(-dx * half), round(-dy * half)], [round(dx * half), round(dy * half)]];
    }

    // ------------------------------------------------------------------
    // Settings (persisted between sessions)
    // ------------------------------------------------------------------
    // ------------------------------------------------------------------
    // Settings (persisted between sessions)
    // ------------------------------------------------------------------
    function parseSetting(raw, def) {
        if (def instanceof Array) {
            var parts = String(raw).split(","), out = [];
            for (var i = 0; i < def.length; i++) {
                var v = parseFloat(parts[i]);
                out.push(isNaN(v) ? def[i] : v);
            }
            return out;
        }
        var n = parseFloat(raw);
        return isNaN(n) ? def : n;
    }

    function loadSettings() {
        var s = {};
        for (var k in DEFAULTS) {
            s[k] = DEFAULTS[k];
            try {
                if (app.settings.haveSetting(SETTINGS_SECTION, k)) {
                    s[k] = parseSetting(app.settings.getSetting(SETTINGS_SECTION, k), DEFAULTS[k]);
                }
            } catch (err) {}
        }
        return s;
    }

    function saveSettings(s) {
        for (var k in s) {
            try {
                app.settings.saveSetting(SETTINGS_SECTION, k, (s[k] instanceof Array) ? s[k].join(",") : String(s[k]));
            } catch (err) {}
        }
    }

    function copySettings(s) {
        var out = {};
        for (var k in s) out[k] = s[k];
        return out;
    }

    // ------------------------------------------------------------------
    // Layer helpers
    // ------------------------------------------------------------------
    // ------------------------------------------------------------------
    // Layer helpers
    // ------------------------------------------------------------------
    function activeComp() {
        var comp = app.project.activeItem;
        if (!(comp instanceof CompItem)) {
            alert("Open a composition and select some layers first.", SCRIPT_NAME);
            return null;
        }
        return comp;
    }

    function isUsable(layer) {
        if (!(layer instanceof AVLayer || layer instanceof TextLayer || layer instanceof ShapeLayer)) return false;
        if (layer.nullLayer || layer.adjustmentLayer || !layer.hasVideo) return false;
        return true;
    }

    function shapeGroup(layer, name) {
        if (!(layer instanceof ShapeLayer)) return null;
        try {
            return layer.property("ADBE Root Vectors Group").property(name) || null;
        } catch (err) {
            return null;
        }
    }

    function rigGroup(layer) {
        return shapeGroup(layer, RIG_GROUP);
    }

    // Any AutoBox box (1.x, 2.x or 3.x): the AutoBox shape group plus its
    // Padding control (Release removes the controls).
    function isBox(layer) {
        return rigGroup(layer) !== null && findControl(layer, "Padding") !== null;
    }

    // A box made by AutoBox 1.x or 2.x: its rect still runs the old engine, or
    // it still has the old Layout control.
    function isOldBox(layer) {
        if (!isBox(layer)) return false;
        if (findControl(layer, "Layout")) return true;
        var e = rigParts(layer).size.expression;
        return e.indexOf("AB_M.push(") >= 0 || e.indexOf("AB_MODE") >= 0;
    }

    // A box this version made: its rect runs this engine (its layers are the
    // ones on its list).
    function isCurrentBox(layer) {
        return isBox(layer) && rigParts(layer).size.expression.indexOf("function ab_list(") >= 0;
    }

    // A box made by an older AutoBox (1.x, 2.x or 3.0): its layers are the
    // ones parented to it. Apply to Box converts it.
    function isOutdated(layer) {
        return isBox(layer) && !isCurrentBox(layer);
    }

    function isLegacyBox(box) {
        return rigParts(box).size.expression.indexOf("AB_M.push(") >= 0;
    }

    // The layer AutoBox 2.x drew a box's stroke on.
    function isOldStrokeLayer(layer) {
        return shapeGroup(layer, OLD_STROKE_GROUP) !== null;
    }

    function oldStrokeLayerOf(comp, box) {
        for (var i = 1; i <= comp.numLayers; i++) {
            var layer = comp.layer(i);
            if (layer.parent && layer.parent.index == box.index && isOldStrokeLayer(layer)) return layer;
        }
        return null;
    }

    // The box's rect: "Box Rect" (a rectangle the user added to the group
    // is theirs), else the first rectangle (boxes from before it had a name).
    function rigParts(box) {
        var group = rigGroup(box), vecs = group.property("ADBE Vectors Group");
        var rect = vecs.property(RECT_NAME);
        if (!rect || rect.matchName != "ADBE Vector Shape - Rect") rect = vecs.property("ADBE Vector Shape - Rect");
        return {
            group: group,
            size: rect.property("ADBE Vector Rect Size"),
            position: rect.property("ADBE Vector Rect Position"),
            roundness: rect.property("ADBE Vector Rect Roundness")
        };
    }

    function positionProps(layer) {
        var tr = layer.property("ADBE Transform Group");
        var pos = tr.property("ADBE Position");
        if (pos.dimensionsSeparated) return [tr.property("ADBE Position_0"), tr.property("ADBE Position_1")];
        return [pos];
    }

    function isRigExpression(prop) {
        return prop.expression.indexOf(EXPR_TAG) === 0;
    }

    function hasRigExpression(layer) {
        var props = positionProps(layer);
        for (var i = 0; i < props.length; i++) {
            if (isRigExpression(props[i])) return true;
        }
        return false;
    }

    // The nearest box above this layer in its parent chain, or null: how
    // boxes before 3.1 knew their layers.
    function ownerBox(layer) {
        for (var p = layer.parent; p; p = p.parent) {
            if (isBox(p)) return p;
        }
        return null;
    }

    function sameLayer(a, b) {
        return !!a && !!b && a.index == b.index;
    }

    // Layers in an older box: everything whose nearest box ancestor is `box`
    // (layers inside a nested box belong to that box instead).
    function parentMembers(comp, box) {
        var out = [];
        for (var i = 1; i <= comp.numLayers; i++) {
            var layer = comp.layer(i);
            if (layer.index != box.index && !isOldStrokeLayer(layer) && sameLayer(ownerBox(layer), box)) out.push(layer);
        }
        return out;
    }

    // The box's layers: its list, or for an older box, its parenting.
    function boxMembers(comp, box) {
        return isCurrentBox(box) ? listOf(box) : parentMembers(comp, box);
    }

    // The box's Layer controls (its list), in order.
    function listControls(box) {
        var fx = box.property("ADBE Effect Parade"), out = [];
        for (var i = 1; i <= fx.numProperties; i++) {
            if (fx.property(i).matchName == LIST_MATCH) out.push(fx.property(i));
        }
        return out;
    }

    // The layers on the box's list, in order (a control set to None, or to a
    // deleted layer, is skipped).
    function listOf(box) {
        var comp = box.containingComp, controls = listControls(box), out = [];
        for (var i = 0; i < controls.length; i++) {
            var n = controls[i].property(1).value;
            if (n >= 1 && n <= comp.numLayers && n != box.index && !containsLayer(out, comp.layer(n))) out.push(comp.layer(n));
        }
        return out;
    }

    // Drop the box's Layer controls that point at nothing (a deleted layer
    // leaves its control at None), at the box itself, or twice at a layer.
    function pruneList(box) {
        var comp = box.containingComp;
        for (var guard = 0; guard < 1000; guard++) {
            var controls = listControls(box), bad = null, seen = {};
            for (var i = 0; i < controls.length && !bad; i++) {
                var n = controls[i].property(1).value;
                if (n < 1 || n > comp.numLayers || n == box.index || seen["_" + n]) bad = controls[i];
                seen["_" + n] = true;
            }
            if (!bad) return;
            bad.remove();
        }
    }

    // Put layers on the box's list ("Layer 1", "Layer 2"...).
    function addToList(box, layers) {
        pruneList(box);
        var fx = box.property("ADBE Effect Parade"), have = listOf(box), n = 1;
        for (var i = 0; i < layers.length; i++) {
            if (containsLayer(have, layers[i])) continue;
            while (findControl(box, LIST_NAME + n)) n++;
            fx.addProperty(LIST_MATCH).name = LIST_NAME + n;
            fx.property(LIST_NAME + n).property(1).setValue(layers[i].index);
            have.push(layers[i]);
        }
    }

    // Take a layer off the box's list.
    function removeFromList(box, layer) {
        for (var guard = 0; guard < 100; guard++) {
            var controls = listControls(box), hit = null;
            for (var i = 0; i < controls.length && !hit; i++) {
                if (controls[i].property(1).value == layer.index) hit = controls[i];
            }
            if (!hit) break;
            hit.remove();
        }
        pruneList(box);
    }

    // The boxes (this version's) whose list has `layer`.
    function boxesOf(comp, layer) {
        var out = [];
        for (var i = 1; i <= comp.numLayers; i++) {
            var b = comp.layer(i);
            if (b.index != layer.index && isCurrentBox(b) && containsLayer(listOf(b), layer)) out.push(b);
        }
        return out;
    }

    // Whether `box` is on `layer`'s list, or on the list of a box on it (a
    // box can't hold a box that holds it).
    function holds(layer, box, depth) {
        if (!isCurrentBox(layer) || (depth || 0) > 20) return false;
        var list = listOf(layer);
        for (var i = 0; i < list.length; i++) {
            if (sameLayer(list[i], box) || holds(list[i], box, (depth || 0) + 1)) return true;
        }
        return false;
    }

    // Layers parented straight to the box.
    function directMembers(comp, box) {
        var out = [];
        for (var i = 1; i <= comp.numLayers; i++) {
            var layer = comp.layer(i);
            if (sameLayer(layer.parent, box) && isUsable(layer) && !isOldStrokeLayer(layer)) out.push(layer);
        }
        return out;
    }

    // ------------------------------------------------------------------
    // In Box switches
    // ------------------------------------------------------------------
    // The layer's In Box switch (its checkbox), or null.
    function switchOf(layer) {
        var e = findControl(layer, IN_BOX);
        return e && e.matchName == CONTROL_MATCH.checkbox ? e.property(1) : null;
    }

    // Give a layer its switch, on. AutoBox 3.0's In Box menu (1 Auto, 2 In,
    // 3 Out, 4 Skip) becomes one with the same keys: In and Auto on, Out and
    // Skip off.
    function ensureSwitch(layer) {
        if (switchOf(layer) || layer.locked) return;
        var fx = layer.property("ADBE Effect Parade"), old = findControl(layer, IN_BOX), keys = [], v0 = 1, i;
        var on = function (mode) { return Math.round(mode) <= 2 ? 1 : 0; };
        if (old) {
            var menu = old.property(1);
            for (i = 1; i <= menu.numKeys; i++) keys.push([menu.keyTime(i), on(menu.keyValue(i))]);
            v0 = on(menu.numKeys ? menu.keyValue(1) : menu.value);
            old.remove();
        }
        fx.addProperty(CONTROL_MATCH.checkbox).name = IN_BOX;
        var sw = switchOf(layer);
        if (keys.length) {
            for (i = 0; i < keys.length; i++) sw.setValueAtTime(keys[i][0], keys[i][1]);
        } else if (!v0) {
            sw.setValue(0);
        } else {
            sw.setValue(1);
        }
    }

    // A layer's switch goes once it's in no box.
    function dropSwitch(comp, layer) {
        if (boxesOf(comp, layer).length || layer.locked) return;
        var e = findControl(layer, IN_BOX);
        if (e) e.remove();
    }

    // Key the layer's switch at time t. The first key also holds what it was
    // until then (from the layer's in point).
    function setSwitchAt(layer, on, t) {
        ensureSwitch(layer);
        var sw = switchOf(layer), v = on ? 1 : 0;
        if (!sw.numKeys) {
            if (Math.round(sw.value) == v) return;
            var lin = Math.min(layer.inPoint, layer.outPoint);
            if (t <= lin + layer.containingComp.frameDuration / 2) {
                sw.setValue(v);
                return;
            }
            sw.setValueAtTime(lin, sw.value);
        }
        sw.setValueAtTime(t, v);
    }

    // Whether the layer counts at time t (its switch; no switch: on).
    function switchedOn(layer, t) {
        var sw = switchOf(layer);
        return !sw || sw.valueAtTime(t, false) > 0;
    }

    // Where the box's layers are in place, for Auto Keys: where they were
    // when they were put in the box, and for any without one (hidden then, or
    // listed by hand), where they are at the playhead.
    function homesNow(comp, box) {
        var kept = homeOf(rigParts(box).size.expression) || [], list = listOf(box), add = [], i, j;
        for (i = 0; i < list.length; i++) {
            var seen = false;
            for (j = 0; j < kept.length && !seen; j++) seen = kept[j].length > 5 && kept[j][5] === list[i].name;
            if (!seen) add.push(list[i]);
        }
        return kept.concat(homesOf(comp, box, add));
    }

    // What Auto Keys reads from the animation of the box's layers:
    // { layer index: [[time, 1 on / 0 off], ...] }. One evaluation of the
    // analysis, in a temporary text layer's Source Text.
    function suggestSwitches(comp, box) {
        var home = homesNow(comp, box), out = {}, i, j, text = "", error = "";
        var sel = comp.selectedLayers, temp = comp.layers.addText(""), at = 0;
        try {
            // At the bottom of the stack, so no layer's index shifts meanwhile
            // (if it can't move, the indices are put right below).
            if (temp.index < comp.numLayers) {
                try { temp.moveAfter(comp.layer(comp.numLayers)); } catch (err3) {}
            }
            at = temp.index;
            var st = temp.property("ADBE Text Properties").property("ADBE Text Document");
            setExpression(st, buildAutoKeysProbe(box.index, home));
            try { text = String(st.valueAtTime(comp.time, false).text); } catch (err) { text = ""; }
            error = st.expressionError;
        } finally {
            temp.remove();
            for (i = 0; i < sel.length; i++) {
                try { sel[i].selected = true; } catch (err2) {}
            }
        }
        if (error) throw new Error("Auto Keys could not read the animation: " + error);
        var layers = text ? text.split("|") : [];
        for (i = 0; i < layers.length; i++) {
            var parts = layers[i].split(":"), sw = [], pairs = parts[1] ? parts[1].split(";") : [];
            for (j = 0; j < pairs.length; j++) {
                var p = pairs[j].split(",");
                if (p.length == 2) sw.push([parseFloat(p[0]), parseInt(p[1], 10)]);
            }
            var n = parseInt(parts[0], 10);
            out[n > at ? n - 1 : n] = sw;
        }
        return out;
    }

    // Auto Keys: key the switches of `layers` (on the box's list) from their
    // animation, replacing their keys (only those without keys, if
    // `unkeyedOnly`). Returns the names of the layers that got keys.
    function autoKeys(comp, box, layers, unkeyedOnly) {
        var todo = [], keyed = [], i, j;
        for (i = 0; i < layers.length; i++) {
            var layer = layers[i], sw = switchOf(layer);
            if (layer.locked || isBox(layer) || (unkeyedOnly && sw && sw.numKeys)) continue;
            todo.push(layer);
        }
        if (!todo.length) return keyed;
        var suggested = suggestSwitches(comp, box);
        for (i = 0; i < todo.length; i++) {
            var L = todo[i], lin = Math.min(L.inPoint, L.outPoint), half = comp.frameDuration / 2;
            var plan = suggested[L.index] || [[lin, 1]];
            ensureSwitch(L);
            var p = switchOf(L);
            while (p.numKeys) p.removeKey(1);
            // In for its whole life, or never: no keys.
            if (!plan.length || (plan.length == 1 && plan[0][1] == 1 && plan[0][0] <= lin + half)) {
                p.setValue(plan.length ? 1 : 0);
                if (!plan.length) keyed.push(L.name);
                continue;
            }
            if (plan[0][0] > lin + half) p.setValueAtTime(lin, 0);
            for (j = 0; j < plan.length; j++) p.setValueAtTime(Math.max(lin, plan[j][0]), plan[j][1]);
            keyed.push(L.name);
        }
        return keyed;
    }

    function containsLayer(list, layer) {
        for (var i = 0; i < list.length; i++) {
            if (list[i].index == layer.index) return true;
        }
        return false;
    }

    // True if `layer` is `other` or one of its parents.
    function isAncestor(layer, other) {
        for (var p = other; p; p = p.parent) {
            if (p.index == layer.index) return true;
        }
        return false;
    }

    function nameTaken(comp, name, self) {
        for (var i = 1; i <= comp.numLayers; i++) {
            var other = comp.layer(i);
            if (other.index != self.index && other.name == name) return true;
        }
        return false;
    }

    function uniqueBoxName(comp, box) {
        var n = 1;
        while (nameTaken(comp, "AutoBox " + n, box)) n++;
        return "AutoBox " + n;
    }

    function setExpression(prop, expr) {
        prop.expression = expr;
        try { prop.expressionEnabled = true; } catch (err) {}
    }

    // (Re)apply the box's expressions. Members never get any. home: the
    // layout it's made around (leave it out to keep the box's own).
    function rigBox(box, home) {
        var parts = rigParts(box);
        if (home === undefined) home = homeOf(parts.size.expression);
        setExpression(parts.size, buildExpression("size", home));
        setExpression(parts.position, buildExpression("position", home));
    }



    // Evaluate the box's expressions and report any errors.
    function checkRig(comp, box) {
        var props = [], errors = [], i, parts = rigParts(box);
        props.push(parts.size, parts.position);
        var items = vectors(box, RIG_GROUP);
        for (i = 1; i <= items.numProperties; i++) {
            var item = items.property(i);
            if (item.matchName == "ADBE Vector Graphic - G-Fill" || item.matchName == "ADBE Vector Graphic - G-Stroke") {
                props.push(item.property("ADBE Vector Grad Start Pt"), item.property("ADBE Vector Grad End Pt"));
            }
        }
        for (i = 0; i < props.length; i++) {
            try { props[i].valueAtTime(comp.time, false); } catch (err) {}
            if (props[i].expressionError) errors.push(props[i].name + ": " + props[i].expressionError);
        }
        if (errors.length) {
            alert(box.name + ": AutoBox could not evaluate some expressions:\n\n" + errors.join("\n"), SCRIPT_NAME);
        }
    }

    function layerTimeRange(comp, layer) {
        var fd = comp.frameDuration;
        var t0 = Math.max(0, layer.inPoint);
        var t1 = Math.min(comp.duration, layer.outPoint) - fd;
        return [t0, Math.max(t0, t1)];
    }

    function sameValue(a, b) {
        if (a instanceof Array) {
            for (var i = 0; i < a.length; i++) {
                if (Math.abs(a[i] - b[i]) > 1e-6) return false;
            }
            return true;
        }
        return Math.abs(a - b) <= 1e-6;
    }

    // Replace an expression with its result: nothing when it was passing the
    // value through, a static value when it never changes, otherwise one
    // linear keyframe on every frame where the value changes.
    function bakeProperty(comp, prop, range) {
        if (!prop.expression) return;
        var fd = comp.frameDuration;
        var count = Math.max(1, Math.round((range[1] - range[0]) / fd) + 1);
        var times = [], values = [], changed = false, varies = false, i;
        try {
            for (i = 0; i < count; i++) {
                var t = range[0] + i * fd, v = prop.valueAtTime(t, false);
                if (!changed && !sameValue(v, prop.valueAtTime(t, true))) changed = true;
                if (i > 0 && !sameValue(v, values[i - 1])) varies = true;
                times.push(t);
                values.push(v);
            }
        } catch (err) {
            changed = false; // a broken expression has nothing worth keeping
        }
        prop.expression = "";
        if (!changed) return;
        while (prop.numKeys > 0) prop.removeKey(prop.numKeys);
        if (!varies) {
            prop.setValue(values[0]);
            return;
        }
        var keyTimes = [], keyValues = [];
        for (i = 0; i < count; i++) {
            if (i > 0 && i < count - 1 && sameValue(values[i], values[i - 1]) && sameValue(values[i], values[i + 1])) continue;
            keyTimes.push(times[i]);
            keyValues.push(values[i]);
        }
        prop.setValuesAtTimes(keyTimes, keyValues);
        for (i = 1; i <= prop.numKeys; i++) {
            prop.setInterpolationTypeAtKey(i, KeyframeInterpolationType.LINEAR, KeyframeInterpolationType.LINEAR);
            if (prop.isSpatial) {
                var zero = [];
                for (var d = 0; d < keyValues[0].length; d++) zero.push(0);
                try {
                    prop.setSpatialAutoBezierAtKey(i, false);
                    prop.setSpatialContinuousAtKey(i, false);
                    prop.setSpatialTangentsAtKey(i, zero, zero);
                } catch (err) {}
            }
        }
    }

    // Bake and clear the layout expression(s) AutoBox put on a layer.
    function releaseMember(comp, member) {
        var props = positionProps(member), range = layerTimeRange(comp, member);
        for (var i = 0; i < props.length; i++) {
            if (isRigExpression(props[i])) bakeProperty(comp, props[i], range);
        }
    }

    // ------------------------------------------------------------------
    // Effect Controls
    // ------------------------------------------------------------------
    // ------------------------------------------------------------------
    // Building the box layer
    // ------------------------------------------------------------------
    function addDropdown(fx, items) {
        var effect = fx.addProperty(CONTROL_MATCH.dropdown);
        var menu = effect.property(1);
        if (typeof menu.setPropertyParameters !== "function") {
            effect.remove();
            throw new Error("Dropdown menus need After Effects 17.0.1 or newer");
        }
        // setPropertyParameters invalidates `effect`; reach it again through the menu.
        return menu.setPropertyParameters(items).propertyGroup(1);
    }

    function addControl(fx, control) {
        if (control.type == "dropdown") {
            try {
                return addDropdown(fx, control.items);
            } catch (err) {
                // After Effects before 17.0.1: fall back to a slider (1, 2, 3...).
                return fx.addProperty(CONTROL_MATCH.slider);
            }
        }
        return fx.addProperty(CONTROL_MATCH[control.type]);
    }

    function controlValue(control, v) {
        if (control.type == "color") return [v[0], v[1], v[2], 1];
        if (control.type == "dropdown") return Math.max(1, Math.min(control.items.length, Math.round(v)));
        if (control.type == "checkbox") return v ? 1 : 0;
        return v;
    }

    function writeControl(prop, control, v, t) {
        var value = controlValue(control, v);
        if (prop.numKeys > 0) prop.setValueAtTime(t, value);
        else prop.setValue(value);
    }

    function initialValue(control, values) {
        return control.key ? values[control.key] : control.initial;
    }

    function addControls(box, values, t) {
        var fx = box.property("ADBE Effect Parade");
        for (var i = 0; i < CONTROLS.length; i++) {
            var effect = addControl(fx, CONTROLS[i]);
            effect.name = CONTROLS[i].name;
            writeControl(effect.property(1), CONTROLS[i], initialValue(CONTROLS[i], values), t);
        }
    }

    function findControl(box, name) {
        try {
            return box.property("ADBE Effect Parade").property(name) || null;
        } catch (err) {
            return null;
        }
    }

    // Add any controls a box is missing (boxes made by older versions).
    function ensureControls(box, values, t) {
        var fx = box.property("ADBE Effect Parade");
        for (var i = 0; i < CONTROLS.length; i++) {
            if (findControl(box, CONTROLS[i].name)) continue;
            var effect = addControl(fx, CONTROLS[i]);
            effect.name = CONTROLS[i].name;
            writeControl(effect.property(1), CONTROLS[i], initialValue(CONTROLS[i], values), t);
        }
    }

    // skipAnimated: leave keyframed controls alone rather than adding a key.
    function setControls(box, values, t, skipAnimated) {
        for (var i = 0; i < CONTROLS.length; i++) {
            var c = CONTROLS[i];
            if (!c.key) continue;
            var effect = findControl(box, c.name);
            if (!effect || (skipAnimated && effect.property(1).numKeys > 0)) continue;
            writeControl(effect.property(1), c, values[c.key], t);
        }
    }

    // ------------------------------------------------------------------
    // The box's look: plain native shape items
    //
    // Contents > AutoBox holds the rect and, in this order, Stroke, Gradient
    // Stroke, Fill and Gradient Fill: strokes above fills. All four always
    // exist; the ones not in use are switched off (their eyeball). Colors,
    // widths, opacity and Roundness are native and yours to edit or animate.
    // Only the rect's Size / Position and the gradients' Start / End Point
    // carry expressions. Scripts can't set gradient colors, so a new gradient
    // is After Effects' default white to black: use Edit Gradient.
    // ------------------------------------------------------------------
    var PAINT = [
        { name: "Stroke", match: "ADBE Vector Graphic - Stroke" },
        { name: "Gradient Stroke", match: "ADBE Vector Graphic - G-Stroke" },
        { name: "Fill", match: "ADBE Vector Graphic - Fill" },
        { name: "Gradient Fill", match: "ADBE Vector Graphic - G-Fill" }
    ];

    // A shape group's contents, looked up from the layer every time. Adding or
    // removing a shape item invalidates references to its siblings, so no
    // reference to an item is kept across a change.
    function vectors(layer, groupName) {
        return layer.property("ADBE Root Vectors Group").property(groupName).property("ADBE Vectors Group");
    }

    // Find a shape item by name, adding it if it's missing. Items are only
    // ever appended, never moved: reordering shape items with moveTo makes
    // After Effects fail an internal check on the next edit ("internal
    // verification failure, sorry!").
    function ensureItem(layer, groupName, name, matchName) {
        if (vectors(layer, groupName).property(name)) return;
        vectors(layer, groupName).addProperty(matchName).name = name;
    }

    // Remove the items `test` picks. The scan runs top down and starts over
    // after each removal, so no reference outlives a change above it.
    function removeItems(layer, groupName, test) {
        for (var found = true; found;) {
            found = false;
            var contents = vectors(layer, groupName);
            for (var i = 1; i <= contents.numProperties; i++) {
                if (!test(contents.property(i))) continue;
                contents.property(i).remove();
                found = true;
                break;
            }
        }
    }

    function buildShape(box) {
        var group = box.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
        group.name = RIG_GROUP;
        vectors(box, RIG_GROUP).addProperty("ADBE Vector Shape - Rect").name = RECT_NAME;
        for (var i = 0; i < PAINT.length; i++) ensureItem(box, RIG_GROUP, PAINT[i].name, PAINT[i].match);
    }

    // Set a native value unless it's keyframed (then it's the user's).
    function setNative(prop, value) {
        if (!prop || prop.numKeys > 0) return;
        prop.setValue(value);
    }

    function setEnabled(item, on) {
        try { item.enabled = on; } catch (err) {}
    }

    // Write the panel's look onto the box: values, which items are on,
    // gradient types and directions. Gradient colors are never touched.
    function paintBox(box, s) {
        var i, item = function (name) { return vectors(box, RIG_GROUP).property(name); };
        for (i = 0; i < PAINT.length; i++) ensureItem(box, RIG_GROUP, PAINT[i].name, PAINT[i].match);
        setNative(item(RECT_NAME).property("ADBE Vector Rect Roundness"), Math.max(0, s.radius));

        var fillType = Math.round(s.fillType), strokeType = Math.round(s.strokeType);
        var fill = item("Fill");
        setNative(fill.property("ADBE Vector Fill Color"), [s.fillColor[0], s.fillColor[1], s.fillColor[2], 1]);
        setNative(fill.property("ADBE Vector Fill Opacity"), s.fillOpacity);
        setEnabled(fill, fillType == 1);
        var size = rigParts(box).size.value;
        paintGradient(box, "Gradient Fill", fillType, s.fillAngle, s.fillOpacity, null, size);
        setEnabled(item("Gradient Fill"), fillType != 1);

        var stroke = item("Stroke");
        setNative(stroke.property("ADBE Vector Stroke Color"), [s.strokeColor[0], s.strokeColor[1], s.strokeColor[2], 1]);
        setNative(stroke.property("ADBE Vector Stroke Width"), Math.max(0, s.strokeWidth));
        setNative(stroke.property("ADBE Vector Stroke Opacity"), s.strokeOpacity);
        setEnabled(stroke, strokeType == 1 && drawn(stroke));
        paintGradient(box, "Gradient Stroke", strokeType, s.strokeAngle, s.strokeOpacity, Math.max(0, s.strokeWidth), size);
        setEnabled(item("Gradient Stroke"), strokeType != 1 && drawn(item("Gradient Stroke")));
    }

    // Whether a stroke draws anything: its width, or one of its width keys,
    // is above 0.
    function drawn(stroke) {
        var w = stroke.property("ADBE Vector Stroke Width");
        if (!w.numKeys) return w.value > 0;
        for (var i = 1; i <= w.numKeys; i++) {
            if (w.keyValue(i) > 0) return true;
        }
        return false;
    }

    // A gradient not in use still gets a type and points that span the box,
    // so switching it on by its eyeball just works.
    function paintGradient(box, name, type, angle, opacity, width, size) {
        var g = vectors(box, RIG_GROUP).property(name);
        setNative(g.property("ADBE Vector Grad Type"), type == 3 ? 2 : 1);
        var pts = gradientPoints(type == 3 ? 3 : 2, angle, size[0], size[1]);
        setNative(g.property("ADBE Vector Grad Start Pt"), pts[0]);
        setNative(g.property("ADBE Vector Grad End Pt"), pts[1]);
        var opacityProp = g.property(name == "Gradient Fill" ? "ADBE Vector Fill Opacity" : "ADBE Vector Stroke Opacity");
        setNative(opacityProp, opacity);
        if (width !== null) setNative(g.property("ADBE Vector Stroke Width"), width);
        fitGradient(box, name);
    }

    // The gradient-fit expression, unless the user put their own there.
    function fitGradient(box, name) {
        var props = ["ADBE Vector Grad Start Pt", "ADBE Vector Grad End Pt"];
        for (var i = 0; i < props.length; i++) {
            var p = vectors(box, RIG_GROUP).property(name).property(props[i]);
            if (!p.expression || p.expression.indexOf(PAINT_TAG) === 0) setExpression(p, gradientPointExpression());
        }
    }

    // Make the box cover its layers' time (a time-reversed layer has its in
    // point after its out point). extend: only ever make it longer, and never
    // move its start time (that would slide its keyframes).
    function fitTiming(box, members, extend) {
        var tin = Infinity, tout = -Infinity;
        for (var i = 0; i < members.length; i++) {
            tin = Math.min(tin, members[i].inPoint, members[i].outPoint);
            tout = Math.max(tout, members[i].inPoint, members[i].outPoint);
        }
        if (extend) {
            tin = Math.min(tin, box.inPoint);
            tout = Math.max(tout, box.outPoint);
        }
        try {
            if (!extend && tin < box.startTime) box.startTime = tin;
            box.outPoint = tout;
            box.inPoint = tin;
        } catch (err) {}
    }

    function lowestLayer(layers) {
        var lowest = layers[0];
        for (var i = 1; i < layers.length; i++) {
            if (layers[i].index > lowest.index) lowest = layers[i];
        }
        return lowest;
    }

    // Filter a selection down to layers that can join `box` (null = new box).
    function pickMembers(layers, box) {
        var out = [], skipped = [];
        for (var i = 0; i < layers.length; i++) {
            var layer = layers[i];
            if (box && layer.index == box.index) continue;
            if (isOldStrokeLayer(layer)) {
                // Selected along with its own box, it simply rides along.
                var withBox = layer.parent && (containsLayer(layers, layer.parent) || sameLayer(layer.parent, box));
                if (!withBox) skipped.push(layer.name + " — it draws an AutoBox 2 box's stroke; select its box instead");
                continue;
            }
            if (!isUsable(layer)) {
                skipped.push(layer.name + " — cameras, lights, nulls, adjustment and audio layers can't be boxed");
                continue;
            }
            if (layer.locked) {
                skipped.push(layer.name + " — layer is locked");
                continue;
            }
            if (box && isCurrentBox(box) && containsLayer(listOf(box), layer)) continue;
            if (box && holds(layer, box)) {
                skipped.push(layer.name + " — it holds " + box.name);
                continue;
            }
            out.push(layer);
        }
        if (skipped.length) alert("Skipped:\n" + skipped.join("\n"), SCRIPT_NAME);
        return out;
    }

    // The layers whose parent isn't also in `layers` (the rest ride along).
    function topLevel(layers) {
        var out = [];
        for (var i = 0; i < layers.length; i++) {
            if (!(layers[i].parent && containsLayer(layers, layers[i].parent))) out.push(layers[i]);
        }
        return out;
    }

    // The one parent all `layers` share, or null.
    function sharedParent(layers) {
        var p = layers.length ? layers[0].parent : null;
        for (var i = 1; i < layers.length && p; i++) {
            if (!sameLayer(layers[i].parent, p)) return null;
        }
        return p || null;
    }

    // Replace a position that an AutoBox 1.x/2.x layout expression drives with
    // what it shows over the layer's time: nothing when it passed the value
    // through, a static value when it never changes, otherwise keyframes.
    // Re-parenting compensates the stored value, not the expression's result,
    // so without this a layer would jump.
    function freeze(comp, layer) {
        var props = positionProps(layer);
        for (var i = 0; i < props.length; i++) {
            if (isRigExpression(props[i])) bakeProperty(comp, props[i], layerTimeRange(comp, layer));
        }
    }

    // Comp-space bounds of `layers` at the current time, via a temporary
    // expression (scripting has no toComp).
    // space: measure in this layer's space instead of the comp's.
    function measure(comp, box, layers, space) {
        var ids = [];
        for (var i = 0; i < layers.length; i++) ids.push(layers[i].index);
        var code = [
            'var ids = [' + ids.join(", ") + '];',
            'var l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;',
            'for (var i = 0; i < ids.length; i++) {',
            '  var L = thisComp.layer(ids[i]), ext = true;',
            '  try { ext = L.text.sourceText === undefined; } catch (err) { ext = true; }',
            // sourceRectAtTime reads its time as the layer's own time.
            '  var lt = time;',
            '  try { lt = L.sourceTime(time); } catch (err) { lt = time - L.startTime; }',
            '  var sr = L.sourceRectAtTime(lt, ext);',
            '  var xs = [sr.left, sr.left + sr.width], ys = [sr.top, sr.top + sr.height];',
            '  for (var k = 0; k < 4; k++) {',
            '    var p = ' + (space ? 'thisComp.layer(' + space.index + ').fromComp(' : '(') + 'L.toComp([xs[k % 2], ys[Math.floor(k / 2)]]));',
            '    l = Math.min(l, p[0]); t = Math.min(t, p[1]); r = Math.max(r, p[0]); b = Math.max(b, p[1]);',
            '  }',
            '}',
            '(l > r) ? [0, 0] : %OUT%;'
        ].join("\n");
        var fx = box.property("ADBE Effect Parade");
        var probe = fx.addProperty("ADBE Point Control");
        var index = probe.propertyIndex, point = probe.property(1);
        setExpression(point, code.replace("%OUT%", "[l, t]"));
        var topLeft = point.valueAtTime(comp.time, false);
        setExpression(point, code.replace("%OUT%", "[r, b]"));
        var bottomRight = point.valueAtTime(comp.time, false);
        fx.property(index).remove();
        return { l: topLeft[0], t: topLeft[1], r: bottomRight[0], b: bottomRight[1] };
    }

    // Where the box layer should sit so the chosen Box Anchor lands on the
    // padded bounds of `b` (keeps the selection from jumping when parented).
    function anchorPoint(b, s) {
        var anchor = Math.max(0, Math.min(8, Math.round(s.anchor) - 1)), ax = anchor % 3, ay = Math.floor(anchor / 3);
        var l = b.l - (s.padding + s.extraLeft), r = b.r + (s.padding + s.extraRight);
        var t = b.t - (s.padding + s.extraTop), bot = b.b + (s.padding + s.extraBottom);
        var grow = function (lo, hi, min, a) {
            var d = min - (hi - lo);
            if (d <= 0) return [lo, hi];
            return a == 0 ? [lo, hi + d] : (a == 1 ? [lo - d / 2, hi + d / 2] : [lo - d, hi]);
        };
        var gx = grow(l, r, s.minWidth, ax), gy = grow(t, bot, s.minHeight, ay);
        return [gx[0] + (gx[1] - gx[0]) * ax / 2, gy[0] + (gy[1] - gy[0]) * ay / 2];
    }

    function deselectAll(comp) {
        for (var i = 1; i <= comp.numLayers; i++) comp.layer(i).selected = false;
    }

    // ------------------------------------------------------------------
    // Converting boxes made by AutoBox 1.x / 2.x
    //
    // Old boxes keep working as they are (their expressions are
    // self-contained). Apply to Box / Add to Box offer to convert them.
    // ------------------------------------------------------------------
    var LEGACY_MEMBER_RE = /AB_M\.push\(thisComp\.layer\("((?:[^"\\]|\\.)*)"\)\)/g;

    var PAINT_MATCHES = {
        "ADBE Vector Graphic - Fill": true,
        "ADBE Vector Graphic - G-Fill": true,
        "ADBE Vector Graphic - Stroke": true,
        "ADBE Vector Graphic - G-Stroke": true
    };
    // Paint items AutoBox 2.x put in the box (anything else is the user's).
    var OLD_PAINT = { "Stroke": true, "Fill": true, "Linear Gradient Fill": true, "Radial Gradient Fill": true };
    // What Release removes from an old box (2.x kept its paint controls).
    var OLD_LAYOUT_CONTROLS = ["Layout", "Gap", "Align", "Justify", "Box Anchor", "Padding", "Extra Top", "Extra Right",
        "Extra Bottom", "Extra Left", "Corner Radius", "Min Width", "Min Height", "Ignore Hidden"];

    // Layers a 1.x box tracked by name (1.x left a layer's own parent alone,
    // so some of them aren't parented to the box).
    function legacyMembers(comp, box) {
        var expr = rigParts(box).size.expression, out = [], m;
        LEGACY_MEMBER_RE.lastIndex = 0;
        while ((m = LEGACY_MEMBER_RE.exec(expr)) !== null) {
            var name = m[1].replace(/\\(.)/g, "$1");
            for (var i = 1; i <= comp.numLayers; i++) {
                var layer = comp.layer(i);
                if (layer.name == name && layer.index != box.index) {
                    if (!layer.locked && !containsLayer(out, layer)) out.push(layer);
                    break;
                }
            }
        }
        return out;
    }

    // Parent links that adopting a 1.x box's members would cut.
    function legacyCuts(comp, box) {
        var out = [], members = legacyMembers(comp, box);
        for (var i = 0; i < members.length; i++) {
            if (members[i].parent && !isAncestor(box, members[i])) out.push(members[i].name + " (parented to " + members[i].parent.name + ")");
        }
        return out;
    }

    // Bring a 1.x box's name-tracked members into the box. Members outside
    // the box's parent chain are parented to it (adoptOutside) or pinned where
    // they are, outside the box.
    function adoptLegacyMembers(comp, box, adoptOutside) {
        var members = legacyMembers(comp, box), moved = [], left = [];
        for (var i = 0; i < members.length; i++) {
            var layer = members[i];
            freeze(comp, layer);
            if (isAncestor(box, layer)) continue;
            if (adoptOutside) {
                layer.parent = box;
                moved.push(layer.name);
            } else {
                left.push(layer.name);
            }
        }
        return { moved: moved, left: left };
    }

    // A paint item AutoBox 1.x made: its color reads the box's own controls
    // through the old expression.
    function isLegacyPaint(item) {
        var color = item.property("ADBE Vector Fill Color") || item.property("ADBE Vector Stroke Color");
        if (!color) return false;
        var e = color.expression;
        return e.indexOf(PAINT_TAG) !== 0 && (e.indexOf('effect("Fill Color")') >= 0 || e.indexOf('effect("Stroke Color")') >= 0);
    }

    function isOldPaint(item) {
        return !!PAINT_MATCHES[item.matchName] && (!!OLD_PAINT[item.name] || isLegacyPaint(item));
    }

    // An old control's value at time t (colors as RGB), or `fallback`.
    function oldControl(box, name, t, fallback) {
        var effect = findControl(box, name);
        if (!effect) return fallback;
        var v = effect.property(1).valueAtTime(t, false);
        return (v instanceof Array) ? [v[0], v[1], v[2]] : v;
    }

    // Carry an old control's keyframes over to the native property, hold
    // keys and easing included.
    function carryKeys(box, name, prop) {
        var effect = findControl(box, name);
        if (!effect || !prop) return;
        var src = effect.property(1);
        for (var i = 1; i <= src.numKeys; i++) prop.setValueAtTime(src.keyTime(i), src.keyValue(i));
        for (i = 1; i <= src.numKeys && i <= prop.numKeys; i++) {
            try {
                var out = src.keyOutInterpolationType(i), inType = out;
                try { inType = src.keyInInterpolationType(i); } catch (err) {}
                prop.setInterpolationTypeAtKey(i, inType, out);
            } catch (err2) {}
            try { prop.setTemporalEaseAtKey(i, src.keyInTemporalEase(i), src.keyOutTemporalEase(i)); } catch (err3) {}
        }
    }

    // An old control's largest value over time (its keys, or its value).
    function oldMax(box, name, t, fallback) {
        var effect = findControl(box, name);
        if (!effect || !effect.property(1).numKeys) return oldControl(box, name, t, fallback);
        var src = effect.property(1), v = -Infinity;
        for (var i = 1; i <= src.numKeys; i++) v = Math.max(v, src.keyValue(i));
        return v;
    }

    function isKeyed(box, name) {
        var effect = findControl(box, name);
        return !!effect && effect.property(1).numKeys > 0;
    }

    // Unlock `layers` while fn runs, then lock them again.
    function unlocked(layers, fn) {
        var locked = [], i;
        for (i = 0; i < layers.length; i++) {
            if (layers[i].locked) {
                layers[i].locked = false;
                locked.push(layers[i]);
            }
        }
        try {
            return fn();
        } finally {
            for (i = 0; i < locked.length; i++) {
                try { locked[i].locked = true; } catch (err) {}
            }
        }
    }

    // Give an old box the 3.0 rig and native paint, keeping its layout
    // settings, colors and widths.
    function convertBox(comp, box, adoptOutside) {
        var t = comp.time, s = copySettings(DEFAULTS), notes = [], i;
        var result = { name: box.name, moved: [], left: [], notes: notes };
        s.radius = oldControl(box, "Corner Radius", t, 0);
        s.fillType = Math.round(oldControl(box, "Fill Type", t, 1));
        s.fillColor = oldControl(box, "Fill Color", t, s.fillColor);
        s.fillAngle = oldControl(box, "Fill Angle", t, 90);
        s.fillOpacity = oldControl(box, "Fill Opacity", t, 100);
        // Whether it has a stroke: at any time, not just now.
        s.strokeWidth = oldMax(box, "Stroke Width", t, 0);
        s.strokeType = Math.round(oldControl(box, "Stroke Type", t, 1));
        s.strokeColor = oldControl(box, "Stroke Color", t, s.strokeColor);
        s.strokeAngle = oldControl(box, "Stroke Angle", t, 90);
        s.strokeOpacity = oldControl(box, "Stroke Opacity", t, 100);
        if (findControl(box, "Layout") && Math.round(oldControl(box, "Layout", t, 1)) != 1) {
            notes.push("its stack is now plain layers, left where they were");
        }
        if (s.fillType != 1 || (s.strokeType != 1 && s.strokeWidth > 0)) {
            notes.push("gradient colors are back to white and black: set them with Edit Gradient in its Contents");
        }
        if ((s.fillType != 1 && isKeyed(box, "Fill Angle")) || (s.strokeType != 1 && isKeyed(box, "Stroke Angle"))) {
            notes.push("its gradient angle animation isn't carried over: animate the gradient's Start and End Point instead");
        }

        // Locked layers can't change: unlock the box and its layers meanwhile.
        return unlocked([box].concat(directMembers(comp, box)), function () {
            convertUnlocked(comp, box, adoptOutside, s, result);
            return result;
        });
    }

    // An AutoBox 3.0 box: its layers (by parenting) go on its list, and
    // their In Box menus become switches. Where 3.0 read the animation
    // (Auto), Auto Keys keys the switch, so the box moves as it did.
    function convertV30(comp, box) {
        var result = { name: box.name, moved: [], left: [], notes: [] }, all = parentMembers(comp, box);
        var members = [], auto = [], smart = findControl(box, "Smart Animate"), i;
        var follow = smart && smart.property(1).valueAtTime(box.inPoint, false) <= 0 ? 1 : 0;
        for (i = 0; i < all.length; i++) {
            var L = all[i], menu = findControl(L, IN_BOX), mode = menu && menu.matchName == CONTROL_MATCH.dropdown ? menu.property(1) : null;
            if (!isUsable(L)) continue;
            // Skip: 3.0 left it out (its layers counted; they're on the list).
            if (mode && !mode.numKeys && Math.round(mode.value) == 4) continue;
            members.push(L);
            if (!mode || (!mode.numKeys && Math.round(mode.value) == 1)) auto.push(L);
        }
        return unlocked([box].concat(members), function () {
            for (i = 0; i < V30_CONTROLS.length; i++) {
                var old = findControl(box, V30_CONTROLS[i]);
                if (old) old.remove();
            }
            ensureControls(box, DEFAULTS, comp.time);
            findControl(box, "Follow Every Frame").property(1).setValue(follow);
            addToList(box, members);
            orderControls(box);
            for (i = 0; i < members.length; i++) ensureSwitch(members[i]);
            rigBox(box);
            if (!follow) {
                var keyed = autoKeys(comp, box, auto, false);
                if (keyed.length) result.notes.push("In Box keyed from the animation of " + keyed.join(", "));
            }
            result.notes.push("its layers are now listed in its Effect Controls; parenting no longer decides what's in it");
            return result;
        });
    }

    function convertUnlocked(comp, box, adoptOutside, s, result) {
        var t = comp.time, i;
        // Members: 1.x tracked them by name, 2.x laid them out with expressions.
        if (isLegacyBox(box)) {
            var adopted = adoptLegacyMembers(comp, box, adoptOutside !== false);
            result.moved = adopted.moved;
            result.left = adopted.left;
        }
        var members = directMembers(comp, box);
        for (i = 0; i < members.length; i++) freeze(comp, members[i]);

        // Old paint: the stroke layer, the Tint, the expression-driven items.
        var strokeLayer = oldStrokeLayerOf(comp, box);
        if (strokeLayer) {
            strokeLayer.locked = false;
            strokeLayer.remove();
        }
        var tint = findControl(box, "Fill Tint");
        if (tint) tint.remove();
        removeItems(box, RIG_GROUP, isOldPaint);
        rigParts(box).roundness.expression = "";
        // Keys first: painting leaves keyframed properties alone, and switches
        // a stroke on if any of its width keys draws.
        for (i = 0; i < PAINT.length; i++) ensureItem(box, RIG_GROUP, PAINT[i].name, PAINT[i].match);
        var item = function (name, match) { return vectors(box, RIG_GROUP).property(name).property(match); };
        carryKeys(box, "Corner Radius", rigParts(box).roundness);
        carryKeys(box, "Fill Color", item("Fill", "ADBE Vector Fill Color"));
        carryKeys(box, "Fill Opacity", item(s.fillType == 1 ? "Fill" : "Gradient Fill", "ADBE Vector Fill Opacity"));
        carryKeys(box, "Stroke Color", item("Stroke", "ADBE Vector Stroke Color"));
        carryKeys(box, "Stroke Width", item(s.strokeType == 1 ? "Stroke" : "Gradient Stroke", "ADBE Vector Stroke Width"));
        carryKeys(box, "Stroke Opacity", item(s.strokeType == 1 ? "Stroke" : "Gradient Stroke", "ADBE Vector Stroke Opacity"));
        paintBox(box, s);

        var gone = OLD_CONTROLS.concat(V30_CONTROLS);
        for (i = 0; i < gone.length; i++) {
            var effect = findControl(box, gone[i]);
            if (effect) effect.remove();
        }
        ensureControls(box, DEFAULTS, t);
        var layers = [], all = parentMembers(comp, box);
        for (i = 0; i < all.length; i++) {
            if (isUsable(all[i])) layers.push(all[i]);
        }
        addToList(box, layers);
        orderControls(box);
        for (i = 0; i < layers.length; i++) ensureSwitch(layers[i]);
        rigBox(box, homesOf(comp, box, layers));
    }

    // A converted box's Effect Controls in the usual order: the controls,
    // then its list.
    function orderControls(box) {
        var fx = box.property("ADBE Effect Parade"), n = 0, i;
        for (i = 0; i < CONTROLS.length; i++) {
            var e = findControl(box, CONTROLS[i].name);
            if (!e) continue;
            n++;
            if (e.propertyIndex != n) e.moveTo(n);
        }
        var list = listControls(box);
        for (i = 0; i < list.length; i++) {
            n++;
            if (list[i].propertyIndex != n) list[i].moveTo(n);
            list = listControls(box);
        }
        return fx;
    }

    // Ask before converting boxes made by an older AutoBox. Returns, for each
    // of `boxes` (by position: converting removes layers, so indexes shift),
    // null (don't convert, or not old) or { adoptOutside }.
    function askConvert(comp, boxes) {
        var old = [], names = [], at = [], answers = [], legacy = false, i;
        for (i = 0; i < boxes.length; i++) {
            answers.push(null);
            if (isOutdated(boxes[i])) {
                old.push(boxes[i]);
                at.push(i);
                names.push(boxes[i].name);
                if (isOldBox(boxes[i])) legacy = true;
            }
        }
        if (!old.length) return answers;
        var ok = confirm(names.join(", ") + (old.length > 1 ? " were" : " was") + " made with an older AutoBox. " +
            "Convert to AutoBox " + VERSION + "?\n\nIts layers get listed in its Effect Controls (parenting no longer decides " +
            "what's in it) and an In Box switch you can keyframe" +
            (legacy ? ". They lose their AutoBox expressions and stay where they are (a stack becomes plain layers). " +
                "Its fill and stroke become native shape properties in its Contents; gradient colors go back to white and black." :
                ", keyed from their animation where AutoBox read it before."), false, SCRIPT_NAME);
        for (i = 0; i < old.length; i++) {
            if (!ok) continue;
            var cuts = isLegacyBox(old[i]) ? legacyCuts(comp, old[i]) : [];
            answers[at[i]] = {
                adoptOutside: !cuts.length || confirm(old[i].name + " was made with AutoBox 1.0, which left these layers " +
                    "parented to other layers:\n\n" + cuts.join("\n") + "\n\nParent them to the box so it keeps fitting them? " +
                    "(No leaves them where they are, outside the box.)", false, SCRIPT_NAME)
            };
        }
        return answers;
    }

    // Convert a box made by an older AutoBox (see askConvert).
    function convertAny(comp, box, answer) {
        return isOldBox(box) ? convertBox(comp, box, answer.adoptOutside) : convertV30(comp, box);
    }

    function reportConversions(converted, more) {
        if (!converted.length) return;
        var lines = [];
        for (var i = 0; i < converted.length; i++) {
            var c = converted[i], notes = c.notes.slice(0);
            if (c.moved.length) notes.push("now parented to it: " + c.moved.join(", "));
            if (c.left.length) notes.push("left outside it: " + c.left.join(", "));
            lines.push(c.name + (notes.length ? " (" + notes.join("; ") + ")" : ""));
        }
        alert("Converted to AutoBox " + VERSION + ":\n\n" + lines.join("\n") + (more ? "\n\n" + more : ""), SCRIPT_NAME);
    }

    // ------------------------------------------------------------------
    // Actions
    // ------------------------------------------------------------------
    function createBox(s) {
        var comp = activeComp();
        if (!comp) return;
        if (!comp.selectedLayers.length) {
            alert("Select the layers you want to put in a box, then click Create Box.", SCRIPT_NAME);
            return;
        }
        var members = pickMembers(comp.selectedLayers, null);
        if (!members.length) return;
        // Layers that all ride one parent (a controller null): the box rides
        // it too, so it turns and scales with them. Their parenting stays.
        var outer = sharedParent(topLevel(members));
        if (outer && isOutdated(outer)) {
            alert(outer.name + " was made with an older AutoBox. Select it and click Apply to Box to convert it, then try again.", SCRIPT_NAME);
            return;
        }

        app.beginUndoGroup("AutoBox: Create Box");
        try {
            var box = comp.layers.addShape(), i;
            box.name = uniqueBoxName(comp, box);
            // The box morphs on its layers' curves; motion blur would only
            // multiply the work its expressions do.
            try { box.motionBlur = false; } catch (err) {}
            box.moveAfter(lowestLayer(members));
            fitTiming(box, members);
            var tr = box.property("ADBE Transform Group");
            tr.property("ADBE Anchor Point").setValue([0, 0]);
            // Built in the shared parent's space, so a box inside a rotated or
            // scaled parent isn't counter-rotated or rescaled.
            if (outer) box.setParentWithJump(outer);
            tr = box.property("ADBE Transform Group");
            tr.property("ADBE Position").setValue(anchorPoint(measure(comp, box, members, outer), s));

            addControls(box, s, comp.time);
            addToList(box, members);
            buildShape(box);
            rigBox(box, homesOf(comp, box, members));
            for (i = 0; i < members.length; i++) ensureSwitch(members[i]);
            paintBox(box, s);
            var keyed = autoKeys(comp, box, members, true);

            deselectAll(comp);
            box.selected = true;
            checkRig(comp, box);
            if (keyed.length) return "ok:In Box keyed from the animation of " + keyed.join(", ") + ".";
        } finally {
            app.endUndoGroup();
        }
    }

    // Boxes the current selection points at: selected box layers, plus the
    // boxes of any selected layers (by their list, or for an older box, by
    // parenting).
    function selectedBoxes(comp, quiet) {
        var sel = comp.selectedLayers, out = [], i, j;
        var take = function (box) { if (box && !containsLayer(out, box)) out.push(box); };
        for (i = 0; i < sel.length; i++) {
            if (isBox(sel[i])) {
                take(sel[i]);
                continue;
            }
            var boxes = boxesOf(comp, sel[i]);
            for (j = 0; j < boxes.length; j++) take(boxes[j]);
            var owner = ownerBox(sel[i]);
            if (owner && isOutdated(owner)) take(owner);
        }
        if (!out.length && !quiet) alert("Select a box layer (or one of its layers) first.", SCRIPT_NAME);
        return out;
    }

    function addToBox() {
        var comp = activeComp();
        if (!comp) return;
        var sel = comp.selectedLayers, box = null, i;
        // A box sits below its layers, so prefer the lowest selected one.
        for (i = 0; i < sel.length; i++) {
            if (isBox(sel[i]) && (!box || sel[i].index > box.index)) box = sel[i];
        }
        if (!box || sel.length < 2) {
            alert("Select a box layer and the layers you want to add to it.", SCRIPT_NAME);
            return;
        }
        if (box.locked) {
            alert(box.name + " is locked.", SCRIPT_NAME);
            return;
        }
        var added = pickMembers(sel, box);
        if (!added.length) return;
        var answers = askConvert(comp, [box]);
        if (isOutdated(box) && !answers[0]) return;

        app.beginUndoGroup("AutoBox: Add to Box");
        try {
            var converted = answers[0] ? convertAny(comp, box, answers[0]) : null;
            var old = homeOf(rigParts(box).size.expression) || [], home = [];
            addToList(box, added);
            var members = listOf(box), lowest = lowestLayer(members);
            if (lowest.index > box.index) box.moveAfter(lowest);
            // Homes once the stack is settled; a layer added again gets a new one.
            for (i = 0; i < old.length; i++) {
                var again = false;
                for (var k = 0; k < added.length; k++) {
                    if (old[i].length > 5 && old[i][5] === added[k].name) again = true;
                }
                if (!again) home.push(old[i]);
            }
            home = home.concat(homesOf(comp, box, added));
            fitTiming(box, members, true);
            rigBox(box, home);
            for (i = 0; i < added.length; i++) ensureSwitch(added[i]);
            var keyed = autoKeys(comp, box, added, true);
            checkRig(comp, box);
            if (converted) reportConversions([converted]);
            if (keyed.length) return "ok:In Box keyed from the animation of " + keyed.join(", ") + ".";
        } finally {
            app.endUndoGroup();
        }
    }

    function removeFromBox() {
        var comp = activeComp();
        if (!comp) return;
        var sel = comp.selectedLayers, targets = [], picked = [], from = [], legacy = [], owners = [], locked = [], i, j;
        // Boxes selected along with their layers: take the layers off those
        // boxes only; otherwise off every box that lists them.
        for (i = 0; i < sel.length; i++) {
            if (!isCurrentBox(sel[i])) continue;
            var listed = listOf(sel[i]);
            for (j = 0; j < sel.length; j++) {
                if (containsLayer(listed, sel[j])) {
                    targets.push(sel[i]);
                    break;
                }
            }
        }
        for (i = 0; i < sel.length; i++) {
            var layer = sel[i], boxes = [];
            if (isOldStrokeLayer(layer)) continue;
            for (j = 0; j < targets.length; j++) {
                if (containsLayer(listOf(targets[j]), layer)) boxes.push(targets[j]);
            }
            if (!boxes.length && !containsLayer(targets, layer)) boxes = boxesOf(comp, layer);
            var owner = ownerBox(layer);
            var old = owner && isOutdated(owner) ? owner : null;
            if (!boxes.length && !old && !hasRigExpression(layer)) continue;
            if (layer.locked) {
                locked.push(layer.name);
                continue;
            }
            // A locked box keeps its list.
            var free = [];
            for (j = 0; j < boxes.length; j++) {
                if (boxes[j].locked) locked.push(boxes[j].name);
                else free.push(boxes[j]);
            }
            if (boxes.length && !free.length) continue;
            boxes = free;
            if (boxes.length) {
                picked.push(layer);
                from.push(boxes);
            } else {
                legacy.push(layer);
                owners.push(old);
            }
        }
        if (!picked.length && !legacy.length) {
            alert(locked.length ? "Skipped (locked): " + uniqueNames(locked).join(", ") + "\n\nUnlock it to change it." : "Select the layers you want to take out of their box.", SCRIPT_NAME);
            return;
        }

        app.beginUndoGroup("AutoBox: Remove from Box");
        try {
            // Off the list (the layer stays where it is, parented as it was), and
            // its box can't be its matte any more.
            for (i = 0; i < picked.length; i++) {
                for (j = 0; j < from[i].length; j++) {
                    removeFromList(from[i][j], picked[i]);
                    unmatte(picked[i], from[i][j]);
                }
                dropSwitch(comp, picked[i]);
            }
            removeLegacy(comp, legacy, owners);
            if (locked.length) alert("Skipped (locked): " + uniqueNames(locked).join(", ") + "\n\nUnlock it to change it.", SCRIPT_NAME);
        } finally {
            app.endUndoGroup();
        }
    }

    // Remove from a box made by an older AutoBox (by parenting): out of its
    // box, a layer keeps whatever the box was in (an outer box, a controller
    // null), and stays where it is.
    function removeLegacy(comp, picked, owners) {
        var i, j, dest = [];
        // Layers of an old (2.x) stack carry layout expressions: bake them
        // all first, since unparenting one changes the layout of the others.
        for (i = 0; i < picked.length; i++) releaseMember(comp, picked[i]);
        for (i = 0; i < picked.length; i++) dest.push(owners[i] ? owners[i].parent : null);
        for (i = 0; i < picked.length; i++) {
            // A 1.x member can carry a stale AutoBox expression while parented
            // to something else (a controller null): keep that link.
            if (!owners[i]) continue;
            // Leaving with a picked parent (a controller null): it stays on it.
            var carried = false;
            for (var up = picked[i].parent; up && !sameLayer(up, owners[i]); up = up.parent) {
                if (containsLayer(picked, up)) carried = true;
            }
            if (carried) continue;
            var riders = [];
            for (j = 1; j <= comp.numLayers; j++) {
                if (isAncestor(picked[i], comp.layer(j))) riders.push(comp.layer(j));
            }
            picked[i].parent = dest[i];
            for (j = 0; j < riders.length; j++) unmatte(riders[j], owners[i]);
        }
    }

    // Names without repeats (a layer in two boxes is named once).
    function uniqueNames(names) {
        var out = [], seen = {};
        for (var i = 0; i < names.length; i++) {
            if (seen["_" + names[i]]) continue;
            seen["_" + names[i]] = true;
            out.push(names[i]);
        }
        return out;
    }

    // Take `box` off as layer's track matte.
    // (removeTrackMatte: setTrackMatte with NO_TRACK_MATTE does nothing.)
    function unmatte(layer, box) {
        if (layer.locked || typeof layer.removeTrackMatte !== "function" || !sameLayer(layer.trackMatteLayer, box)) return;
        layer.removeTrackMatte();
    }

    // Leave out locked boxes, saying so.
    function skipLocked(boxes) {
        var out = [], names = [];
        for (var i = 0; i < boxes.length; i++) {
            if (boxes[i].locked) names.push(boxes[i].name);
            else out.push(boxes[i]);
        }
        if (names.length) alert("Skipped (locked): " + names.join(", ") + "\n\nUnlock a box to change it.", SCRIPT_NAME);
        return out;
    }

    // Push the panel's settings onto the selected boxes. Animated controls
    // and properties are left alone. Old boxes are only converted the first
    // time, so their own look survives.
    function applySettings(s) {
        var comp = activeComp();
        if (!comp) return;
        var boxes = selectedBoxes(comp), converted = [], old = [], i, j;
        if (!boxes.length) return;
        boxes = skipLocked(boxes);
        if (!boxes.length) return;
        var answers = askConvert(comp, boxes);
        for (i = 0; i < boxes.length; i++) old.push(isOutdated(boxes[i]));
        app.beginUndoGroup("AutoBox: Apply Settings");
        try {
            for (i = 0; i < boxes.length; i++) {
                if (old[i]) {
                    if (answers[i]) converted.push(convertAny(comp, boxes[i], answers[i]));
                    continue;
                }
                setControls(boxes[i], s, comp.time, true);
                pruneList(boxes[i]);
                rigBox(boxes[i]);
                var members = listOf(boxes[i]);
                for (j = 0; j < members.length; j++) ensureSwitch(members[j]);
                paintBox(boxes[i], s);
                checkRig(comp, boxes[i]);
            }
            reportConversions(converted, "Click Apply to Box again to apply the panel's settings to them.");
        } finally {
            app.endUndoGroup();
        }
    }

    function selectMembers() {
        var comp = activeComp();
        if (!comp) return;
        var boxes = selectedBoxes(comp), i, j;
        if (!boxes.length) return;
        deselectAll(comp);
        for (i = 0; i < boxes.length; i++) {
            var members = boxMembers(comp, boxes[i]);
            for (j = 0; j < members.length; j++) members[j].selected = true;
        }
    }

    // Use each selected box as the track matte (alpha) of its layers, and
    // keep the box itself visible as their background. If every layer already
    // uses the box, take the mattes off instead.
    function matteBoxes() {
        var comp = activeComp();
        if (!comp) return;
        var boxes = selectedBoxes(comp), plans = [], off = true, locked = [], i, j;
        if (!boxes.length) return;
        boxes = skipLocked(boxes);
        if (!boxes.length) return;
        for (i = 0; i < boxes.length; i++) {
            if (isOutdated(boxes[i])) {
                alert(boxes[i].name + " was made with an older AutoBox. Click Apply to Box to convert it first.", SCRIPT_NAME);
                return;
            }
            var members = boxMembers(comp, boxes[i]), layers = [], all = true;
            for (j = 0; j < members.length; j++) {
                var m = members[j];
                if (!(m instanceof AVLayer) || !m.hasVideo || m.nullLayer || m.adjustmentLayer || m.guideLayer) continue;
                if (m.locked) {
                    locked.push(m.name);
                    continue;
                }
                if (typeof members[j].setTrackMatte !== "function") {
                    alert("Using any layer as a track matte needs After Effects 2023 (23.0) or newer.\n\n" +
                        "In older versions, duplicate the box, put the copy right above a layer and pick Alpha Matte " +
                        "in that layer's Track Matte menu.", SCRIPT_NAME);
                    return;
                }
                layers.push(members[j]);
                if (!sameLayer(members[j].trackMatteLayer, boxes[i])) all = false;
            }
            if (layers.length) plans.push({ box: boxes[i], layers: layers });
            if (layers.length && !all) off = false;
        }
        if (!plans.length) {
            alert("There are no layers in the selected box to matte.", SCRIPT_NAME);
            return;
        }
        // One click, one direction: off only when every box is already the
        // matte of all its layers.
        for (i = 0; i < plans.length; i++) plans[i].off = off;
        var other = [];
        for (i = 0; i < plans.length; i++) {
            for (j = 0; j < plans[i].layers.length && !plans[i].off; j++) {
                var current = plans[i].layers[j].trackMatteLayer;
                if (current && !sameLayer(current, plans[i].box)) other.push(plans[i].layers[j].name + " (uses " + current.name + ")");
            }
        }
        if (other.length && !confirm("These layers already use another layer as their track matte:\n\n" + other.join("\n") +
                "\n\nUse the box instead?", false, SCRIPT_NAME)) return;

        var notes = [];
        app.beginUndoGroup("AutoBox: Matte");
        try {
            for (i = 0; i < plans.length; i++) {
                var p = plans[i];
                for (j = 0; j < p.layers.length; j++) {
                    if (!p.off) p.layers[j].setTrackMatte(p.box, TrackMatteType.ALPHA);
                }
                // Off: also any layer that left the box but still uses it.
                if (p.off) {
                    for (j = 1; j <= comp.numLayers; j++) unmatte(comp.layer(j), p.box);
                }
                // Becoming a matte switches the box's video off: it's also the background.
                p.box.enabled = true;
                if (p.off) continue;
                // A matte only works while it's there: cover all its layers.
                fitTiming(p.box, p.layers, true);
                notes = notes.concat(matteNotes(p.box));
            }
        } finally {
            app.endUndoGroup();
        }
        if (locked.length) alert("Skipped (locked): " + locked.join(", ") + "\n\nUnlock a layer to change its matte.", SCRIPT_NAME);
        if (notes.length) {
            alert("Its layers now show only inside the box. Note that the box's own transparency and effects " +
                "shape the matte too:\n\n" + notes.join("\n") + "\n\nFor a see-through or shadowed box, duplicate it, " +
                "keep the copy fully opaque with no effects, and use the copy as the matte instead.", SCRIPT_NAME);
        }
    }

    // What about a box would also fade or shape its layers as their matte.
    function matteNotes(box) {
        var out = [], tr = box.property("ADBE Transform Group").property("ADBE Opacity"), i;
        if (tr.numKeys > 0 || tr.value < 100) out.push(box.name + ": its Opacity");
        var fill = vectors(box, RIG_GROUP).property("Fill"), gradient = vectors(box, RIG_GROUP).property("Gradient Fill");
        var see = function (item, what) {
            var o = item.property("ADBE Vector Fill Opacity");
            if (o.numKeys > 0 || o.value < 100) out.push(box.name + ": its " + what);
        };
        if (fill && fill.enabled) see(fill, "Fill Opacity");
        else if (gradient && gradient.enabled) {
            see(gradient, "Gradient Fill Opacity");
            out.push(box.name + ": its gradient, if any of its color stops are see-through");
        } else {
            out.push(box.name + ": it has no fill, so its layers only show under its stroke");
        }
        var fx = box.property("ADBE Effect Parade"), names = {};
        for (i = 0; i < CONTROLS.length; i++) names[CONTROLS[i].name] = true;
        for (i = 1; i <= fx.numProperties; i++) {
            var e = fx.property(i);
            // Its controls, its list and (when it's in a box) its own In Box switch.
            if (names[e.name] || e.matchName == LIST_MATCH || (e.name == IN_BOX && e.matchName == CONTROL_MATCH.checkbox)) continue;
            out.push(box.name + ": the " + e.name + " effect");
        }
        return out;
    }

    // The selected layers that are on a box's list (and not locked).
    function switchable(comp) {
        var sel = comp.selectedLayers, picked = [], skipped = [], i;
        for (i = 0; i < sel.length; i++) {
            var layer = sel[i];
            if (!boxesOf(comp, layer).length) {
                var owner = ownerBox(layer);
                if (owner && isOutdated(owner)) skipped.push(layer.name + " — its box was made with an older AutoBox (Apply to Box converts it)");
                else if (!isBox(layer)) skipped.push(layer.name + " — it isn't in a box");
                continue;
            }
            if (layer.locked) skipped.push(layer.name + " — layer is locked");
            else picked.push(layer);
        }
        if (!picked.length) {
            alert(skipped.length ? "Skipped:\n" + skipped.join("\n") : "Select layers in a box first.", SCRIPT_NAME);
            return null;
        }
        if (skipped.length) alert("Skipped:\n" + skipped.join("\n"), SCRIPT_NAME);
        return picked;
    }

    // Key the selected layers' In Box switch on (or off) at the current time.
    function switchSelected(on) {
        var comp = activeComp();
        if (!comp) return;
        var picked = switchable(comp), i;
        if (!picked) return;
        app.beginUndoGroup(on ? "AutoBox: In Box On" : "AutoBox: In Box Off");
        try {
            for (i = 0; i < picked.length; i++) setSwitchAt(picked[i], on, comp.time);
        } finally {
            app.endUndoGroup();
        }
        return on ? "ok" : outNote(picked, comp.time);
    }

    // What switching layers off at t does to the box, for the status line.
    function outNote(layers, t) {
        var names = [], keyed = false;
        for (var i = 0; i < layers.length; i++) {
            var sw = switchOf(layers[i]);
            names.push(layers[i].name);
            if (sw && sw.numKeys && t > Math.min(layers[i].inPoint, layers[i].outPoint) + layers[i].containingComp.frameDuration / 2) keyed = true;
        }
        if (!keyed) return "ok";
        return "ok:" + uniqueNames(names).join(", ") + (names.length > 1 ? " are" : " is") + " out from here on. The box keeps " +
            (names.length > 1 ? "their" : "its") + " space until another layer comes in (When Empty: Collapse shrinks it when none are left).";
    }

    function switchOn() {
        return switchSelected(true);
    }

    function switchOff() {
        return switchSelected(false);
    }

    // Auto Keys: key the switches from the animation, for the selected layers
    // (in each of their boxes), or every layer of a selected box.
    function autoKeysSelected() {
        var comp = activeComp();
        if (!comp) return;
        var sel = comp.selectedLayers, jobs = [], replaced = [], i, j;
        var job = function (box) {
            for (var n = 0; n < jobs.length; n++) if (sameLayer(jobs[n].box, box)) return jobs[n];
            jobs.push({ box: box, layers: [] });
            return jobs[jobs.length - 1];
        };
        for (i = 0; i < sel.length; i++) {
            // A selected box: all its layers (even when it's in a box itself).
            if (isCurrentBox(sel[i])) {
                var all = listOf(sel[i]);
                for (j = 0; j < all.length; j++) {
                    if (!containsLayer(job(sel[i]).layers, all[j])) job(sel[i]).layers.push(all[j]);
                }
                continue;
            }
            var boxes = boxesOf(comp, sel[i]);
            for (j = 0; j < boxes.length; j++) {
                if (!containsLayer(job(boxes[j]).layers, sel[i])) job(boxes[j]).layers.push(sel[i]);
            }
        }
        if (!jobs.length) {
            for (i = 0; i < sel.length; i++) {
                var old = isOutdated(sel[i]) ? sel[i] : ownerBox(sel[i]);
                if (old && isOutdated(old)) {
                    alert(old.name + " was made with an older AutoBox. Click Apply to Box to convert it first.", SCRIPT_NAME);
                    return;
                }
            }
            alert("Select a box, or layers in a box, first.", SCRIPT_NAME);
            return;
        }
        for (i = 0; i < jobs.length; i++) {
            for (j = 0; j < jobs[i].layers.length; j++) {
                var sw = switchOf(jobs[i].layers[j]);
                if (sw && sw.numKeys && !containsLayer(replaced, jobs[i].layers[j])) replaced.push(jobs[i].layers[j]);
            }
        }
        if (replaced.length) {
            var names = [];
            for (i = 0; i < replaced.length; i++) names.push(replaced[i].name);
            if (!confirm("Replace the In Box keys of " + names.join(", ") + " with keys read from their animation?", false, SCRIPT_NAME)) return;
        }
        var keyed = [];
        app.beginUndoGroup("AutoBox: Auto Keys");
        try {
            for (i = 0; i < jobs.length; i++) keyed = keyed.concat(autoKeys(comp, jobs[i].box, jobs[i].layers, false));
        } finally {
            app.endUndoGroup();
        }
        keyed = uniqueNames(keyed);
        return "ok:" + (keyed.length ? "In Box keyed from the animation of " + keyed.join(", ") + "." :
            "Nothing to key: those layers are in for their whole time.");
    }

    // ------------------------------------------------------------------
    // For the CEP panel's list of layers
    // ------------------------------------------------------------------
    // The box the selection points at, as JSON: its layers, each with its
    // switch at the current time. Never asks anything.
    function panelState() {
        var comp = app.project ? app.project.activeItem : null, box = null, i, j;
        if (!(comp instanceof CompItem)) return '{"box":null}';
        var sel = comp.selectedLayers;
        if (!sel.length) return '{"box":null}';
        for (i = 0; i < sel.length && !box; i++) {
            if (isCurrentBox(sel[i])) box = sel[i];
        }
        // The panel asks about once a second: one pass over the comp's boxes.
        if (!box) {
            var picked = {};
            for (i = 0; i < sel.length; i++) picked[sel[i].index] = true;
            for (i = 1; i <= comp.numLayers && !box; i++) {
                var b = comp.layer(i);
                if (picked[b.index] || !isCurrentBox(b)) continue;
                var listed = listOf(b);
                for (j = 0; j < listed.length && !box; j++) {
                    if (picked[listed[j].index]) box = b;
                }
            }
        }
        var lost = orphans(comp, sel), extra = lost.length ? ',"orphans":[' + lost.join(",") + ']' : "";
        if (!box) {
            for (i = 0; i < sel.length; i++) {
                if (isOutdated(sel[i]) || (ownerBox(sel[i]) && isOutdated(ownerBox(sel[i])))) return '{"box":null,"outdated":true}';
            }
            return '{"box":null' + extra + '}';
        }
        var list = listOf(box), rows = [], t = comp.time;
        for (i = 0; i < list.length; i++) {
            var L = list[i], sw = switchOf(L), keyed = !!(sw && sw.numKeys);
            var here = t >= Math.min(L.inPoint, L.outPoint) && t < Math.max(L.inPoint, L.outPoint);
            rows.push('{"index":' + L.index + ',"name":' + quote(L.name) + ',"on":' + switchedOn(L, t) +
                ',"keyed":' + keyed + ',"here":' + here + ',"stale":' + (!keyed && animated(L)) +
                ',"selected":' + !!L.selected + ',"locked":' + !!L.locked + '}');
        }
        return '{"box":{"index":' + box.index + ',"name":' + quote(box.name) + ',"layers":[' + rows.join(",") + ']}' + extra + '}';
    }

    // Selected layers that carry an In Box switch but are on no box's list
    // (a duplicate, or the second half of a split layer), as quoted names.
    function orphans(comp, sel) {
        var out = [], listed = null, i, j;
        for (i = 0; i < sel.length; i++) {
            if (isBox(sel[i]) || !switchOf(sel[i])) continue;
            if (!listed) {
                listed = {};
                for (j = 1; j <= comp.numLayers; j++) {
                    if (!isCurrentBox(comp.layer(j))) continue;
                    var list = listOf(comp.layer(j));
                    for (var k = 0; k < list.length; k++) listed[list[k].index] = true;
                }
            }
            if (!listed[sel[i].index]) out.push(quote(sel[i].name));
        }
        return out;
    }

    // Whether the layer moves, scales, turns, fades or changes its text with
    // keyframes or expressions (or its parents do): what Auto Keys reads.
    function animated(layer) {
        var names = ["ADBE Position", "ADBE Position_0", "ADBE Position_1", "ADBE Scale", "ADBE Rotate Z", "ADBE Opacity", "ADBE Anchor Point"];
        for (var p = layer, depth = 0; p && depth < 20; p = p.parent, depth++) {
            var tr = p.property("ADBE Transform Group");
            for (var i = 0; i < names.length; i++) {
                var prop = null;
                try { prop = tr.property(names[i]); } catch (err) { prop = null; }
                if (prop && (prop.numKeys > 0 || (prop.expressionEnabled && prop.expression))) return true;
            }
            if (depth) continue;
            try {
                var text = p.property("ADBE Text Properties");
                if (text && (text.property("ADBE Text Document").numKeys > 0 || text.property("ADBE Text Animators").numProperties > 0)) return true;
            } catch (err2) {}
        }
        return false;
    }

    // The layer a row of the panel's list stands for: number `index`, as long
    // as it's still the layer of that name (layers may have moved since).
    function rowLayer(input) {
        var comp = app.project ? app.project.activeItem : null;
        var n = input ? parseInt(input.index, 10) : 0;
        if (!(comp instanceof CompItem) || !(n >= 1 && n <= comp.numLayers)) return null;
        var layer = comp.layer(n);
        if (input.name !== undefined && input.name !== null && String(input.name) != layer.name) return null;
        return layer;
    }

    // Flip a layer's switch (a row of the panel's list), like the checkbox in
    // Effect Controls: with no keyframes, for the layer's whole life; with
    // keyframes, a key at the current time.
    function toggleSwitch(s, input) {
        var comp = app.project ? app.project.activeItem : null, layer = rowLayer(input);
        if (!layer || !boxesOf(comp, layer).length) return "The layers changed: pick again from the refreshed list.";
        if (layer.locked) return "Unlock " + layer.name + " to change its In Box switch.";
        var on = !switchedOn(layer, comp.time);
        app.beginUndoGroup("AutoBox: In Box");
        try {
            ensureSwitch(layer);
            var sw = switchOf(layer);
            if (sw.numKeys) sw.setValueAtTime(comp.time, on ? 1 : 0);
            else sw.setValue(on ? 1 : 0);
        } finally {
            app.endUndoGroup();
        }
        return on ? "ok" : outNote([layer], comp.time);
    }

    // Select a layer (a name in the panel's list).
    function pickLayer(s, input) {
        var comp = app.project ? app.project.activeItem : null, layer = rowLayer(input);
        if (!layer) return "The layers changed: pick again from the refreshed list.";
        deselectAll(comp);
        layer.selected = true;
    }

    function releaseBoxes() {
        var comp = activeComp();
        if (!comp) return;
        var boxes = selectedBoxes(comp), i, j, k;
        if (!boxes.length) return;
        boxes = skipLocked(boxes);
        if (!boxes.length) return;
        if (!confirm("Release " + boxes.length + " box(es)?\n\nThe box's size is baked into plain values/keyframes and " +
                "stops following its layers. Its fill and stroke stay.", false, SCRIPT_NAME)) return;

        for (i = 0; i < boxes.length; i++) {
            var size = rigParts(boxes[i]).size;
            try { size.valueAtTime(comp.time, false); } catch (err) {}
            if (size.expression && size.expressionError) {
                alert(boxes[i].name + "'s expression has an error, so Release would change its shape:\n\n" + size.expressionError +
                    "\n\nFix it (Apply to Box rebuilds it), then release.", SCRIPT_NAME);
                return;
            }
        }

        app.beginUndoGroup("AutoBox: Release");
        try {
            // Bake every box before removing any controls: a nested box's size
            // depends on its outer box and the other way round.
            var old = [], toggles = [], kept = [];
            for (i = 0; i < boxes.length; i++) {
                var box = boxes[i], parts = rigParts(box), range = layerTimeRange(comp, box);
                old.push(isOldBox(box));
                if (!old[i]) toggles = toggles.concat(boxMembers(comp, box));
                if (old[i]) {
                    // 2.x laid out its layers with expressions, 1.x also tracked
                    // them by name: bake those in place.
                    var members = directMembers(comp, box), legacy = legacyMembers(comp, box);
                    for (j = 0; j < legacy.length; j++) {
                        if (!containsLayer(members, legacy[j])) members.push(legacy[j]);
                    }
                    unlocked(members, function () {
                        for (var n = 0; n < members.length; n++) releaseMember(comp, members[n]);
                    });
                    bakeProperty(comp, parts.roundness, range);
                }
                bakeProperty(comp, parts.size, range);
                bakeProperty(comp, parts.position, range);
                if (!old[i]) {
                    for (j = 0; j < PAINT.length; j++) {
                        var item = vectors(box, RIG_GROUP).property(PAINT[j].name);
                        if (!item || item.matchName.indexOf("G-") < 0) continue;
                        bakeProperty(comp, item.property("ADBE Vector Grad Start Pt"), range);
                        item = vectors(box, RIG_GROUP).property(PAINT[j].name);
                        bakeProperty(comp, item.property("ADBE Vector Grad End Pt"), range);
                    }
                }
            }
            for (i = 0; i < boxes.length; i++) {
                var names = [];
                if (old[i]) names = OLD_LAYOUT_CONTROLS;
                else {
                    for (j = 0; j < CONTROLS.length; j++) names.push(CONTROLS[j].name);
                    names = names.concat(V30_CONTROLS);
                }
                for (j = names.length - 1; j >= 0; j--) {
                    var effect = findControl(boxes[i], names[j]);
                    if (effect) effect.remove();
                }
                // Its list: what's left is a plain shape layer.
                var list = listControls(boxes[i]);
                while (list.length) {
                    list[list.length - 1].remove();
                    list = listControls(boxes[i]);
                }
            }
            // The layers' switches go, unless another box still lists them.
            for (k = 0; k < toggles.length; k++) {
                var toggle = findControl(toggles[k], IN_BOX);
                if (!toggle || boxesOf(comp, toggles[k]).length) continue;
                if (toggles[k].locked) kept.push(toggles[k].name);
                else toggle.remove();
            }
        } finally {
            app.endUndoGroup();
        }
        if (kept.length) alert("Skipped (locked): " + uniqueNames(kept).join(", ") + " — they keep their In Box switch.", SCRIPT_NAME);
    }

    function showHelp() {
        alert([
            SCRIPT_NAME + " " + VERSION + " — Braised Tools",
            "",
            "CREATE BOX — select layers, then click. A shape layer is added behind them, sized to",
            "fit with padding and rounded corners. The layers are listed in the box's Effect",
            "Controls (Layer 1, Layer 2...) and keep their parenting: parent them to anything.",
            "They get no expressions: animate them as usual.",
            "",
            "IN BOX — each layer gets an In Box switch (a checkbox in its Effect Controls). Only",
            "it, and the layer's in and out points, decide whether the layer counts: hiding it,",
            "lowering its opacity or parenting it changes nothing. Keyframe the switch (or use",
            "Key On / Key Off) to say when a layer comes in and goes. AUTO KEYS keys the switches",
            "from the layers' animation for you. Create Box and Add to Box do it for switches",
            "without keys; click Auto Keys again whenever you change the animation. Make the box",
            "with the playhead where your layers are in place if you can.",
            "",
            "HOW IT MOVES — the box fits each layer that's in where it comes to rest, so you can",
            "animate inside it. When a switch turns on, it morphs: on the curve of a move that starts",
            "there, else over Morph Time. A layer switched off keeps its space until another one",
            "switches on (When Empty: Collapse shrinks it when none are left). Freeze (Effect",
            "Controls) holds the box. MATTE makes the box its layers' track matte (AE 2023+).",
            "",
            "LOOK — fill, stroke, gradients and corner roundness are the box's own shape",
            "properties (its Contents). Gradients stretch with the box. Panel values are the",
            "defaults for new boxes; Apply to Box pushes them onto the selected boxes.",
            "",
            "ADD TO BOX — select a box and other layers. REMOVE — select layers in a box.",
            "RELEASE — bakes the box's size to plain keyframes and removes the rig.",
            "SELECT LAYERS — selects every layer in the selected box."
        ].join("\n"), SCRIPT_NAME);
    }
    // ------------------------------------------------------------------
    // UI (ScriptUI panel)
    // ------------------------------------------------------------------
    function buildUI(host) {
        var s = loadSettings();
        var win = (host instanceof Panel) ? host : new Window("palette", SCRIPT_NAME, undefined, { resizeable: true });
        win.orientation = "column";
        win.alignChildren = ["fill", "top"];
        win.spacing = 6;
        win.margins = 8;

        function persist() {
            saveSettings(s);
        }

        function row(parent, label) {
            var g = parent.add("group");
            g.orientation = "row";
            g.alignChildren = ["left", "center"];
            g.alignment = ["fill", "top"];
            g.spacing = 4;
            if (label !== undefined) g.add("statictext", undefined, label).preferredSize.width = 64;
            return g;
        }

        function text(parent, label) {
            return parent.add("statictext", undefined, label);
        }

        function clampValue(v, min, max) {
            if (min !== undefined && v < min) v = min;
            if (max !== undefined && v > max) v = max;
            return v;
        }

        // A number field: typed values are clamped to [min, max].
        function number(parent, key, tip, chars, min, max) {
            var e = parent.add("edittext", undefined, String(s[key]));
            e.characters = chars || 4;
            e.helpTip = tip;
            e.onChange = function () {
                var v = parseFloat(this.text);
                if (isNaN(v)) {
                    this.text = String(s[key]);
                    return;
                }
                s[key] = clampValue(v, min, max);
                this.text = String(s[key]);
                if (this.slider) this.slider.value = clampValue(s[key], this.slider.minvalue, this.slider.maxvalue);
                persist();
            };
            return e;
        }

        // Slider + number field, like an After Effects slider control.
        // The slider covers [lo, hi]; typed values may go past it within [min, max].
        function slider(parent, label, key, lo, hi, tip, min, max, decimals) {
            var g = row(parent, label);
            var sl = g.add("slider", undefined, clampValue(s[key], lo, hi), lo, hi);
            sl.alignment = ["fill", "center"];
            sl.preferredSize.width = 110;
            sl.helpTip = tip;
            var e = number(g, key, tip, 4, min, max);
            e.slider = sl;
            var step = Math.pow(10, decimals || 0);
            sl.onChanging = sl.onChange = function () {
                s[key] = Math.round(this.value * step) / step;
                e.text = String(s[key]);
                persist();
            };
            return g;
        }

        function dropdown(parent, key, items, tip) {
            var d = parent.add("dropdownlist", undefined, items);
            d.selection = Math.max(0, Math.min(items.length - 1, Math.round(s[key]) - 1));
            d.helpTip = tip;
            d.onChange = function () {
                if (this.selection) {
                    s[key] = this.selection.index + 1;
                    persist();
                }
            };
            return d;
        }

        function swatch(parent, key, tip) {
            var b = parent.add("button", undefined, "");
            b.preferredSize = [34, 20];
            b.helpTip = tip;
            b.onDraw = function () {
                var g = this.graphics, c = s[key];
                g.rectPath(0, 0, this.size[0], this.size[1]);
                g.fillPath(g.newBrush(g.BrushType.SOLID_COLOR, [c[0], c[1], c[2], 1]));
                g.rectPath(0, 0, this.size[0], this.size[1]);
                g.strokePath(g.newPen(g.PenType.SOLID_COLOR, [0.5, 0.5, 0.5, 1], 1));
            };
            b.onClick = function () {
                var c = s[key];
                var hex = (Math.round(c[0] * 255) << 16) | (Math.round(c[1] * 255) << 8) | Math.round(c[2] * 255);
                var picked = $.colorPicker(hex);
                if (picked < 0) return;
                s[key] = [((picked >> 16) & 255) / 255, ((picked >> 8) & 255) / 255, (picked & 255) / 255];
                persist();
                this.hide();
                this.show();
            };
            return b;
        }

        var status = null;
        function run(fn) {
            try {
                var r = fn(s);
                if (status) status.text = (typeof r == "string" && r.indexOf("ok:") === 0) ? r.substring(3) : "";
            } catch (err) {
                alert("Something went wrong:\n" + err.toString() + (err.line ? " (line " + err.line + ")" : ""), SCRIPT_NAME);
            }
        }

        function button(parent, label, fn, tip) {
            var b = parent.add("button", undefined, label);
            b.alignment = ["fill", "center"];
            b.helpTip = tip;
            b.onClick = function () {
                run(fn);
            };
            return b;
        }

        function buttonRow() {
            var g = win.add("group");
            g.orientation = "row";
            g.alignChildren = ["fill", "center"];
            g.spacing = 4;
            return g;
        }

        function tab(tabs, title) {
            var t = tabs.add("tab", undefined, title);
            t.orientation = "column";
            t.alignChildren = ["fill", "top"];
            t.spacing = 4;
            t.margins = [8, 10, 8, 8];
            return t;
        }

        // Fill / Stroke tab body: type, color, angle, opacity.
        function paintTab(t, prefix, name) {
            var r = row(t, "Type");
            dropdown(r, prefix + "Type", PAINT_TYPES, name + ": a solid color or a gradient that stretches with the box");
            r = row(t, "Color");
            swatch(r, prefix + "Color", name + " color. Gradient colors are set with Edit Gradient in the box's Contents");
            slider(t, "Angle", prefix + "Angle", 0, 360, "Linear gradient direction in degrees (0 = up, 90 = right)");
            slider(t, "Opacity", prefix + "Opacity", 0, 100, name + " opacity (%)", 0, 100);
        }

        function checkbox(parent, label, key, tip) {
            var c = parent.add("checkbox", undefined, label);
            c.value = s[key] > 0;
            c.helpTip = tip;
            c.onClick = function () {
                s[key] = this.value ? 1 : 0;
                persist();
            };
            return c;
        }

        var tabs = win.add("tabbedpanel");
        tabs.alignChildren = ["fill", "top"];

        var t = tab(tabs, "Box");
        slider(t, "Padding", "padding", 0, 200, "Space between the layers and the edge of the box on every side (px)");
        slider(t, "Radius", "radius", 0, 200, "Corner radius (px): the box's Roundness", 0);
        var r = row(t, "Extra");
        text(r, "T");
        number(r, "extraTop", "Extra padding on top (px), added to Padding", 3);
        text(r, "R");
        number(r, "extraRight", "Extra padding on the right (px), added to Padding", 3);
        text(r, "B");
        number(r, "extraBottom", "Extra padding at the bottom (px), added to Padding", 3);
        text(r, "L");
        number(r, "extraLeft", "Extra padding on the left (px), added to Padding", 3);
        r = row(t, "Min size");
        text(r, "W");
        number(r, "minWidth", "Minimum box width (px), 0 = fit contents", 4, 0);
        text(r, "H");
        number(r, "minHeight", "Minimum box height (px), 0 = fit contents", 4, 0);
        r = row(t, "Anchor");
        dropdown(r, "anchor", ANCHORS, "Where the box grows from (Grow From: Box Anchor) and shrinks to (Collapse), and the side Min Width/Height grow away from");

        t = tab(tabs, "Animate");
        checkbox(t, "Follow every frame", "followAll",
            "Off: the box fits each layer where it comes to rest and morphs when an In Box switch flips. " +
            "On: it follows the layers that are in every frame");
        r = row(t, "Grow from");
        dropdown(r, "growFrom", GROW_FROM,
            "Where the box grows from when the first layer comes in: the side it comes from (Motion), Box Anchor, or no growing (Snap)");
        r = row(t, "When empty");
        dropdown(r, "whenEmpty", WHEN_EMPTY, "When the last layer switches off: keep the box (Hold) or shrink it away (Collapse)");
        slider(t, "Morph", "morphTime", 0, 2, "Morph Time (s): how long the box takes to change when a switch turns on with no move to follow; also how long it eases back after Freeze", 0, 60, 2);
        r = row(t, "Ease");
        dropdown(r, "morphEase", EASES, "Morph Ease: the easing of those morphs");

        t = tab(tabs, "Fill");
        paintTab(t, "fill", "Fill");

        t = tab(tabs, "Stroke");
        slider(t, "Width", "strokeWidth", 0, 50, "Stroke width (px), 0 = no stroke", 0);
        paintTab(t, "stroke", "Stroke");
        tabs.selection = 0;

        var create = win.add("button", undefined, "Create Box");
        create.helpTip = "Put a box behind the selected layers";
        create.onClick = function () {
            run(createBox);
        };

        var g = buttonRow();
        button(g, "Add to Box", addToBox, "Select a box and other layers to add them to it");
        button(g, "Remove", removeFromBox, "Take the selected layers out of their box");
        g = buttonRow();
        button(g, "Apply to Box", applySettings, "Push the panel's settings to the selected box(es)");
        button(g, "Select Layers", selectMembers, "Select every layer in the selected box(es)");
        g = buttonRow();
        button(g, "Key On", switchOn, "Keyframe the selected layers' In Box switch on at the playhead");
        button(g, "Key Off", switchOff, "Keyframe the selected layers' In Box switch off at the playhead (the box keeps their space until another layer comes in)");
        button(g, "Auto Keys", autoKeysSelected, "Key the In Box switches of the selected layers (or a selected box's layers) from their animation. Click again after you change the animation");
        g = buttonRow();
        button(g, "Matte", matteBoxes, "Use the box as the track matte of its layers (click again to remove). After Effects 2023+");
        button(g, "Release", releaseBoxes, "Bake the box's size and remove the AutoBox rig from the selected box(es)");
        var help = g.add("button", undefined, "?");
        help.preferredSize.width = 28;
        help.helpTip = "How AutoBox works";
        help.onClick = showHelp;

        status = win.add("statictext", undefined, "", { multiline: true });
        status.alignment = ["fill", "top"];
        var footer = win.add("statictext", undefined, SCRIPT_NAME + " " + VERSION + " · Braised Tools");
        footer.alignment = ["center", "top"];

        win.onResizing = win.onResize = function () {
            this.layout.resize();
        };
        win.layout.layout(true);
        if (win instanceof Window) {
            win.center();
            win.show();
        }
        return win;
    }

    // ------------------------------------------------------------------
    // CEP panel (AutoBox.zxp) entry point
    // ------------------------------------------------------------------
    var HOST_ACTIONS = {
        create: createBox,
        add: addToBox,
        remove: removeFromBox,
        apply: applySettings,
        select: selectMembers,
        matte: matteBoxes,
        on: switchOn,
        off: switchOff,
        autokeys: autoKeysSelected,
        release: releaseBoxes,
        help: showHelp,
        state: panelState,
        toggle: toggleSwitch,
        pick: pickLayer
    };

    // Panel settings arrive as a plain object literal; fill gaps from DEFAULTS.
    function normalizeSettings(input) {
        var s = copySettings(DEFAULTS);
        if (!input) return s;
        for (var k in DEFAULTS) {
            if (input[k] === undefined || input[k] === null) continue;
            s[k] = parseSetting((input[k] instanceof Array) ? input[k].join(",") : input[k], DEFAULTS[k]);
        }
        return s;
    }

    // Returns "ok", "ok:" + a note for the panel's status line, the panel's
    // state (JSON), or what went wrong.
    function hostRun(action, input) {
        if (!HOST_ACTIONS.hasOwnProperty(action)) return "Unknown action: " + action;
        try {
            var r = HOST_ACTIONS[action](normalizeSettings(input), input);
            return typeof r == "string" ? r : "ok";
        } catch (err) {
            return "Something went wrong: " + err.toString() + (err.line ? " (line " + err.line + ")" : "");
        }
    }

    // The CEP panel sets AUTOBOX_CEP while it loads this file with $.evalFile.
    if (typeof AUTOBOX_CEP !== "undefined" && AUTOBOX_CEP) {
        $.global.AutoBoxHost = { version: VERSION, run: hostRun };
        return;
    }

    // Test hook: the Node test suite loads this file with AUTOBOX_TEST set.
    if (typeof AUTOBOX_TEST !== "undefined") {
        AUTOBOX_TEST.api = {
            VERSION: VERSION,
            buildExpression: buildExpression,
            buildAutoKeysProbe: buildAutoKeysProbe,
            homeOf: homeOf,
            gradientPointExpression: gradientPointExpression,
            gradientPoints: gradientPoints,
            CONTROLS: CONTROLS,
            DEFAULTS: DEFAULTS,
            createBox: createBox,
            addToBox: addToBox,
            removeFromBox: removeFromBox,
            applySettings: applySettings,
            selectMembers: selectMembers,
            matteBoxes: matteBoxes,
            switchOn: switchOn,
            switchOff: switchOff,
            autoKeysSelected: autoKeysSelected,
            panelState: panelState,
            releaseBoxes: releaseBoxes,
            hostRun: hostRun,
            buildUI: buildUI
        };
        return;
    }

    buildUI(thisObj);
})(this);
