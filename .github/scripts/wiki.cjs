'use strict';
const fs = require('node:fs');
const path = require('node:path');
const marker = '<!-- Managed by Device Forge from docs/wiki -->';
const page = /^(?:[A-Za-z0-9][A-Za-z0-9_-]*|_Sidebar|_Footer)\.md$/;

function render(name, content, names) {
  const title = name.slice(0, -3).replaceAll('-', ' ');
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  if (lines[0] === '# ' + title) lines.shift();
  let fence = '';
  const body = lines.map((line) => {
    const start = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fence) {
      if (line.trim().startsWith(fence) && /^(`+|~+)$/.test(line.trim())) fence = '';
      return line;
    }
    if (start) {
      fence = start[1];
      return line;
    }
    return line.replace(/\]\((?:\.\/)?([\w-]+)\.md(#[^)]*)?\)/g, (_, target, hash) => {
      if (!names.has(target + '.md')) throw Error(name + ': missing page ' + target);
      return '](' + target + (hash || '') + ')';
    });
  }).join('\n').trim();
  if (!body) throw Error('Empty page: ' + name);
  return body + '\n\n' + marker + '\n';
}

function sync(source, dest) {
  const entries = fs.readdirSync(source, { withFileTypes: true });
  const names = new Set(entries.map((entry) => entry.name));
  if (!names.has('Home.md')) throw Error('Home.md is required');
  const pages = new Map();
  for (const entry of entries) {
    const name = entry.name;
    if (!entry.isFile() || !page.test(name)) throw Error('Expected a Markdown page: ' + name);
    pages.set(name, render(name, fs.readFileSync(path.join(source, name), 'utf8'), names));
  }
  for (const entry of fs.readdirSync(dest, { withFileTypes: true })) {
    if (!page.test(entry.name)) continue;
    if (!entry.isFile()) throw Error('Unsafe wiki destination: ' + entry.name);
    const file = path.join(dest, entry.name);
    if (!names.has(entry.name) && fs.readFileSync(file, 'utf8').trimEnd().endsWith(marker)) {
      fs.unlinkSync(file);
    }
  }
  for (const [name, content] of pages) fs.writeFileSync(path.join(dest, name), content);
}

if (require.main === module) sync('docs/wiki', process.argv[2]);
module.exports = { sync };
