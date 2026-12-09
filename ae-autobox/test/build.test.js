'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const path = require('path');

test('AutoBox.jsx carries the engine and Auto Keys as written in src/', () => {
  // build-engine.js --check fails if src/engine.js or src/analysis.js changed
  // without rebuilding AutoBox.jsx.
  execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'build-engine.js'), '--check']);
  assert.ok(true);
});
