'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { simulate } = require('./simulator.cjs');

// The webview understands BMP directly. A negative height keeps the top-down PPM row order.
function bitmap(ppm, width, height) {
  const header = Buffer.from(`P6\n${width} ${height}\n255\n`);
  if (
    ppm.length !== header.length + width * height * 3 ||
    !ppm.subarray(0, header.length).equals(header)
  ) {
    throw Error('Invalid LVGL framebuffer');
  }
  const stride = (width * 3 + 3) & ~3;
  const bmp = Buffer.alloc(54 + stride * height);
  bmp.write('BM');
  bmp.writeUInt32LE(bmp.length, 2);
  bmp.writeUInt32LE(54, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeUInt32LE(width, 18);
  bmp.writeInt32LE(-height, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  let src = header.length;
  for (let y = 0; y < height; y++) {
    let dst = 54 + stride * y;
    for (let x = 0; x < width; x++, src += 3, dst += 3) {
      bmp[dst] = ppm[src + 2];
      bmp[dst + 1] = ppm[src + 1];
      bmp[dst + 2] = ppm[src];
    }
  }
  return bmp;
}

async function snapshot(result, root, lib) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'device-forge-snapshot-'));
  try {
    const files = { 'ui.c': result.code, 'ui.h': result.header, ...result.modules };
    for (const [name, content] of Object.entries(files)) {
      if (name === 'native.json') continue;
      if (!/^[a-zA-Z0-9_-]+\.[ch]$/.test(name)) throw Error('Invalid native module filename');
      await fs.writeFile(path.join(dir, name), content, { flag: 'wx' });
    }
    const { width, height } = result.root.style;
    const output = path.join(dir, 'frame.ppm');
    await simulate(dir, { width, height, output, root, lib });
    const data = bitmap(await fs.readFile(output), width, height).toString('base64');
    return `<!doctype html><html><head>
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
      <style>body{display:grid;place-content:center;text-align:center;min-height:96vh}
      img{max-width:100%;height:auto;image-rendering:pixelated}</style></head>
      <body><img alt="Native LVGL frame" src="data:image/bmp;base64,${data}">
      <p>LVGL · ${width} × ${height} · RGB565</p></body></html>`;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function createNativeSnapshot(vscode, current, render, env = process.env) {
  const { window, workspace, Uri } = vscode;
  let panel,
    running = false,
    disposed = false;
  return {
    async show() {
      if (!workspace.isTrusted) throw Error('Native LVGL simulation requires a trusted workspace.');
      const { LVGL_ROOT: root, LVGL_LIB: lib } = env;
      if (!root || !lib) {
        throw Error(
          'Set LVGL_ROOT and LVGL_LIB in the environment and restart VS Code to render native snapshots.',
        );
      }
      const { file } = current();
      if (!workspace.getWorkspaceFolder(Uri.file(file)))
        throw Error('Open the UI inside a trusted workspace folder.');
      if (running) throw Error('A native LVGL render is already running.');
      running = true;
      try {
        const html = await window.withProgress(
          {
            location: vscode.ProgressLocation.Notification,
            title: 'Device Forge · Rendering native LVGL frame',
          },
          () => snapshot(render(file), root, lib),
        );
        if (disposed) return;
        if (!panel) {
          panel = window.createWebviewPanel(
            'deviceForge.nativeSnapshot',
            'Device Forge · Native LVGL',
            vscode.ViewColumn.Beside,
            { enableScripts: false, localResourceRoots: [] },
          );
          panel.onDidDispose(() => {
            panel = undefined;
          });
        } else panel.reveal();
        panel.webview.html = html;
        return true;
      } finally {
        running = false;
      }
    },
    dispose() {
      disposed = true;
      panel?.dispose();
    },
  };
}

module.exports = { createNativeSnapshot, bitmap };
