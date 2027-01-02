'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sync } = require('../.github/scripts/wiki.cjs');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'device-forge-wiki-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const src = path.join(dir, 'src'), out = path.join(dir, 'out');
  fs.mkdirSync(src);
  fs.mkdirSync(out);
  return { src, out };
}

test('published wiki renders reviewed pages and stays stable on a second run', t => {
  const { out } = fixture(t);
  const src = path.join(__dirname, '../docs/wiki');
  sync(src, out);
  const snapshot = () => fs.readdirSync(out).map(name => fs.readFileSync(path.join(out, name), 'utf8'));
  const first = snapshot();
  assert.ok(fs.existsSync(path.join(out, '_Sidebar.md')));
  sync(src, out);
  assert.deepEqual(snapshot(), first);
});

test('wiki sync rewrites local links, checks targets and prunes only managed pages', t => {
  const { src, out } = fixture(t);
  const write = (name, body) => fs.writeFileSync(path.join(src, name), body);
  const read = name => fs.readFileSync(path.join(out, name), 'utf8');
  fs.writeFileSync(path.join(out, 'Manual.md'), 'keep');
  write('Home.md', '[Guide](My-guide.md#setup) [Source](https://example.org/a.md)');
  assert.throws(() => sync(src, out), /missing page/);
  write('My-guide.md', '# My guide\n\n## Setup\n\n```md\n[Sample](Demo.md)\n```');
  sync(src, out);
  assert.ok(read('Home.md').startsWith('[Guide](My-guide#setup) [Source](https://example.org/a.md)'));
  assert.ok(read('My-guide.md').startsWith('## Setup'));
  assert.ok(read('My-guide.md').includes('[Sample](Demo.md)'));
  fs.unlinkSync(path.join(src, 'My-guide.md'));
  write('Home.md', 'Updated');
  sync(src, out);
  assert.equal(read('Manual.md'), 'keep');
  assert.equal(fs.existsSync(path.join(out, 'My-guide.md')), false);
});
