'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const execFile = require('node:util').promisify(require('node:child_process').execFile);
const lock = require('./esp32s3.lock.json');
const core = lock.packages[0].platforms[0];
const join = path.join;
const hash = (data) => createHash('sha256').update(data).digest('hex');
const hosts = {
  'darwin-arm64': 'arm64-apple-darwin',
  'darwin-x64': 'x86_64-apple-darwin',
  'linux-x64': 'x86_64-pc-linux-gnu',
  'linux-arm64': 'aarch64-linux-gnu',
};
const profile = {
  platform: 'espressif32',
  board: 'esp32-s3-devkitc-1',
  framework: 'arduino',
  core: core.version,
};
function validate({ device: d, dependencies = {}, firmware, target }) {
  if (
    !d ||
    typeof d !== 'object' ||
    Array.isArray(d) ||
    firmware !== undefined ||
    (target !== undefined && target !== 'esp32-s3')
  )
    throw Error('Use device for ESP32-S3 or legacy firmware commands, not both');
  for (const [key, value] of Object.entries(profile))
    if (d[key] !== value) throw Error('Expected device.' + key + ' = ' + value);
  const keys = [
    ...Object.keys(profile),
    'flash',
    'psram',
    'partitions',
    'sketch',
    'output',
    'prepare',
    'lvConfig',
    'application',
  ];
  for (const key of Object.keys(d))
    if (!keys.includes(key)) throw Error('Unknown device option: ' + key);
  if (
    !['4MB', '8MB', '16MB'].includes(d.flash) ||
    !['disabled', 'opi', 'qspi'].includes(d.psram) ||
    !['default', 'app3M_fat9M_16MB'].includes(d.partitions) ||
    (d.partitions === 'app3M_fat9M_16MB' && d.flash !== '16MB')
  )
    throw Error('Invalid ESP32-S3 flash, PSRAM or partition scheme');
  for (const file of [d.sketch, d.output, ...(d.lvConfig === undefined ? [] : [d.lvConfig])])
    if (typeof file !== 'string' || !file.trim() || /[\0\n\r]/.test(file) || path.isAbsolute(file))
      throw Error('Expected relative device.sketch, output and optional lvConfig paths');
  if (d.prepare !== undefined) require('./firmware.cjs').validate({ verify: d.prepare });
  if (
    d.application !== undefined &&
    (d.application !== 'app0' || d.partitions !== 'app3M_fat9M_16MB')
  )
    throw Error('Only app0 updates are supported');
  if (!dependencies || typeof dependencies !== 'object' || Array.isArray(dependencies))
    throw Error('Expected device dependencies object');
  for (const [name, version] of Object.entries(dependencies))
    if (!lock.libraries.some((l) => l.name === name && l.version === version))
      throw Error('Unsupported device dependency: ' + name + '@' + version);
}
function plan(
  config,
  dir,
  home = process.env.DEVICE_FORGE_DATA || join(os.homedir(), '.device-forge'),
  host = hosts[process.platform + '-' + process.arch],
) {
  validate(config);
  if (!host || !lock.cli[host])
    throw Error('Managed ESP32-S3 requires macOS or Linux (x64 or arm64)');
  const { device: d, dependencies = {} } = config;
  const root = path.resolve(home, 'esp32s3', core.version, host),
    data = join(root, 'data');
  const tool = (name) =>
    join(
      data,
      'packages',
      'esp32',
      'tools',
      name,
      lock.packages[0].tools.find((t) => t.name === name).version,
    );
  const libraries = lock.libraries.filter((l) => Object.hasOwn(dependencies, l.name));
  const lv = d.lvConfig ? fs.readFileSync(path.resolve(dir, d.lvConfig)) : Buffer.alloc(0);
  const libs = path.resolve(home, 'libraries', hash(JSON.stringify(libraries) + hash(lv)));
  const sketch = path.resolve(dir, d.sketch),
    out = path.resolve(dir, d.output);
  const fqbn =
    'esp32:esp32:esp32s3:PSRAM=' +
    (d.psram === 'qspi' ? 'enabled' : d.psram) +
    ',FlashSize=' +
    d.flash.slice(0, -1) +
    ',PartitionScheme=' +
    d.partitions;
  return {
    root,
    host,
    cache: path.resolve(home, 'cache'),
    data,
    libs,
    libraries,
    lv,
    sketch,
    out,
    fqbn,
    cli: join(root, 'arduino-cli'),
    compiler: join(tool('esp-x32'), 'bin', 'xtensa-esp32s3-elf-g++'),
    config: join(root, 'arduino-cli.yaml'),
    esptool: join(tool('esptool_py'), 'esptool'),
    gdb: join(tool('xtensa-esp-elf-gdb'), 'bin', 'xtensa-esp32s3-elf-gdb'),
    openocd: join(tool('openocd-esp32'), 'bin', 'openocd'),
  };
}
function ready(p) {
  return (
    [
      p.cli,
      p.compiler,
      join(p.data, 'packages', 'esp32', 'hardware', 'esp32', core.version, 'platform.txt'),
      join(p.data, 'packages', 'esp32', 'tools', 'esp32s3-libs', core.version, 'sdkconfig'),
      ...p.libraries.map((l) => join(p.libs, l.name.replaceAll(' ', '_'), 'library.properties')),
      p.esptool,
      p.gdb,
      p.openocd,
      p.config,
      join(p.root, '.ready'),
      join(p.libs, '.ready'),
    ].every((f) => fs.existsSync(f)) &&
    fs.readFileSync(join(p.root, '.ready'), 'utf8') ===
      hash(JSON.stringify(lock.packages) + JSON.stringify(lock.cli))
  );
}
async function archive(p, item, offline, log) {
  const key = item.checksum.split(':')[1].toLowerCase();
  const dest = join(p.cache, key);
  const verify = async (file) => {
    const h = createHash('sha256');
    for await (const buf of fs.createReadStream(file)) h.update(buf);
    if (h.digest('hex') !== key)
      throw Error('SHA-256 mismatch. Remove invalid cache file: ' + file);
  };
  if (fs.existsSync(dest)) {
    await verify(dest);
    return dest;
  }
  if (offline) throw Error('Offline cache miss: ' + item.url);
  const tmp = fs.mkdtempSync(join(p.cache, '.download-'));
  try {
    const file = join(tmp, 'archive');
    log('Downloading ' + path.basename(item.url) + '\n');
    await require('./firmware.cjs').execute(
      [
        'curl',
        '-q',
        '--proto',
        '=https',
        '--fail',
        '--silent',
        '--show-error',
        '--location',
        '--retry',
        '2',
        '--connect-timeout',
        '20',
        '--output',
        file,
        item.url,
      ],
      tmp,
      log,
    );
    await verify(file);
    fs.renameSync(file, dest);
    return dest;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
async function install(p, { offline = false, log = () => {} } = {}) {
  if (ready(p)) return;
  fs.mkdirSync(p.cache, { recursive: true });
  async function unpack(item, dir, strip = true) {
    const file = await archive(p, item, offline, log);
    log('Installing ' + path.basename(item.url) + '\n');
    fs.mkdirSync(dir, { recursive: true });
    if (item.url.endsWith('.zip')) {
      const stage = fs.mkdtempSync(join(path.dirname(dir), '.unzip-'));
      await execFile('unzip', ['-q', file, '-d', stage]);
      const names = fs.readdirSync(stage);
      if (names.length !== 1 || !fs.statSync(join(stage, names[0])).isDirectory())
        throw Error('Invalid ZIP layout');
      fs.renameSync(join(stage, names[0]), dir);
      fs.rmdirSync(stage);
    } else
      await execFile('tar', ['-xf', file, '-C', dir, ...(strip ? ['--strip-components=1'] : [])]);
  }
  async function publish(folder, digest, build) {
    const marker = join(folder, '.ready');
    if (fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') === digest) return;
    if (fs.existsSync(folder))
      throw Error('Incomplete environment. Move aside and reinstall: ' + folder);
    fs.mkdirSync(path.dirname(folder), { recursive: true });
    const tmp = fs.mkdtempSync(folder + '.install-');
    try {
      await build(tmp);
      fs.writeFileSync(join(tmp, '.ready'), digest);
      try {
        fs.renameSync(tmp, folder);
      } catch (e) {
        if (!fs.existsSync(marker) || fs.readFileSync(marker, 'utf8') !== digest) throw e;
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  await publish(
    p.root,
    hash(JSON.stringify(lock.packages) + JSON.stringify(lock.cli)),
    async (tmp) => {
      await unpack(lock.cli[p.host], tmp, false);
      const data = join(tmp, 'data'),
        platform = join(data, 'packages', 'esp32', 'hardware', 'esp32', core.version);
      await unpack(core, platform);
      for (const pkg of lock.packages)
        for (const t of pkg.tools)
          await unpack(
            t.systems.find((s) => s.host === p.host),
            join(data, 'packages', pkg.name, 'tools', t.name, t.version),
          );
      fs.writeFileSync(
        join(data, 'package_index.json'),
        JSON.stringify({ packages: lock.packages }),
      );
      fs.writeFileSync(join(data, 'library_index.json'), '{"libraries":[]}');
      fs.writeFileSync(
        join(platform, 'installed.json'),
        JSON.stringify({ packages: [lock.packages[0]] }),
      );
      fs.mkdirSync(join(tmp, 'user'));
      fs.writeFileSync(
        join(tmp, 'arduino-cli.yaml'),
        JSON.stringify({
          directories: {
            data: p.data,
            user: join(p.root, 'user'),
            downloads: join(p.root, 'downloads'),
          },
          updater: { enable_notification: false },
          build_cache: { path: join(p.root, 'build-cache') },
        }),
      );
    },
  );
  await publish(p.libs, 'libraries', async (tmp) => {
    for (const l of p.libraries) await unpack(l, join(tmp, l.name.replaceAll(' ', '_')));
    if (p.lv.length) fs.writeFileSync(join(tmp, 'lv_conf.h'), p.lv);
  });
  if (!ready(p))
    throw Error('Missing managed tools or libraries. Check ' + p.root + ' and ' + p.libs);
  await execFile(p.cli, ['--config-file', p.config, 'core', 'list'], {
    env: require('./firmware.cjs').isolatedEnv(),
  });
}

function describe(p) {
  return {
    root: p.root,
    installed: ready(p),
    fqbn: p.fqbn,
    libraryPath: p.libs,
    cli: p.cli,
    toolchain: p.compiler,
    esptool: p.esptool,
    gdb: p.gdb,
    openocd: p.openocd,
    libraries: p.libraries.map((l) => l.name + '@' + l.version),
    output: p.out,
  };
}
function compileArgs(p) {
  return [
    p.cli,
    '--config-file',
    p.config,
    'compile',
    '--fqbn',
    p.fqbn,
    '--jobs',
    '4',
    '--libraries',
    p.libs,
    '--build-path',
    join(p.out, 'cache'),
    '--output-dir',
    join(p.out, 'bin'),
    p.sketch,
  ];
}
function serial(port) {
  if (
    typeof port !== 'string' ||
    !/^\/dev\/(cu\.|tty)[a-zA-Z0-9._-]+$/.test(port) ||
    !fs.statSync(port, { throwIfNoEntry: false })?.isCharacterDevice()
  )
    throw Error('Select an available serial port with --port /dev/...');
}
function image(p) {
  const file = join(p.out, 'bin', path.basename(p.sketch) + '.ino.bin');
  const table = fs.readFileSync(join(p.out, 'cache', 'partitions.csv'), 'utf8');
  const rows = table
    .split(/\r?\n/)
    .map((line) => line.split(',').map((col) => col.trim()))
    .filter((row) => row[0] === 'app0');
  const [, type, sub, offset, size] = rows[0] || [];
  if (
    rows.length !== 1 ||
    type !== 'app' ||
    sub !== 'ota_0' ||
    Number(offset) !== 0x10000 ||
    Number(size) !== 0x300000
  )
    throw Error('Unexpected app0 partition. Refusing to flash.');
  const bytes = fs.statSync(file).size;
  if (!bytes || bytes > Number(size)) throw Error('Missing or oversized application');
  return { file, bytes, offset: '0x10000', capacity: Number(size) };
}
function uploadArgs(p, port) {
  const app = image(p);
  return [
    p.esptool,
    '--chip',
    'esp32s3',
    '--port',
    port,
    '--baud',
    '921600',
    '--before',
    'default-reset',
    '--after',
    'hard-reset',
    'write-flash',
    app.offset,
    app.file,
  ];
}
async function run(config, dir, { build, flash, port, offline, log, generate }) {
  const p = plan(config, dir),
    d = config.device;
  if (port !== undefined) {
    if (!d.application) throw Error('Configure device.application for app-only updates');
    serial(port);
  }
  await install(p, { offline, log });
  if (generate) await generate();
  if (d.prepare) await build(d.prepare);
  await build(compileArgs(p));
  const debugTools = join(p.out, 'debug-tools');
  const tools = join(p.data, 'packages', 'esp32', 'tools');
  if (!fs.lstatSync(debugTools, { throwIfNoEntry: false }))
    fs.symlinkSync(tools, debugTools, 'dir');
  else if (fs.readlinkSync(debugTools) !== tools)
    throw Error('Debug tool link points to a different toolchain: ' + debugTools);
  if (d.application) image(p);
  if (port !== undefined) {
    serial(port);
    await flash(uploadArgs(p, port));
  }
  return describe(p);
}
module.exports = {
  plan,
  validate,
  ready,
  install,
  profile,
  describe,
  compileArgs,
  uploadArgs,
  image,
  run,
  serial,
};
