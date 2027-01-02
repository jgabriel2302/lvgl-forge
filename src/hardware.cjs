'use strict';
// A driver is a typed task. Resolve logical resources before emitting C++.
const spec = (type, n, result = 'number') => ({ type, args: Array(n).fill('number'), result });
const api = {
  gpioRead: spec('input', 0),
  gpioWrite: { type: 'output', args: ['boolean'], result: 'boolean' },
  adcRead: spec('adc', 0),
  pwmWrite: spec('pwm', 1, 'boolean'),
  i2cRead: spec('i2c', 2),
  i2cWrite: spec('i2c', 3, 'boolean'),
  spiTransfer: spec('spi', 1),
};
const profiles = {
  'esp32-s3': {
    arch: 'xtensa',
    pins: 48,
    avoid: [0, 3, 19, 20, 45, 46, ...Array.from({ length: 16 }, (_, i) => 22 + i)],
    adc: [1, 10],
    guard: 'ARDUINO_ARCH_ESP32) && defined(CONFIG_IDF_TARGET_ESP32S3',
  },
  uno: {
    arch: 'avr',
    pins: 19,
    avoid: [0, 1],
    adc: [14, 19],
    pwm: [3, 5, 6, 9, 10, 11],
    i2c: [18, 19],
    spi: [13, 11, 12, 10],
    guard: 'ARDUINO_AVR_UNO',
  },
  rp2040: {
    arch: 'arm',
    pins: 28,
    avoid: [23, 24, 25],
    adc: [26, 28],
    i2c: [4, 5],
    spi: [18, 19, 16, 17],
    guard: 'ARDUINO_ARCH_RP2040',
  },
};
const pins = {
  input: ['pin'],
  output: ['pin'],
  adc: ['pin'],
  pwm: ['pin'],
  i2c: ['sda', 'scl'],
  spi: ['sck', 'mosi', 'miso', 'cs'],
};
function expect(ok, what) {
  if (!ok) throw Error('hardware: ' + what);
}
const record = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
function generate(hw, tasks, target, device) {
  if ((hw?.profile === 'uno' || target === 'uno') && tasks.some((t) => t.periodic))
    throw Error('Periodic tasks require C++ atomics unavailable on the Uno profile');
  const refs = tasks.flatMap((t) => t.resources ?? []);
  if (hw === undefined && !refs.length) return;
  expect(
    record(hw) &&
      Object.hasOwn(profiles, hw.profile) &&
      typeof hw.profile === 'string' &&
      record(hw.resources) &&
      Object.keys(hw).every((k) => ['profile', 'resources'].includes(k)),
    'expected profile and resources',
  );
  const p = profiles[hw.profile],
    esp = p.arch === 'xtensa';
  expect(
    (!device || esp) && (!target || ['simulator', 'lvgl', hw.profile].includes(target)),
    'profile and target disagree',
  );
  const taken = new Set(),
    buses = new Set(),
    init = [],
    methods = [],
    includes = new Set(),
    wrappers = new Map();
  for (const [name, r] of Object.entries(hw.resources)) {
    expect(
      /^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(name) &&
        record(r) &&
        typeof r.type === 'string' &&
        Object.hasOwn(pins, r.type),
      'invalid resource ' + name,
    );
    const fields = pins[r.type],
      bus = fields.length > 1;
    expect(
      Object.keys(r).every((k) =>
        ['type', ...fields, ...(bus ? ['hz'] : []), ...(r.type === 'spi' ? ['mode'] : [])].includes(
          k,
        ),
      ),
      'unknown field in ' + name,
    );
    fields.forEach((f, i) => {
      const n = r[f];
      expect(
        Number.isInteger(n) && n >= 0 && n <= p.pins && !p.avoid.includes(n),
        name + ' invalid or reserved pin ' + n,
      );
      expect(!taken.has(n), 'pin conflict on ' + n);
      taken.add(n);
      if (bus && p[r.type])
        expect(p[r.type][i] === n, name + ' requires ' + f + ' on ' + p[r.type][i]);
    });
    const n = r.pin;
    if (r.type === 'adc') expect(n >= p.adc[0] && n <= p.adc[1], name + ' requires ADC pin');
    if (r.type === 'pwm' && p.pwm) expect(p.pwm.includes(n), name + ' requires PWM pin');
    if (bus) {
      expect(!buses.has(r.type), 'only one ' + r.type + ' controller supported');
      buses.add(r.type);
      const spi = r.type === 'spi';
      expect(
        Number.isInteger(r.hz) &&
          r.hz >= (spi ? 125000 : 100000) &&
          r.hz <= (spi ? 8000000 : 400000),
        name + ' invalid clock',
      );
      if (spi) expect([0, 1, 2, 3].includes(r.mode), name + ' invalid mode');
    }
  }
  const used = new Set();
  for (const { key, name } of refs) {
    const r = Object.hasOwn(hw.resources, name) && hw.resources[name],
      s = api[key];
    expect(r && r.type === s.type, name + ' must be configured as ' + s.type);
    if (used.has(name)) continue;
    used.add(name);
    if (['input', 'output', 'pwm'].includes(r.type))
      init.push('pinMode(' + r.pin + ', ' + (r.type === 'input' ? 'INPUT' : 'OUTPUT') + ');');
    if (r.type === 'i2c') {
      includes.add('Wire');
      init.push(
        esp
          ? 'if (!Wire.begin(' + [r.sda, r.scl, r.hz].join(', ') + ')) return false;'
          : 'Wire.begin(); Wire.setClock(' + r.hz + ');',
      );
    }
    if (r.type === 'spi') {
      includes.add('SPI');
      init.push(
        'pinMode(' +
          r.cs +
          ', OUTPUT); digitalWrite(' +
          r.cs +
          ', HIGH); ' +
          (esp
            ? 'if (!SPI.begin(' + [r.sck, r.miso, r.mosi, r.cs].join(', ') + ')) return false;'
            : 'SPI.begin();'),
      );
    }
  }
  if (!refs.length) return;
  const emitted = new Set();
  for (const { key, name } of refs) {
    const r = hw.resources[name],
      s = api[key],
      id = 'forge_hw_' + key + '_' + name;
    if (wrappers.has(id)) continue;
    const args = s.args.map((t, i) => (t === 'number' ? 'int32_t' : 'bool') + ' v' + i);
    const result = s.result === 'boolean' ? 'bool' : 'int32_t',
      fail = result === 'bool' ? 'false' : '-1';
    const checks = s.args.flatMap((t, i) =>
      t === 'boolean'
        ? []
        : [
            i === 0 && s.type === 'i2c'
              ? 'v0 < 8 || v0 > 119'
              : 'v' + i + ' < 0 || v' + i + ' > 255',
          ],
    );
    const params = [...(r.pin !== undefined ? [r.pin] : []), ...args.map((_, i) => 'v' + i)];
    wrappers.set(
      id,
      'template<class Driver> static inline ' +
        result +
        ' ' +
        id +
        '(' +
        ['Driver &ctx', ...args].join(', ') +
        ') {\n' +
        (checks.length ? '  if (' + checks.join(' || ') + ') return ' + fail + ';\n' : '') +
        '  return ctx.' +
        key +
        '(' +
        params.join(', ') +
        ');\n}',
    );
    if (emitted.has(key)) continue;
    emitted.add(key);
    const bus = 'Wire.beginTransmission((uint8_t)v0); Wire.write((uint8_t)v1);';
    const body = {
      gpioRead: 'return digitalRead(pin);',
      gpioWrite: 'digitalWrite(pin, v0 ? HIGH : LOW); return true;',
      adcRead: 'return analogRead(pin);',
      pwmWrite: 'analogWrite(pin, (uint8_t)v0); return true;',
      i2cRead:
        bus +
        '\n    if (Wire.endTransmission(false) != 0 || Wire.requestFrom((uint8_t)v0, (uint8_t)1) != 1) return -1;\n    return Wire.read();',
      i2cWrite: bus + ' Wire.write((uint8_t)v2); return Wire.endTransmission() == 0;',
      spiTransfer:
        'SPI.beginTransaction(SPISettings(' +
        r.hz +
        ', MSBFIRST, SPI_MODE' +
        r.mode +
        '));\n    digitalWrite(' +
        r.cs +
        ', LOW); const uint8_t rx = SPI.transfer((uint8_t)v0);\n    digitalWrite(' +
        r.cs +
        ', HIGH); SPI.endTransaction(); return rx;',
    }[key];
    methods.push(
      '  ' +
        result +
        ' ' +
        key +
        '(' +
        [...(r.pin !== undefined ? ['uint8_t pin'] : []), ...args].join(', ') +
        ') {\n    if (!ready) return ' +
        fail +
        ';\n' +
        (esp ? '    Guard guard(busLock()); if (!guard.held) return ' + fail + ';\n' : '') +
        '    ' +
        body +
        '\n  }',
    );
  }
  return [
    '#pragma once',
    '#include <stdint.h>',
    '// ' + hw.profile + ' / ' + p.arch,
    ...wrappers.values(),
    '#ifdef ARDUINO',
    '#include <Arduino.h>',
    '#if !(defined(' + p.guard + '))',
    '#error Wrong Arduino architecture for this hardware profile',
    '#endif',
    ...[...includes].map((h) => '#include <' + h + '.h>'),
    ...(esp ? ['#include <freertos/FreeRTOS.h>', '#include <freertos/semphr.h>'] : []),
    'class ForgeHardware {',
    '  bool ready = false;',
    ...(esp
      ? [
          `  static SemaphoreHandle_t busLock() {
    static StaticSemaphore_t storage;
    static SemaphoreHandle_t handle = xSemaphoreCreateMutexStatic(&storage);
    return handle;
  }
  struct Guard {
    SemaphoreHandle_t handle;
    bool held;
    explicit Guard(SemaphoreHandle_t h) : handle(h), held(xSemaphoreTake(h, pdMS_TO_TICKS(20)) == pdTRUE) {}
    ~Guard() { if (held) xSemaphoreGive(handle); }
  };`,
        ]
      : []),
    'public:',
    '  ForgeHardware() = default;',
    '  ForgeHardware(const ForgeHardware&) = delete;',
    '  ForgeHardware& operator=(const ForgeHardware&) = delete;',
    '  bool begin() {',
    '    if (ready) return true;',
    ...(esp ? ['    if (!busLock()) return false;'] : []),
    ...init.map((l) => '    ' + l),
    '    ready = true; return true;',
    '  }',
    ...methods,
    '};',
    '#endif',
    '',
  ].join('\n');
}
module.exports = { generate, api, profiles };
