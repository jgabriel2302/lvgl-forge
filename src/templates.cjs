'use strict';
const { primitives, TEXT } = require('./primitives.cjs');

function checkKeys(node, allowed) {
  for (const key of Object.keys(node.attrs))
    if (!allowed.includes(key)) throw Error('Unsupported attribute on ' + node.tag + ': ' + key);
}

// Bind only whole attribute or text values. Values never become markup.
function bind(value, props) {
  if (!props || !value.includes('{{')) return value;
  const match = /^\{\{([a-z][a-z0-9-]*)\}\}$/.exec(value);
  if (!match || !Object.hasOwn(props, match[1])) throw Error('Invalid component binding: ' + value);
  return props[match[1]];
}

function expand(roots, styleFor) {
  const definitions = new Map();
  const screens = [];
  for (const node of roots) {
    if (node.tag !== 'component') {
      screens.push(node);
      continue;
    }

    const { name, props = '' } = node.attrs;
    if (!name || !/^[A-Z][A-Za-z0-9]*$/.test(name) || primitives.has(name) || definitions.has(name))
      throw Error('Invalid or duplicate component name: ' + name);
    const keys = props.split(/\s+/).filter(Boolean);
    if (new Set(keys).size !== keys.length || keys.some((k) => !/^([a-z][a-z0-9-]*)$/.test(k)))
      throw Error('Invalid component props: ' + name);
    if (node.text || node.children.length !== 1 || node.children[0].tag === 'slot')
      throw Error(name + ' needs a single root element');
    checkKeys(node, ['name', 'props', ...keys.map((k) => 'default-' + k)]);
    const defaults = Object.create(null);
    for (const key of keys) {
      if (Object.hasOwn(node.attrs, 'default-' + key)) defaults[key] = node.attrs['default-' + key];
    }
    definitions.set(name, {
      buffers: node.buffers,
      owner: name,
      stateNames: node.stateNames,
      program: node.program,
      keys,
      defaults,
      channels: node.channels,
      effects: node.effects,
      initial: node.initial,
      body: node.children[0],
    });
  }
  if (screens.length !== 1) throw Error('Expected one screen');
  const initial = [],
    channels = [],
    effects = [];
  const buffers = [],
    programs = [],
    names = [];
  function allocate({
    program,
    channels: inputs = [],
    buffers: specs = [],
    owner = 'App',
    stateNames = [],
    initial: values = [],
    effects: timers = [],
  }) {
    for (const spec of specs) buffers.push({ ...spec, owner: 'component.' + owner });
    const base = initial.length;
    if (base + values.length > 128) throw Error('Too many state slots');
    if (program) {
      programs.push({ base, program });
    }
    for (const [id, slot, memory] of stateNames)
      names.push({ id, slot: base + slot, ...(memory ? { memory, owner } : {}) });
    initial.push(...values);
    for (const input of inputs) {
      if (input.previewStep && channels.some((c) => c.previewStep && c.name !== input.name))
        throw Error('Only one channel can receive preview wheel input');
      channels.push({ ...input, slot: input.slot + base });
    }
    if (effects.length + timers.length > 32) throw Error('Too many interval effects');
    for (const timer of timers)
      effects.push({
        ...timer,
        slot: base + timer.slot,
        gate: timer.gate === null ? null : base + timer.gate,
      });
    return base;
  }
  allocate(screens[0]);
  const ids = new Set();
  let count = 0,
    steps = 0,
    budget = 1000000;
  function index(depth) {
    if (count >= 384 || depth > 24) throw Error('UI exceeds node/depth limit');
    return count++;
  }

  function visit(raw, scope, depth, scale, chain, passed = {}) {
    if (++steps > 1000 || chain.length > 24) throw Error('Component expansion limit exceeded');
    const { tag } = raw;
    if (tag === 'list' || tag === 'keyboard')
      return require('./data.cjs')
        .lower(raw)
        .flatMap((n) => visit(n, scope, depth, scale, chain, passed));
    let children = raw.children;
    if (tag === 'button' && children.length && raw.text) {
      children = [...children];
      children.splice(raw.textIndex ?? 0, 0, {
        tag: 'label',
        attrs: { placement: 'center' },
        text: raw.text,
        children: [],
        caption: true,
      });
      raw = { ...raw, text: '' };
    }
    if (tag === 'slot') {
      checkKeys(raw, ['pass']);
      if (!scope || scope.used || raw.text) throw Error('Expected one slot inside a component');
      scope.used = true;
      const forwarded = Object.create(null);
      for (const key of (raw.attrs.pass ?? '').split(/\s+/).filter(Boolean)) {
        if (!Object.hasOwn(scope.props, key)) throw Error('Unknown slot prop: ' + key);
        forwarded[key] = scope.props[key];
      }
      if (!scope.children.length)
        return children.flatMap((child) => visit(child, scope, depth, scale, chain, forwarded));
      return scope.children.flatMap((child) =>
        visit(child, scope.outer, depth, scale, scope.chain, forwarded),
      );
    }
    const attrs = Object.create(null);
    const resolve = (value) => {
      const result =
        value?.op === 'app'
          ? {
              ...value,
              arg:
                value.arg +
                programs
                  .filter((p) => p.base < (scope?.base ?? 0))
                  .reduce((a, p) => a + p.program.handlers.length, 0),
            }
          : value?.op === 'navigate'
            ? value
            : typeof value === 'object'
              ? { ...value, slot: value.slot + (scope?.base ?? 0) }
              : bind(value, scope?.props);
      if (typeof result === 'object') {
        budget -= JSON.stringify(result).length;
        if (budget < 0) throw Error('Expanded component data too large');
        return result;
      }
      budget -= result.length;
      if (budget < 0) throw Error('Expanded component data too large');
      return result;
    };
    for (const [k, v] of Object.entries(raw.attrs)) attrs[k] = resolve(v);
    let text = resolve(raw.text);
    const input = { tag, attrs, text, children };
    if (tag === 'nav') {
      checkKeys(input, ['root-path']);
      const prefix = attrs['root-path'] ?? '/';
      if (!depth || text || !children.length || !require('./routes.cjs').valid(prefix))
        throw Error('Expected nav with a valid rootPath and route children');
      return children.flatMap((page) => {
        if (page.tag !== 'route' || page.text || page.children.length !== 1)
          throw Error('Expected route with one child inside nav');
        checkKeys(page, ['path', 'on-enter', 'requires']);
        const part = page.attrs.path === undefined ? undefined : resolve(page.attrs.path);
        if (!require('./routes.cjs').valid(part)) throw Error('Invalid route path');
        const path = part === '/' ? prefix : (prefix === '/' ? '' : prefix) + part;
        const enter = page.attrs['on-enter'] && resolve(page.attrs['on-enter']);
        if (
          enter &&
          (enter.op !== 'set' ||
            !(
              (typeof enter.arg === 'boolean' && typeof initial[enter.slot] === 'boolean') ||
              (typeof initial[enter.slot] === 'number' &&
                Number.isInteger(enter.arg) &&
                enter.arg >= 0 &&
                enter.arg < 128)
            ))
        )
          throw Error('Route onEnter requires a boolean or index setter');
        const slot = initial.length;
        if (slot >= 128) throw Error('Too many state slots');
        initial.push(path === '/');
        const nodes = visit(page.children[0], scope, depth, scale, chain, passed);
        if (nodes.length !== 1 || nodes[0].route !== undefined || nodes[0].when)
          throw Error('Expected one unconditional page root per route');
        const node = nodes[0];
        node.route = path;
        node.nav = { slot, index: part === '/', enter, requires: page.attrs.requires };
        node.when = [{ slot, expected: true }];
        if (path !== '/') node.hidden = true;
        return nodes;
      });
    }
    if (tag === 'switch') {
      checkKeys(input, ['value']);
      const selector = attrs.value;
      if (text || selector === undefined) throw Error('Expected switch value');
      const cases = new Map();
      for (const item of children) {
        checkKeys(item, ['value']);
        const key = item.attrs.value;
        if (item.tag !== 'case' || item.text || typeof key !== 'string' || cases.has(key))
          throw Error('Invalid switch case');
        cases.set(key, item.children);
      }
      function renderCase(key) {
        if (!cases.has(key)) throw Error('Expected one of: ' + [...cases.keys()].join(', '));
        return cases.get(key).flatMap((child) => visit(child, scope, depth, scale, chain, passed));
      }
      if (typeof selector === 'string') return renderCase(selector);
      const { slot, yes = true, no = false } = selector;
      if (selector.op || typeof initial[slot] !== 'boolean')
        throw Error('Conditional rendering requires boolean state');
      if (String(yes) === String(no)) return renderCase(String(yes));
      if (!depth) throw Error('Conditional rendering requires a parent widget');
      function guarded(key, expected) {
        const nodes = renderCase(String(key));
        for (const node of nodes) {
          (node.when ??= []).push({ slot, expected });
          if (initial[slot] !== expected) node.hidden = true;
        }
        return nodes;
      }
      return [...guarded(yes, true), ...guarded(no, false)];
    }
    const def = definitions.get(tag);
    if (def) {
      if (chain.includes(tag)) throw Error('Recursive component: ' + tag);
      checkKeys(input, def.keys);
      for (const key of def.keys) {
        if (Object.hasOwn(attrs, key)) continue;
        if (Object.hasOwn(passed, key)) attrs[key] = passed[key];
        else if (Object.hasOwn(def.defaults, key)) attrs[key] = def.defaults[key];
        else throw Error('Missing prop ' + key + ' on ' + tag);
      }
      if (text) throw Error('Pass text as a prop to ' + tag);
      const inner = {
        base: allocate(def),
        props: attrs,
        children,
        outer: scope,
        chain,
        used: false,
      };
      const result = visit(def.body, inner, depth, scale, [...chain, tag]);
      for (const node of result) (node.components ??= []).unshift(tag);
      if (children.length && !inner.used) throw Error(tag + ' has no slot');
      return result;
    }
    const component = primitives.get(tag);
    if (!component) throw Error('Unsupported tag: ' + tag);
    const route = tag === 'div' ? attrs.route : undefined;
    if (route !== undefined) delete attrs.route;
    const slide =
      tag === 'div' && ['top', 'bottom'].includes(attrs['slide-from']) && attrs['slide-from'];
    if (slide) delete attrs['slide-from'];
    const hint = attrs['hint-ms'];
    if (slide && hint !== undefined) delete attrs['hint-ms'];
    const carouselMs = tag === 'div' ? attrs['carousel-ms'] : undefined;
    if (carouselMs !== undefined) delete attrs['carousel-ms'];
    const items = attrs['carousel-items'],
      requires = attrs['carousel-last-requires'];
    if (items !== undefined || requires !== undefined) {
      if (!carouselMs || typeof items !== 'string')
        throw Error('carouselItems requires carouselMs');
      delete attrs['carousel-items'];
      delete attrs['carousel-last-requires'];
    }
    const scroll = attrs.scroll;
    if (scroll !== undefined) {
      if (scroll !== 'vertical' || tag !== 'div') throw Error('Expected scroll="vertical" on div');
      delete attrs.scroll;
    }
    const swipe = require('./swipe.cjs').extractSwipe(tag, attrs);
    let binding, click;
    if (['button', 'div', 'label'].includes(tag) && 'on-click' in attrs) {
      click = attrs['on-click'];
      delete attrs['on-click'];
      if (click !== '' && !click.op) throw Error('Expected onClick handler');
      if (attrs['data-action'] === '') delete attrs['data-action'];
    }
    for (const [key, val] of Object.entries(attrs)) {
      if (typeof val !== 'object') continue;
      if (
        (tag !== 'arc' && tag !== 'lv-bar') ||
        key !== 'value' ||
        val.op ||
        (val.yes === undefined
          ? typeof initial[val.slot] !== 'number'
          : [val.yes, val.no].some((v) => typeof v !== 'number' || v < 0 || v > 100))
      )
        throw Error('Unsupported state binding on ' + tag + '.' + key);
      binding = val;
      attrs.value = String(Math.max(0, Math.min(100, read(val))));
    }
    function read(b) {
      const current = initial[b.slot];
      return b.yes === undefined ? current : current ? b.yes : b.no;
    }
    if (typeof text === 'object') {
      if (text.op || !(TEXT.has(tag) || tag === 'button')) throw Error('Unsupported state text');
      binding = text;
      input.text = text = String(read(binding));
    }
    if (TEXT.has(tag) && attrs.suffix !== undefined) {
      if (!binding || binding.yes !== undefined || typeof initial[binding.slot] !== 'number')
        throw Error('suffix requires a numeric state binding');
      binding = { ...binding, suffix: attrs.suffix };
      input.text = text += attrs.suffix;
      delete attrs.suffix;
    }
    // A project may forward placement directly or through the original style binding.
    const placement =
      attrs.placement ?? (raw.attrs.style === '{{placement}}' ? attrs.style : undefined);
    const centered = placement?.trim() === 'center';
    if (attrs.placement !== undefined) {
      if (attrs.style !== undefined) throw Error('Use either placement or style on ' + tag);
      attrs.style = attrs.placement;
      delete attrs.placement;
    }
    if (centered) delete attrs.style;
    checkKeys(input, ['id', 'class', 'style', ...(component.props || [])]);
    if (attrs.id !== undefined) {
      if (!/^[A-Za-z_][\w-]*$/.test(attrs.id) || ids.has(attrs.id))
        throw Error('Invalid or duplicate ID: ' + attrs.id);
      ids.add(attrs.id);
    }
    if (text && !component.text) throw Error('Unexpected text in ' + tag);
    const output = component.render(input, scale);
    if ((depth === 0) !== (output.tag === 'screen')) throw Error('Invalid nesting for ' + tag);
    if (children.length && !component.container) throw Error('Unexpected children in ' + tag);
    const style = raw.caption ? {} : styleFor(input, output, depth);
    const node = { tag: output.tag, attrs, text, style, index: index(depth), children: [] };
    if (raw.location) node.location = raw.location;
    if (route !== undefined) node.route = route;
    if (raw.data) {
      node.data = { ...raw.data };
      for (const field of ['on-show', 'on-hide']) {
        const a = raw.data[field];
        if (a?.kind === 'app') node.data[field] = { kind: 'app', handler: resolve(a.action).arg };
      }
      for (const field of ['visible', 'disabled']) {
        const local = raw.data[field]?.appSlot;
        if (local !== undefined) node.data[field] = { appSlot: local + (scope?.base ?? 0) };
      }
    }
    if (binding) node.binding = binding;
    if (click) node.click = click;
    if (scroll) {
      if (!style.width || !style.height || swipe)
        throw Error('Scroll requires width, height and no swipe on the same div');
      node.scroll = true;
    }
    if (swipe) node.swipe = swipe;
    if (slide) {
      if (!style.height || output.radial || centered)
        throw Error('slideFrom requires a positioned div with height');
      node.slide = slide === 'bottom' ? -style.height : style.height;
    }
    if (centered) {
      if (!depth) throw Error('Cannot center a screen');
      delete style.left;
      delete style.top;
      node.centered = true;
    }
    if (output.states) node.states = output.states;
    if (output.native) node.native = output.native;
    if (output.arc) node.arc = output.arc;
    node.children = children.flatMap((child) =>
      visit(child, scope, depth + 1, output.scale, chain),
    );
    if (tag === 'button' || click || node.data?.['on-click']) {
      if (swipe || scroll) throw Error('Separate click targets from swipe and scroll containers');
      function decorate(child) {
        if (
          child.tag === 'button' ||
          child.click ||
          child.data?.['on-click'] ||
          child.swipe ||
          child.scroll ||
          child.attrs.scene ||
          child.attrs['data-action'] ||
          (child.native && child.native.kind !== 'icon')
        )
          throw Error('Button children must be decorative: ' + child.tag);
        child.decoration = true;
        child.children.forEach(decorate);
      }
      node.children.forEach(decorate);
    }
    if (carouselMs !== undefined)
      node.carousel = require('./carousel.cjs').prepareCarousel(
        node,
        carouselMs,
        items,
        requires,
        initial,
      );
    if (slide && hint !== undefined) {
      const last = node.children.at(-1);
      if (!/^[1-9]\d{1,4}$/.test(hint) || last?.tag !== 'label' || last.when)
        throw Error('hintMs requires 10–99999 ms and a final unconditional label');
      node.hint = Number(hint);
    }
    if (output.radial) {
      node.radial = output.radial;
      require('./radial.cjs').prepareRadial(node);
    }
    return [node];
  }
  const result = visit(screens[0], null, 0, undefined, []);
  if (result.length !== 1) throw Error('Expected one screen');
  if (programs.length) result[0].programs = programs;
  if (channels.length) result[0].channels = channels;
  if (effects.length) result[0].effects = effects;
  if (initial.length) result[0].initial = initial;
  if (buffers.length) result[0].buffers = buffers;
  if (names.length) result[0].stateNames = names;
  return result[0];
}

module.exports = { expand, TEXT };
