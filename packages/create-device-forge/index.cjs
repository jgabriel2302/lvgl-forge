#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { createInterface } = require('node:readline/promises');
const { version } = require('./package.json');
const templates = ['blank', 'dashboard', 'smartwatch', 'media-player'];
const targets = {
  simulator: 'Run the browser preview locally. No device or USB port is required.',
  lvgl: 'Initialize an LVGL 9.1 display and input driver in your board project and build the generated C alongside LVGL.',
  'esp32-s3':
    'Add the generated C to an ESP-IDF component or Arduino sketch with your ESP32-S3 display and input drivers. Configure your exact board and partition scheme before flashing.',
  stm32:
    'Add the generated C to your STM32CubeIDE project and include its directory. Configure the LVGL tick and the display flush callback for your panel.',
};
const languages = ['tsx', 'jsx'];
const json = (value) => JSON.stringify(value, null, 2) + '\n';
async function create(args) {
  const { values: v, positionals } = parseArgs({
    args,
    options: {
      template: { type: 'string', short: 't' },
      target: { type: 'string' },
      language: { type: 'string', short: 'l' },
      yes: { type: 'boolean', short: 'y' },
      json: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      list: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
    allowPositionals: true,
  });
  if (v.help)
    return console.log(
      'create-device-forge [directory] [--template ' +
        templates.join('|') +
        '] [--target ' +
        Object.keys(targets).join('|') +
        '] [--language tsx|jsx] [--yes] [--dry-run] [--json] [--list]',
    );
  if (v.version) return console.log(version);
  if (v.list) return console.log(json({ templates, targets: Object.keys(targets), languages }));
  if (positionals.length > 1) throw Error('Expected a single project directory');
  const rl =
    process.stdin.isTTY && process.stdout.isTTY && !v.json && !v.yes
      ? createInterface({ input: process.stdin, output: process.stdout })
      : null;
  async function ask(value, label, choices) {
    const first = choices[0];
    const answer =
      value ??
      (rl
        ? (await rl.question(label + ' (' + choices.join(' / ') + ') [' + first + ']: ')).trim() ||
          first
        : first);
    if (!choices.includes(answer))
      throw Error('Invalid ' + label.toLowerCase() + '. Choose ' + choices.join(', '));
    return answer;
  }
  let destination, template, target, language;
  try {
    destination =
      positionals[0] ??
      (rl
        ? (await rl.question('Project directory [my-device]: ')).trim() || 'my-device'
        : 'my-device');
    target = await ask(v.target, 'Target', Object.keys(targets));
    template = await ask(v.template, 'Template', templates);
    language = await ask(v.language, 'Language', languages);
  } finally {
    rl?.close();
  }
  if (!destination || /[\0\r\n]/.test(destination)) throw Error('Invalid directory');
  const dir = path.resolve(destination);
  const name =
    path
      .basename(dir)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 120) || 'device-ui';
  if (fs.existsSync(dir) && (!fs.lstatSync(dir).isDirectory() || fs.readdirSync(dir).length))
    throw Error('Refusing to overwrite an existing project. Choose an empty directory.');
  const scripts = {
    dev: 'device-forge dev',
    check: 'device-forge validate .',
    build: 'device-forge build',
    verify: 'device-forge verify',
    upload: 'device-forge upload',
  };
  const devDependencies = { 'device-forge': version };
  const files = {};
  if (language === 'tsx') {
    devDependencies.typescript = '5.9.3';
    scripts.typecheck = 'tsc --noEmit';
    files['tsconfig.json'] = json({
      compilerOptions: {
        strict: true,
        jsx: 'preserve',
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'Bundler',
        allowImportingTsExtensions: true,
        noEmit: true,
        lib: ['ES2022'],
        types: ['device-forge/types'],
      },
      include: ['**/*.tsx', '**/*.ts'],
      exclude: ['generated', 'node_modules'],
    });
  }
  const entry = 'index.' + language;
  files[entry] = fs.readFileSync(path.join(__dirname, 'templates', template + '.jsx'), 'utf8');
  files['package.json'] = json({ name, private: true, version: '0.1.0', scripts, devDependencies });
  files['device-forge.json'] = json({ autoPreview: true, target, peripherals: [] });
  files['.gitignore'] = 'node_modules/\ngenerated/\n.env\n';
  files['README.md'] =
    '# ' +
    name +
    '\n\nEdit ' +
    entry +
    '. Run npm install, then npm run dev. Use npm run build to generate LVGL code in generated/.\n\n## Target (' +
    target +
    ')\n\n' +
    targets[target] +
    '\n\nTarget selection describes the integration. It does not choose pins or a board toolchain. Configure firmware.verify and firmware.upload argument arrays in device-forge.json before using npm run verify or npm run upload -- --port PORT. Use a single {port} argument for upload. Inspect commands before running them.\n\n[Device Forge documentation](https://github.com/jgabriel2302/device-forge)\n';
  if (!v['dry-run']) {
    fs.mkdirSync(dir, { recursive: true });
    for (const [file, data] of Object.entries(files))
      fs.writeFileSync(path.join(dir, file), data, { flag: 'wx' });
  }
  const info = {
    directory: dir,
    template,
    target,
    language,
    files: Object.keys(files),
    dryRun: !!v['dry-run'],
  };
  console.log(
    v.json
      ? JSON.stringify(info)
      : (info.dryRun ? 'Would create ' : 'Created ') +
          dir +
          ' (' +
          template +
          ', ' +
          target +
          ', ' +
          language +
          ')\nOpen the project directory, then run npm install and npm run dev.',
  );
}
module.exports = { create };
if (require.main === module)
  create(process.argv.slice(2)).catch((e) => {
    console.error(
      process.argv.includes('--json') ? JSON.stringify({ error: e.message }) : e.message,
    );
    process.exitCode = 1;
  });
