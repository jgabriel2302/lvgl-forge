'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createNativeSnapshot, bitmap } = require('../src/native-snapshot.cjs');
const { compile } = require('../src/compiler.cjs');

test('webview bitmap uses padded top-down BGR rows', () => {
  const pixels = Buffer.from([255, 0, 0, 0, 0, 255]);
  const image = bitmap(Buffer.concat([Buffer.from('P6\n1 2\n255\n'), pixels]), 1, 2);
  assert.equal(image.readInt32LE(22), -2);
  assert.equal(image.readUInt32LE(2), image.length);
  assert.deepEqual([...image.subarray(54)], [0, 0, 255, 0, 255, 0, 0, 0]);
  assert.throws(() => bitmap(pixels, 1, 2), /Invalid LVGL/);
});

test('native snapshots require workspace trust, configured LVGL and a workspace file', async () => {
  const workspace = { isTrusted: false, getWorkspaceFolder: () => undefined };
  const env = {};
  const view = createNativeSnapshot(
    { workspace, Uri: { file: (f) => f } },
    () => ({ file: 'outside.jsx' }),
    () => assert.fail('must not render'),
    env,
  );
  await assert.rejects(view.show(), /trusted workspace/);
  workspace.isTrusted = true;
  await assert.rejects(view.show(), /LVGL_ROOT and LVGL_LIB/);
  env.LVGL_ROOT = '/lvgl';
  env.LVGL_LIB = '/liblvgl.a';
  await assert.rejects(view.show(), /workspace folder/);
});

test(
  'native frame displays in a script-free panel with no file permissions',
  {
    skip: !(process.env.LVGL_ROOT && process.env.LVGL_LIB),
  },
  async () => {
    let disposed = false;
    const panel = {
      webview: {},
      onDidDispose() {},
      dispose() {
        disposed = true;
      },
    };
    const vscode = {
      workspace: { isTrusted: true, getWorkspaceFolder: () => ({}) },
      Uri: { file: (f) => f },
      ProgressLocation: { Notification: 1 },
      ViewColumn: { Beside: 2 },
      window: {
        withProgress: (_, cb) => cb(),
        createWebviewPanel(type, title, column, options) {
          assert.deepEqual(options, { enableScripts: false, localResourceRoots: [] });
          return panel;
        },
      },
    };
    const path = require('node:path');
    const example = path.join(__dirname, '../examples/hardware');
    const read = (name) => require('node:fs').readFileSync(path.join(example, name), 'utf8');
    const view = createNativeSnapshot(
      vscode,
      () => ({ file: path.join(example, 'index.tsx') }),
      (file) => compile(read('index.tsx'), read, file, JSON.parse(read('device-forge.json'))),
    );
    assert.equal(await view.show(), true);
    assert.match(panel.webview.html, /data:image\/bmp;base64,Qk/);
    assert.match(panel.webview.html, /240 × 240/);
    assert.doesNotMatch(panel.webview.html, /<script/);
    view.dispose();
    assert.ok(disposed);
  },
);
