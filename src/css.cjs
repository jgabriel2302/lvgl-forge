'use strict';

// Bound both recursive fallback expansion and the amount of substituted text.
function substitute(input, vars) {
  let budget = 256;
  function expand(s, path) {
    if (--budget < 0 || path.length > 32) throw Error('CSS variable expansion limit exceeded');
    let out = '',
      start;
    while ((start = s.indexOf('var(')) >= 0) {
      let depth = 1,
        comma = -1,
        i = start + 4;
      for (; i < s.length && depth; i++) {
        if (s[i] === '(') depth++;
        if (s[i] === ')') depth--;
        if (s[i] === ',' && depth === 1 && comma === -1) comma = i;
      }
      const key = s.slice(start + 4, comma < 0 ? i - 1 : comma).trim();
      if (depth || !/^--[a-zA-Z_][\w-]*$/.test(key)) throw Error('Invalid CSS var()');
      if (path.includes(key)) throw Error('Circular CSS variable: ' + key);
      if (Object.hasOwn(vars, key)) out += s.slice(0, start) + expand(vars[key], [...path, key]);
      else if (comma >= 0)
        out += s.slice(0, start) + expand(s.slice(comma + 1, i - 1).trim(), path);
      else throw Error('Undefined CSS variable: ' + key);
      if (out.length > 10000) throw Error('Expanded CSS value too long');
      s = s.slice(i);
    }
    return out + s;
  }
  return expand(input, []);
}

function pixels(input, property, parent, own) {
  const fail = () => {
    throw Error('Invalid CSS length for ' + property + ': ' + input);
  };
  if (!/^calc\([\s\S]*\)$/.test(input) && !/^[+-]?(?:\d*\.)?\d+(px|%)?$/.test(input)) fail();
  let i = 0;
  function take(re) {
    const m = re.exec(input.slice(i).trimStart());
    if (!m) return '';
    i = input.length - input.slice(i).trimStart().length + m[0].length;
    return m[0];
  }
  function atom(depth) {
    if (depth > 24) fail();
    const sign = take(/^[+-]/) === '-' ? -1 : 1;
    if (take(/^(?:calc)?\(/)) {
      const result = sum(depth + 1);
      if (!take(/^\)/)) fail();
      result.value *= sign;
      return result;
    }
    const literal = take(/^(?:\d*\.)?\d+(?:px|%)?/);
    if (!literal) fail();
    let value = sign * parseFloat(literal);
    if (literal.endsWith('%')) {
      if (property === 'border-radius') {
        if (!own?.width || !own?.height) throw Error('Percentage radius requires width and height');
        return { value: (value * Math.min(own.width, own.height)) / 100, length: true };
      }
      const axis = ['height', 'top'].includes(property) ? 'height' : 'width';
      if (!parent?.[axis] || !['left', 'top', 'width', 'height', 'padding'].includes(property))
        throw Error('Percentage for ' + property + ' requires a known parent ' + axis);
      value = (value * parent[axis]) / 100;
    }
    return { value, length: /px$|%$/.test(literal) };
  }
  function product(depth) {
    const a = atom(depth);
    let op;
    while ((op = take(/^[*/]/))) {
      const b = atom(depth);
      if (op === '/') {
        if (b.length || !b.value) fail();
        a.value /= b.value;
      } else {
        if (a.length && b.length) fail();
        a.value *= b.value;
        a.length ||= b.length;
      }
    }
    return a;
  }
  function sum(depth) {
    const a = product(depth);
    let op;
    while ((op = take(/^[+-]/))) {
      const b = product(depth);
      if (a.length !== b.length && a.value && b.value) fail();
      a.value += op === '+' ? b.value : -b.value;
      a.length ||= b.length;
    }
    return a;
  }
  const n = sum(0).value;
  if (i !== input.length || !Number.isFinite(n)) fail();
  return Math.round(n);
}
module.exports = { substitute, pixels };
