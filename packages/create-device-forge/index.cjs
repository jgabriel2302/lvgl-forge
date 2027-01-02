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
    'Run npm run setup to install the pinned standalone tools, then npm run build to compile the firmware. The starter assumes 4 MB flash, disabled PSRAM and no display driver. Set the hardware options and implement your display and input in Device.ino. Use npm run ui for code generation only.',
  rp2040: 'Use the RP2040 hardware profile with a Pico board and your own LVGL display integration. Provide firmware commands in device-forge.json.',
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
  const project = { autoPreview: true, target, peripherals: [] };
  if (target === 'esp32-s3') {
    project.device = {
      platform: 'espressif32',
      board: 'esp32-s3-devkitc-1',
      framework: 'arduino',
      core: '3.3.8',
      flash: '4MB',
      psram: 'disabled',
      partitions: 'default',
      output: 'build',
      sketch: 'build/Device',
      lvConfig: 'lv_conf.h',
      prepare: ['node', 'prepare.cjs'],
    };
    project.dependencies = { lvgl: '9.1.0' };
    scripts.setup = 'device-forge install';
    scripts.monitor = 'device-forge monitor';
    scripts.debug = 'device-forge debug';
    scripts.ui = 'device-forge compile';
    files['lv_conf.h'] =
      '#ifndef LV_CONF_H\n#define LV_CONF_H\n#define LV_COLOR_DEPTH 16\n' +
      [20, 24, 32, 48].map((n) => '#define LV_FONT_MONTSERRAT_' + n + ' 1').join('\n') +
      '\n#endif\n';
    files['Device.ino'] = `#include <Arduino.h>
#include "ui.h"

void setup() {
  lv_init();
  lv_tick_set_cb([]() -> uint32_t { return millis(); });
  // Initialize the board display and input drivers here before loading the screen.
  if (lv_display_get_default()) lv_screen_load(forge_create_screen());
}

void loop() {
  if (lv_display_get_default()) lv_timer_handler();
  delay(5);
}
`;
    files['prepare.cjs'] = `const fs = require('node:fs');
fs.mkdirSync('build/Device', { recursive: true });
fs.copyFileSync('Device.ino', 'build/Device/Device.ino');
for (const name of fs.readdirSync('generated')) {
  if (/\\.(c|h)$/.test(name)) fs.copyFileSync('generated/' + name, 'build/Device/' + name);
}
`;
  }
  files['package.json'] = json({ name, private: true, version: '0.1.0', scripts, devDependencies });
  files['device-forge.json'] = json(project);
  files['.gitignore'] = 'build/\nnode_modules/\ngenerated/\n.env\n';
  files['README.md'] =
    '# ' +
    name +
    '\n\nEdit ' +
    entry +
    '. Run npm install, then npm run dev. Use npm run build to generate LVGL code in generated/.\n\n## Target (' +
    target +
    ')\n\n' +
    targets[target] +
    (target === 'esp32-s3'
      ? '\n\nUploads are disabled by default. Only enable app0 on devices provisioned for the 16 MB app3M_fat9M_16MB partition layout.'
      : '\n\nConfigure firmware.verify and firmware.upload argument arrays in device-forge.json before verification and upload. Use a single {port} argument for upload.') +
    '\n\n' +
    '[Device Forge documentation](https://github.com/jgabriel2302/device-forge)\n';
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
