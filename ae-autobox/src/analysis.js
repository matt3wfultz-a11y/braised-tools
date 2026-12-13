// AutoBox Auto Keys (ES3): reads each layer's animation to suggest when its
// In Box switch should be on. Runs only in a probe expression the panel
// evaluates once (after ENGINE), never in the box's own expressions: the box
// goes by the switches, and Auto Keys writes them as plain keyframes.

// ---- text that shows: animators that hide what they select ----------------
// Text animators that hide what they select (Opacity or Scale near 0, at
// the start or at any of their keys): with these, how much of the text shows
// can be read off their Range Selectors and how much they hide.
function ab_hiders(L) {
  var out = [], i, j, k;
  var low = function (P, scale) {
    var v = [P.valueAtTime(AB_IN)];
    for (k = 1; k <= P.numKeys; k++) v.push(P.key(k).value);
    for (k = 0; k < v.length; k++) {
      if (scale ? Math.abs(v[k][0]) < 1 || Math.abs(v[k][1]) < 1 : v[k] < 50) return true;
    }
    return false;
  };
  try {
    var A = L("ADBE Text Properties")("ADBE Text Animators");
    for (i = 1; i <= A.numProperties; i++) {
      var P = A(i)("ADBE Text Animator Properties"), op = null, sc = null;
      try { op = P("ADBE Text Opacity"); if (!low(op, false)) op = null; } catch (err) { op = null; }
      try { sc = P("ADBE Text Scale 3D"); if (!low(sc, true)) sc = null; } catch (err2) { sc = null; }
      if (!op && !sc) continue;
// Range Selectors that add to the selection; any other Mode, and what
// shows can't be told this way (then a reveal is read as coming in).
      var S = A(i)("ADBE Text Selectors"), sel = [], plain = true;
      for (j = 1; j <= S.numProperties; j++) {
        var adv = null, mode = 1;
        try { S(j)("ADBE Text Percent Start"); } catch (err3) { continue; }
        try { adv = S(j)("ADBE Text Range Advanced"); mode = Math.round(adv("ADBE Text Selector Mode").valueAtTime(AB_IN)); } catch (err5) {}
        if (mode != 1) plain = false;
        sel.push({ S: S(j), adv: adv, op: op, sc: sc });
      }
      if (plain) out = out.concat(sel);
    }
  } catch (err4) {}
  return out.length ? out : null;
}
// How much of the text shows at t (0..1), going by its hiding animators.
function ab_textVis(m, t) {
  var hidden = 0, i;
  for (i = 0; i < m.hide.length; i++) {
    var H = m.hide[i], S = H.S, f = 0, how = 0;
// How much its animator hides what it selects, now.
    try { if (H.op) how = Math.max(how, 1 - Math.max(0, Math.min(100, H.op.valueAtTime(t))) / 100); } catch (err4) {}
    try {
      if (H.sc) {
        var sv = H.sc.valueAtTime(t);
        how = Math.max(how, 1 - Math.max(0, Math.min(100, Math.min(Math.abs(sv[0]), Math.abs(sv[1])))) / 100);
      }
    } catch (err5) {}
    try {
      var adv = H.adv, units = 1, amt = 100, shape = 1, a, b;
      try { units = Math.round(adv("ADBE Text Range Units").valueAtTime(t)); } catch (err) {}
      try { amt = adv("ADBE Text Selector Max Amount").valueAtTime(t); } catch (err2) {}
      try { shape = Math.round(adv("ADBE Text Range Shape").valueAtTime(t)); } catch (err6) {}
// The selected range, in percent of the line.
      if (units == 2) {
        var len = Math.max(1, String(m.L.text.sourceText.valueAtTime(t)).length);
        var io = S("ADBE Text Index Offset").valueAtTime(t);
        a = (S("ADBE Text Index Start").valueAtTime(t) + io) / len * 100;
        b = (S("ADBE Text Index End").valueAtTime(t) + io) / len * 100;
      } else {
        var o = S("ADBE Text Percent Offset").valueAtTime(t);
        a = S("ADBE Text Percent Start").valueAtTime(t) + o;
        b = S("ADBE Text Percent End").valueAtTime(t) + o;
      }
      f = ab_selected(shape, Math.min(a, b), Math.max(a, b)) * Math.max(0, Math.min(100, amt)) / 100 * how;
    } catch (err3) { f = 0; }
    hidden = Math.max(hidden, f);
  }
  return 1 - hidden;
}
// How much of a line a Range Selector selects, 0..1, from its Shape (1
// Square, 2 Ramp Up, 3 Ramp Down, 4 Triangle, 5 Round, 6 Smooth) over the
// range lo..hi (percent, may run past either end).
function ab_selected(shape, lo, hi) {
  if (shape == 1 || shape < 1 || shape > 6) return (Math.max(0, Math.min(100, hi)) - Math.max(0, Math.min(100, lo))) / 100;
  var sum = 0, n = 50;
  for (var k = 0; k < n; k++) {
    var x = (k + 0.5) * 100 / n, u = hi > lo ? (x - lo) / (hi - lo) : (x < lo ? -1 : 2), v;
    if (shape == 2) v = Math.max(0, Math.min(1, u));
    else if (shape == 3) v = Math.max(0, Math.min(1, 1 - u));
    else if (u < 0 || u >= 1) v = 0;
    else if (shape == 4) v = 1 - Math.abs(2 * u - 1);
    else if (shape == 5) v = Math.sqrt(1 - (2 * u - 1) * (2 * u - 1));
    else v = 0.5 - 0.5 * Math.cos(2 * Math.PI * u);
    sum += v;
  }
  return sum / n;
}

