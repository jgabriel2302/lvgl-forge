'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { compile } = require('../src/compiler.cjs');

function compileLibrary(code) {
  const src =
    "import {useLevel} from './service.ts'; export default function App(){const {level,setLevel}=useLevel(); return <screen><button onClick={()=>setLevel(4)}>Set</button></screen>}";
  return compile(
    src,
    () =>
      code +
      "\nexport function useLevel(){const [level,setLevel]=useStorage('level',0);return {level,setLevel};}",
    require('node:path').resolve('index.tsx'),
    { modular: true },
  );
}
const types = `
interface Song { title: string; artist: string; plays: number; live: boolean; album?: {title: string; year: number} | null }
type Catalog = { songs: Song[] };`;
const service = (body, { params = '', root = 'Catalog', decls = types } = {}) => `
import { Request, fetch } from 'forge:http';
const request = new Request('https://example.test/catalog');
${decls}
export async function lookup(${params}) {
 const response = await fetch(request);
 const data = await response.json<${root}>();
 ${body}
}`;
// Return only the generated reader, excluding the shared runtime helpers.
function reader(source) {
  const header = compileLibrary(source).modules['forge_workers.h'];
  const marker = 'forge_json_doc_t doc;';
  assert.equal(header.split(marker).length, 2, 'expected exactly one typed reader');
  const body = header.slice(header.indexOf(marker));
  return body.slice(0, body.indexOf('\n}'));
}
function rejects(source, from, to, message) {
  const changed = source.replace(from, to);
  assert.notEqual(changed, source, 'replacement did not apply: ' + from);
  assert.throws(() => compileLibrary(changed), message, from + ' -> ' + to);
}
// Decode C string literals to bytes, including greedy hex escapes and concatenation.
function decodeC(source) {
  const bytes = [];
  for (const [, text] of source.matchAll(/"((?:[^"\\]|\\.)*)"/gs))
    for (const [part] of text.matchAll(
      /\\[0-7]{1,3}|\\x[0-9a-fA-F]+|\\u[0-9a-fA-F]{4}|\\U[0-9a-fA-F]{8}|\\.|[^\\]/gsu,
    )) {
      if (/^\\[0-7]/.test(part)) bytes.push(parseInt(part.slice(1), 8));
      else if (part.startsWith('\\x')) bytes.push(parseInt(part.slice(2), 16));
      else if (/^\\[uU]/.test(part))
        bytes.push(...Buffer.from(String.fromCodePoint(parseInt(part.slice(2), 16))));
      else if (part[0] === '\\') {
        const simple = { n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\', "'": "'", '?': '?' };
        assert.ok(part[1] in simple, 'unknown C escape ' + part);
        bytes.push(simple[part[1]].charCodeAt(0));
      } else bytes.push(...Buffer.from(part));
    }
  assert.ok(bytes.every((b) => b <= 255), 'C escape exceeds one byte');
  return Buffer.from(bytes);
}
const albumSearch = service(
  `const hit = data.songs.find(s => s.artist.toLowerCase() === artist.toLowerCase() && s.album?.title.toLowerCase() === album.toLowerCase());
 return {title: hit?.title, album: hit?.album?.title, year: hit?.album?.year};`,
  { params: 'artist: string, album: string' },
);

test('typed JSON reads an optional nullable album through checked accessors', () => {
  const c = reader(service('const hit = data.songs[0]; return hit?.album?.title;'));
  const song = 'forge_json_at(&doc,forge_json_field(&doc,0,"songs"),0)';
  const album = `forge_json_field(&doc,${song},"album")`;
  assert.ok(
    c.includes(`return forge_read_string(&doc,forge_json_field(&doc,${album},"title"),dest0,cap0);`),
    c,
  );
});

test('optional, null and undefined album spellings generate the same reader', () => {
  const source = service('return data.songs[0].album?.title;');
  const expected = reader(source);
  for (const type of ['{title: string; year: number}', 'undefined | null | {title: string; year: number}']) {
    const changed = source.replace('{title: string; year: number} | null', type);
    assert.notEqual(changed, source);
    assert.equal(reader(changed), expected);
  }
});

