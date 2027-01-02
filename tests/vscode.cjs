'use strict';
// Run only against a disposable single-folder fixture with no generated outputs.
const vscode = require('vscode');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, label) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await delay(100);
  }
  throw Error('Timed out waiting for ' + label);
}
exports.run = async () => {
  const { window, workspace, languages, tasks, Uri } = vscode;
  const root = workspace.workspaceFolders[0].uri.fsPath;
  assert.ok(fs.existsSync(path.join(root, '.forge-test')));
  assert.ok(!fs.existsSync(path.join(root, 'generated')));
  const entry = Uri.file(path.join(root, 'index.html'));
  await until(
    () => window.tabGroups.all.some((g) => g.tabs.some((t) => t.label === 'Device Forge Preview')),
    'auto preview',
  );
  const adapter = path.join(root, 'driver.h');
  fs.writeFileSync(adapter, '#pragma once\nstatic inline void turn(void *ctx, int32_t n) {}');
  const serviceFile = path.join(root, 'service.ts');
  fs.writeFileSync(serviceFile, "importNative('./driver.h',{delta:{'motor.turn':'turn'}});");
  const service = await workspace.openTextDocument(Uri.file(serviceFile));
  const links = await vscode.commands.executeCommand(
    'vscode.executeDefinitionProvider',
    service.uri,
    service.positionAt(service.getText().lastIndexOf('turn')),
  );
  assert.ok(
    links.some(
      (link) =>
        (link.uri ?? link.targetUri).fsPath === adapter &&
        (link.range ?? link.targetRange).start.line === 1,
    ),
    'F12 opens the native adapter',
  );
  const doc = await workspace.openTextDocument(
    Uri.file(path.join(root, 'components/item.forge.html')),
  );
  const editor = await window.showTextDocument(doc);
  const errors = () => languages.getDiagnostics(entry).filter((d) => d.source === 'device-forge');
  const change = async (from, to) => {
    const i = doc.getText().indexOf(from);
    assert.ok(i >= 0);
    assert.ok(
      await editor.edit((edit) =>
        edit.replace(new vscode.Range(doc.positionAt(i), doc.positionAt(i + from.length)), to),
      ),
    );
  };
  await change('background-color: #60F3D0', 'display: invalid');
  await until(() => errors().length > 0, 'diagnostics');
  await change('display: invalid', 'background-color: #123456');
  await until(() => errors().length === 0, 'recovery');
  assert.ok(doc.isDirty);
  const brand = fs.readFileSync(path.join(root, '.forge-test'), 'utf8').trim();
  const commands = await vscode.commands.getCommands();
  for (const action of ['preview', 'compile'])
    assert.ok(commands.includes(brand + 'Forge.' + action));
  for (const name of [
    'verify',
    'verifyFirmware',
    'simulate',
    'upload',
    'verifyProject',
    'debugDevice',
    'telemetry',
    'refreshPorts',
    'startDebugger',
  ])
    assert.ok(commands.includes('deviceForge.' + name));
  assert.equal(await vscode.commands.executeCommand('deviceForge.verifyProject'), true);
  assert.ok(!fs.existsSync(path.join(root, 'generated')));
  const list = await tasks.fetchTasks({ type: brand + 'Forge' });
  assert.ok(list.length, 'build task missing');
  await vscode.commands.executeCommand('workbench.action.tasks.build');
  const read = (name) => fs.readFileSync(path.join(root, 'generated', name), 'utf8');
  await until(() => fs.existsSync(path.join(root, 'generated/preview.html')), 'build');
  assert.match(read('ui.c'), /0x123456/);
  assert.match(read('ui.h'), /forge_create_screen/);
  assert.match(read('preview.html'), /#123456/);

  if (process.env.LVGL_ROOT && process.env.LVGL_LIB) {
    assert.equal(await vscode.commands.executeCommand('deviceForge.simulate'), true);
    console.log('Native snapshot integration passed');
  }
  for (const view of ['devices', 'interface', 'firmware', 'debug']) {
    assert.ok(commands.includes('deviceForge.' + view + '.focus'), 'missing view ' + view);
    await vscode.commands.executeCommand('deviceForge.' + view + '.focus');
  }
  console.log('Device Forge VS Code integration passed');
};
