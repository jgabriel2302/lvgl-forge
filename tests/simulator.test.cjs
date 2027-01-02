'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { compile } = require('../src/compiler.cjs');
const { simulate } = require('../src/simulator.cjs');

const native = { skip: !(process.env.LVGL_ROOT && process.env.LVGL_LIB) };

test('native simulator rejects oversized frames, invalid clicks and output paths', async () => {
  const output = 'frame.ppm';
  await assert.rejects(simulate('.', { width: 4097, output }), /width/);
  await assert.rejects(simulate('.', { height: 0, output }), /height/);
  await assert.rejects(simulate('.', { ticks: -1, output }), /ticks/);
  await assert.rejects(simulate('.', { click: { x: 480, y: 1 }, output }), /click.x/);
  await assert.rejects(simulate('.', { output: 'ui.c' }), /ppm/);
  await assert.rejects(simulate('.', { root: '', lib: '', output }), /LVGL_ROOT/);
});

async function withUI(source, file, check) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'forge simulator test '));
  try {
    const { header, code } = compile(source, undefined, file);
    await fs.writeFile(path.join(dir, 'ui.h'), header);
    await fs.writeFile(path.join(dir, 'ui.c'), code);
    const output = path.join(dir, 'frame.ppm');
    await check(async (options) => {
      const result = await simulate(dir, { output, ...options });
      const image = await fs.readFile(output);
      assert.equal(image.length, result.bytes);
      return image;
    });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('LVGL partial flush preserves RGB565 pixels across rows', native, async () => {
  await withUI('<screen style="background-color:#ff0080"></screen>', 'solid.html', async render => {
    const image = await render({ width: 101, height: 93 });
    const header = Buffer.from('P6\n101 93\n255\n');
    assert.deepEqual(image.subarray(0, header.length), header);
    assert.deepEqual(image.subarray(header.length), Buffer.alloc(101 * 93 * 3, Buffer.from([255, 0, 132])));
  });
});

test('native pointer click starts an LVGL timer that changes the framebuffer', native, async () => {
  const source = await fs.readFile(path.join(__dirname, '../examples/interval.jsx'), 'utf8');
  await withUI(source, 'interval.jsx', async render => {
    const click = { x: 240, y: 340 };
    const idle = await render({ ticks: 500 });
    const running = await render({ ticks: 500, click });
    const later = await render({ ticks: 2500, click });
    assert.ok(!idle.equals(running));
    assert.ok(!running.equals(later));
  });
});
