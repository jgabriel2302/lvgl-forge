'use strict';
// Only the CLI and the local editor use this adapter. The compiler checks
// module names before asking the adapter for a project-relative source file.
const fs = require('node:fs');
const path = require('node:path');

function localModules(entry, openText = () => undefined) {
  return (name) => {
    const parts = name.split('/');
    let folder = path.dirname(entry);
    for (const part of parts.slice(0, -1)) {
      folder = path.join(folder, part);
      if (!fs.lstatSync(folder).isDirectory()) throw Error('Expected project directory: ' + part);
    }
    const file = path.join(folder, parts.at(-1));
    const text = openText(file);
    if (text !== undefined) return text;
    if (!fs.lstatSync(file).isFile()) throw Error('Expected regular module file: ' + name);
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      if (fs.fstatSync(fd).size > 800000) throw Error('Module too large: ' + name);
      return fs.readFileSync(fd, 'utf8');
    } finally {
      fs.closeSync(fd);
    }
  };
}
function findEntry(folder) {
  for (const file of ['index.tsx', 'index.jsx', 'index.html']) {
    const entry = path.join(folder, file);
    if (fs.existsSync(entry)) return entry;
  }
  throw Error('Expected index.tsx, index.jsx or index.html in ' + folder);
}
module.exports = { localModules, findEntry };
