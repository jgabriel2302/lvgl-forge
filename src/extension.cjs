'use strict';

const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const { localModules, findEntry } = require('./local-modules.cjs');
const { compile, preview } = require('./compiler.cjs');
const { workspace, window, Uri } = vscode;
const { markers } = require('./board.cjs');

function projectEntry(folder) {
  if (folder?.uri.scheme !== 'file') return;
  if (markers.some((name) => fs.existsSync(path.join(folder.uri.fsPath, name)))) {
    try {
      return findEntry(folder.uri.fsPath);
    } catch {
      return undefined;
    }
  }
}

function openText(file) {
  return workspace.textDocuments
    .find((doc) => doc.uri.scheme === 'file' && doc.uri.fsPath === file)
    ?.getText();
}

function render(file, controls = false) {
  const source = openText(file) ?? fs.readFileSync(file, 'utf8');
  const config = require('./board.cjs').readProject(file, openText);
  const result = compile(source, localModules(file, openText), file, config);
  return {
    ...result,
    html: preview(result.root, {
      projectFile: config?.projectFile,
      peripherals: config?.peripherals,
      simulation: config?.simulation,
      controls,
      devtools: controls,
      labels: config?.telemetry?.labels,
      workspace: require('node:crypto')
        .createHash('sha256')
        .update(file)
        .digest('hex')
        .slice(0, 20),
    }),
  };
}

async function exportUI(entry, project) {
  const target = project
    ? Uri.file(path.join(path.dirname(entry), 'generated'))
    : (
        await window.showOpenDialog({
          canSelectFiles: false,
          canSelectFolders: true,
          canSelectMany: false,
          openLabel: 'Select output directory',
        })
      )?.[0];
  if (!target) return false;
  let result = render(entry);
  const names = ['ui.h', 'ui.c', 'preview.html', ...Object.keys(result.modules ?? {})];
  const files = names.map((name) => Uri.joinPath(target, name));
  // Validate before prompting, and use the latest buffers after confirmation.

  if (files.some((file) => fs.existsSync(file.fsPath))) {
    const reply = await window.showWarningMessage(
      'Replace generated files in ' + target.fsPath + '?',
      { modal: true },
      'Overwrite',
    );
    if (reply !== 'Overwrite') return false;
    result = render(entry);
    if (JSON.stringify(names.slice(3)) !== JSON.stringify(Object.keys(result.modules ?? {})))
      throw Error('Output format changed. Compile again.');
  }
  await workspace.fs.createDirectory(target);
  const contents = [
    result.header,
    result.code,
    result.html,
    ...Object.values(result.modules ?? {}),
  ];
  for (const [i, file] of files.entries()) {
    await workspace.fs.writeFile(file, Buffer.from(contents[i]));
  }
  require('./library-output.cjs').prune(target.fsPath, result.modules);
  void window.showInformationMessage(
    'Device Forge built ' + target.fsPath + ' · Fonts: ' + (result.fonts.join(', ') || 'default'),
  );
  return true;
}

async function report(action) {
  try {
    return await action();
  } catch (error) {
    void window.showErrorMessage('Device Forge: ' + error.message);
    return false;
  }
}

