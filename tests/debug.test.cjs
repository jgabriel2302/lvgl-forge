'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readProject } = require('../src/board.cjs');
const { resolveMap } = require('../src/debug-paths.cjs');

test('debug configuration is an optional launch name, never a project command', () => {
  const read = (debug) => readProject('/fixture/index.tsx', () => JSON.stringify({ debug }));
  assert.equal(read(undefined).debug, undefined);
  assert.equal(read({ configuration: 'Native' }).debug.configuration, 'Native');
  for (const bad of [
    null,
    {},
    { configuration: '  ' },
    { configuration: 'Native', args: ['build'] },
  ])
    assert.throws(() => read(bad), /debug.configuration/);
});

test('cppdbg source maps normalize workspace paths without rewriting foreign paths', () => {
  const root = path.resolve('project/UI');
  const map = resolveMap(root, {
    '${workspaceFolder}/../build/ui.c': {
      editorPath: '${workspaceFolder}/generated/ui.c',
      useForBreakpoints: true,
    },
    '${workspaceFolder}/../build': '${workspaceFolder}/../src',
    '/remote': '/local',
  });
  assert.deepEqual(map[path.resolve(root, '../build/ui.c')], {
    editorPath: path.resolve(root, 'generated/ui.c'),
    useForBreakpoints: true,
  });
  assert.equal(map[path.resolve(root, '../build')], path.resolve(root, '../src'));
  assert.equal(map['/remote'], '/local');
});
