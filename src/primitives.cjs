'use strict';

function integer(value, key, min, max) {
  if (!/^\d+$/.test(value) || +value < min || +value > max)
    throw Error(key + ' must be an integer from ' + min + ' to ' + max);
  return Number(value);
}

function color(value) {
  if (!/^#[a-fA-F0-9]{6}$/.test(value)) throw Error('Expected #RRGGBB color');
  return value.toUpperCase();
}

function choice(value, options) {
  if (!options.includes(value)) throw Error('Expected one of: ' + options.join(', '));
  return value;
}

const screen = {
  container: true,
  props: ['width', 'height', 'shape'],
  render({ attrs }) {
    const { width = '480', height = '480', shape = 'rect' } = attrs;
    choice(shape, ['round', 'rect']);
    return {
      tag: 'screen',
      fixed: {
        width: integer(width, 'screen width', 64, 4096),
        height: integer(height, 'screen height', 64, 4096),
      },
      defaults: { 'background-color': '#080D16', color: '#FFFFFF' },
    };
  },
};

const button = {
  container: true,
  props: ['data-action'],
  text: true,
  render({ attrs }) {
    const action = attrs['data-action'];
    if (action !== undefined && !/^[A-Za-z_][\w.-]{0,63}$/.test(action))
      throw Error('data-action requires an identifier');
    return {
      tag: 'button',
      defaults: { 'background-color': '#2563EB', color: '#FFFFFF', 'border-radius': 12 },
    };
  },
};

const arc = {
  props: ['size', 'value', 'thickness', 'track', 'color', 'cap', 'progress-ms'],
  render({ attrs }) {
    const size = integer(attrs.size ?? '120', 'size', 8, 4096);
    const progressMs = integer(attrs['progress-ms'] ?? '0', 'progressMs', 0, 5000);
    if (progressMs && progressMs < 16) throw Error('progressMs must be 0 or at least 16 ms');
    const thickness = integer(attrs.thickness ?? '4', 'thickness', 1, Math.floor(size / 2));
    return {
      tag: 'arc',
      fixed: { width: size, height: size },
      arc: {
        cap: choice(attrs.cap ?? 'butt', ['butt', 'round']),
        progressMs,
        value: integer(attrs.value ?? '0', 'value', 0, 100),
        thickness,
        track: color(attrs.track ?? '#1D4956'),
        color: color(attrs.color ?? '#60F3D0'),
      },
    };
  },
};

const div = {
  container: true,
  props: ['scene', 'size', 'viewbox', 'radial-inset', 'transition-ms'],
  render({ attrs }) {
    const inset = integer(attrs['radial-inset'] ?? '0', 'radialInset', 0, 2048);
    const ms = integer(attrs['transition-ms'] ?? '260', 'transitionMs', 16, 5000);
    if (inset && attrs.size === undefined) throw Error('Radial transition requires size');
    if (attrs.size === undefined) {
      if (attrs.viewbox !== undefined) throw Error('viewbox requires size');
      return { tag: 'div' };
    }
    const size = integer(attrs.size, 'size', 1, 4096);
    const units = integer(attrs.viewbox ?? size, 'viewbox', 1, 4096);
    return {
      tag: 'div',
      radial: inset ? { inset, ms } : undefined,
      fixed: { width: size, height: size },
      scale: size / units,
    };
  },
};

const rect = {
  props: ['box', 'fill', 'radius'],
  render({ attrs }, scale = 1) {
    const box = (attrs.box ?? '').trim().split(/\s+/);
    if (box.length !== 4) throw Error('box requires x y width height');
    const [left, top, width, height] = box.map((value, i) => {
      const pixels = Math.round(integer(value, 'box', i < 2 ? 0 : 1, 4096) * scale);
      return integer(pixels, 'scaled box', i < 2 ? 0 : 1, 4096);
    });
    const radius =
      attrs.radius === 'pill'
        ? Math.ceil(Math.min(width, height) / 2)
        : integer(attrs.radius ?? 0, 'radius', 0, 4096);
    return {
      tag: 'div',
      defaults: {
        left,
        top,
        width,
        height,
        'background-color': color(attrs.fill),
        'border-radius': radius,
      },
    };
  },
};
const TEXT = new Set(['label', 'span', 'p', 'h1', 'h2']);
const primitives = new Map(Object.entries({ screen, button, arc, div, rect }));
for (const tag of TEXT)
  primitives.set(tag, { text: true, render: () => ({ tag, defaults: { color: '#FFFFFF' } }) });
require('./native.cjs').register(primitives);
module.exports = { primitives, TEXT };
