'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

test('standalone project resolves imports and writes only to its own generated directory', (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const project = path.join(cwd, 'External UI');
  fs.mkdirSync(project);
  fs.mkdirSync(path.join(project, 'components'));
  const cli = path.resolve(__dirname, '../src/cli.cjs');
  const run = (cmd) =>
    execFileSync(process.execPath, [cli, cmd, 'External UI'], { cwd, encoding: 'utf8' });
  fs.writeFileSync(
    path.join(project, 'components/status.forge.html'),
    '<component name="Status" props="text"><label>{{text}}</label></component>',
  );
  const save = (text) =>
    fs.writeFileSync(
      path.join(project, 'index.html'),
      '<import src="components/status.forge.html"/><screen><Status text="' + text + '"/></screen>',
    );
  save('READY');
  assert.equal(JSON.parse(run('validate')).valid, true);
  assert.ok(!fs.existsSync(path.join(project, 'generated')));
  const read = (name) => fs.readFileSync(path.join(project, 'generated', name), 'utf8');
  run('compile');
  assert.match(read('preview.html'), /READY/);
  save('UPDATED');
  run('compile');
  assert.match(read('preview.html'), /UPDATED/);
  assert.match(read('ui.c'), /"UPDATED"/);
  assert.match(read('ui.h'), /forge_create_screen/);
  assert.deepEqual(fs.readdirSync(cwd), ['External UI']);
});
