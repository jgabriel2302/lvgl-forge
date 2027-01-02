'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const env = require('../src/environment.cjs');
const lock = require('../src/esp32s3.lock.json');
const { readProject } = require('../src/board.cjs');
const config = () => ({
  target: 'esp32-s3',
  device: {
    ...env.profile,
    flash: '16MB',
    psram: 'opi',
    partitions: 'app3M_fat9M_16MB',
    sketch: 'out/Example',
    output: 'out',
    application: 'app0',
  },
  dependencies: { lvgl: '9.1.0' },
});
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge env-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test('ESP32-S3 lock pins the core, toolchain and libraries for each supported host', () => {
  const packages = lock.packages;
  for (const host of Object.keys(lock.cli)) {
    const archives = [
      lock.cli[host],
      packages[0].platforms[0],
      ...packages.flatMap((pkg) => pkg.tools.map((t) => t.systems.find((s) => s.host === host))),
      ...lock.libraries,
    ];
    for (const item of archives) {
      assert.match(item.url, /^https:\/\//);
      assert.match(item.checksum, /^sha-?256:[a-f0-9]{64}$/i);
    }
  }
});
test('profiles require pinned dependencies, safe partition combinations and a single firmware provider', (t) => {
  const dir = temp(t),
    entry = path.join(dir, 'index.tsx');
  const read = (c) =>
    readProject(entry, (file) =>
      file.endsWith('device-forge.json') ? JSON.stringify(c) : undefined,
    );
  const c = config();
  assert.equal(read(c).device.psram, 'opi');
  for (const change of [
    { core: 'latest' },
    { psram: '4MB' },
    { flash: '8MB' },
    { partitions: 'default' },
    { prepare: [] },
    { sketch: '/etc' },
    { arbitrary: true },
  ]) {
    assert.throws(() => read({ ...c, device: { ...c.device, ...change } }));
  }
  assert.throws(() => read({ ...c, dependencies: { lvgl: 'latest' } }), /dependency/);
  assert.throws(() => read({ ...c, firmware: { verify: ['echo'] } }), /legacy/);
});
test('project LVGL settings are isolated while core tools are shared', (t) => {
  const dir = temp(t),
    c = config();
  c.device.lvConfig = 'lv_conf.h';
  const write = (v) => fs.writeFileSync(path.join(dir, 'lv_conf.h'), v);
  write('one');
  const a = env.plan(c, dir, dir);
  write('two');
  const b = env.plan(c, dir, dir);
  assert.equal(a.root, b.root);
  assert.notEqual(a.libs, b.libs);
  assert.equal(env.compileArgs(a)[0], a.cli);
  assert.ok(env.compileArgs(a).includes(a.libs));
  assert.equal(
    a.fqbn,
    'esp32:esp32:esp32s3:PSRAM=opi,FlashSize=16M,PartitionScheme=app3M_fat9M_16MB',
  );
  assert.equal(env.ready(a), false);
  assert.equal(fs.existsSync(a.root), false);
});
test('offline installation fails closed for missing or corrupt cached tools', async (t) => {
  const dir = temp(t),
    p = env.plan(config(), dir, dir);
  await assert.rejects(env.install(p, { offline: true }), /Offline cache miss/);
  const key = lock.cli[p.host].checksum.split(':')[1].toLowerCase();
  fs.writeFileSync(path.join(p.cache, key), 'bad');
  await assert.rejects(env.install(p, { offline: true }), /SHA-256 mismatch/);
  assert.equal(fs.existsSync(p.root), false);
});
test('app-only command preserves metadata and rejects an unexpected local layout and oversized images', (t) => {
  const dir = temp(t),
    p = env.plan(config(), dir, dir);
  const file = path.join(p.out, 'bin', 'Example.ino.bin');
  const table = path.join(p.out, 'cache', 'partitions.csv');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.mkdirSync(path.dirname(table), { recursive: true });
  const row = 'app0, app, ota_0, 0x10000, 0x300000,\n';
  fs.writeFileSync(file, '123');
  fs.writeFileSync(table, row);
  assert.deepEqual(env.uploadArgs(p, 'TEST').slice(-3), ['write-flash', '0x10000', file]);
  for (const invalid of [
    row + row,
    row.replace('0x10000', '0x0'),
    row.replace('ota_0', 'ota_1'),
    row.replace('0x300000', '0x500000'),
  ]) {
    fs.writeFileSync(table, invalid);
    assert.throws(() => env.image(p), /partition/);
  }
  fs.writeFileSync(table, row);
  fs.truncateSync(file, 0x300001);
  assert.throws(() => env.image(p), /oversized/);
  assert.throws(() => env.serial('--erase-all'), /serial port/);
});
test('generated ESP32-S3 project supports offline planning without running prepare or opening serial', (t) => {
  const dir = temp(t);
  const cli = (...args) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [path.resolve(__dirname, '../src/cli.cjs'), ...args, '--json'],
        { encoding: 'utf8', env: { ...process.env, DEVICE_FORGE_DATA: path.join(dir, 'data') } },
      ),
    );
  cli('init', dir, '--target', 'esp32-s3');
  assert.equal(cli('install', dir, '--dry-run', '--offline').installed, false);
  assert.equal(cli('build', dir, '--dry-run').environment.installed, false);
  assert.equal(fs.existsSync(path.join(dir, 'build')), false);
  assert.equal(fs.existsSync(path.join(dir, 'data')), false);
  assert.equal(fs.existsSync(path.join(dir, 'generated')), false);
});
