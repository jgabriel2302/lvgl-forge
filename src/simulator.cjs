'use strict';

const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const run = require('node:util').promisify(execFile);

function integer(name, value, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer from ${min} to ${max}`);
  }
}

function validate({ width = 480, height = 480, ticks = 0, output, click }) {
  integer('width', width, 1, 4096);
  integer('height', height, 1, 4096);
  integer('ticks', ticks, 0, 60000);
  if (click !== undefined) {
    integer('click.x', click?.x, 0, width - 1);
    integer('click.y', click?.y, 0, height - 1);
  }
  if (!output || path.extname(output).toLowerCase() !== '.ppm') {
    throw new Error('Specify an output file ending in .ppm');
  }
}

// This runs native code. Only call with trusted, locally generated sources.
async function simulate(dir, options = {}) {
  validate(options);
  const {
    width = 480,
    height = 480,
    ticks = 0,
    output,
    click,
    root = process.env.LVGL_ROOT,
    lib = process.env.LVGL_LIB,
  } = options;
  if (!root || !lib) throw new Error('Set LVGL_ROOT and LVGL_LIB for the native LVGL simulator');
  const source = path.resolve(dir);
  const target = path.resolve(output);
  const files = await fs.readdir(source);
  if (!files.includes('ui.c') || !files.includes('ui.h')) {
    throw new Error('Compile the UI first. Expected ui.c and ui.h in ' + source);
  }
  const sources = ['ui.c', ...(files.includes('app.c') ? ['app.c'] : [])];
  const ui = await fs.readFile(path.join(source, 'ui.c'), 'utf8');
  const fonts = new Set(['20', '24']);
  for (const match of ui.matchAll(/^#if !LV_FONT_MONTSERRAT_([0-9]{1,2})$/gm)) fonts.add(match[1]);
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'device-forge-sim-'));
  try {
    const binary = path.resolve(cwd, process.platform === 'win32' ? 'sim.exe' : 'sim');
    const cc = process.env.CC || 'cc';
    await run(
      cc,
      [
        '-std=c99',
        '-Wall',
        '-DLV_CONF_SKIP',
        ...[...fonts].map((size) => `-DLV_FONT_MONTSERRAT_${size}=1`),
        '-I' + path.resolve(root),
        '-I' + source,
        path.join(__dirname, 'simulator.c'),
        ...sources.map((file) => path.join(source, file)),
        path.resolve(lib),
        '-lm',
        '-o',
        binary,
      ],
      { cwd, timeout: 60000 },
    );
    const args = [width, height, ticks];
    if (click) args.push(click.x, click.y);
    await run(binary, args.map(String), { cwd, timeout: 30000 });
    const frame = path.join(cwd, 'frame.ppm');
    const { size: bytes } = await fs.stat(frame);
    if (bytes !== width * height * 3 + Buffer.byteLength(`P6\n${width} ${height}\n255\n`)) {
      throw new Error('Incomplete native framebuffer');
    }
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(frame, target);
    return { width, height, ticks, output: target, bytes };
  } finally {
    await fs.rm(cwd, { force: true, recursive: true });
  }
}

module.exports = { simulate, validate };
