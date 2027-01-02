'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { compile, preview } = require('../src/compiler.cjs');

const cli = path.join(__dirname, '../src/cli.cjs');
const source = '<screen width="240" height="240"><label>OK</label></screen>';
const config = '{"peripherals":[]}';

function validate(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-contract-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries({ 'index.html': source, ...files }))
    fs.writeFileSync(path.join(dir, name), text);
  const run = spawnSync(process.execPath, [cli, 'validate', dir, '--json'], { encoding: 'utf8' });
  assert.ifError(run.error);
  return run;
}
function accepts(t, files) {
  const run = validate(t, files);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), { valid: true, fonts: [], actions: [] });
}
function rejects(t, files, message) {
  const run = validate(t, files);
  assert.equal(run.status, 1);
  assert.equal(run.stdout, '');
  assert.match(JSON.parse(run.stderr).error, message);
}

test('compile returns the public build result', () => {
  const result = compile(source);
  assert.equal(result.root.style.width, 240);
  assert.equal(result.root.style.height, 240);
  assert.match(result.code, /#include "ui\.h"/);
  assert.match(result.code, /lv_label_set_text\(obj_1, "OK"\)/);
  assert.match(result.header, /typedef void \(\*forge_action_handler_t\)\(const char \*action\);/);
  assert.match(result.header, /void forge_set_action_handler\(forge_action_handler_t handler\);/);
  assert.match(result.header, /lv_obj_t \*forge_create_screen\(void\);/);
  assert.deepEqual(result.fonts, []);
  assert.deepEqual(result.actions, []);
});

test('compile reports sorted unique fonts and unique actions', () => {
  const button = (size) =>
    `<button data-action="timer.start"><span style="font-size:${size}px">Go</span></button>`;
  const result = compile(`<screen>${button(24)}${button(20)}${button(24)}</screen>`);
  assert.deepEqual(result.fonts, [20, 24]);
  assert.deepEqual(result.actions, ['timer.start']);
});

test('compile accepts a module loader, filename and options', () => {
  const loaded = [];
  const result = compile(
    'import Title from "./Title.tsx"; export default () => <screen><Title /></screen>;',
    (name) => {
      loaded.push(name);
      return name === 'Title.tsx' ? 'export default () => <label>Loaded</label>;' : undefined;
    },
    'index.tsx',
    { modular: false },
  );
  assert.ok(loaded.includes('Title.tsx'));
  assert.match(result.code, /"Loaded"/);
});

test('compile throws on unsupported markup', () => {
  assert.throws(() => compile('<screen><script>run()</script></screen>'), Error);
});

test('preview returns a standalone HTML document without changing the C output', () => {
  const result = compile(source);
  const html = preview(result.root);
  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /width:240px;height:240px/);
  assert.match(html, />OK<\/div>/);
  assert.doesNotMatch(html, /<script/);
  assert.equal(compile(source).code, result.code);
});

test('validate accepts a directory without a project file', (t) => accepts(t, {}));

for (const name of ['lvgl-forge.json', 'device-forge.json']) {
  test(`validate accepts ${name}`, (t) => accepts(t, { [name]: config }));
  test(`validate reads ${name} and names it in errors`, (t) =>
    rejects(t, { [name]: '{"peripherals":0}' }, new RegExp('^' + name.replace('.', '\\.'))));
}

test('device-forge.json takes precedence over lvgl-forge.json', (t) => {
  accepts(t, { 'device-forge.json': config, 'lvgl-forge.json': '{' });
  rejects(t, { 'device-forge.json': '{', 'lvgl-forge.json': config }, /^device-forge\.json/);
});
