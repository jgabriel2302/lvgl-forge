'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const cli = path.join(__dirname, '../src/cli.cjs');
const interval = path.join(__dirname, '../examples/interval.jsx');
const source = '<screen width="120" height="80"><label>OK</label></screen>';
const native = {
  skip: !(process.env.LVGL_ROOT && process.env.LVGL_LIB) && 'Set LVGL_ROOT and LVGL_LIB',
  timeout: 120000,
};

function project(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-simulate-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // A private temp folder exposes leftovers without seeing other processes.
  const tmp = path.join(dir, 'tmp');
  const ui = path.join(dir, 'ui');
  fs.mkdirSync(tmp);
  fs.mkdirSync(ui);
  fs.writeFileSync(path.join(ui, 'index.html'), source);
  const run = (args, env = {}) => {
    const result = spawnSync(process.execPath, [cli, 'simulate', ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp, ...env },
    });
    assert.ifError(result.error);
    return result;
  };
  const untouched = () => {
    assert.deepEqual(fs.readdirSync(dir).sort(), ['tmp', 'ui']);
    assert.deepEqual(fs.readdirSync(ui), ['index.html']);
    assert.deepEqual(fs.readdirSync(tmp), []);
  };
  return { dir, ui, tmp, run, untouched };
}
function success(result) {
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
function failure(result, message) {
  assert.equal(result.status, 1, result.stdout);
  assert.equal(result.stdout, '');
  assert.match(JSON.parse(result.stderr).error, message);
}

test('simulate --dry-run reports defaults without writing or needing LVGL', (t) => {
  const { ui, run, untouched } = project(t);
  const env = { LVGL_ROOT: '', LVGL_LIB: '', CC: 'missing-compiler' };
  assert.deepEqual(success(run([ui, '--dry-run', '--json'], env)), {
    width: 120,
    height: 80,
    output: path.join(ui, 'generated/frame.ppm'),
    ticks: 0,
    dryRun: true,
  });
  untouched();
});

test('simulate --dry-run reports output, --ticks and --click', (t) => {
  const { ui, run, untouched } = project(t);
  const args = [ui, 'out/frame.ppm', '--ticks', '2500', '--click', '12,34', '--dry-run', '--json'];
  const { output, ...rest } = success(run(args));
  assert.ok(path.isAbsolute(output));
  assert.ok(output.endsWith(path.join('out', 'frame.ppm')));
  assert.deepEqual(rest, {
    width: 120,
    height: 80,
    ticks: 2500,
    click: { x: 12, y: 34 },
    dryRun: true,
  });
  assert.deepEqual(success(run([ui, '--click=0,0', '--dry-run', '--json'])).click, { x: 0, y: 0 });
  untouched();
});

test('simulate rejects malformed --ticks and --click', (t) => {
  const { ui, run, untouched } = project(t);
  for (const option of [
    '--ticks=-1',
    '--ticks=1.5',
    '--ticks=soon',
    '--ticks=',
    '--click=12',
    '--click=1,2,3',
    '--click=-1,2',
    '--click=1, 2',
    '--click=',
  ])
    failure(run([ui, option, '--json']), /Expected --ticks N and --click X,Y/);
  untouched();
});

test('simulate rejects values outside the simulator limits', (t) => {
  const { ui, run, untouched } = project(t);
  for (const [args, message] of [
    [['--ticks', '60001'], /ticks must be an integer from 0 to 60000/],
    [['--click', '120,0'], /click\.x must be an integer from 0 to 119/],
    [['--click', '0,80'], /click\.y must be an integer from 0 to 79/],
    [['frame.png'], /\.ppm/],
  ])
    for (const mode of [[], ['--dry-run']])
      failure(run([ui, ...args, ...mode, '--json']), message);
  untouched();
});

test('simulate rejects extra arguments and options of other commands', (t) => {
  const { ui, run, untouched } = project(t);
  failure(run([ui, 'a.ppm', 'b.ppm', '--json']), /simulate \[project\]/);
  failure(run([ui, '--port', 'test', '--json']), /simulate \[project\]/);
  for (const option of ['--ticks=1', '--click=1,1']) {
    const result = spawnSync(process.execPath, [cli, 'validate', ui, option, '--json'], {
      encoding: 'utf8',
    });
    failure(result, /simulate \[project\]/);
  }
  untouched();
});

test('simulate explains missing LVGL settings and cleans up', (t) => {
  const { ui, run, untouched } = project(t);
  failure(run([ui, '--json'], { LVGL_ROOT: '', LVGL_LIB: '' }), /Set LVGL_ROOT and LVGL_LIB/);
  untouched();
});

test('simulate renders PPM frames that respond to --click and --ticks', native, (t) => {
  const { dir, tmp, run } = project(t);
  const render = (name, ...args) => {
    const report = success(run([interval, name, ...args, '--json']));
    const image = fs.readFileSync(path.join(dir, name));
    const header = Buffer.from(`P6\n${report.width} ${report.height}\n255\n`);
    assert.deepEqual(image.subarray(0, header.length), header);
    assert.equal(image.length, header.length + report.width * report.height * 3);
    assert.equal(report.bytes, image.length);
    assert.equal(fs.realpathSync(report.output), fs.realpathSync(path.join(dir, name)));
    return { report, image };
  };
  const idle = render('idle.ppm', '--ticks', '500');
  const running = render('out/running.ppm', '--ticks', '500', '--click', '240,340');
  const later = render('later.ppm', '--ticks', '2500', '--click', '240,340');
  assert.equal(idle.report.ticks, 500);
  assert.equal(later.report.ticks, 2500);
  assert.ok(new Set(idle.image.subarray(15)).size > 1, 'Expected a non-uniform frame');
  assert.ok(!idle.image.equals(running.image), 'Expected the click to change the frame');
  assert.ok(!running.image.equals(later.image), 'Expected time to change the frame');
  assert.deepEqual(fs.readdirSync(tmp), []);
});
