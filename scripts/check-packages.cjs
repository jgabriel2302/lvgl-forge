'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'forge-pack-'));
const { version } = require('../package.json');
const tar = (name) => path.resolve(__dirname, '../dist', name + '-' + version + '.tgz');
const node = (...args) => execFileSync(process.execPath, args, { cwd: dir, encoding: 'utf8' });
try {
  fs.writeFileSync(path.join(dir, 'package.json'), '{"private":true}');
  node(
    process.env.npm_execpath,
    'install',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--no-package-lock',
    tar('device-forge'),
    tar('create-device-forge'),
  );
  function bin(name, ...args) {
    if (process.platform !== 'win32')
      return execFileSync(path.join(dir, 'node_modules/.bin', name), args, {
        cwd: dir,
        encoding: 'utf8',
      });
    const pkg =
      name === 'tsc' ? 'typescript' : name === 'create-device-forge' ? name : 'device-forge';
    const root = path.join(dir, 'node_modules', pkg);
    assert.ok(fs.existsSync(path.join(dir, 'node_modules/.bin', name + '.cmd')));
    return node(path.join(root, require(path.join(root, 'package.json')).bin[name]), ...args);
  }
  node(
    '-e',
    "const api=require('device-forge');for(const fn of ['compile','parse','preview'])require('node:assert').equal(typeof api[fn],'function')",
  );
  for (const name of ['device-forge', 'lvgl-forge'])
    assert.equal(JSON.parse(bin(name, '--version', '--json')).version, version);
  const cli = (...args) => bin('device-forge', ...args);
  const { templates, targets, languages } = JSON.parse(cli('templates'));
  assert.equal(templates.length, 4);
  const pkgRoot = path.join(dir, 'node_modules', 'device-forge');
  for (const f of [
    'src/simulator.c',
    'src/scheduler.cjs',
    'docs/components.md',
    'src/project.schema.json',
  ]) {
    assert.ok(fs.statSync(path.join(pkgRoot, f)).size);
  }
  cli('compile', path.join(pkgRoot, 'examples/hardware'), path.join(dir, 'sdk'));
  for (const h of ['forge_hardware.h', 'forge_tasks.h'])
    assert.ok(fs.statSync(path.join(dir, 'sdk', h)).size);
  console.log('OK hardware SDK');
  for (const language of languages)
    for (const [i, t] of templates.entries()) {
      const project = t + '-' + language;
      const args = [
        project,
        '--yes',
        '--language',
        language,
        '--template',
        t,
        '--target',
        targets[i],
      ];
      if (language === 'tsx') cli('init', ...args);
      else bin('create-device-forge', ...args);
      assert.equal(
        require(path.join(dir, project, 'package.json')).devDependencies['device-forge'],
        version,
      );
      if (language === 'tsx') bin('tsc', '--noEmit', '-p', project);
      cli('validate', project);
      if (targets[i] === 'esp32-s3') {
        cli('install', project, '--dry-run', '--json');
        cli('verify', project, '--dry-run');
        cli('compile', project);
      } else cli('build', project);
      for (const file of ['ui.h', 'ui.c', 'preview.html'])
        assert.ok(fs.statSync(path.join(dir, project, 'generated', file)).size);
      console.log('OK', project);
    }
} catch (e) {
  console.error(String(e.stdout || '').slice(0, 1200));
  throw e;
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
