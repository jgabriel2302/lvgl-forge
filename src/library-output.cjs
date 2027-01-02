'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const optional = [
  'forge_http.h',
  'forge_io.h',
  'forge_workers.h',
  'forge_packet.h',
  'forge_tasks.h',
  'forge_hardware.h',
  'native.h',
  'native_policy.h',
];
function stamp(text) {
  return (
    '// Device Forge generated library ' +
    createHash('sha256').update(text).digest('hex') +
    '\n' +
    text
  );
}
function mark(modules) {
  for (const name of optional) if (modules[name]) modules[name] = stamp(modules[name]);
}
// Only prune our own unchanged outputs. Never trust paths from a project manifest.
function prune(dir, modules = {}) {
  for (const name of optional) {
    if (modules[name]) continue;
    const file = path.join(dir, name);
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (
      text.startsWith('// Device Forge generated library ') &&
      stamp(text.slice(text.indexOf('\n') + 1)) === text
    )
      fs.unlinkSync(file);
  }
}
module.exports = { mark, prune };