// ---- coming in or going out? -------------------------------------------------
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
function ab_startsIn(m, mv, H) {
  if (!ab_shownAt(m, m.lin)) return false;
  var tr = [], i;
  for (i = 0; i < mv.length; i++) if (mv[i].e > m.lin + AB_HALF && ab_trans(m, mv[i])) tr.push(mv[i]);
  if (!tr.length) return true;
  var first = tr[0], d;
// Moving as it appears: coming in, unless it moves off its own home.
  if (first.s <= m.lin + AB_HALF) return ab_leavesHome(m, ab_geom(m, first.s0), ab_geom(m, first.e));
  if (!ab_shownAt(m, first.e)) return true;
// A reveal by an animator that doesn't hide what it selects: read as coming in.
  if (first.reveal && !m.hide) return false;
  var a = true, b = true;
  if (tr.length > 1) {
    var poses = [ab_geom(m, first.s0)], j;
    for (i = 0; i < tr.length; i++) poses.push(ab_geom(m, tr[i].e));
    for (i = 0; i < poses.length; i++) {
      for (j = i + 2; j < poses.length; j += 2) {
        if (ab_apart(ab_padded(poses[i]), poses[j])) {
          if (i % 2) b = false;
          else a = false;
        }
      }
    }
    if (a && !b) return true;
    if (b && !a) return false;
  }
  var gs = ab_geom(m, first.s0), ge = ab_geom(m, first.e);
  var own = AB_HOME ? ab_ownHome(m, gs, ge) : null, at = ab_homeTime(m, own);
// Measured before it moved, and it moves within a second of appearing:
// that's its entrance, and the box was made before it (at 0:00, say). (And
// back where it came from, its second move is its exit.)
  if (at !== null && at < first.s - AB_HALF && first.s - m.lin < 1) {
    if (tr.length == 2) m.exit = tr[1];
    return false;
  }
// There and back to the same spot: out, in, out, unless the box was made
// away from the middle and it sat still for a second or more first, for
// longer than it stays in the middle (in, out, in again).
  if (tr.length == 2 && (at !== null || !own)) {
    var back = (at === null || at < first.e - AB_HALF || at > tr[1].s + AB_HALF) && first.s - m.lin >= 1 && first.s - m.lin > tr[1].s - first.e;
// (Out, in, out: its second move is its exit, wherever the box was made.)
    if (!back) m.exit = tr[1];
    return back;
  }
  d = ab_moreIn(m, gs, ge, H);
  if (d) return d < 0;
  return first.s - m.lin >= 1;
}
// Is pose ge more in than pose gs (1), less in (-1), or can't tell (0)? By
// where the layer was when the box was made (unless that was before it came
// in: noHome), then nearness to the other layers (H), then how much is
// inside the frame.
function ab_moreIn(m, gs, ge, H, noHome) {
  var fs, fe;
  if (AB_HOME && !noHome) {
    var own = ab_ownHome(m, gs, ge);
    fs = ab_onHome(gs, own);
    fe = ab_onHome(ge, own);
    if (fe - fs > 0.25) return own && ab_swap(ge, gs, own) ? -1 : 1;
    if (fs - fe > 0.25) return own && ab_swap(gs, ge, own) ? 1 : -1;
  }
  if (H) {
    fs = ab_gap(gs, H);
    fe = ab_gap(ge, H);
    if (fs - fe > 5) return 1;
    if (fe - fs > 5) return -1;
  }
  fs = ab_inFrame(gs);
  fe = ab_inFrame(ge);
  if (fe - fs > 0.25) return 1;
  if (fs - fe > 0.25) return -1;
  return 0;
}
// The home written for this layer ([l, t, r, b, index, name, time]): the one with
// its name (its index tells apart layers of the same name), else the only
// one of its size (renamed, or a text layer whose text was edited). null:
// go by all of them. An index alone means nothing: layers move in the stack.
function ab_ownHome(m, gs, ge) {
  var named = [], same = [], i, nm = m.L.name;
  var fits = function (h, g) {
    var w = g.r - g.l, ht = g.b - g.t;
    return Math.abs(h[2] - h[0] - w) <= 2 + 0.02 * w && Math.abs(h[3] - h[1] - ht) <= 2 + 0.02 * ht;
  };
  for (i = 0; i < AB_HOME.length; i++) if (AB_HOME[i].length > 5 && AB_HOME[i][5] === nm) named.push(AB_HOME[i]);
  if (named.length == 1) return named[0];
  for (i = 0; i < named.length; i++) if (named[i][4] == m.L.index) return named[i];
  var list = named.length ? named : AB_HOME;
  for (i = 0; i < list.length; i++) if (fits(list[i], gs) || fits(list[i], ge)) same.push(list[i]);
  if (same.length < 2) return same.length ? same[0] : null;
// Several of its size: the one it sits on in either pose, if clearly so.
  var best = null, top = 0, next = 0;
  for (i = 0; i < same.length; i++) {
    var o = Math.max(ab_onHome(gs, same[i]), ab_onHome(ge, same[i]));
    if (o > top) { next = top; top = o; best = same[i]; } else if (o > next) next = o;
  }
  return top >= 0.5 && top - next >= 0.1 ? best : null;
}
// When the layer's home was measured, if that's where its animation has it
// then: a snapshot of the animation, which a box made before the layer came
// in (or after it left) can't trust. null: no time, or the layer was laid
// out there before it was animated (box first, keys after), which can.
function ab_homeTime(m, own) {
  if (!own || own.length < 7 || own[6] < m.lin - AB_HALF || own[6] > m.lout) return null;
  var g = ab_geom(m, own[6]), tol = function (a, b) { return Math.abs(a - b) <= 2 + 0.01 * Math.abs(own[2] - own[0]); };
  return tol(g.l, own[0]) && tol(g.t, own[1]) && tol(g.r, own[2]) && tol(g.b, own[3]) ? own[6] : null;
}
// Moving as it appears, it was on screen on its own home when the box was
// made and moves off it: it was in, and is going.
function ab_leavesHome(m, gs, ge) {
  if (!AB_HOME) return false;
  var own = ab_ownHome(m, gs, ge);
  if (!own || ab_inFrame({ l: own[0], t: own[1], r: own[2], b: own[3] }) < 0.5) return false;
  return ab_onHome(gs, own) >= 0.75 && ab_onHome(ge, own) <= 0.25 && !ab_swap(gs, ge, own);
}
// The layer was at pose `was` when the box was made, but its other pose `to`
// is right in another layer's slot then, and `was` isn't: a swap, so `to`
// is the pose that's in (the box was made before or after the swap). Only
// overlapping a neighbour isn't a swap: stacked lines that slide in together
// pass over each other's spots.
function ab_swap(was, to, own) {
  var on = function (g) {
    for (var i = 0; i < AB_HOME.length; i++) {
      var h = AB_HOME[i];
      if (h !== own && ab_slot(g, { l: h[0], t: h[1], r: h[2], b: h[3] })) return true;
    }
    return false;
  };
  return on(to) && !on(was);
}
// Two rects in the same slot: the same row (sharing most of the taller
// one's height), lined up on the left, the right or the center.
function ab_slot(g, r) {
  var hg = g.b - g.t, hr = r.b - r.t, tol = 2 + 0.05 * Math.max(g.r - g.l, r.r - r.l);
  if (Math.min(g.b, r.b) - Math.max(g.t, r.t) < 0.8 * Math.max(hg, hr)) return false;
  return Math.abs(g.l - r.l) <= tol || Math.abs(g.r - r.r) <= tol || Math.abs(g.l + g.r - r.l - r.r) / 2 <= tol;
}
// How much of a rect lies on its home (or, without one, where any of the
// layers were when the box was made).
function ab_onHome(g, own) {
  var o = 0, list = own ? [own] : AB_HOME;
  for (var i = 0; i < list.length; i++) {
    var h = list[i];
    o += ab_overlap(g, { l: h[0], t: h[1], r: h[2], b: h[3] });
  }
  return Math.min(1, o / Math.max(1e-9, ab_area(g)));
}
// Distance between two rects (0 when they touch or overlap).
function ab_gap(a, b) {
  var dx = Math.max(0, a.l - b.r, b.l - a.r), dy = Math.max(0, a.t - b.b, b.t - a.b);
  return Math.sqrt(dx * dx + dy * dy);
}
// How much of a box-space rect is inside the comp frame.
function ab_inFrame(g) {
  var xs = [], ys = [], k;
  for (k = 0; k < 4; k++) {
    var c = AB_BOX.toComp([k % 2 ? g.r : g.l, k < 2 ? g.t : g.b], AB_T);
    xs.push(c[0]); ys.push(c[1]);
  }
  var f = { l: Math.min(xs[0], xs[1], xs[2], xs[3]), t: Math.min(ys[0], ys[1], ys[2], ys[3]), r: Math.max(xs[0], xs[1], xs[2], xs[3]), b: Math.max(ys[0], ys[1], ys[2], ys[3]) };
  return ab_overlap(f, { l: 0, t: 0, r: thisComp.width, b: thisComp.height }) / Math.max(1e-9, ab_area(f));
}
// A move that takes the member somewhere else entirely (clear of where it
// was: a slide by its own height reveals it through a matte), shows or
// hides it, or reveals its text.
function ab_trans(m, mv) {
  if (mv.trans !== undefined) return mv.trans;
  var ps = ab_shownAt(m, mv.s0), pe = ab_shownAt(m, mv.e);
  mv.trans = ps != pe || mv.reveal || ab_apart(ab_geom(m, mv.s0), ab_geom(m, mv.e));
  return mv.trans;
}
// Where a member sits once it's in: for the others' "is it in?" question.
// Where its first big move takes it if it makes that move as it appears, or
// within a second of it, or appears with it; else where it appears.
function ab_home(m, mv) {
  for (var i = 0; i < mv.length; i++) {
    if (mv[i].e <= m.lin + AB_HALF || !ab_trans(m, mv[i])) continue;
    if (mv[i].s < m.lin + 1 || !ab_shownAt(m, m.lin)) return ab_geom(m, mv[i].e);
    break;
  }
  return ab_geom(m, m.lin);
}
// Automatic: in/out intervals [{ a, enter, b, leave }] and repositions.
// While a layer is in, a move that hides it, or clears where it was and
// takes it less in, takes it out. A move under way while it comes in (a
// fade shorter than its slide), or straight after (a second leg, an arc
// through a middle key), is the rest of the way in unless it goes less in.
// Its out point takes it out.
function ab_auto(m, mv, H) {
  var tl = { segs: [], repos: [] }, cur = null, last = null, until = -1e9, rev = null, i;
  var open = function (s, ev, T) {
    cur = { a: s, enter: ev, b: 1e9, leave: null };
    tl.segs.push(cur);
    last = ab_geom(m, T);
    until = ev.e;
  };
  if (ab_startsIn(m, mv, H)) open(m.lin, ab_ev(m, 0, m.lin, null, m.lin), m.lin);
  for (i = 0; i < mv.length; i++) {
    var v = mv[i];
    if (v.e <= m.lin + AB_HALF || v.s >= m.lout) continue;
    if (!cur) {
      if (ab_trans(m, v) && ab_shownAt(m, v.e)) {
        var s = Math.max(m.lin, v.s);
        open(s, ab_ev(m, 0, s, v, v.e), v.e);
        until = Math.max(until, v.e);
        rev = v.reveal ? v.d : null;
      }
      continue;
    }
    var gs = ab_geom(m, v.s0), ge = ab_geom(m, v.e), at = AB_HOME ? ab_homeTime(m, ab_ownHome(m, gs, ge)) : null;
    var dir = ab_moreIn(m, gs, ge, H, at !== null && at < cur.a - AB_HALF);
    var more = v.s < until - AB_HALF || (v.s <= until + AB_HALF ? dir >= 0 : dir > 0);
    if (v === m.exit || !ab_shownAt(m, v.e) || ab_unreveal(m, v, rev) || (!more && ab_apart(ab_padded(last), ge))) {
// (Leaving the moment it's in: still in for that moment.)
      cur.b = Math.max(v.s, cur.a + AB_HALF);
      cur.leave = v;
      cur = null;
      rev = null;
      continue;
    }
    if (more) until = Math.max(until, v.e);
    if (v.d || v.e - v.s < AB_HALF || v.txt) {
      tl.repos.push(ab_ev(m, 1, v.s, v, v.e));
      last = ge;
    }
  }
  if (cur && m.lout < AB_OUT - AB_HALF) cur.b = m.lout;
  return tl;
}
// Without animators that hide text (then whether it shows tells), a reveal
// that runs back the way the layer's entrance revealed it takes it out.
function ab_unreveal(m, v, rev) {
  if (!rev || m.hide || !v.reveal) return false;
  for (var i = 0; i < v.segs.length; i++) {
    var sg = v.segs[i];
    if (sg.P === rev.P && (sg.b - sg.a) * (rev.b - rev.a) < 0) return true;
  }
  return false;
}
// Every member's suggested in/out intervals, going by its animation alone.
function ab_analyse(members) {
  var homes = [], i, j;
  for (i = 0; i < members.length; i++) {
    var m = members[i];
    if (m.text) m.hide = ab_hiders(m.L);
    m.mv = ab_moves(m);
    m.live = m.box || m.dense || ab_live(m);
    homes.push(ab_home(m, m.mv));
  }
  for (i = 0; i < members.length; i++) {
    var H = null;
    for (j = 0; j < members.length; j++) {
      if (j == i) continue;
      var h = homes[j];
      H = H ? { l: Math.min(H.l, h.l), t: Math.min(H.t, h.t), r: Math.max(H.r, h.r), b: Math.max(H.b, h.b) } : h;
    }
    members[i].auto = members[i].live ? { segs: [{ a: members[i].lin, b: 1e9 }], repos: [] } : ab_auto(members[i], members[i].mv, H);
  }
}
// Layer idx's suggested switches: [time, 1 on / 0 off], in order.
function ab_switchesOf(idx) {
  var members = ab_members(), sw = [], i, j;
  ab_analyse(members);
  for (i = 0; i < members.length; i++) {
    if (members[i].i != idx) continue;
    var segs = members[i].auto.segs;
    for (j = 0; j < segs.length; j++) {
      sw.push([segs[j].a, 1]);
      if (segs[j].b < 1e8) sw.push([segs[j].b, 0]);
    }
  }
  return sw;
}
// What Auto Keys writes, for every layer: "index:time,1;time,0|index:...".
function ab_suggest() {
  var members = ab_members(), out = [], i, j;
  ab_analyse(members);
  for (i = 0; i < members.length; i++) {
    var m = members[i], segs = m.auto.segs, sw = [];
    for (j = 0; j < segs.length; j++) {
      sw.push(segs[j].a + ",1");
      // Its out point ends it anyway; leaving the moment it's in, it's in
      // for that frame.
      if (segs[j].b < 1e8 && segs[j].b < m.lout - AB_HALF) sw.push(Math.max(segs[j].b, segs[j].a + AB_FD) + ",0");
    }
    out.push(members[i].i + ":" + sw.join(";"));
  }
  return out.join("|");
}