test('find compares artist and album and skips a row when either differs', () => {
  const c = reader(albumSearch);
  const loop = c.slice(c.indexOf('for(int row'), c.indexOf('return forge_read_string'));
  const artist = loop.indexOf('forge_read_string(&doc,forge_json_field(&doc,row,"artist"),temp');
  const album = loop.indexOf(
    'forge_read_string(&doc,forge_json_field(&doc,forge_json_field(&doc,row,"album"),"title"),temp',
  );
  assert.ok(artist > 0 && album > artist, c);
  for (const [block, param] of [
    [loop.slice(artist, album), 'p0'],
    [loop.slice(album), 'p1'],
  ]) {
    assert.match(block, /^[^\n]*\) continue;/, 'an unreadable field must skip the row');
    assert.ok(
      block.includes(`if (!${param} || !(forge_ascii_cmp(temp,${param},sizeof(temp)) == 0)) continue;`),
      block,
    );
  }
  assert.doesNotMatch(loop, /return false;\n\s*}\n\s*{/);
  assert.match(c, /return [^\n]+dest0,cap0\) && [^\n]+dest1,cap1\) && forge_json_number\([^\n]+,dest2\);/);
  assert.match(c, /}\s*return false;\s*$/);
});

test('find without toLowerCase compares both parameters exactly', () => {
  const source = albumSearch.replaceAll('.toLowerCase()', '');
  assert.notEqual(source, albumSearch);
  const c = reader(source);
  for (const param of ['p0', 'p1'])
    assert.ok(c.includes(`if (!${param} || !(strcmp(temp,${param}) == 0)) continue;`), c);
  assert.doesNotMatch(c, /forge_ascii_cmp/);
});

