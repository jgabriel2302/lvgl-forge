'use strict';
// Resolve the fixed-size subset once so both renderers share pixel boundaries.
const keys = new Set([
  'display',
  'gap',
  'flex-direction',
  'justify-content',
  'align-items',
  'grid-template-columns',
  'grid-template-rows',
]);
function check(ok, msg) {
  if (!ok) throw Error('Layout: ' + msg);
}
function tracks(spec, extent, gap) {
  const parts = spec.trim().split(/\s+/);
  check(parts.length <= 128, 'too many grid tracks');
  let free = extent - gap * (parts.length - 1),
    weight = 0;
  const tracks = parts.map((part) => {
    const m = /^([1-9]\d{0,3})(px|fr)$/.exec(part);
    check(m, 'use positive integer px or fr grid tracks');
    const size = Number(m[1]);
    if (m[2] === 'px') {
      free -= size;
      return { px: size };
    }
    weight += size;
    return { fr: size };
  });
  check(free >= 0, 'grid exceeds available space');
  let cursor = 0;
  return tracks.map(({ px, fr }) => {
    const start = Math.round(cursor);
    cursor += px ?? (free * fr) / weight;
    const size = Math.round(cursor) - start;
    check(size > 0, 'empty grid track');
    cursor += gap;
    return { start, size };
  });
}
function resolve(node) {
  const s = node.style,
    props = {};
  for (const k of Object.keys(s))
    if (keys.has(k)) {
      props[k] = s[k];
      delete s[k];
    }
  if (Object.keys(props).length) {
    const {
      display,
      gap = '0px',
      'flex-direction': dir = 'row',
      'justify-content': justify = 'flex-start',
      'align-items': align = 'flex-start',
      'grid-template-columns': cols,
      'grid-template-rows': rows,
    } = props;
    check(
      ['div', 'screen'].includes(node.tag) && ['grid', 'flex'].includes(display),
      'Unsupported CSS display, use flex or grid on div or screen',
    );
    const inset = 2 * ((s.padding || 0) + (s['border-width'] || 0)),
      w = s.width - inset,
      h = s.height - inset;
    check(w > 0 && h > 0, 'container requires width and height');
    check(/^\d{1,4}px$|^0$/.test(gap), 'gap requires pixels');
    const g = parseInt(gap, 10),
      children = node.children;
    for (const c of children)
      check(
        !c.centered &&
          !c.radial &&
          !c.slide &&
          c.style.left === undefined &&
          c.style.top === undefined,
        'remove explicit positions and centering from items',
      );
    if (display === 'flex') {
      check(
        !cols && !rows && ['row', 'column'].includes(dir),
        'expected row or column and no grid tracks',
      );
      check(
        ['flex-start', 'center', 'flex-end', 'space-between'].includes(justify) &&
          ['flex-start', 'center', 'flex-end'].includes(align),
        'unsupported flex alignment',
      );
      const row = dir === 'row',
        main = row ? 'width' : 'height',
        cross = row ? 'height' : 'width';
      const n = children.length;
      let free = (row ? w : h) - Math.max(0, n - 1) * g;
      for (const { style: t } of children) {
        check(t.width && t.height, 'flex items require width and height');
        free -= t[main];
      }
      check(free >= 0, 'flex items exceed available space');
      const shift = (key, v) => (key === 'center' ? v / 2 : key === 'flex-end' ? v : 0);
      let cursor = shift(justify, free);
      for (const { style: t } of children) {
        const spare = (row ? h : w) - t[cross];
        check(spare >= 0, 'item exceeds cross axis');
        t[row ? 'left' : 'top'] = Math.round(cursor);
        t[row ? 'top' : 'left'] = Math.round(shift(align, spare));
        cursor += t[main] + g + (justify === 'space-between' && n > 1 ? free / (n - 1) : 0);
      }
    } else {
      check(
        cols &&
          !('flex-direction' in props) &&
          !('justify-content' in props) &&
          !('align-items' in props),
        'grid requires grid-template-columns and no flex options',
      );
      const x = tracks(cols, w, g),
        count = Math.max(1, Math.ceil(children.length / x.length));
      const y = tracks(rows ?? Array(count).fill('1fr').join(' '), h, g);
      check(y.length >= count, 'not enough grid rows');
      children.forEach(({ style: t }, i) => {
        const a = x[i % x.length],
          b = y[Math.floor(i / x.length)];
        t.left = a.start;
        t.top = b.start;
        t.width ??= a.size;
        t.height ??= b.size;
        check(t.width <= a.size && t.height <= b.size, 'item exceeds grid cell');
      });
    }
  }
  node.children.forEach(resolve);
}
module.exports = { keys, resolve };
