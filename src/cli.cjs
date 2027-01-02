#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { localModules, findEntry } = require('./local-modules.cjs');
const { compile, preview } = require('./compiler.cjs');
const board = require('./board.cjs');
const environment = require('./environment.cjs');
const firmware = require('./firmware.cjs');
const { version } = require('../package.json');
const help = `Device Forge · device-forge <command> [project or entry] [output]
  init [directory]    Create a project (init --help for options)
  templates           List starter choices
  doctor [project]    Inspect installation and project settings
  components          add <folder>, install, list, verify, remove <name>
  simulate [project]  Render native LVGL [output.ppm] [--ticks N] [--click X,Y]
  validate [project]  Check source, peripherals and simulation
  install [project]   Install the pinned device tools and libraries [--offline]
  monitor [project]   Serial monitor --port <device>
  debug [project]     Start the local ESP32-S3 USB JTAG server
  dev [project]       Live local preview [--port 4173]
  build, compile      Generate LVGL C and preview in generated/ or [output]
  preview             Write a preview to the specified output file
  verify [project]    Build UI and managed device or run firmware.verify
  upload [project]    Verify and flash using --port <device>
Options: --json, --dry-run (writes and firmware commands), --help, --version
Use trusted projects only. Managed build, verify and upload can execute project commands.`;
function load(input, watch = () => {}) {
  const dir = path.dirname(input);
  for (const name of ['device-forge.json', 'lvgl-forge.json']) watch(path.join(dir, name));
  const config = board.readProject(input, (file) => {
    watch(file);
  });
  const read = localModules(input);
  const result = compile(
    fs.readFileSync(input, 'utf8'),
    (name) => {
      watch(path.join(dir, name));
      return read(name);
    },
    input,
    config,
  );
  const options = {
    projectFile: config?.projectFile,
    peripherals: config?.peripherals,
    simulation: config?.simulation,
  };
  return { config, result, options };
}
async function main(args) {
  if (args[0] === '--json' && ['init', 'templates'].includes(args[1]))
    args = [...args.slice(1), '--json'];
  if (['init', 'templates'].includes(args[0]))
    return require('../packages/create-device-forge/index.cjs').create(
      args[0] === 'init' ? args.slice(1) : ['--list', ...args.slice(1)],
    );
  const {
    values: v,
    positionals: [cmd, target = '.', output, ...rest],
  } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      json: { type: 'boolean' },
      ticks: { type: 'string' },
      click: { type: 'string' },
      offline: { type: 'boolean' },
      port: { type: 'string' },
      'dry-run': { type: 'boolean' },
    },
  });
  const report = (data, text) => console.log(v.json || !text ? JSON.stringify(data) : text);
  if (cmd === 'components' && !v.help && !v.version) {
    if (v['dry-run']) throw Error('components does not support --dry-run');
    if (Object.keys(v).some((k) => k !== 'json')) throw Error(help);
    return report(
      require('./components-manager.cjs').manage(
        process.cwd(),
        args.filter((a) => a !== '--json').slice(1),
      ),
    );
  }
  if (v.version) return report({ version }, 'Device Forge ' + version);
  if (v.help || !cmd) return console.log(help);
  if (
    ![
      'install',
      'monitor',
      'debug',
      'doctor',
      'build',
      'compile',
      'dev',
      'verify',
      'upload',
      'simulate',
      'validate',
      'preview',
    ].includes(cmd) ||
    rest.length ||
    (cmd !== 'simulate' && (v.click !== undefined || v.ticks !== undefined)) ||
    (output !== undefined && !['build', 'compile', 'preview', 'simulate'].includes(cmd)) ||
    (v.port !== undefined && !['monitor', 'upload', 'dev'].includes(cmd))
  )
    throw Error(help);
  const dry = !!v['dry-run'];
  if (dry && cmd === 'dev')
    throw Error('Use validate to check a project without starting a server.');
  const file = path.resolve(target);
  let input;
  try {
    input = fs.statSync(file).isDirectory() ? findEntry(file) : file;
  } catch (err) {
    if (cmd === 'doctor' && target === '.' && fs.statSync(file).isDirectory())
      return report(
        { version, node: process.version, entry: null },
        'Device Forge ' +
          version +
          ' · Node ' +
          process.version +
          ' · no project in this directory',
      );
    throw err;
  }
  const dir = path.dirname(input);
  const log = (chunk) => process.stderr.write(chunk);
  if (['install', 'monitor', 'debug'].includes(cmd)) {
    const project = board.readProject(input);
    if (!project?.device) throw Error('Configure device in device-forge.json first.');
    const p = environment.plan(project, dir);
    if (cmd === 'monitor' && !v.port) throw Error('Monitor requires --port <device>');
    if (!dry) {
      if (cmd === 'monitor') environment.serial(v.port);
      await environment.install(p, { offline: v.offline, log });
      if (cmd === 'monitor')
        return firmware.execute(
          [
            p.cli,
            '--config-file',
            p.config,
            'monitor',
            '--port',
            v.port,
            '--config',
            'baudrate=' + (project.telemetry?.baudRate || 115200),
          ],
          dir,
          log,
          true,
          true,
        );
      if (cmd === 'debug')
        return firmware.execute(
          [
            p.openocd,
            '-c',
            'bindto 127.0.0.1; tcl port disabled; telnet port disabled',
            '-f',
            'board/esp32s3-builtin.cfg',
          ],
          dir,
          log,
          true,
          true,
        );
    }
    return report({ ...environment.describe(p), dryRun: dry });
  }
  if (cmd === 'dev') {
    const port = Number(v.port ?? 4173);
    if (!Number.isInteger(port) || port < 0 || port > 65535 || v.port === '')
      throw Error('Expected TCP port 0–65535.');
    return require('./dev-server.cjs').serve(input, load, port, report);
  }
  const { config, result, options } = load(input);
  if (cmd === 'simulate') {
    if (!/^\d+$/.test(v.ticks ?? '0') || (v.click !== undefined && !/^\d+,\d+$/.test(v.click)))
      throw Error('Expected --ticks N and --click X,Y');
    const [x, y] = (v.click ?? '').split(',').map(Number);
    const { width, height } = result.root.style;
    const settings = {
      width,
      height,
      output: path.resolve(output ?? path.join(dir, 'generated/frame.ppm')),
      ticks: Number(v.ticks ?? 0),
      click: v.click ? { x, y } : undefined,
    };
    if (dry) {
      require('./simulator.cjs').validate(settings);
      return report({ ...settings, dryRun: true });
    }
    const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'forge-ui-'));
    try {
      for (const [name, content] of Object.entries({
        'ui.h': result.header,
        'ui.c': result.code,
        ...result.modules,
      }))
        fs.writeFileSync(path.join(tmp, name), content);
      return report(await require('./simulator.cjs').simulate(tmp, settings));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  const info = { fonts: result.fonts, actions: result.actions };
  if (cmd === 'validate' || cmd === 'doctor') {
    if (config) board.resolve(result.root, options.peripherals, config.projectFile);
    if (config?.simulation !== undefined)
      require('./data-preview.cjs').validate(
        result.root.data,
        config.simulation,
        config.projectFile,
      );
    if (cmd === 'validate') return report({ valid: true, ...info });
    return report({
      version,
      node: process.version,
      entry: input,
      target: config?.target ?? 'lvgl',
      environment: config?.device ? environment.describe(environment.plan(config, dir)) : undefined,
      firmware: Object.keys(config?.firmware ?? {}),
      ...info,
    });
  }
  const managed = config?.device && ['build', 'verify', 'upload'].includes(cmd);
  const device = managed || cmd === 'upload' || cmd === 'verify';
  if (managed) {
    if (output)
      throw Error('Managed build uses device.output. Use compile for a custom UI directory.');
    if (cmd === 'upload' && (!v.port || !config.device.application))
      throw Error('Upload requires --port <device> and device.application');
    info.environment = environment.describe(environment.plan(config, dir));
  } else if (device) {
    firmware.validate(config?.firmware);
    if (cmd === 'upload' && (!v.port || /^[-\s]|[\0\r\n]/.test(v.port) || !config.firmware.upload))
      throw Error('Upload requires --port <device> and firmware.upload.');
  }
  const html = preview(result.root, options);
  if (cmd === 'preview') {
    if (!output) throw Error('Preview requires output file');
    if (!dry) fs.writeFileSync(output, html);
    if (v.json || dry) report({ output, dryRun: dry });
    return;
  }
  const out = output || path.join(dir, 'generated');
  const entries = [
    ['ui.h', result.header],
    ['ui.c', result.code],
    ...Object.entries(result.modules ?? {}),
    ['preview.html', html],
  ];
  if (!dry) {
    fs.mkdirSync(out, { recursive: true });
    for (const [name, content] of entries) fs.writeFileSync(path.join(out, name), content);
    require('./library-output.cjs').prune(out, result.modules);
  }
  if (managed) {
    const step = (args) => firmware.execute(args, dir, log, false, true);
    if (!dry)
      info.environment = await environment.run(config, dir, {
        build: step,
        flash: step,
        log,
        port: v.port,
        offline: v.offline,
      });
  } else if (device) {
    const run = (argv) =>
      dry ? undefined : firmware.execute(argv, dir, (s) => process.stderr.write(s));
    await firmware.run(config.firmware, v.port, { build: run, flash: run });
  }
  report(
    { command: cmd, output: out, dryRun: dry, files: entries.map(([key]) => key), ...info },
    (dry ? 'Would generate ' : 'Generated ') +
      out +
      '; fonts: ' +
      result.fonts.join(', ') +
      '; actions: ' +
      result.actions.join(', ') +
      (device ? ' · ' + cmd + (dry ? ' (dry run)' : ' complete') : ''),
  );
}
main(process.argv.slice(2)).catch((e) => {
  console.error(process.argv.includes('--json') ? JSON.stringify({ error: e.message }) : e.message);
  process.exitCode = 1;
});