test('UTF-8 predicate literals keep their exact bytes in generated C', () => {
  for (const text of ['Beyoncé', '東京', '🎵 Noite', 'Ação', 'éa1', 'é"\\東']) {
    const c = reader(
      service(
        `const hit = data.songs.find(s => s.artist === ${JSON.stringify(text)}); return hit?.title;`,
      ),
    );
    const literal = c.match(/strcmp\(temp,((?:\s*"(?:[^"\\]|\\.)*")+)\)/);
    assert.ok(literal, c);
    assert.deepEqual(decodeC(literal[1]), Buffer.from(text), literal[1]);
  }
});

// C99 replaces unescaped trigraphs even inside string literals.
test('predicate literals do not emit C trigraphs', () => {
  for (const text of ['??=', 'What??!', '??/']) {
    const c = reader(
      service(
        `const hit = data.songs.find(s => s.title === ${JSON.stringify(text)}); return hit?.title;`,
      ),
    );
    const literal = c.match(/strcmp\(temp,((?:\s*"(?:[^"\\]|\\.)*")+)\)/);
    assert.ok(literal, c);
    assert.deepEqual(decodeC(literal[1]), Buffer.from(text), literal[1]);
    assert.doesNotMatch(literal[1], /\?\?[=\/'()!<>-]/, 'trigraph in ' + literal[1]);
  }
});

test('non-ASCII JSON property names are rejected', () => {
  for (const name of ['título', "'título'", "'東京'", "'🎵'"])
    rejects(
      service('return data.songs[0].title;'),
      'artist: string',
      name + ': string',
      /Expected distinct typed JSON properties/,
    );
});

test('nested arrays preserve index order and support length', () => {
  const decls = 'type Grid = { rows: number[][]; names: ReadonlyArray<ReadonlyArray<string>> };';
  const c = reader(
    service(
      'return {cell: data.rows[2][3], name: data.names[1][0], rows: data.rows.length, columns: data.rows[2].length};',
      { root: 'Grid', decls },
    ),
  );
  const rows = 'forge_json_field(&doc,0,"rows")';
  for (const expected of [
    `forge_json_number(&doc,forge_json_at(&doc,forge_json_at(&doc,${rows},2),3),dest0)`,
    'forge_read_string(&doc,forge_json_at(&doc,forge_json_at(&doc,forge_json_field(&doc,0,"names"),1),0),dest1,cap1)',
    `forge_array_length(&doc,${rows},dest2)`,
    `forge_array_length(&doc,forge_json_at(&doc,${rows},2),dest3)`,
  ])
    assert.ok(c.includes(expected), expected + '\n' + c);
});

test('root T[][] and arrays inside objects inside arrays resolve to leaf fields', () => {
  const matrix = reader(
    service('return data[1][2].title;', { root: 'Song[][]' }),
  );
  assert.ok(
    matrix.includes('forge_json_field(&doc,forge_json_at(&doc,forge_json_at(&doc,0,1),2),"title")'),
    matrix,
  );
  const decls = 'type Disc = { name: string; tracks: { tags: string[] }[] };';
  const nested = reader(
    service(
      "const hit = data.find(d => d.tracks[1].tags[0] === 'live'); return {tag: hit?.tracks[0].tags[2], tracks: hit?.tracks.length};",
      { root: 'ReadonlyArray<Disc>', decls },
    ),
  );
  const tags = (track) =>
    `forge_json_field(&doc,forge_json_at(&doc,forge_json_field(&doc,row,"tracks"),${track}),"tags")`;
  assert.ok(nested.includes('int list=0;'), nested);
  assert.ok(nested.includes(`forge_read_string(&doc,forge_json_at(&doc,${tags(1)},0),temp,`), nested);
  assert.ok(nested.includes(`forge_read_string(&doc,forge_json_at(&doc,${tags(0)},2),dest0,cap0)`), nested);
  assert.ok(
    nested.includes('forge_array_length(&doc,forge_json_field(&doc,row,"tracks"),dest1)'),
    nested,
  );
});

test('nested arrays reject non-constant indices and missing levels', () => {
  const source = service('return data[1][2].title;', { root: 'Song[][]', params: 'name: string' });
  compileLibrary(source);
  rejects(source, '[2]', '[-1]', /Expected a constant JSON array index/);
  rejects(source, '[2]', '[name]', /Expected a constant JSON array index/);
  rejects(source, '[2]', '[65536]', /Expected a constant JSON array index/);
  rejects(source, 'data[1][2].title', 'data[1].title', /Expected a constant JSON array index/);
  rejects(source, 'data[1][2].title', 'data[1][2]', /Return JSON scalar fields/);
});

test('type mismatches in typed JSON report specific diagnostics', () => {
  const source = service(
    "const hit = data.songs.find(s => s.plays >= 10 && s.live === true && s.artist === 'Nova Lumen'); return hit?.title;",
  );
  compileLibrary(source);
  const mismatch = /JSON comparison type mismatch/;
  rejects(source, 'plays >= 10', "plays >= 'ten'", mismatch);
  rejects(source, "artist === 'Nova Lumen'", 'artist === 7', mismatch);
  rejects(source, 'live === true', 'live === 1', mismatch);
  rejects(source, "artist === 'Nova Lumen'", "album === 'Nova Lumen'", mismatch);
  rejects(source, "artist === 'Nova Lumen'", 'artist === missing', mismatch);
  rejects(source, 'hit?.title', 'hit?.album', /Return JSON scalar fields/);
  rejects(source, 'hit?.title', 'hit', /Return JSON scalar fields/);
  rejects(
    albumSearch,
    'artist: string, album: string)',
    'artist: string, album: number)',
    /Invalid worker parameter/,
  );
});

test('wrong property names are reported at every nesting level', () => {
  compileLibrary(albumSearch);
  for (const [from, to, name] of [
    ['data.songs', 'data.tracks', 'tracks'],
    ['title: hit?.title', 'title: hit?.name', 'name'],
    ['hit?.album?.title', 'hit?.album?.label', 'label'],
    ['s.artist', 's.singer', 'singer'],
    ['s.album?.title', 's.album?.label', 'label'],
  ])
    rejects(albumSearch, from, to, new RegExp('Unknown JSON property ' + name));
});

test('only nullable strings can opt into the bounded empty-string fallback', () => {
  const c = reader(service("return data.songs[0].album?.title ?? '';"));
  assert.match(c, /return forge_optional_string\(&doc,/);
  assert.throws(() => reader(service("return data.songs[0].plays ?? '';")), /Expected string/);
});
