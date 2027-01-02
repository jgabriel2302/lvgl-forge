'use strict';
// Static schema: only known LVGL constructors and typed parameters reach the C emitter.
function check(ok, msg) {
  if (!ok) throw Error(msg);
}
function number(value, min, max) {
  check(
    /^\d+$/.test(value) && +value >= min && +value <= max,
    'Expected integer ' + min + '..' + max,
  );
  return +value;
}
const text = (s) => {
  check(s.length <= 1024 && !s.includes('\0'), 'Invalid text');
  return s;
};
const tint = (s) => {
  check(/^#[a-fA-F0-9]{6}$/.test(s), 'Expected #RRGGBB');
  return s;
};
const value = (s) => number(s, 0, 100);
const checked = (s) => {
  check(['true', 'false'].includes(s), 'Expected true or false');
  return s === 'true';
};
const period = (s) => number(s, 100, 60000);
const items = (s) => {
  const parts = text(s).split('|');
  check(
    parts.length <= 16 && parts.every((p) => p.trim() && !/[\n\r]/.test(p)),
    'Expected 1..16 nonempty items separated by |',
  );
  return parts;
};
const selected = (s) => number(s, 0, 15);
function series(s) {
  const values = items(s).map(value);
  check(values.length >= 2, 'Expected two or more samples');
  return values;
}
function date(s) {
  const dt = new Date(s + 'T00:00:00Z');
  check(
    /^\d{4}-\d\d-\d\d$/.test(s) &&
      +s.slice(0, 4) >= 1900 &&
      Number.isFinite(+dt) &&
      dt.toISOString().slice(0, 10) === s,
    'Expected YYYY-MM-DD',
  );
  return s.split('-').map(Number);
}
function rows(s) {
  const cells = text(s).split(';').map(items);
  check(
    cells.length <= 16 && cells.every((r) => r.length === cells[0].length),
    'Expected rectangular table',
  );
  return cells;
}
const symbols = [
  'wifi',
  'bluetooth',
  'settings',
  'home',
  'play',
  'pause',
  'power',
  'ok',
  'close',
  'bell',
  'audio',
  'battery_empty',
  'battery_1',
  'battery_2',
  'battery_3',
  'battery_full',
  'charge',
];
function symbol(s) {
  check(symbols.includes(s), 'Unsupported LVGL symbol');
  return s;
}
function ref(s) {
  check(!s || /^[A-Za-z_][\w.-]{0,63}$/.test(s), 'Invalid reference');
  return s;
}
const schema = {
  obj: {},
  label: { text },
  bar: { value },
  slider: { value },
  arc: { value },
  switch: { checked },
  checkbox: { checked, text },
  led: { tint, brightness: (s) => number(s, 0, 255) },
  spinner: { period },
  scale: { ticks: (s) => number(s, 2, 101) },
  line: { points: series, tint },
  chart: { values: series, tint },
  dropdown: { items, selected },
  roller: { items, selected },
  spinbox: { value: (s) => number(s, 0, 9999) },
  textarea: { text, placeholder: text, ref },
  keyboard: {
    mode: (s) => {
      check(['text', 'number'].includes(s), 'Expected text or number');
      return s;
    },
    target: ref,
  },
  buttonmatrix: { items },
  calendar: { date },
  table: { rows },
  list: { items },
  menu: { title: text, items },
  msgbox: { title: text, text },
  tabview: { items },
  tileview: { items },
  win: { title: text, text },
  spangroup: { text, accent: text, tint },
  image: { symbol },
  animimg: {
    frames: (s) => {
      const frames = items(s).map(symbol);
      check(frames.length > 1, 'Expected multiple frames');
      return frames;
    },
    period,
  },
  canvas: { fill: tint },
  icon: {
    tint,
    bitmap: (s) => {
      check(
        s.length >= 512 && s.length <= 32768 && /^[0-9a-f]+$/i.test(s),
        'Expected a hexadecimal A8 mask',
      );
      return s;
    },
  },
  imagebutton: {
    tint,
    bitmap: (s) => {
      check(/^[0-9a-f]{16}$/i.test(s), 'Expected 8x8 bitmap in hexadecimal');
      return s;
    },
    'data-action': (s) => {
      check(ref(s), 'Expected action');
      return s;
    },
  },
};
const changing = new Set([
  'switch',
  'checkbox',
  'slider',
  'arc',
  'dropdown',
  'roller',
  'spinbox',
  'textarea',
  'buttonmatrix',
  'calendar',
  'table',
  'tabview',
  'tileview',
]);
function register(primitives) {
  for (const [kind, fields] of Object.entries(schema)) {
    const tag = 'lv-' + kind;
    primitives.set(tag, {
      props: [
        ...Object.keys(fields),
        ...(kind === 'icon'
          ? ['gradient', 'gradient-end', 'stroke', 'stroke-width', 'shading']
          : []),
        ...(changing.has(kind) ? ['data-action'] : []),
      ],
      container: kind === 'obj',
      render({ attrs }) {
        const data = { kind };
        for (const [key, parse] of Object.entries(fields)) {
          check(Object.hasOwn(attrs, key), 'Missing ' + key + ' on ' + tag);
          try {
            data[key] = parse(attrs[key]);
          } catch (error) {
            throw Error(tag + '.' + key + ': ' + error.message);
          }
        }
        if (kind === 'icon') {
          const end = attrs['gradient-end'],
            width = attrs['stroke-width'];
          check(
            (attrs.gradient === undefined && end === undefined) ||
              (attrs.gradient === 'vertical' && end !== undefined),
            'Use gradient="vertical" with gradient-end',
          );
          check(
            (attrs.stroke === undefined) === (width === undefined),
            'Use stroke with stroke-width',
          );
          check(
            attrs.shading === undefined || (attrs.shading === 'cel' && end !== undefined),
            'Expected cel shading with a gradient',
          );
          if (end !== undefined || width !== undefined) {
            data.styled = true;
            data.end = end === undefined ? data.tint : tint(end);
            data.stroke = width === undefined ? data.tint : tint(attrs.stroke);
            data.radius = width === undefined ? 0 : number(width, 1, 8);
            data.cel = attrs.shading === 'cel';
          }
        }
        if (changing.has(kind) && attrs['data-action']) {
          ref(attrs['data-action']);
          data.onChange = true;
        }
        if (data.items && data.selected !== undefined)
          check(data.selected < data.items.length, 'Selection out of range');
        return { tag, native: data };
      },
    });
  }
}
function linkWidgets(root) {
  const references = new Map(),
    keyboards = [];
  function scan(node) {
    const n = node.native;
    if (n) {
      const { width: w, height: h } = node.style;
      check(w && h, node.tag + ' requires width and height');
      if (n.kind === 'canvas') check(w * h <= 65536, 'Canvas exceeds 65536 pixels');
      if (n.kind === 'icon')
        check(
          w === h && w >= 16 && w <= 128 && w % 4 === 0 && n.bitmap.length === 2 * w * h,
          'Icon requires a matching square A8 mask (16–128 px, multiple of 4)',
        );
      if (n.kind === 'imagebutton') check(w === 32 && h === 32, 'Image button requires 32x32');
      if (n.ref) {
        check(!references.has(n.ref), 'Duplicate reference ' + n.ref);
        references.set(n.ref, node.index);
      }
      if (n.target) keyboards.push(n);
    }
    node.children.forEach(scan);
  }
  scan(root);
  for (const keyboard of keyboards) {
    check(references.has(keyboard.target), 'Unknown text area ' + keyboard.target);
    keyboard.targetIndex = references.get(keyboard.target);
  }
}
function pixels(bitmap) {
  if (bitmap.length >= 512) return bitmap.match(/../g).map((b) => parseInt(b, 16));
  const result = [];
  for (const byte of bitmap.match(/../g)) {
    const row = Array.from({ length: 32 }, (_, x) =>
      parseInt(byte, 16) & (128 >> (x >> 2)) ? 255 : 0,
    );
    for (let y = 0; y < 4; y++) result.push(...row);
  }
  return result;
}
module.exports = { register, linkWidgets, pixels };
