'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { localModules } = require('./local-modules.cjs');
const markers = ['device-forge.json', 'lvgl-forge.json'];
function readProject(file, openText = () => undefined) {
  if (!/^index\.(html|jsx|tsx)$/.test(path.basename(file))) return;
  const marker = markers.find((name) => {
    const full = path.join(path.dirname(file), name);
    return openText(full) !== undefined || fs.existsSync(full);
  });
  if (!marker) return;
  try {
    const config = JSON.parse(localModules(file, openText)(marker));
    if (!config || typeof config !== 'object' || Array.isArray(config))
      throw Error('Expected a project object');
    if (
      config.target !== undefined &&
      !['simulator', 'lvgl', 'esp32-s3', 'rp2040', 'uno', 'stm32'].includes(config.target)
    )
      throw Error('Expected simulator, lvgl, esp32-s3, rp2040, uno or stm32 target');
    if (
      config.telemetry !== undefined &&
      (!config.telemetry ||
        typeof config.telemetry !== 'object' ||
        Array.isArray(config.telemetry) ||
        Object.keys(config.telemetry).some((k) => !['baudRate', 'sync', 'labels'].includes(k)) ||
        (config.telemetry.sync !== undefined &&
          !require('./telemetry.cjs').validSync(config.telemetry.sync)) ||
        (Object.hasOwn(config.telemetry, 'baudRate') &&
          !require('./telemetry.cjs').rates.includes(config.telemetry.baudRate)))
    )
      throw Error('Expected telemetry with a supported USB baudRate');
    const labels = config.telemetry?.labels;
    if (
      labels !== undefined &&
      (!labels ||
        typeof labels !== 'object' ||
        Array.isArray(labels) ||
        Object.keys(labels).length > 32 ||
        Object.entries(labels).some(
          ([key, list]) =>
            !/^[a-zA-Z][\w.]{0,26}$/.test(key) ||
            !Array.isArray(list) ||
            list.length > 32 ||
            list.some((v) => typeof v !== 'string' || v.length > 48),
        ))
    )
      throw Error('Expected telemetry labels as arrays of short strings');
    if (config.modular !== undefined && typeof config.modular !== 'boolean')
      throw Error('Expected boolean modular');
    if (config.mocks !== undefined) {
      if (!Array.isArray(config.mocks) || config.mocks.length > 32)
        throw Error('Expected up to 32 mock files');
      const read = localModules(file, openText);
      const merged = Object.create(null);
      let bytes = 0;
      function merge(obj, name) {
        if (!obj || typeof obj !== 'object' || Array.isArray(obj))
          throw Error('Expected command map in ' + name);
        for (const [command, response] of Object.entries(obj)) {
          if (Object.hasOwn(merged, command)) throw Error('Duplicate mock command ' + command);
          merged[command] = response;
        }
      }
      if (config.simulation !== undefined) merge(config.simulation, marker);
      for (const name of config.mocks) {
        if (typeof name !== 'string' || !/^mocks\/[\w-]+\.json$/.test(name))
          throw Error('Expected mocks/name.json');
        const text = read(name);
        if ((bytes += Buffer.byteLength(text)) > 800000) throw Error('Mock files too large');
        try {
          merge(JSON.parse(text), name);
        } catch (e) {
          throw Error(name + ': ' + e.message);
        }
      }
      config.simulation = merged;
    }
    if (
      config.debug !== undefined &&
      (!config.debug ||
        typeof config.debug.configuration !== 'string' ||
        !config.debug.configuration.trim() ||
        Object.keys(config.debug).length !== 1)
    )
      throw Error('Expected debug.configuration to name a VS Code launch configuration');
    if (config.device !== undefined) require('./environment.cjs').validate(config);
    if (config.firmware !== undefined) require('./firmware.cjs').validate(config.firmware);
    require('./memory.cjs').validate(config.memory);
    if (!Object.hasOwn(config, 'peripherals')) config.peripherals = [];
    Object.defineProperty(config, 'projectFile', { value: marker });
    return config;
  } catch (e) {
    throw Object.assign(Error(marker + ': ' + e.message), { sourceFile: marker });
  }
}
function resolve(root, devices, marker = markers[0]) {
  const fail = (msg) => {
    throw Object.assign(Error(marker + ' peripherals: ' + msg), { sourceFile: marker });
  };
  if (!Array.isArray(devices) || devices.length > 64) fail('Expected an array of up to 64 inputs');
  const ids = new Set(),
    nodes = new Map();
  let shortcut = false;
  function visit(n) {
    if (n.attrs.id) nodes.set(n.attrs.id, n);
    n.children.forEach(visit);
  }
  visit(root);
  return devices.map((d, i) => {
    const bad = (msg) => fail('[' + i + '] ' + msg);
    if (!d || typeof d !== 'object' || Array.isArray(d)) bad('Expected input object');
    const { type, id, label = id, channel } = d;
    if (typeof id !== 'string' || !/^[_a-zA-Z][\w.-]{0,63}$/.test(id) || ids.has(id))
      bad('Expected unique input id');
    ids.add(id);
    if (typeof label !== 'string' || !label.trim() || label.length > 64)
      bad('Expected label of 1–64 characters');
    const fields = new Map([
      ['encoder', ['step', 'min', 'max', 'target', 'captureWithin', 'shortcuts']],
      ['button', ['pressed', 'released']],
      ['number', ['min', 'max']],
    ]);
    if (!fields.has(type)) bad('Expected encoder, button or number');
    for (const k of Object.keys(d))
      if (!['id', 'type', 'label', 'channel', ...fields.get(type)].includes(k))
        bad('Unsupported ' + type + ' field ' + k);
    if (root.data?.buttons.some((b) => b.id === id)) {
      if (type !== 'button' || Object.keys(d).some((k) => !['type', 'id', 'label'].includes(k)))
        bad('useButton requires a raw button without channel or levels');
      return { id, type, label, event: true };
    }
    if (root.data?.encoders.some((e) => e.id === id)) {
      if (
        type !== 'encoder' ||
        Object.keys(d).some((k) => !['type', 'id', 'label', 'shortcuts'].includes(k))
      )
        bad('useEncoder requires a raw encoder without channel, range or target');
      if (d.shortcuts !== undefined && typeof d.shortcuts !== 'boolean')
        bad('Expected boolean shortcuts');
      if (d.shortcuts && shortcut) bad('Only one encoder may own shortcuts');
      if (d.shortcuts) shortcut = true;
      return { id, type, label, shortcuts: d.shortcuts, event: true };
    }
    const c = root.channels?.find((c) => c.name === channel);
    if (!c && (channel !== undefined || type !== 'encoder' || !d.target))
      bad('Expected a declared useChannel input');
    const int = (k, fallback) => {
      const v = d[k] === undefined ? fallback : d[k];
      if (!Number.isInteger(v) || v < -2147483648 || v > 2147483647)
        bad('Expected signed integer for ' + k);
      return v;
    };
    const input = { id, type, label, channel, slot: c?.slot };
    if (type === 'button') {
      input.pressed = int('pressed', 1);
      input.released = int('released', 0);
      if (input.pressed === input.released) bad('Button levels must differ');
    } else if (c) {
      input.min = int('min', -2147483648);
      input.max = int('max', 2147483647);
      if (input.min >= input.max || c.initial < input.min || c.initial > input.max)
        bad('Invalid range for ' + channel);
    }
    if (type === 'encoder') {
      input.step = int('step', 1);
      if (input.step < 1) bad('Expected positive encoder step');
      if (d.shortcuts !== undefined && typeof d.shortcuts !== 'boolean')
        bad('Expected boolean shortcuts');
      if (d.shortcuts && shortcut) bad('Only one encoder may own shortcuts');
      if (d.shortcuts) shortcut = input.shortcuts = true;
      if (d.target !== undefined) {
        const n = nodes.get(d.target);
        if (!n?.swipe?.right) bad('Expected horizontal swipe target id');
        input.target = n.index;
      }
      if (d.captureWithin !== undefined) {
        const n = nodes.get(d.captureWithin);
        if (!n || input.target === undefined) bad('Expected captureWithin id and target');
        input.captureWithin = n.index;
      }
    }
    return input;
  });
}
module.exports = { readProject, resolve, markers };
