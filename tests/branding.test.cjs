'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readProject, resolve } = require('../src/board.cjs');
test('Device Forge prioritizes its manifest and diagnoses the active file', () => {
  const files = new Map();
  const read = () => readProject('/fixture/index.tsx', (file) => files.get(path.basename(file)));
  files.set('lvgl-forge.json', '{"autoPreview":true,"peripherals":0}');
  const legacy = read();
  assert.equal(legacy.autoPreview, true);
  assert.throws(() => resolve({}, legacy.peripherals, legacy.projectFile), {sourceFile:'lvgl-forge.json'});
  files.set('device-forge.json', '{"autoPreview":false}');
  assert.equal(read().autoPreview, false);
  files.set('device-forge.json', '{');
  assert.throws(read, {sourceFile:'device-forge.json'});
});