function activate(context) {
  context.subscriptions.push(
    vscode.languages.registerDefinitionProvider(
      { scheme: 'file', language: 'typescript' },
      {
        provideDefinition(document, position) {
          const entry = projectEntry(workspace.getWorkspaceFolder(document.uri));
          if (!entry) return;
          const folder = path.dirname(entry);
          const relative = path.relative(folder, document.uri.fsPath).split(path.sep).join('/');
          try {
            const ref = require('./native-bridge.cjs').definition(
              document.getText(),
              document.offsetAt(position),
              relative,
              localModules(entry, openText),
            );
            if (ref)
              return new vscode.Location(
                Uri.file(path.join(folder, ref.target)),
                new vscode.Position(ref.line, 0),
              );
          } catch {
            return undefined;
          }
        },
      },
    ),
  );
  let panel, entry, timer, lastGood;
  const sources = new Map();
  const telemetry = require('./telemetry.cjs');
  let debugPending = false;
  const usb = telemetry.session((message) => {
    devices.status(message);
    panel?.webview.postMessage(message);
  });
  let picking = false;
  async function connectUSB() {
    if (!panel || !entry || picking || busy || usb.active) return;
    const owner = panel,
      file = entry;
    const { baudRate: baud = 115200, sync } =
      require('./board.cjs').readProject(file, openText)?.telemetry ?? {};
    if (!['darwin', 'linux'].includes(process.platform))
      throw Error('USB telemetry requires a local macOS or Linux extension host.');
    const selectedPort = devices.port;
    const availablePorts = telemetry.ports();
    if (!availablePorts.length) throw Error('No USB serial ports found on the extension host.');
    picking = true;
    try {
      const port =
        selectedPort ||
        (await window.showQuickPick(availablePorts, {
          title: 'USB telemetry · ' + baud + ' baud',
          placeHolder: 'Select a serial port to monitor',
        }));
      if (port && panel === owner && entry === file) {
        const mode = sync
          ? await window.showQuickPick(['Telemetry only', 'Sync navigation and telemetry'], {
              title:
                'USB · ' +
                sync.id +
                ' · Sync allows the preview to control compatible views on this device',
            })
          : 'Telemetry only';
        if (mode && panel === owner && entry === file) {
          devices.select(port);
          usb.start(port, baud, mode.startsWith('Sync') ? sync : undefined);
        }
      }
    } finally {
      picking = false;
    }
  }
  const keep = (item) => context.subscriptions.push(item);
  const folders = workspace.workspaceFolders ?? [];
  const projects = folders.filter((folder) => projectEntry(folder));
  const single = projects.length === 1 ? projects[0] : undefined;
  const diagnostics = vscode.languages.createDiagnosticCollection('device-forge');

  function current() {
    const doc = window.activeTextEditor?.document;
    const project =
      projectEntry(doc && workspace.getWorkspaceFolder(doc.uri)) ?? projectEntry(single);
    if (project) return { file: project, project: true };
    if (
      ['html', 'javascriptreact', 'typescriptreact'].includes(doc?.languageId) &&
      doc.uri.scheme === 'file'
    ) {
      const file = doc.uri.fsPath;
      return {
        file: file.endsWith('.forge.html') ? path.join(path.dirname(file), 'index.html') : file,
        project: false,
      };
    }
    if (entry)
      return {
        file: entry,
        project: !!projectEntry(workspace.getWorkspaceFolder(Uri.file(entry))),
      };
    throw Error('Open a saved Forge HTML, JSX or TSX file or a UI project folder.');
  }

  function refresh() {
    if (!panel) return;
    diagnostics.clear();
    try {
      const result = render(entry, true);
      sources.clear();
      function collect(node) {
        if (node.location) sources.set(node.index, node.location);
        node.children.forEach(collect);
      }
      collect(result.root);
      lastGood = result.html;
      panel.webview.html = lastGood;
      panel.title = 'Device Forge Preview';
    } catch (error) {
      const message = error.message;
      const issue = new vscode.Diagnostic(
        new vscode.Range(
          error.line ?? 0,
          error.character ?? 0,
          error.line ?? 0,
          (error.character ?? 0) + 1,
        ),
        message,
        vscode.DiagnosticSeverity.Error,
      );
      issue.source = 'device-forge';
      diagnostics.set(
        Uri.file(error.sourceFile ? path.join(path.dirname(entry), error.sourceFile) : entry),
        [issue],
      );
      panel.title = 'Device Forge · Invalid source';
      const safe = message.replace(
        /[&<>]/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c],
      );
      const banner =
        '<aside style="position:fixed;inset:0 0 auto;z-index:10;background:#792d29;color:white;padding:8px;overflow-wrap:anywhere">' +
        (lastGood ? 'Last valid preview · ' : '') +
        safe +
        '</aside>';
      const base =
        lastGood ??
        '<html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"></head><body></body></html>';
      panel.webview.html = base.replace('<body>', () => '<body>' + banner);
    }
  }

  function schedule(file) {
    if (
      !entry ||
      (file !== entry &&
        !(
          /\.(?:forge\.html|json|ts|[ch]|[jt]sx)$/.test(file) &&
          file.startsWith(path.dirname(entry) + path.sep)
        ))
    )
      return;
    clearTimeout(timer);
    timer = setTimeout(refresh, 120);
  }

  async function show(file) {
    if (entry !== file) {
      usb.close();
      lastGood = undefined;
    }
    entry = file;
    if (!panel) {
      panel = window.createWebviewPanel(
        'deviceForgePreview',
        'Device Forge Preview',
        { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
        { enableScripts: true, localResourceRoots: [] },
      );
      panel.iconPath = Uri.joinPath(context.extensionUri, 'media', 'icon.png');
      panel.webview.onDidReceiveMessage(async (message) => {
        if (message?.type === 'usb.event') return usb.send(message.event);
        if (message?.type === 'device.verify') return report(() => verifyProject(previewTarget()));
        if (message?.type === 'device.upload')
          return report(() => runDevice(true, previewTarget()));
        if (message?.type === 'usb.ready') {
          if (debugPending) panel.webview.postMessage({ type: 'device.debug' });
          debugPending = false;
          panel.webview.postMessage({ type: 'device.busy', busy });
          return usb.publish();
        }
        if (message?.type === 'usb.connect') return report(connectUSB);
        if (message?.type === 'usb.disconnect') return usb.close();
        if (message?.type !== 'source' || !entry) return;
        const pos = sources.get(message.index);
        if (!pos) return;
        const file = path.join(path.dirname(entry), pos.file);
        try {
          const doc = await workspace.openTextDocument(Uri.file(file));
          await window.showTextDocument(doc, {
            viewColumn: vscode.ViewColumn.One,
            selection: new vscode.Range(pos.line, 0, pos.line, 0),
          });
        } catch (error) {
          window.showErrorMessage(error.message);
        }
      });
      panel.onDidDispose(() => {
        clearTimeout(timer);
        diagnostics.clear();
        panel = entry = lastGood = undefined;
        usb.close();
      });
    } else panel.reveal(panel.viewColumn, true);
    refresh();
  }

  keep({
    dispose() {
      clearTimeout(timer);
      panel?.dispose();
    },
  });
  keep(diagnostics);
  const firmware = require('./firmware.cjs');
  const output = window.createOutputChannel('Device Forge');
  keep(output);
  let busy = false;
  const devices = require('./devices.cjs').register(
    keep,
    () => (['darwin', 'linux'].includes(process.platform) ? telemetry.ports() : []),
    () => usb.connection,
    () => busy,
  );
  function updateBusy(value) {
    busy = value;
    devices.refresh();
    panel?.webview.postMessage({ type: 'device.busy', busy });
  }
  function previewTarget() {
    if (!entry) return current();
    return {
      file: entry,
      project: projectEntry(workspace.getWorkspaceFolder(Uri.file(entry))) === entry,
    };
  }
  function verifyProject(target) {
    const projectConfig = require('./board.cjs').readProject(target.file, openText);
    if (projectConfig?.firmware || projectConfig?.device)
      return runDevice(false, target);
    const result = render(target.file);
    void window.showInformationMessage(
      'Device Forge · UI verified · Fonts: ' + (result.fonts.join(', ') || 'default'),
    );
    return true;
  }
  const action = (name, fn) =>
    keep(
      vscode.commands.registerCommand('deviceForge.' + name, (...args) =>
        report(() => fn(...args)),
      ),
    );
  const nativeSnapshot = require('./native-snapshot.cjs').createNativeSnapshot(vscode, current, render);
  keep(nativeSnapshot);
  action('simulate', () => nativeSnapshot.show());
  action('selectPort', (port) => devices.select(port));
  action('refreshPorts', () => devices.scan(true));
  action('verifyProject', () => verifyProject(current()));
  action('installEnvironment', async () => {
    if (!workspace.isTrusted) throw Error('Installing device tools requires a trusted workspace.');
    checkIdle();
    const { file } = current();
    const project = require('./board.cjs').readProject(file);
    if (!project?.device) throw Error('Configure device in device-forge.json first.');
    const manager = require('./environment.cjs');
    const plan = manager.plan(project, path.dirname(file));
    updateBusy(true);
    try {
      if (!manager.ready(plan)) {
        const answer = await window.showInformationMessage(
          'Install ' + plan.fqbn + ' under ' + plan.root + '?',
          { modal: true },
          'Install',
        );
        if (answer !== 'Install') return;
        output.show(true);
        await window.withProgress(
          {
            location: vscode.ProgressLocation.Notification,
            title: 'Device Forge · Install device environment',
          },
          () => manager.install(plan, { log: (chunk) => output.append(chunk) }),
        );
      }
      void window.showInformationMessage('Device Forge · ESP32-S3 environment ready');
    } finally {
      updateBusy(false);
    }
  });
  action('showOutput', () => output.show());
  action('disconnect', () => usb.close());
  keep(
    vscode.debug.registerDebugConfigurationProvider('cppdbg', {
      resolveDebugConfiguration(folder, configuration) {
        const file = projectEntry(folder);
        if (
          file &&
          configuration.sourceFileMap &&
          require('./board.cjs').readProject(file)?.debug?.configuration === configuration.name
        ) {
          configuration.sourceFileMap = require('./debug-paths.cjs').resolveMap(
            folder.uri.fsPath,
            configuration.sourceFileMap,
          );
        }
        return configuration;
      },
    }),
  );
  let startingDebug = false;
  const sessions = new Set();
  keep(
    vscode.debug.onDidStartDebugSession((session) => {
      if (
        session.workspaceFolder &&
        projects.some((p) => p.uri.fsPath === session.workspaceFolder.uri.fsPath)
      )
        sessions.add(session.id);
    }),
  );
  keep(vscode.debug.onDidTerminateDebugSession((session) => sessions.delete(session.id)));
  function checkIdle() {
    if (busy || picking || startingDebug || sessions.size)
      throw Error('Finish the active device operation or debug session first.');
  }
  async function startNative(preferred) {
    checkIdle();
    if (!workspace.isTrusted) throw Error('Debugging requires a trusted workspace.');
    const folder = workspace.getWorkspaceFolder(Uri.file(current().file));
    const names = vscode.workspace
      .getConfiguration('launch', folder?.uri)
      .get('configurations', [])
      .map((c) => c.name)
      .filter(Boolean);
    if (preferred && !names.includes(preferred))
      throw Error('Missing launch.json configuration: ' + preferred);
    if (!names.length) return vscode.commands.executeCommand('workbench.action.debug.configure');
    const name =
      preferred ||
      (await window.showQuickPick(names, { title: 'Device Forge · Debug configuration' }));
    if (!name) return false;
    checkIdle();
    startingDebug = true;
    try {
      return await vscode.debug.startDebugging(folder, name);
    } finally {
      startingDebug = false;
    }
  }
  action('startDebugger', () => startNative());
  action('debugDevice', async () => {
    const project = require('./board.cjs').readProject(current().file);
    if (project?.debug) return startNative(project.debug.configuration);
    return vscode.commands.executeCommand('deviceForge.telemetry');
  });
  action('telemetry', async () => {
    if (busy || picking) throw Error('Another device operation is active.');
    const { file } = current();
    if (usb.active && devices.port !== usb.connection.port)
      throw Error('Disconnect USB before debugging a different port.');
    if (!panel || file !== entry) {
      debugPending = true;
      await show(file);
    } else {
      panel.reveal(panel.viewColumn, true);
      if (!(await panel.webview.postMessage({ type: 'device.debug' }))) debugPending = true;
    }
    if (!usb.active) await connectUSB();
  });
  async function runDevice(upload, target = current()) {
    if (!workspace.isTrusted) throw Error('Firmware commands require a trusted workspace.');
    checkIdle();
    updateBusy(true);
    try {
      const { file, project } = target;
      if (!project) throw Error('Open a Device Forge project folder first.');
      const cwd = path.dirname(file);
      const dirty = () =>
        workspace.textDocuments.some(
          (doc) =>
            doc.isDirty && doc.uri.scheme === 'file' && doc.uri.fsPath.startsWith(cwd + path.sep),
        );
      if (dirty()) throw Error('Save project changes before building firmware.');
      const projectConfig = require('./board.cjs').readProject(file);
      const managed = projectConfig.device;
      const config = managed
        ? { verify: managed, upload: managed.application }
        : projectConfig.firmware;
      if (!managed) firmware.validate(config);
      render(file);
      let port;
      if (upload) {
        if (!config.upload)
          throw Error(
            managed
              ? 'Configure device.application for app-only updates.'
              : 'Set firmware.upload in the project manifest.',
          );
        const ports = telemetry.ports();
        if (!ports.length) throw Error('No serial ports detected.');
        port =
          devices.port ||
          (await window.showQuickPick(ports, { title: 'Device Forge · Select upload port' }));
        if (!port) return false;
        devices.select(port);
      }
      const label = upload ? 'Build and Upload' : 'Build Firmware';
      const detail = [cwd, 'Build: ' + JSON.stringify(config.verify)];
      if (upload)
        detail.push('Upload: ' + JSON.stringify(config.upload), 'The device may restart.');
      const answer = await window.showWarningMessage(
        upload ? 'Rebuild and flash firmware to ' + port + '?' : 'Run the project firmware build?',
        { modal: true, detail: detail.join('\n') + '\nThe build may replace generated files.' },
        label,
      );
      if (answer !== label) return false;
      if (
        dirty() ||
        JSON.stringify(require('./board.cjs').readProject(file)) !== JSON.stringify(projectConfig)
      )
        throw Error('Project changed. Run the command again.');
      output.clear();
      output.show(true);
      await window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: 'Device Forge' },
        async (progress) => {
          const step = (title, args) => {
            progress.report({ message: title });
            output.appendLine(title + ' ' + JSON.stringify(args));
            return firmware.execute(args, cwd, (chunk) => output.append(chunk), false, !!managed);
          };
          const run = managed
            ? (callbacks) =>
                require('./environment.cjs').run(projectConfig, cwd, {
                  ...callbacks,
                  port,
                  log: (chunk) => output.append(chunk),
                  generate: () =>
                    step('Compiling UI', [
                      'node',
                      path.join(__dirname, 'cli.cjs'),
                      'compile',
                      file,
                    ]),
                })
            : (callbacks) => firmware.run(config, port, callbacks);
          await run({
            build: (args) => step('Building firmware', args),
            flash: async (args) => {
              if (!telemetry.ports().includes(port))
                throw Error('Selected port disconnected. Select it again.');
              const previous = usb.connection;
              const original = panel;
              const source = entry;
              if (previous?.port === port) await usb.close();
              try {
                await step('Uploading to ' + port, args);
              } finally {
                if (previous?.port === port && original && panel === original && source === entry)
                  usb.start(port, previous.baud, previous.sync);
              }
            },
          });
        },
      );
      const result = upload ? 'Firmware uploaded to ' + port : 'Firmware verified';
      output.appendLine(result);
      void window.showInformationMessage('Device Forge · ' + result);
      return true;
    } catch (error) {
      output.appendLine('Failed: ' + error.message);
      throw error;
    } finally {
      updateBusy(false);
    }
  }
  keep(
    vscode.commands.registerCommand('deviceForge.verify', () =>
      report(() => {
        const result = render(current().file);
        void window.showInformationMessage(
          'Device Forge · UI verified · Fonts: ' + (result.fonts.join(', ') || 'default'),
        );
        return true;
      }),
    ),
  );
  keep(
    vscode.commands.registerCommand('deviceForge.verifyFirmware', () =>
      report(() => runDevice(false)),
    ),
  );
  keep(vscode.commands.registerCommand('deviceForge.upload', () => report(() => runDevice(true))));

  keep(
    vscode.commands.registerCommand('deviceForge.preview', () =>
      report(() => show(current().file)),
    ),
  );
  keep(
    vscode.commands.registerCommand('deviceForge.compile', () =>
      report(() => {
        const target = current();
        return exportUI(target.file, target.project);
      }),
    ),
  );
  for (const action of ['preview', 'compile']) {
    keep(
      vscode.commands.registerCommand('lvglForge.' + action, () =>
        vscode.commands.executeCommand('deviceForge.' + action),
      ),
    );
  }
  keep(workspace.onDidChangeTextDocument((e) => schedule(e.document.uri.fsPath)));
  keep(workspace.onDidCloseTextDocument((doc) => schedule(doc.uri.fsPath)));
  const watcher = workspace.createFileSystemWatcher(
    '**/{index.html,*.forge.html,*.jsx,*.tsx,*.ts,*.json,*.c,*.h}',
  );
  keep(watcher);
  for (const event of ['onDidCreate', 'onDidChange', 'onDidDelete'])
    keep(watcher[event]((uri) => schedule(uri.fsPath)));

  function buildTask(folder, definition = { type: 'deviceForge' }) {
    const file = projectEntry(folder);
    if (!file) return;
    const execution = new vscode.CustomExecution(async () => {
      const end = new vscode.EventEmitter();
      const log = new vscode.EventEmitter();
      return {
        onDidWrite: log.event,
        onDidClose: end.event,
        async open() {
          log.fire('Building ' + file + '\r\n');
          const ok = await report(() => exportUI(file, true));
          log.fire(ok ? 'Generated UI and preview\r\n' : 'Build canceled or failed.\r\n');
          end.fire(ok ? 0 : 1);
        },
        close() {
          end.dispose();
          log.dispose();
        },
      };
    });
    const task = new vscode.Task(definition, folder, 'Build UI', 'Device Forge', execution, []);
    task.group = vscode.TaskGroup.Build;
    return task;
  }
  keep(
    vscode.tasks.registerTaskProvider('deviceForge', {
      provideTasks: () => folders.map((folder) => buildTask(folder)).filter(Boolean),
      resolveTask: (task) => buildTask(task.scope, task.definition),
    }),
  );

  keep(
    vscode.tasks.registerTaskProvider('lvglForge', {
      provideTasks: () => [],
      resolveTask: (task) => buildTask(task.scope, task.definition),
    }),
  );
  const file = projectEntry(single);
  if (file) {
    const build = window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
    build.text = '$(tools) Device Forge Build';
    build.command = 'deviceForge.compile';
    build.tooltip =
      'Device Forge ' +
      context.extension.packageJSON.version +
      ' · Compile ' +
      path.basename(file) +
      ' to generated/';
    keep(build);
    build.show();
    return report(async () => {
      const config = require('./board.cjs').readProject(file, openText);
      if (config.autoPreview === true) {
        const doc = await workspace.openTextDocument(Uri.file(file));
        await window.showTextDocument(doc, { preview: false });
        await show(file);
      }
    });
  }
}
module.exports = { activate };
