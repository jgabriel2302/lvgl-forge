'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { manage } = require('../src/components-manager.cjs');
const { compile, preview } = require('../src/compiler.cjs');

function project(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-components-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = (name) => path.join(dir, name);
  function pkg(name, dependencies = {}, props = {}) {
    const source = './packages/' + name;
    fs.mkdirSync(file(source), { recursive: true });
    const manifest = { name, version: '1.0.0', entry: name + '.tsx', dependencies, ...props };
    fs.writeFileSync(file(source + '/forge-component.json'), JSON.stringify(manifest));
    fs.writeFileSync(
      file(source + '/' + name + '.tsx'),
      name === 'Panel'
        ? 'import Mark from "../Mark/Mark.tsx"; export default function Panel({}){return <Mark/>}'
        : 'export default function ' + name + '({}){return <label>Ready</label>}',
    );
    return source;
  }
  return { file, pkg, run: (...args) => manage(dir, args).components };
}

test('install local components, compile a transitive TSX import and restore from lock', (t) => {
  const { file, pkg, run } = project(t);
  pkg('Mark');
  const source = pkg('Panel', { Mark: '1.0.0' });
  const result = run('add', source);
  assert.deepEqual(
    result.map((p) => [p.name, p.direct]),
    [
      ['Mark', false],
      ['Panel', true],
    ],
  );
  assert.match(result[0].integrity, /^sha256-/);
  assert.deepEqual(run('verify'), result);
  fs.rmSync(file('components'), { recursive: true });
  assert.equal(run('list')[0].installed, false);
  assert.throws(() => run('verify'), /Missing installed/);
  assert.deepEqual(run('install'), result);
  const entry =
    'import Panel from "' +
    result[1].entry +
    '"; export default function App(){return <screen><Panel/></screen>}';
  const built = compile(entry, (name) => fs.readFileSync(file(name), 'utf8'), file('index.tsx'));
  assert.match(built.code, /lv_label_set_text\(obj_1, "Ready"\)/);
  assert.match(preview(built.root), />Ready</);
  assert.throws(() => run('remove', 'Mark'), /Not a direct/);
  assert.deepEqual(run('remove', 'Panel'), []);
  assert.deepEqual(fs.readdirSync(file('components')), []);
});

test('direct installs survive removal of a dependent', (t) => {
  const { file, pkg, run } = project(t);
  const source = pkg('Mark');
  run('add', pkg('Panel', { Mark: '1.0.0' }));
  run('add', source);
  run('remove', 'Panel');
  assert.deepEqual(fs.readdirSync(file('components')), ['Mark']);
});

test('rejects cycles, conflicting versions, scripts and unmanaged destinations before copying', (t) => {
  const { file, pkg, run } = project(t);
  pkg('Mark', { Panel: '1.0.0' });
  assert.throws(() => run('add', pkg('Panel', { Mark: '1.0.0' })), /Circular/);
  assert.throws(() => run('add', pkg('Panel', { Mark: '2.0.0' })), /Expected component/);
  assert.throws(
    () => run('add', pkg('Panel', {}, { scripts: { install: 'exit 1' } })),
    /Unsupported/,
  );
  assert.equal(fs.existsSync(file('components')), false);
  pkg('Mark');
  fs.mkdirSync(file('components/panel'), { recursive: true });
  assert.throws(() => run('add', pkg('Panel', { Mark: '1.0.0' })), /already exists/);
  assert.deepEqual(fs.readdirSync(file('components')), ['panel']);
});

test('local edits, source drift and lock tampering never overwrite project files', (t) => {
  const { file, pkg, run } = project(t);
  run('add', pkg('Mark'));
  const dest = file('components/Mark/Mark.tsx');
  fs.writeFileSync(dest, 'mine');
  for (const args of [['remove', 'Mark'], ['install'], ['verify']]) {
    assert.throws(() => run(...args), /modified/);
  }
  assert.equal(fs.readFileSync(dest, 'utf8'), 'mine');
  fs.appendFileSync(file('packages/Mark/Mark.tsx'), 'changed');
  assert.throws(() => run('install'), /lockfile changed/);
  const lock = file('device-forge.components.lock.json');
  fs.writeFileSync(lock, fs.readFileSync(lock, 'utf8').replace('packages/Mark', '../Mark'));
  assert.throws(() => run('install'), /inside the project/);
});

