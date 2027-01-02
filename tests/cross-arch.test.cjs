'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { compile } = require('../src/compiler.cjs');

const example = path.join(__dirname, '../examples/hardware');
const read = (name) => fs.readFileSync(path.join(example, name), 'utf8');
const flags = [
  '-target',
  'arm-none-eabi',
  '-mcpu=cortex-m0plus',
  '-mthumb',
  '-ffreestanding',
  '-std=c++17',
];

function headers() {
  const { modules } = compile(read('index.tsx'), read, path.join(example, 'index.tsx'), {
    modular: true,
    target: 'rp2040',
    hardware: JSON.parse(read('rp2040.json')),
  });
  return Object.fromEntries(
    ['forge_tasks.h', 'forge_hardware.h'].map((name) => [name, modules[name]]),
  );
}

function clang(dir, name, source, extra = []) {
  fs.writeFileSync(path.join(dir, name + '.cpp'), source);
  return spawnSync('clang++', [...flags, ...extra, '-c', name + '.cpp', '-o', name + '.o'], {
    cwd: dir,
    encoding: 'utf8',
  });
}

test('RP2040 profile generates wrappers for its pins', () => {
  const hardware = headers()['forge_hardware.h'];
  assert.match(hardware, /\/\/ rp2040 \/ arm/);
  for (const call of ['gpioRead(3)', 'gpioWrite(2, v0)', 'adcRead(26)', 'pwmWrite(6, v0)'])
    assert.ok(hardware.includes('return ctx.' + call), call);
  assert.match(hardware, /defined\(ARDUINO_ARCH_RP2040\)/);
});

test('generated task compiles for Cortex-M0+ with a mock driver', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-cross-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  // Probe with trivial code so a failure in generated code is never a skip.
  const probe = clang(dir, 'probe', 'int probe() { return 0; }\n');
  if (probe.error?.code === 'ENOENT') return t.skip('clang++ is not installed');
  assert.ifError(probe.error);
  if (probe.status !== 0) return t.skip('clang++ has no usable arm-none-eabi backend');

  for (const [name, text] of Object.entries(headers())) fs.writeFileSync(path.join(dir, name), text);
  const build = clang(
    dir,
    'main',
    `#include "forge_tasks.h"
#ifdef ARDUINO
#error This test uses the mock driver
#endif
static_assert(sizeof(void *) == 4, "Expected a 32-bit target");
#if !defined(__thumb__) || __ARM_ARCH != 6
#error Expected ARMv6-M Thumb
#endif
extern "C" int32_t mock_read(int32_t device, int32_t reg);
extern "C" bool mock_write(int32_t device, int32_t reg, int32_t value);
struct MockDriver {
  int32_t gpioRead(uint8_t pin) { return mock_read(pin, 0); }
  bool gpioWrite(uint8_t pin, bool value) { return mock_write(pin, 0, value); }
  int32_t adcRead(uint8_t pin) { return mock_read(pin, 0); }
  bool pwmWrite(uint8_t pin, int32_t value) { return mock_write(pin, 0, value); }
  int32_t i2cRead(int32_t address, int32_t reg) { return mock_read(address, reg); }
  bool i2cWrite(int32_t address, int32_t reg, int32_t value) {
    return mock_write(address, reg, value);
  }
  int32_t spiTransfer(int32_t value) { return mock_read(-1, value); }
};
extern "C" int32_t run_sample(MockDriver &driver, int32_t threshold) {
  return forge_task_sample<MockDriver>(driver, threshold);
}
`,
    ['-Wall', '-Wextra', '-Werror'],
  );
  assert.ifError(build.error);
  assert.equal(build.status, 0, build.stderr);

  const object = fs.readFileSync(path.join(dir, 'main.o'));
  assert.equal(object.toString('latin1', 0, 4), '\x7fELF');
  assert.equal(object[4], 1, 'Expected ELF32');
  assert.equal(object[5], 1, 'Expected little endian');
  assert.equal(object.readUInt16LE(18), 40, 'Expected EM_ARM');
  for (const symbol of ['run_sample', 'forge_task_sample', 'mock_read', 'mock_write'])
    assert.ok(object.includes(symbol), 'Missing symbol ' + symbol);
});
