'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { compile } = require('../src/compiler.cjs');
const { readProject } = require('../src/board.cjs');
const entry = path.resolve('index.tsx');
const source =
  "import { useLevel } from './hooks/useLevel.ts'; export default function App(){const {level,setLevel}=useLevel(); return <screen><button onClick={()=>setLevel(4)}>Set</button></screen>}";
const files = {
  'hooks/useLevel.ts':
    "import {usePreference} from '../services/storage.ts'; export function useLevel(){const {level,setLevel}=usePreference();return {level,setLevel};}",
  'services/storage.ts':
    "export function usePreference(){const [level,setLevel]=useStorage('level',0);return {level,setLevel};}",
};
test('nested hooks export setters and generate separately linked app and UI', () => {
  const result = compile(source, (key) => files[key], entry, { modular: true });
  assert.match(result.modules['app.c'], /bool forge_bind_services/);
  assert.match(result.modules['services.h'], /forge_resolve/);
  assert.match(result.modules['bindings.h'], /forge_publish_int/);
  assert.match(result.modules['app.h'], /forge_state_t/);
  assert.doesNotMatch(result.code, /bool forge_bind_services/);
  assert.match(compile(source, (key) => files[key], entry).code, /bool forge_bind_services/);
});
test('rejects recursive and out-of-scope TS dependencies', () => {
  for (const [spec, error] of [
    ['../hooks/useLevel.ts', /Circular/],
    ['../../bad.ts', /leaves/],
  ]) {
    assert.throws(
      () =>
        compile(
          source,
          (key) =>
            key === 'services/storage.ts'
              ? "import {useLevel} from '" + spec + "';" + files[key]
              : files[key],
          entry,
        ),
      error,
    );
  }
});
test('mock files merge with inline responses and reject overrides and traversal', (t) => {
  const fs = require('node:fs');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'forge-mocks-'));
  fs.mkdirSync(path.join(dir, 'mocks'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const entry = path.join(dir, 'index.tsx');
  const project = (name, body) =>
    readProject(entry, (file) =>
      path.basename(file) === 'device-forge.json'
        ? JSON.stringify({ simulation: { start: [] }, mocks: [name] })
        : body,
    );
  assert.deepEqual(
    { ...project('mocks/test.json', '{"stop":[]}').simulation },
    { start: [], stop: [] },
  );
  assert.throws(() => project('../test.json', '{}'), /mocks/);
  assert.throws(() => project('mocks/test.json', '{"start":[]}'), /Duplicate/);
  assert.throws(() => project('mocks/test.json', '[]'), /command map/);
});
