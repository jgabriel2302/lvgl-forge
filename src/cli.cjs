#!/usr/bin/env node
'use strict';
const fs = require('node:fs'),
  path = require('node:path');
const { localModules, findEntry } = require('./local-modules.cjs');
const { compile, preview } = require('./compiler.cjs');
try {
  const [cmd, target, output] = process.argv.slice(2);
  if (cmd === '--version' || cmd === '-v') {
    console.log('Device Forge ' + require('../package.json').version);
    return;
  }
  if (cmd === '--help' || cmd === '-h') {
    console.log('Device Forge · device-forge <compile|validate|preview> <file|directory> [output]');
    return;
  }
  if (!['compile', 'validate', 'preview'].includes(cmd) || !target)
    throw Error(
      'Usage: device-forge <compile|validate|preview> <input.html|input.jsx|input.tsx|project-directory> [output]',
    );
  const input = fs.statSync(target).isDirectory() ? findEntry(target) : target;
  const config = require('./board.cjs').readProject(input);
  const result = compile(fs.readFileSync(input, 'utf8'), localModules(input), input, config);
  const options = { projectFile: config?.projectFile, peripherals: config?.peripherals, simulation: config?.simulation };
  if (cmd === 'validate' && config)
    require('./board.cjs').resolve(result.root, options.peripherals, config.projectFile);
  if (cmd === 'validate' && config?.simulation !== undefined)
    require('./data-preview.cjs').validate(result.root.data, config.simulation, config.projectFile);
  if (cmd === 'compile') {
    const dir = output || path.join(path.dirname(input), 'generated');
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, content] of [
      ['ui.h', result.header],
      ['ui.c', result.code],
      ...Object.entries(result.modules ?? {}),
      ['preview.html', preview(result.root, options)],
    ])
      fs.writeFileSync(path.join(dir, name), content);
    require('./library-output.cjs').prune(dir, result.modules);
    console.log(
      'Generated ' +
        dir +
        '; fonts: ' +
        result.fonts.join(', ') +
        '; actions: ' +
        result.actions.join(', '),
    );
  } else if (cmd === 'preview') {
    if (!output) throw Error('Preview requires output file');
    fs.writeFileSync(output, preview(result.root, options));
  } else console.log(JSON.stringify({ valid: true, fonts: result.fonts, actions: result.actions }));
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