test('rejects path escapes, link traversal and symlink destinations', (t) => {
  const { file, pkg, run } = project(t);
  const source = pkg('Mark');
  for (const unsafe of ['../Mark', 'packages/../Mark', file(source), 'components/Mark']) {
    assert.throws(() => run('add', unsafe), /inside the project/);
  }
  fs.symlinkSync(file('packages'), file('alias'), 'dir');
  assert.throws(() => run('add', 'alias/Mark'), /without links/);
  fs.symlinkSync(file('packages'), file('components'), 'dir');
  assert.throws(() => run('add', source), /without links/);
  fs.symlinkSync(file('packages/Mark/Mark.tsx'), file('packages/Mark/Other.tsx'));
  assert.throws(() => run('add', source), /regular file without links/);
});

test('remove absent copies after a clean checkout, leaving unrelated components intact', (t) => {
  const { file, pkg, run } = project(t);
  run('add', pkg('Mark'));
  fs.rmSync(file('components/Mark'), { recursive: true });
  fs.writeFileSync(file('components/MyWidget.tsx'), 'kept');
  assert.deepEqual(run('remove', 'Mark'), []);
  assert.equal(fs.readFileSync(file('components/MyWidget.tsx'), 'utf8'), 'kept');
});

test('packaged CLI manages a project in its working directory and rejects unsupported flags without writes', (t) => {
  const { execFileSync, spawnSync } = require('node:child_process');
  const { file, pkg } = project(t);
  const root = path.resolve(__dirname, '..');
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-package-'));
  t.after(() => fs.rmSync(stage, { recursive: true, force: true }));
  // Exercise the file list shipped by npm without contacting a registry or running hooks.
  const npm = process.env.npm_execpath?.endsWith('npm-cli.js')
    ? [process.execPath, process.env.npm_execpath]
    : ['npm'];
  const [packed] = JSON.parse(
    execFileSync(
      npm[0],
      [
        ...npm.slice(1),
        'pack',
        '--json',
        '--offline',
        '--ignore-scripts',
        '--pack-destination',
        stage,
      ],
      {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, npm_config_cache: path.join(stage, 'cache') },
      },
    ),
  );
  assert.ok(packed.files.some((f) => f.path === 'src/components-manager.cjs'));
  execFileSync('tar', ['-xzf', packed.filename], { cwd: stage });
  const published = path.join(stage, 'package');
  const bin = require(path.join(published, 'package.json')).bin;
  function cli(command, args, fails = false) {
    const p = spawnSync(process.execPath, [path.join(published, bin[command]), ...args], {
      cwd: file('.'),
      encoding: 'utf8',
      env: { ...process.env, NODE_PATH: path.join(root, 'node_modules') },
    });
    if (fails) {
      assert.notEqual(p.status, 0);
      assert.equal(p.stdout, '');
      assert.match(JSON.parse(p.stderr).error, /components/i);
      return;
    }
    assert.equal(p.status, 0, p.stderr);
    return JSON.parse(p.stdout);
  }
  const components = (...args) => cli('device-forge', ['components', ...args, '--json']);
  pkg('Mark');
  const source = pkg('Panel', { Mark: '1.0.0' });
  cli('device-forge', ['components', 'add', source, '--dry-run', '--json'], true);
  assert.deepEqual(fs.readdirSync(file('.')), ['packages']);
  const result = components('add', source);
  assert.equal(result.components[1].entry, './components/Panel/Panel.tsx');
  assert.equal(result.components[0].direct, false);
  assert.deepEqual(cli('lvgl-forge', ['--json', 'components', 'list']), result);
  cli('device-forge', ['components', 'remove', 'Panel', '--dry-run', '--json'], true);
  assert.deepEqual(components('verify'), result);
  fs.rmSync(file('components'), { recursive: true });
  assert.deepEqual(components('install'), result);
  fs.writeFileSync(
    file('index.tsx'),
    'import Panel from "./components/Panel/Panel.tsx"; export default function App(){return <screen><Panel/></screen>}',
  );
  assert.equal(cli('device-forge', ['validate', 'index.tsx', '--json']).valid, true);
  assert.deepEqual(components('remove', 'Panel').components, []);
});
