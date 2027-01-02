'use strict';
// Each atlas entry encodes four binary edge labels in NESW bit order.
function validateMap(m, size, check) {
  const bytes = (value, length) => {
    check(
      typeof value === 'string' &&
        value.length === 4 * Math.ceil(length / 3) &&
        /^[a-zA-Z0-9+/]+={0,2}$/.test(value),
    );
    const b = Buffer.from(value, 'base64');
    check(b.length === length);
    return b;
  };
  if (m.kind === undefined) {
    bytes(m.data, size * size);
    return;
  }
  const uint = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
  check(
    ['solid', 'procedural', 'wang'].includes(m.kind) &&
      uint(m.seed, 0xffffffff) &&
      uint(m.gain, 256) &&
      uint(m.illumination, 256),
  );
  if (m.fiber !== undefined) {
    const f = m.fiber;
    check(
      m.kind === 'procedural' &&
        f &&
        uint(f.frequency, 256) &&
        f.frequency > 0 &&
        uint(f.density, 256) &&
        f.density > 0 &&
        Number.isInteger(f.slope) &&
        Math.abs(f.slope) <= 256 &&
        uint(f.bend, 8) &&
        uint(f.contrast, 255) &&
        uint(f.fuzz, 255) &&
        uint(f.grain, 255),
    );
  }
  bytes(m.light, (Math.ceil(size / 16) + 1) ** 2);
  if (m.kind !== 'wang') return;
  bytes(m.tiles, 16 * 64 * 64);
  const cols = Math.ceil(size / 64),
    ids = bytes(m.cells, cols * cols);
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    check(id < 16);
    if (i % cols) check(id >> 3 === ((ids[i - 1] >> 1) & 1));
    if (i >= cols) check((id & 1) === ((ids[i - cols] >> 2) & 1));
  }
}

// Serialized with the webview script. Decode only on a material change.
function makeSampler(m, size) {
  if (m.kind === undefined) {
    const pixels = atob(m.data);
    return (x, y) => pixels.charCodeAt(y * size + x);
  }
  function lattice(seed, x, y) {
    let v = seed ^ Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77);
    v ^= v >>> 16;
    v = Math.imul(v, 0x7feb352d);
    v ^= v >>> 15;
    return Math.imul(v, 0x846ca68b) >>> 24;
  }
  function smooth(v) {
    return (v * v * (768 - 2 * v) + 32768) >> 16;
  }
  function field(seed, x, y) {
    const i = x >> 8,
      j = y >> 8,
      u = smooth(x & 255),
      v = smooth(y & 255);
    const top = lattice(seed, i, j) * (256 - u) + lattice(seed, i + 1, j) * u;
    const bottom = lattice(seed, i, j + 1) * (256 - u) + lattice(seed, i + 1, j + 1) * u;
    return ((top * (256 - v) + bottom * v + 32768) >> 16) - 128;
  }
  function fibers(x, y) {
    const f = m.fiber;
    const nap = field(m.seed, x * 23, y * 19);
    const warp = field(m.seed + 1, x * 27, y * 14);
    const axis = x * 256 + y * f.slope + warp * f.bend;
    const strand = field(m.seed + 2, (axis * f.density) >> 8, y * f.frequency);
    const fine = field(m.seed + 3, ((axis - y * 45) * 213) >> 8, y * 80);
    const grain = lattice(m.seed + 4, x, y) - 128;
    return Math.min(
      127,
      Math.max(-128, (nap * 51 + strand * f.contrast + fine * f.fuzz + grain * f.grain + 128) >> 8),
    );
  }
  const light = atob(m.light),
    stride = Math.ceil(size / 16) + 1,
    cols = Math.ceil(size / 64);
  const cells = m.kind === 'wang' ? atob(m.cells) : '',
    tiles = m.kind === 'wang' ? atob(m.tiles) : '';
  return (x, y) => {
    let detail = 0;
    if (m.fiber) detail = fibers(x, y);
    else if (m.kind === 'procedural') {
      let v = m.seed ^ Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77);
      v ^= v >>> 16;
      detail = (Math.imul(v, 0x7feb352d) >>> 24) - 128;
    } else if (m.kind === 'wang') {
      const id = cells.charCodeAt((y >> 6) * cols + (x >> 6));
      detail = tiles.charCodeAt((id << 12) + ((y & 63) << 6) + (x & 63)) - 128;
    }
    const i = (y >> 4) * stride + (x >> 4),
      u = x & 15,
      v = y & 15;
    const top = light.charCodeAt(i) * (16 - u) + light.charCodeAt(i + 1) * u;
    const bottom = light.charCodeAt(i + stride) * (16 - u) + light.charCodeAt(i + stride + 1) * u;
    const shade = ((top * (16 - v) + bottom * v + 128) >> 8) - 128;
    return Math.min(
      255,
      Math.max(0, 128 + ((detail * m.gain + shade * m.illumination + 128) >> 8)),
    );
  };
}
module.exports = { validateMap, makeSampler };
