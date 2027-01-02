'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { run, execute, validate } = require('../src/firmware.cjs');
const config = { verify: ['build'], upload: ['flash', '--port', '{port}'] };
test('upload requires an explicit serial argument and a project build', () => {
  for (const bad of [
    null,
    {},
    { verify: 'sh' },
    { verify: ['{port}'] },
    { verify: ['sh'], upload: ['flash'] },
    { ...config, upload: ['flash', '{port}', '{port}'] },
  ])
    assert.throws(() => validate(bad));
});
test('verify builds once and upload passes the selected port only after success', async () => {
  const calls = [];
  const steps = { build: (a) => calls.push(a), flash: (a) => calls.push(a) };
  await run(config, undefined, steps);
  assert.deepEqual(calls, [['build']]);
  await run(config, '/dev/test', steps);
  assert.deepEqual(calls, [['build'], ['build'], ['flash', '--port', '/dev/test']]);
});
test('failed build prevents flashing', async () => {
  let flashed = false;
  await assert.rejects(
    run(config, 'port', {
      build: () => execute([process.execPath, '-e', 'process.exit(7)'], process.cwd(), () => {}),
      flash: () => {
        flashed = true;
      },
    }),
    /exited with 7/,
  );
  assert.equal(flashed, false);
});
test('project commands receive literal arguments, including spaces', async () => {
  let output = '';
  await execute(
    [process.execPath, '-e', 'process.stdout.write(process.argv[1])', 'a b && echo $HOME'],
    process.cwd(),
    (s) => (output += s),
  );
  assert.equal(output, 'a b && echo $HOME');
});
