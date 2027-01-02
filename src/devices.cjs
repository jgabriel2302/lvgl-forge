'use strict';
const vscode = require('vscode');

function register(keep, list, connection, isBusy) {
  const views = new Map();
  let ports = [],
    selected,
    state = 'Disconnected';
  function refresh(...ids) {
    for (const id of ids) {
      const { tree, change } = views.get(id);
      const port = selected || connection()?.port;
      if (id === 'devices') tree.description = port?.replace(/^\/dev\/cu\./, '');
      if (id === 'debug') tree.description = connection() ? state : undefined;
      if (id === 'firmware') tree.description = isBusy() ? 'Busy' : undefined;
      change.fire(undefined);
    }
  }
  const item = (label, icon, command, description, args = []) => {
    const row = new vscode.TreeItem(label);
    row.iconPath = new vscode.ThemeIcon(icon);
    if (command) row.command = { command: 'deviceForge.' + command, title: label, arguments: args };
    row.description = description;
    return row;
  };
  function scan(force = false) {
    const next = list();
    if (force || next.join() !== ports.join()) {
      ports = next;
      if (!ports.includes(selected) && selected !== connection()?.port) selected = undefined;
      refresh('devices');
    }
  }
  function select(port) {
    if (!list().includes(port)) throw Error('Port unavailable. Refresh USB ports.');
    selected = port;
    refresh('devices');
  }
  function section(id, getChildren) {
    const change = new vscode.EventEmitter();
    keep(change);
    const tree = vscode.window.createTreeView('deviceForge.' + id, {
      treeDataProvider: {
        onDidChangeTreeData: change.event,
        getTreeItem: (row) => row,
        getChildren,
      },
    });
    views.set(id, { tree, change });
    keep(tree);
    return tree;
  }
  const tree = section('devices', () => {
    const active = connection();
    const target = selected || active?.port;
    const rows = ports.map((port) =>
      item(
        port,
        port === target ? 'check' : 'plug',
        'selectPort',
        port === active?.port ? state : port === target ? 'Selected' : '',
        [port],
      ),
    );
    if (!ports.length) rows.push(item('No USB ports detected', 'info'));
    if (target && !ports.includes(target))
      rows.push(item(target, 'warning', undefined, 'Unavailable'));
    return rows;
  });
  section('interface', () => [
    item('Open Preview', 'open-preview', 'preview'),
    item('Verify UI', 'check', 'verify'),
    item('Compile to C', 'tools', 'compile'),
  ]);
  section('firmware', () => [
    item('Verify', 'check', 'verifyProject'),
    item('Upload', 'cloud-upload', 'upload'),
    item('Build Output', 'output', 'showOutput'),
  ]);
  section('debug', () => [
    item('Debug', 'debug-alt', 'debugDevice'),
    item('Start Debugger', 'debug-start', 'startDebugger', 'launch.json'),
    item('USB Telemetry', 'pulse', 'telemetry'),
    ...(connection() ? [item('Disconnect USB', 'debug-disconnect', 'disconnect')] : []),
  ]);
  keep(
    tree.onDidChangeVisibility(({ visible }) => {
      if (visible) scan(true);
    }),
  );
  const timer = setInterval(() => {
    if (tree.visible) scan();
  }, 2000);
  keep({ dispose: () => clearInterval(timer) });
  scan(true);
  return {
    select,
    refresh: () => refresh('firmware'),
    scan,
    get port() {
      return selected || connection()?.port;
    },
    status(msg) {
      if (msg.type === 'usb.status' && state !== msg.state) {
        state = msg.state;
        refresh('devices', 'debug');
      }
    },
  };
}
module.exports = { register };
