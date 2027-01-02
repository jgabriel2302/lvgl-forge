'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const cli = path.resolve(__dirname, '../src/cli.cjs');
function project(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function run(...args) {
  const p = spawnSync(process.execPath, [cli, ...args, '--json'], { encoding: 'utf8' });
  if (p.status !== 0) throw Error(p.stderr);
  return JSON.parse(p.stdout);
}
test('init respects dry run, supported profiles and existing files', (t) => {
  const dir = project(t);
  assert.throws(() => run('init', dir, '--template', '../bad'), /Invalid template/);
  assert.equal(run('init', dir, '--dry-run').dryRun, true);
  assert.deepEqual(fs.readdirSync(dir), []);
  run('init', dir, '--target', 'stm32');
  assert.equal(run('doctor', dir).target, 'stm32');
  assert.throws(() => run('init', dir), /overwrite/);
  assert.equal(run('build', dir, '--dry-run').dryRun, true);
  assert.equal(fs.existsSync(path.join(dir, 'generated')), false);
});
test('doctor rejects invalid target profiles', (t) => {
  const dir = project(t);
  run('init', dir);
  fs.writeFileSync(path.join(dir, 'device-forge.json'), JSON.stringify({ target: 'unsupported' }));
  assert.throws(() => run('doctor', dir), /stm32/);
});

test('upload requires an explicit port, verifies first and stops on failure', (t) => {
  const dir = project(t);
  run('init', dir);
  const log = path.join(dir, 'trace');
  const cmd = [process.execPath, '-e', "require('fs').appendFileSync('trace',process.argv[1])"];
  function configure(verify) {
    fs.writeFileSync(
      path.join(dir, 'device-forge.json'),
      JSON.stringify({ firmware: { verify, upload: [...cmd, '{port}'] } }),
    );
  }
  configure([process.execPath, '-e', 'process.exit(1)']);
  assert.throws(() => run('upload', dir), /--port/);
  assert.throws(() => run('upload', dir, '--port', 'test'), /exited/);
  configure([...cmd, 'check']);
  run('upload', dir, '--port', 'test', '--dry-run');
  assert.equal(fs.existsSync(log), false);
  run('upload', dir, '--port', 'test port');
  assert.equal(fs.readFileSync(log, 'utf8'), 'checktest port');
});
test(
  'local preview reloads and keeps last good output during errors',
  { timeout: 20000 },
  async (t) => {
    const dir = project(t);
    run('init', dir);
    const entry = path.join(dir, 'index.tsx');
    const source = fs.readFileSync(entry, 'utf8');
    const child = spawn(process.execPath, [cli, 'dev', dir, '--port', '0', '--json']);
    t.after(() => child.kill());
    const [line] = await once(child.stdout, 'data');
    const { url } = JSON.parse(line);
    const get = async () => (await fetch(url + '/preview')).text();
    const first = await get();
    assert.match(first, /Device Forge/);
    fs.writeFileSync(entry, 'broken');
    await once(child.stderr, 'data');
    assert.equal(await get(), first);
    fs.writeFileSync(entry, source.replace('Device Forge', 'RELOADED_68'));
    for (let i = 0; i < 50; i++) {
      if ((await get()).includes('RELOADED_68')) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail('preview did not recover');
  },
);
