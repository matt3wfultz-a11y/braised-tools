#!/usr/bin/env node
// Writes src/engine.js (the box's expression engine) and src/analysis.js (what
// Auto Keys adds to it), readable ES3, into AutoBox.jsx as the ENGINE and
// ANALYSIS string arrays. Run after editing either:
//   node scripts/build-engine.js          rebuild AutoBox.jsx
//   node scripts/build-engine.js --check  fail if AutoBox.jsx is out of date
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SOURCES = [['ENGINE', path.join(ROOT, 'src', 'engine.js')], ['ANALYSIS', path.join(ROOT, 'src', 'analysis.js')]];
const TARGET = path.join(ROOT, 'AutoBox.jsx');

function engineBlock(name, source) {
  const lines = source.split('\n');
  // The file's own header comment stays out of the script.
  while (lines.length && lines[0].startsWith('//')) lines.shift();
  const out = [];
  for (const ln of lines) {
    if (!ln.trim()) continue;
    const st = ln.trim();
    if (st.startsWith('//')) {
      out.push({ code: false, text: '        ' + (st.startsWith('// ----') ? '// ' + st.slice(3).replace(/[-\s]+$/, '').trim() : st) });
    } else {
      out.push({ code: true, text: "        '" + ln.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'" });
    }
  }
  let last = -1;
  out.forEach((o, i) => { if (o.code) last = i; });
  return ['    var ' + name + ' = [']
    .concat(out.map((o, i) => o.text + (o.code && i !== last ? ',' : '')))
    .concat(['    ].join("\\n");'])
    .join('\n');
}

function build() {
  let jsx = fs.readFileSync(TARGET, 'utf8');
  for (const [name, src] of SOURCES) {
    const a = jsx.indexOf('    var ' + name + ' = [');
    const end = '].join("\\n");';
    const b = jsx.indexOf(end, a) + end.length;
    if (a < 0 || b < end.length) throw new Error(name + ' block not found in AutoBox.jsx');
    jsx = jsx.slice(0, a) + engineBlock(name, fs.readFileSync(src, 'utf8')) + jsx.slice(b);
  }
  return jsx;
}

const next = build();
if (process.argv.includes('--check')) {
  if (next !== fs.readFileSync(TARGET, 'utf8')) {
    console.error('AutoBox.jsx is out of date: run node scripts/build-engine.js');
    process.exit(1);
  }
} else {
  fs.writeFileSync(TARGET, next);
  console.log('engine written to AutoBox.jsx');
}
module.exports = { engineBlock };
