/*
 * AutoBox CEP panel — Braised Tools.
 *
 * Loads AutoBox.jsx into After Effects with $.evalFile and drives it through
 * CEP's evalScript bridge, so this panel and the ScriptUI panel share the
 * same engine. Settings and twirl states are kept in localStorage.
 *
 * The Layers section lists the layers of the box the selection points at,
 * with their In Box switches. It asks After Effects for that state after
 * every action, when the panel gets focus, and about once a second while it
 * shows (one request at a time, none while an action runs).
 *
 * Controls follow After Effects: blue "hot text" numbers you drag left/right
 * (Shift = x10, Ctrl/Cmd = x0.1) or click to type, sliders you twirl open,
 * angle dials and color swatches. They set the starting look of new boxes;
 * after that the look is the box's own shape properties.
 *
 * Plain ES5: After Effects 2020 runs CEP panels on Chromium 61.
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'braised.autobox.settings';
  var TWIRL_KEY = 'braised.autobox.twirls';
  var ANCHORS = ['Top Left', 'Top', 'Top Right', 'Left', 'Center', 'Right', 'Bottom Left', 'Bottom', 'Bottom Right'];
  var DRAG_THRESHOLD = 3;
  var POLL_MS = 1000;
  // Row clicks: quick, so no "Working..." flash in the status line.
  var QUIET = { toggle: true, pick: true };
  var LAYER_NOTES = {
    none: 'Select a box, or one of its layers.',
    outdated: 'Made with an older AutoBox \u2014 Apply to Box converts it.',
    empty: 'No layers yet: select the box and some layers, then Add to Box.'
  };

  function nameList(names) {
    return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  }

  // What the list should tell you, most important first.
  function layersNote(state, box, layers) {
    if (state.error) return 'Could not read the box: ' + state.error;
    var orphans = state.orphans || [];
    if (orphans.length) {
      return nameList(orphans) + (orphans.length > 1 ? ' have' : ' has') + ' an In Box switch but ' +
        (orphans.length > 1 ? 'aren\u2019t' : 'isn\u2019t') + ' in a box (a duplicate?). Select ' +
        (orphans.length > 1 ? 'them' : 'it') + ' with the box and click Add to Box.';
    }
    if (!box) return LAYER_NOTES[state.outdated ? 'outdated' : 'none'];
    if (!layers.length) return LAYER_NOTES.empty;
    var stale = layers.filter(function (l) { return l.stale; }).map(function (l) { return l.name; });
    if (stale.length) {
      return nameList(stale) + (stale.length > 1 ? ' animate' : ' animates') + ' but ' + (stale.length > 1 ? 'their' : 'its') +
        ' In Box switch has no keys, so the box follows every move. Click Auto Keys.';
    }
    return '';
  }

  // Keep in sync with DEFAULTS in AutoBox.jsx (checked by the test suite).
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

  // Which settings each section's Reset restores.
  var GROUPS = {
    box: ['padding', 'extraTop', 'extraRight', 'extraBottom', 'extraLeft', 'radius', 'minWidth', 'minHeight', 'anchor'],
    animation: ['followAll', 'growFrom', 'whenEmpty', 'morphTime', 'morphEase'],
    fill: ['fillType', 'fillColor', 'fillAngle', 'fillOpacity'],
    stroke: ['strokeType', 'strokeColor', 'strokeAngle', 'strokeWidth', 'strokeOpacity']
  };

  var cep = window.__adobe_cep__;
  var settings = load();
  var twirls = loadTwirls();
  var hostReady = false;
  var busy = false;
  // The Layers section's requests: one at a time (`again` asks for another
  // once it's back), how long the last one took, and the last answer shown.
  var layerQuery = { pending: false, again: false, done: 0, cost: 0, shown: null, timer: null, inUse: false, away: false };

  function copy(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  // Only keys in DEFAULTS are read back: settings older versions saved
  // (layout, gap, fillColor2, ignoreHidden...) are dropped, and the next save
  // forgets them. 3.0's Smart Animate off becomes Follow Every Frame on.
  function load() {
    var s = copy(DEFAULTS);
    try {
      var saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '{}');
      if (saved.followAll === undefined && saved.smartAnimate === 0) saved.followAll = 1;
      Object.keys(DEFAULTS).forEach(function (k) {
        var v = saved[k];
        var ok = Array.isArray(DEFAULTS[k]) ?
          Array.isArray(v) && v.length === DEFAULTS[k].length && v.every(isFinite) :
          typeof v === 'number' && isFinite(v);
        if (ok) s[k] = v;
      });
    } catch (e) {}
    return s;
  }

  function save() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch (e) {}
  }

  function loadTwirls() {
    try {
      return JSON.parse(window.localStorage.getItem(TWIRL_KEY) || '{}') || {};
    } catch (e) {
      return {};
    }
  }

  function saveTwirls() {
    try {
      window.localStorage.setItem(TWIRL_KEY, JSON.stringify(twirls));
    } catch (e) {}
  }

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function each(selector, fn, root) {
    Array.prototype.forEach.call((root || document).querySelectorAll(selector), fn);
  }

  function setStatus(message, kind) {
    var el = $('#status');
    el.textContent = message || '';
    el.className = 'status' + (kind ? ' ' + kind : '');
  }

  function toCss(c) {
    return 'rgb(' + Math.round(c[0] * 255) + ',' + Math.round(c[1] * 255) + ',' + Math.round(c[2] * 255) + ')';
  }

  function num(el, attr, fallback) {
    var v = parseFloat(el.getAttribute(attr));
    return isNaN(v) ? fallback : v;
  }

  function clampFor(el, v) {
    return Math.min(num(el, 'data-max', Infinity), Math.max(num(el, 'data-min', -Infinity), v));
  }

  function round(v, decimals) {
    var f = Math.pow(10, decimals);
    return Math.round(v * f) / f;
  }

  // After Effects shows angles as revolutions + degrees: "0x+90.0°".
  function formatAngle(v) {
    var turns = v < 0 ? Math.ceil(v / 360) : Math.floor(v / 360);
    var deg = v - turns * 360;
    return turns + 'x' + (deg < 0 ? '' : '+') + deg.toFixed(1) + '\u00b0';
  }

  // Fixed decimals, like After Effects: Morph Time reads "0.40".
  function formatValue(el, v) {
    if (el.getAttribute('data-format') === 'angle') return formatAngle(v);
    var decimals = num(el, 'data-decimals', 0);
    return round(v, decimals).toFixed(decimals);
  }

  // ---------------------------------------------------------------------
  // Host bridge
  // ---------------------------------------------------------------------
  function evalHost(script, done) {
    if (!cep) {
      done('EvalScript error.');
      return;
    }
    cep.evalScript(script, function (result) {
      done(result === undefined || result === null ? '' : String(result));
    });
  }

  function extensionPath() {
    var p = decodeURI(cep.getSystemPath('extension'));
    // file:///C:/... on Windows, file:///Library/... on macOS
    p = p.replace(/^file:\/\/\/(?=[A-Za-z]:)/, '').replace(/^file:\/\//, '');
    return p.replace(/\\/g, '/');
  }

  function loadHost(done) {
    if (!cep) {
      setStatus('Open this panel inside After Effects: Window \u203a Extensions \u203a AutoBox.', 'error');
      return;
    }
    var file = extensionPath() + '/jsx/AutoBox.jsx';
    var script = '(function () {' +
      '$.global.AUTOBOX_CEP = true;' +
      'try { $.evalFile(' + JSON.stringify(file) + '); } finally { $.global.AUTOBOX_CEP = undefined; }' +
      'return (typeof $.global.AutoBoxHost === "object") ? $.global.AutoBoxHost.version : "missing";' +
      '})()';
    evalHost(script, function (result) {
      hostReady = /^\d+\.\d+/.test(result);
      if (hostReady) {
        setStatus('');
        startPolling();
        if (done) done();
        else refreshLayers();
      } else {
        setStatus('Could not load the AutoBox script into After Effects (' + result + ').', 'error');
      }
    });
  }

  // The host gets the settings, plus what the action needs ({ index: n }).
  function hostCall(action, extra) {
    var input = settings;
    if (extra) {
      input = copy(settings);
      Object.keys(extra).forEach(function (k) { input[k] = extra[k]; });
    }
    // (JSON leaves U+2028/9 raw; in ExtendScript they end the line.)
    return ('$.global.AutoBoxHost.run(' + JSON.stringify(action) + ', ' + JSON.stringify(input) + ')')
      .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  }

  // "ok", "ok:" + a note for the status line, or what went wrong.
  function report(result) {
    if (result === 'ok') setStatus('');
    else if (result.indexOf('ok:') === 0) setStatus(result.slice(3), 'info');
    else setStatus(result || 'After Effects did not respond.', 'error');
  }

  function run(action, extra) {
    if (busy) return;
    if (!hostReady) {
      loadHost(function () { run(action, extra); });
      return;
    }
    busy = true;
    if (!QUIET[action]) setStatus('Working\u2026');
    evalHost(hostCall(action, extra), function (result) {
      busy = false;
      report(result);
      refreshLayers(true);
    });
  }

  function pickColor(key) {
    var c = settings[key];
    var hex = (Math.round(c[0] * 255) << 16) | (Math.round(c[1] * 255) << 8) | Math.round(c[2] * 255);
    evalHost('$.colorPicker(' + hex + ')', function (result) {
      var n = parseInt(result, 10);
      if (isNaN(n) || n < 0) return;
      set(key, [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]);
    });
  }

  // ---------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------
  function set(key, value) {
    settings[key] = value;
    save();
    render();
  }

  function setMany(values) {
    Object.keys(values).forEach(function (k) { settings[k] = values[k]; });
    save();
    render();
  }

  // Element visibility: data-show="fillType:2,3" shows it only for those values.
  function shown(el) {
    var rule = el.getAttribute('data-show');
    if (!rule) return true;
    var parts = rule.split(':');
    return parts[1].split(',').map(Number).indexOf(settings[parts[0]]) >= 0;
  }

  function render() {
    each('[data-show]', function (el) {
      el.hidden = !shown(el);
    });
    each('.hot[data-key]', function (el) {
      if (el.classList.contains('editing')) return;
      el.textContent = formatValue(el, settings[el.getAttribute('data-key')]);
      el.setAttribute('aria-valuenow', String(settings[el.getAttribute('data-key')]));
    });
    each('.slider[data-key]', function (el) {
      var v = settings[el.getAttribute('data-key')];
      var lo = num(el, 'data-smin', 0), hi = num(el, 'data-smax', 100);
      var f = Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
      $('.thumb', el).style.left = (f * 100) + '%';
      $('.fill', el).style.width = (f * 100) + '%';
    });
    each('.dial[data-key]', function (el) {
      // 0° points up and angles turn clockwise, like After Effects.
      $('.hand', el).style.transform = 'rotate(' + settings[el.getAttribute('data-key')] + 'deg)';
    });
    each('.anchor[data-key]', function (el) {
      var v = settings[el.getAttribute('data-key')];
      each('button', function (b) {
        var on = parseInt(b.getAttribute('data-value'), 10) === v;
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      }, el);
    });
    each('select[data-key]', function (el) {
      el.value = String(settings[el.getAttribute('data-key')]);
    });
    each('.swatch[data-key]', function (el) {
      el.style.backgroundColor = toCss(settings[el.getAttribute('data-key')]);
    });
    each('input[type="checkbox"][data-key]', function (el) {
      el.checked = settings[el.getAttribute('data-key')] > 0;
    });
    each('[data-twirl]', function (el) {
      var open = twirls[el.getAttribute('data-twirl')];
      if (open === undefined) open = el.getAttribute('data-open') !== 'false';
      el.classList.toggle('open', open);
      var t = $('.twirl', el);
      if (t) t.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    $('#anchor-name').textContent = ANCHORS[settings.anchor - 1] || '';
  }

  // Not inside something hidden or a closed twirl-down.
  function isVisible(el) {
    for (var p = el; p && p !== document.body; p = p.parentElement) {
      if (p.hidden) return false;
      if (p.classList.contains('body') && p.parentElement.hasAttribute('data-twirl') &&
          !p.parentElement.classList.contains('open')) return false;
    }
    return true;
  }

  // ---------------------------------------------------------------------
  // Hot text: drag to scrub, click to type, arrows to nudge
  // ---------------------------------------------------------------------
  function scrubMultiplier(e) {
    if (e.shiftKey) return 10;
    if (e.ctrlKey || e.metaKey) return 0.1;
    return 1;
  }

  function commitHot(el, v) {
    var r = round(clampFor(el, v), num(el, 'data-decimals', 0));
    if (!isFinite(r)) {
      render();
      return;
    }
    set(el.getAttribute('data-key'), r);
  }

  // Track a drag on the document. onMove gets every mousemove; onEnd gets
  // true for a real mouseup, false if the button was released somewhere the
  // panel couldn't see (outside it, or the window lost focus).
  function track(onMove, onEnd) {
    // On macOS, a move processed after a quick click can already report no
    // buttons: only treat that as a lost release once a pressed move was seen.
    var pressed = false;
    function move(ev) {
      if (ev.buttons) {
        pressed = true;
      } else {
        end(!pressed);
        return;
      }
      onMove(ev);
    }
    function up() { end(true); }
    function lost() { end(false); }
    function end(released) {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      window.removeEventListener('blur', lost);
      onEnd(released);
    }
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
    window.addEventListener('blur', lost);
  }

  function bindHot(el) {
    el.addEventListener('mousedown', function (e) {
      if (e.button !== 0 || el.classList.contains('editing')) return;
      e.preventDefault();
      var key = el.getAttribute('data-key');
      var step = num(el, 'data-step', 1);
      var lastX = e.clientX, travel = 0, value = settings[key], dragging = false;
      // Modifiers scale only the movement since the last event, so pressing
      // Shift or Ctrl/Cmd mid-drag never makes the value jump, and the value
      // turns around as soon as the drag does, even after hitting a limit.
      track(function (ev) {
        var d = ev.clientX - lastX;
        lastX = ev.clientX;
        if (!dragging) {
          travel += d;
          if (Math.abs(travel) < DRAG_THRESHOLD) return;
          dragging = true;
          document.body.classList.add('scrubbing');
          d = travel - (travel > 0 ? DRAG_THRESHOLD : -DRAG_THRESHOLD);
        }
        value = clampFor(el, value + d * step * scrubMultiplier(ev));
        commitHot(el, value);
      }, function (released) {
        document.body.classList.remove('scrubbing');
        if (!dragging && released) startEdit(el);
      });
    });
    el.addEventListener('keydown', function (e) {
      var key = el.getAttribute('data-key');
      var step = num(el, 'data-step', 1) * scrubMultiplier(e);
      if (e.key === 'Enter') {
        e.preventDefault();
        startEdit(el);
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
        e.preventDefault();
        commitHot(el, settings[key] + step);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
        e.preventDefault();
        commitHot(el, settings[key] - step);
      }
    });
  }

  function startEdit(el) {
    var key = el.getAttribute('data-key');
    var input = document.createElement('input');
    input.type = 'text';
    input.className = 'hot-edit';
    input.value = String(round(settings[key], 3));
    input.setAttribute('aria-label', el.getAttribute('aria-label') || key);
    el.classList.add('editing');
    el.textContent = '';
    el.appendChild(input);
    input.focus();
    input.select();
    var done = false;
    function finish(commit, moveBy) {
      if (done) return;
      done = true;
      var v = parseFloat(input.value);
      el.classList.remove('editing');
      if (input.parentNode) el.removeChild(input);
      if (commit && isFinite(v)) commitHot(el, v);
      else render();
      if (moveBy) {
        var all = Array.prototype.filter.call(document.querySelectorAll('.hot[data-key]'), function (h) {
          return h === el || isVisible(h);
        });
        var next = all[(all.indexOf(el) + moveBy + all.length) % all.length];
        if (next) startEdit(next);
      } else {
        el.focus();
      }
    }
    input.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        finish(true, e.shiftKey ? -1 : 1);
      }
    });
    input.addEventListener('blur', function () { finish(true); });
    input.addEventListener('mousedown', function (e) { e.stopPropagation(); });
  }

  // ---------------------------------------------------------------------
  // Sliders and dials
  // ---------------------------------------------------------------------
  function bindDrag(el, onPoint) {
    el.addEventListener('mousedown', function (e) {
      if (e.button !== 0) return;
      e.preventDefault();
      onPoint(e);
      track(onPoint, function () {});
    });
  }

  function bindSlider(el) {
    var key = el.getAttribute('data-key');
    var hot = $('.hot[data-key="' + key + '"]');
    bindDrag(el, function (e) {
      var rect = $('.track', el).getBoundingClientRect();
      var f = rect.width ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 0;
      var lo = num(el, 'data-smin', 0), hi = num(el, 'data-smax', 100);
      var v = lo + f * (hi - lo);
      set(key, round(hot ? clampFor(hot, v) : v, num(hot || el, 'data-decimals', 0)));
    });
  }

  function bindDial(el) {
    var key = el.getAttribute('data-key');
    bindDrag(el, function (e) {
      var rect = el.getBoundingClientRect();
      var dx = e.clientX - (rect.left + rect.width / 2), dy = e.clientY - (rect.top + rect.height / 2);
      if (!dx && !dy) return;
      var deg = Math.atan2(dx, -dy) * 180 / Math.PI;
      var turns = Math.floor(settings[key] / 360);
      set(key, round(turns * 360 + ((deg % 360) + 360) % 360, 1));
    });
  }

  // ---------------------------------------------------------------------
  // Layers: the box's list, with each layer's In Box switch
  // ---------------------------------------------------------------------
  function layersOpen() {
    return $('#layers').classList.contains('open');
  }

  // Ask After Effects for the list. `force` redraws it even if the answer
  // hasn't changed. Skipped while an action runs (it refreshes when done),
  // while the panel is hidden and while the section is closed.
  function refreshLayers(force) {
    if (force) layerQuery.shown = null;
    if (!hostReady || busy || document.hidden || !layersOpen()) return;
    if (layerQuery.pending) {
      layerQuery.again = true;
      return;
    }
    layerQuery.pending = true;
    var started = Date.now();
    evalHost(hostCall('state'), function (result) {
      layerQuery.pending = false;
      layerQuery.done = Date.now();
      layerQuery.cost = layerQuery.done - started;
      // Asked again meanwhile, or an action started: this answer is old.
      if (layerQuery.again || busy) {
        layerQuery.again = false;
        refreshLayers();
        return;
      }
      showLayers(result);
    });
  }

  // About once a second while you're using the panel (the pointer is over
  // it, or it has focus): never in the background, so it can't get in the
  // way of a RAM preview. Slower if After Effects takes long to answer.
  function poll() {
    if (!layerQuery.inUse && (layerQuery.away || !document.hasFocus())) return;
    if (layerQuery.pending || Date.now() - layerQuery.done < layerQuery.cost * 4) return;
    refreshLayers();
  }

  function startPolling() {
    if (layerQuery.timer === null) layerQuery.timer = window.setInterval(poll, POLL_MS);
  }

  function showLayers(result) {
    if (result === layerQuery.shown) return;
    layerQuery.shown = result;
    var state = null;
    try {
      state = JSON.parse(result);
    } catch (e) {}
    if (!state || typeof state !== 'object') state = { box: null, error: result || 'After Effects did not respond.' };
    renderLayers(state);
  }

  function renderLayers(state) {
    var box = state.box || null, layers = (box && box.layers) || [];
    var list = $('#layer-list'), note = $('#layers-note'), name = $('#layers-box');
    name.textContent = box ? box.name : '';
    name.title = box ? box.name : '';
    // Rows are kept per layer index, so a focused switch keeps its focus.
    var rows = {};
    each('.layer', function (row) { rows[row.getAttribute('data-index')] = row; }, list);
    layers.forEach(function (layer, i) {
      var row = rows[layer.index] || layerRow();
      delete rows[layer.index];
      updateRow(row, layer);
      if (list.children[i] !== row) list.insertBefore(row, list.children[i] || null);
    });
    Object.keys(rows).forEach(function (k) { list.removeChild(rows[k]); });
    note.textContent = layersNote(state, box, layers);
    note.className = 'note' + (state.error ? ' error' : '');
    note.hidden = !note.textContent;
  }

  function layerRow() {
    var row = document.createElement('li');
    row.className = 'layer';
    var key = document.createElement('span');
    key.className = 'key';
    key.setAttribute('aria-hidden', 'true');
    var sw = document.createElement('button');
    sw.type = 'button';
    sw.className = 'switch';
    sw.setAttribute('role', 'switch');
    var pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'pick';
    row.appendChild(key);
    row.appendChild(sw);
    row.appendChild(pick);
    return row;
  }

  function updateRow(row, layer) {
    var sw = $('.switch', row), pick = $('.pick', row), locked = !!layer.locked;
    row.setAttribute('data-index', String(layer.index));
    row.setAttribute('data-name', layer.name);
    row.classList.toggle('selected', !!layer.selected);
    row.classList.toggle('keyed', !!layer.keyed);
    row.classList.toggle('locked', locked);
    row.classList.toggle('away', layer.here === false);
    row.classList.toggle('stale', !!layer.stale);
    $('.key', row).title = layer.keyed ? 'The In Box switch has keyframes' :
      layer.stale ? 'Animated, but its In Box switch has no keys: click Auto Keys' : '';
    sw.setAttribute('aria-checked', layer.on ? 'true' : 'false');
    sw.setAttribute('aria-label', layer.name + ': In Box' + (layer.keyed ? ' (keyframed)' : ''));
    sw.title = locked ? layer.name + ' is locked' :
      'In Box at the current time: ' + (layer.on ? 'on' : 'off') + (layer.here === false ? ' (outside its in and out points)' : '') +
      '. Click to switch it ' + (layer.on ? 'off' : 'on') + (layer.keyed ? ' with a keyframe here' : ' (no keyframes: for the whole layer)');
    sw.disabled = locked;
    pick.textContent = layer.name;
    pick.title = locked ? layer.name + ' is locked' : 'Select ' + layer.name;
    pick.disabled = locked;
    if (layer.selected) pick.setAttribute('aria-current', 'true');
    else pick.removeAttribute('aria-current');
  }

  // A row's switch or name: flip the switch (shown at once, then confirmed
  // by the refresh), or select the layer.
  function rowAction(b) {
    var row = b.closest('.layer');
    if (!row || b.disabled || busy) return;
    // The name too: if the layers moved since the list was drawn, the host
    // says so instead of acting on whatever layer now has that index.
    var which = { index: parseInt(row.getAttribute('data-index'), 10), name: row.getAttribute('data-name') };
    if (b.classList.contains('switch')) {
      b.setAttribute('aria-checked', b.getAttribute('aria-checked') === 'true' ? 'false' : 'true');
      run('toggle', which);
    } else if (b.classList.contains('pick')) {
      run('pick', which);
    }
  }

  function bindLayers() {
    var list = $('#layer-list');
    list.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (b && list.contains(b)) rowAction(b);
    });
    list.addEventListener('keydown', function (e) {
      var b = e.target.closest('button');
      if (b && list.contains(b) && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        rowAction(b);
      }
    });
    window.addEventListener('focus', function () {
      layerQuery.away = false;
      refreshLayers();
    });
    // Coming back to the panel after selecting something in After Effects.
    document.documentElement.addEventListener('mouseenter', function () {
      layerQuery.inUse = true;
      layerQuery.away = false;
      refreshLayers();
    });
    // Left for After Effects (a RAM preview, say): the panel may keep focus,
    // so stop until the pointer or focus comes back.
    document.documentElement.addEventListener('mouseleave', function () {
      layerQuery.inUse = false;
      layerQuery.away = true;
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) refreshLayers();
    });
  }

  // ---------------------------------------------------------------------
  // Everything else
  // ---------------------------------------------------------------------
  function bindControls() {
    each('.hot[data-key]', bindHot);
    each('.slider[data-key]', bindSlider);
    each('.dial[data-key]', bindDial);

    each('.anchor[data-key]', function (el) {
      var key = el.getAttribute('data-key');
      el.addEventListener('click', function (e) {
        var b = e.target.closest('button');
        if (b && el.contains(b)) set(key, parseInt(b.getAttribute('data-value'), 10));
      });
    });
    each('select[data-key]', function (el) {
      el.addEventListener('change', function () {
        set(el.getAttribute('data-key'), parseInt(el.value, 10));
        // After a mouse pick, hand the keyboard back to After Effects (a
        // focused menu keeps it); keyboard users keep stepping through it.
        if (document.body.classList.contains('pointer')) el.blur();
      });
    });
    each('input[type="checkbox"][data-key]', function (el) {
      el.addEventListener('change', function () { set(el.getAttribute('data-key'), el.checked ? 1 : 0); });
    });
    each('[data-pick]', function (el) {
      el.addEventListener('click', function () { pickColor(el.getAttribute('data-pick')); });
    });
    each('[data-twirl] > .twirl, [data-twirl] > .head', function (el) {
      function toggle() {
        var box = el.parentElement;
        twirls[box.getAttribute('data-twirl')] = !box.classList.contains('open');
        saveTwirls();
        render();
        // The list isn't kept up to date while closed.
        if (box.id === 'layers') refreshLayers(true);
      }
      el.addEventListener('click', function (e) {
        if (e.target.closest('.reset')) return;
        toggle();
      });
      el.addEventListener('keydown', function (e) {
        if ((e.key === 'Enter' || e.key === ' ') && e.target === el) {
          e.preventDefault();
          toggle();
        }
      });
    });
    each('.reset[data-group]', function (el) {
      function reset(e) {
        e.stopPropagation();
        var values = {};
        GROUPS[el.getAttribute('data-group')].forEach(function (k) { values[k] = copy(DEFAULTS[k]); });
        setMany(values);
      }
      el.addEventListener('click', reset);
      el.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          reset(e);
        }
      });
    });
    each('[data-action]', function (b) {
      b.addEventListener('click', function () { run(b.getAttribute('data-action')); });
    });
  }

  // ---------------------------------------------------------------------
  // Keyboard: CEP sends keys to After Effects unless a text field has focus.
  // While a value, section header, Reset link, button or checkbox has focus,
  // ask for the few keys the panel uses; everything else (Space to
  // preview...) stays with AE.
  // ---------------------------------------------------------------------
  var KEY_CODES = /Mac/.test(navigator.platform) ?
    { Enter: [36, 76], Space: [49], Tab: [48], Left: [123], Right: [124], Down: [125], Up: [126] } :
    { Enter: [13], Space: [32], Tab: [9], Left: [37], Up: [38], Right: [39], Down: [40] };

  function keyInterest(names) {
    var list = [];
    names.forEach(function (n) {
      KEY_CODES[n].forEach(function (code) {
        list.push({ keyCode: code }, { keyCode: code, shiftKey: true }, { keyCode: code, ctrlKey: true }, { keyCode: code, metaKey: true });
      });
    });
    return JSON.stringify(list);
  }

  function bindKeyboard() {
    if (cep && cep.registerKeyEventsInterest) {
      // Space and Enter only for keyboard users: after a mouse click the
      // clicked control keeps focus, and Space must still reach AE (preview).
      document.addEventListener('focusin', function (e) {
        var t = e.target, names = null, keyboard = !document.body.classList.contains('pointer');
        if (t.classList && t.classList.contains('hot')) names = ['Enter', 'Tab', 'Left', 'Right', 'Up', 'Down'];
        else if (t.matches && t.matches('.fx > .head, .reset, .twirl, button, input[type="checkbox"]')) names = keyboard ? ['Enter', 'Space', 'Tab'] : ['Tab'];
        cep.registerKeyEventsInterest(names ? keyInterest(names) : '');
      });
      document.addEventListener('focusout', function () { cep.registerKeyEventsInterest(''); });
    }
    // Focus rings only for keyboard users (Chromium 61 has no :focus-visible).
    document.addEventListener('mousedown', function () { document.body.classList.add('pointer'); }, true);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Tab') document.body.classList.remove('pointer');
    }, true);
  }

  // ---------------------------------------------------------------------
  // Theme: follow After Effects' Brightness setting. Colors are derived from
  // the panel background so contrast holds from darkest to lightest.
  // ---------------------------------------------------------------------
  function shade(c, d) {
    function ch(v) { return Math.max(0, Math.min(255, Math.round(v + d))); }
    return 'rgb(' + ch(c.r) + ',' + ch(c.g) + ',' + ch(c.b) + ')';
  }

  function luminance(c) {
    function lin(v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
    return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  }

  function contrast(a, b) {
    var x = luminance(a), y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }

  // Blend `base` toward white (lighten) or black until it reaches 3:1
  // against every background in `against`.
  function readable(base, against, lighten) {
    for (var f = 0; f <= 1.0001; f += 0.05) {
      var c = base.map(function (v) { return Math.round(lighten ? v + (255 - v) * f : v * (1 - f)); });
      if (against.every(function (bg) { return contrast(c, bg) >= 3; })) return c;
    }
    return lighten ? [255, 255, 255] : [0, 0, 0];
  }

  function rgb(c) { return 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')'; }

  function applyTheme() {
    if (!cep) return;
    try {
      var skin = JSON.parse(cep.getHostEnvironment()).appSkinInfo;
      var c = skin.panelBackgroundColor.color, bg = { r: c.red, g: c.green, b: c.blue };
      var lum = (0.299 * bg.r + 0.587 * bg.g + 0.114 * bg.b) / 255;
      var root = document.documentElement, light = lum > 0.47;
      var put = function (k, v) { root.style.setProperty(k, v); };
      root.classList.toggle('light', light);
      put('--bg', shade(bg, 0));
      var g = function (d) { return [bg.r, bg.g, bg.b].map(function (v) { return Math.max(0, Math.min(255, Math.round(v + d))); }); };
      var surfaces = light ? [g(0), g(-16)] : [g(0), g(19)];
      var hot = readable(light ? [13, 93, 196] : [94, 170, 247], surfaces, !light);
      if (light) {
        put('--head-bg', shade(bg, -16));
        put('--line', shade(bg, -48));
        put('--field', shade(bg, 30));
        put('--well-border', shade(bg, -90));
        put('--control', shade(bg, -14));
        put('--control-hover', shade(bg, -4));
        put('--control-border', shade(bg, -70));
        put('--muted', shade(bg, -95));
        put('--twirl', shade(bg, -110));
        put('--text', '#1b1b1b');
        put('--hot', rgb(hot));
        put('--hot-hover', rgb(readable(hot.map(function (v) { return Math.round(v * 0.75); }), surfaces, false)));
      } else {
        var mid = lum > 0.3;
        put('--head-bg', shade(bg, 19));
        put('--line', shade(bg, -15));
        put('--field', shade(bg, -15));
        put('--well-border', shade(bg, 112));
        put('--control', shade(bg, 30));
        put('--control-hover', shade(bg, 42));
        put('--control-border', shade(bg, 60));
        put('--muted', shade(bg, mid ? 120 : 95));
        put('--twirl', shade(bg, 120));
        put('--text', mid ? '#ffffff' : '#ebebeb');
        put('--hot', rgb(hot));
        put('--hot-hover', rgb(readable(hot.map(function (v) { return Math.round(v + (255 - v) * 0.3); }), surfaces, true)));
      }
      if (skin.baseFontFamily && !/^\./.test(skin.baseFontFamily)) {
        put('--font', '"' + skin.baseFontFamily + '", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif');
      }
      if (skin.baseFontSize) put('--font-size', skin.baseFontSize + 'px');
    } catch (e) {}
  }

  applyTheme();
  if (cep && cep.addEventListener) {
    cep.addEventListener('com.adobe.csxs.events.ThemeColorChanged', applyTheme);
  }
  bindControls();
  bindLayers();
  bindKeyboard();
  render();
  loadHost();

  window.AutoBoxPanel = {
    DEFAULTS: DEFAULTS,
    settings: function () { return settings; }
  };
})();
