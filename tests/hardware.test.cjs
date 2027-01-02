'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const { execFileSync } = require('node:child_process');
const { compile } = require('../src/compiler.cjs');
const dir = path.join(__dirname, '../examples/hardware');
const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
const config = () => JSON.parse(read('device-forge.json'));
function generate(opt = config(), source = read('driver.ts')) {
  return compile(read('index.tsx'), () => source, path.join(dir, 'index.tsx'), opt).modules;
}
test('hardware uses named resources with profile-specific pin and clock checks', () => {
  for (const [key, fields, err] of [
    ['led', { pin: 19 }, /reserved/],
    ['led', { pin: 1 }, /conflict/],
    ['sensor', { pin: 18 }, /ADC/],
    ['display', { mode: 4 }, /mode/],
    ['bus', { hz: 400001 }, /clock/],
    ['motor', { type: 'input' }, /pwm/],
    ['bus', { sda: '2' }, /pin/],
    ['led', { junk: true }, /unknown field/],
  ]) {
    const c = config();
    Object.assign(c.hardware.resources[key], fields);
    assert.throws(() => generate(c), err);
  }
  assert.throws(() => generate({ ...config(), target: 'rp2040' }), /disagree/);
  assert.throws(() => generate({ modular: true }), /profile/);
  assert.throws(
    () =>
      generate(
        { target: 'uno', modular: true, hardware: JSON.parse(read('uno.json')) },
        read('driver.ts') +
          '\nexport function poll(ctx:Task<Board,{everyMs:200;priority:1;stackBytes:4096}>):void {sample(ctx,10);}',
      ),
    /atomics unavailable/,
  );
  const h = generate()['forge_hardware.h'];
  assert.match(h, /if \(!SPI.begin\(12, 13, 11, 10\)\) return false/);
  assert.match(h, /Wire.begin\(8, 9, 400000\)/);
  assert.match(h, /xSemaphoreCreateMutexStatic/);
});
test('hardware rejects dynamic resource names and shadowed imports', () => {
  const s = read('driver.ts');
  assert.throws(() => generate(config(), s.replace("'sensor'", 'threshold')), /literal hardware/);
  assert.throws(
    () => generate(config(), s.replace('const raw', 'const adcRead=42;const raw')),
    /Shadowed/,
  );
  assert.throws(
    () => generate(config(), s.replace('raw > threshold && pressed === 1', '3')),
    /boolean/,
  );
});
test('host driver executes TS tasks and rejects invalid bus data before I/O', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-sdk-'));
  t.after(() => fs.rmSync(tmp, { force: true, recursive: true }));
  const m = generate();
  for (const h of ['forge_hardware.h', 'forge_tasks.h']) fs.writeFileSync(path.join(tmp, h), m[h]);
  fs.writeFileSync(
    path.join(tmp, 'main.cpp'),
    `#include "forge_tasks.h"
#include <cassert>
struct Device {
 int count=0;
 int adcRead(int pin){assert(pin==1);return 320;}
 int gpioRead(int pin){assert(pin==6);return 1;}
 bool gpioWrite(int pin,bool v){assert(pin==5&&v);return true;}
 bool pwmWrite(int pin,int v){assert(pin==7&&v==255);++count;return true;}
 int i2cRead(int a,int reg){assert(a==64&&reg==1);++count;return 239;}
 bool i2cWrite(int a,int reg,int val){assert(a==64&&reg==2&&val==239);++count;return true;}
 int spiTransfer(int val){assert(val==239);++count;return 202;}
};
int main(){
 Device d;
 assert(forge_task_sample(d,100)==202);
 assert(forge_hw_i2cRead_bus(d,7,0)==-1);
 assert(!forge_hw_i2cWrite_bus(d,120,0,1));
 assert(!forge_hw_pwmWrite_motor(d,256));
 assert(forge_hw_spiTransfer_display(d,-1)==-1);
 assert(forge_math_abs(INT32_MIN)==INT32_MAX);
 assert(d.count==4);
}`,
  );
  const opts = { cwd: tmp };
  execFileSync('c++', ['-std=c++17', '-Wall', '-Werror', 'main.cpp', '-o', 'main'], opts);
  execFileSync(path.join(tmp, 'main'), [], opts);
});
