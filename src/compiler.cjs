'use strict';
const { scriptFor, stateC } = require('./interactive.cjs');
const { expand, TEXT } = require('./templates.cjs');
const { emitArc, previewArc } = require('./arc.cjs');
const { linkWidgets } = require('./native.cjs');
const { emitNative } = require('./native-c.cjs');
const { previewNative } = require('./native-preview.cjs');
const { validateState, emitStates, previewStates } = require('./states.cjs');
const numeric = new Set([
  'left',
  'top',
  'width',
  'height',
  'border-width',
  'border-radius',
  'padding',
]);
const colors = new Set(['background-color', 'color', 'border-color']);
const fonts = new Set([12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 38, 40, 42, 44, 46, 48]);
const fail = (msg) => {
  throw new Error(msg);
};
const decode = (s) =>
  s.replace(
    /&(?:amp|lt|gt|quot|apos|#39);/g,
    (e) =>
      ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&#39;': "'" })[e],
  );
const escape = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const { substitute, pixels } = require('./css.cjs');
function decls(input, vars, parent, own) {
  const out = {};
  if (input.length > 10000) fail('CSS declaration is too large');
  for (const entry of input
    .split(';')
    .map((x) => x.trim())
    .filter(Boolean)) {
    const m = /^([a-z-]+|--[a-zA-Z_][\w-]*)\s*:\s*(.*?)$/.exec(entry);
    if (!m) fail('Invalid CSS: ' + entry);
    const [, k, raw] = m;
    if (/^--[a-zA-Z_][\w-]*$/.test(k)) {
      if (!raw) fail('Empty CSS variable');
      out[k] = raw;
      continue;
    }
    if (require('./layout.cjs').keys.has(k)) {
      out[k] = vars ? substitute(raw, vars) : raw;
      continue;
    }
    if (!vars && /var\(|calc\(|%/.test(raw)) {
      if (
        !numeric.has(k) &&
        !colors.has(k) &&
        !['font-size', 'text-align', 'position', 'background'].includes(k)
      )
        fail('Unsupported CSS property: ' + k);
      out[k] = raw;
      continue;
    }
    const v = vars ? substitute(raw, vars) : raw;
    if (numeric.has(k)) {
      const n = pixels(v, k, parent, own);
      if (
        Math.abs(n) > 4096 ||
        (!['left', 'top'].includes(k) && n < 0) ||
        (['width', 'height'].includes(k) && n === 0)
      )
        fail('Invalid range for ' + k);
      out[k] = n;
    } else if (colors.has(k)) {
      if (!/^#[a-fA-F0-9]{6}$/.test(v)) fail(k + ' requires #RRGGBB');
      out[k] = v.toUpperCase();
    } else if (k === 'font-size') {
      if (!/^(?:\d+px|calc\(.+\))$/.test(v) || !fonts.has(pixels(v, k, parent)))
        fail('Use an even Montserrat font size from 12 to 48px');
      out[k] = pixels(v, k, parent);
    } else if (k === 'text-align') {
      if (!['left', 'center', 'right'].includes(v)) fail('Invalid text-align');
      out[k] = v;
    } else if (k === 'position') {
      if (v !== 'absolute') fail('Only position:absolute is supported');
    } else if (k === 'background' && v === 'transparent') {
      out['background-color'] = null;
    } else fail('Unsupported CSS property: ' + k);
  }
  return out;
}
function readMarkup(source) {
  let css = '';
  source = source
    .replace(/<!--[^]*?-->/g, '')
    .replace(/<style\s*>([^]*?)<\/style\s*>/gi, (_, s) => {
      css += s + '\n';
      return '';
    });
  const stack = [],
    roots = [];
  let count = 0;
  const tokens = source.match(/<[^>]*>|[^<]+/g) || [];
  if (tokens.join('') !== source) fail('Malformed markup');
  for (const token of tokens) {
    if (token.startsWith('</')) {
      const m = /^<\/([A-Za-z][A-Za-z0-9-]*)\s*>$/.exec(token);
      if (!m || stack.pop()?.tag !== m[1]) fail('Mismatched closing tag: ' + token);
      continue;
    }
    if (!token.startsWith('<')) {
      if (!token.trim()) continue;
      const n = stack.at(-1);
      if (!n) fail('Text outside element');
      if (n.tag === 'button') {
        if (n.text && n.textIndex !== n.children.length)
          fail('Use explicit labels for multiple button captions');
        n.textIndex = n.children.length;
      }
      n.text += (n.text ? ' ' : '') + decode(token.trim());
      continue;
    }
    const m = /^<([A-Za-z][A-Za-z0-9-]*)([^>]*?)(\/?)>$/.exec(token);
    if (!m) fail('Invalid tag: ' + token);
    if (++count > 1000 || stack.length > 48) fail('Source exceeds node/depth limit');
    const [, tag, raw, selfClosing] = m,
      attrs = Object.create(null);
    const ar = /\s+([a-z][a-z0-9-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gy;
    let a,
      cursor = 0;
    while ((a = ar.exec(raw))) {
      cursor = ar.lastIndex;
      if (Object.hasOwn(attrs, a[1])) fail('Duplicate attribute: ' + a[1]);
      attrs[a[1]] = decode(a[2] ?? a[3]);
    }
    if (raw.slice(cursor).trim()) fail('Invalid attribute syntax');
    const n = { tag, attrs, text: '', children: [] };
    (stack.at(-1)?.children ?? roots).push(n);
    if (!selfClosing) stack.push(n);
  }
  if (stack.length) fail('Expected fully closed elements');
  return { roots, css };
}

function parse(source, loadModule, filename = 'index.html') {
  if (typeof source !== 'string' || source.length > 200000)
    fail('Expected HTML source up to 200KB');
  const entry = /\.[jt]sx$/.test(filename)
    ? require('./jsx.cjs').readJSX(source, loadModule, filename)
    : readMarkup(source);
  const roots = [],
    imports = new Set();
  let css = '',
    total = source.length;
  for (const node of entry.roots) {
    if (node.tag !== 'import') {
      roots.push(node);
      continue;
    }
    const name = node.attrs.src;
    if (
      !name ||
      !/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.forge\.html$/.test(name) ||
      Object.keys(node.attrs).length !== 1 ||
      node.children.length ||
      node.text
    )
      fail('Use an empty import with a project-relative name.forge.html file');
    if (imports.has(name)) fail('Duplicate import: ' + name);
    imports.add(name);
    if (imports.size > 64) fail('Too many component imports');
    const content = loadModule?.(name);
    if (typeof content !== 'string') fail('Missing component module: ' + name);
    total += content.length;
    if (total > 200000) fail('Combined source too large');
    const module = readMarkup(content);
    if (!module.roots.length || module.roots.some((n) => n.tag !== 'component'))
      fail('Module may contain only component definitions and styles: ' + name);
    roots.push(...module.roots);
    css += module.css;
  }
  css += entry.css;
  const rules = [];
  css = css.replace(/\/\*[^]*?\*\//g, '');
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let r;
  while ((r = re.exec(css))) {
    const [selector, state, ...extra] =
      r[1].trim() === ':root' ? [':root'] : r[1].trim().split(':');
    if (extra.length || state === '') fail('Unsupported selector: ' + r[1]);
    if (selector !== ':root' && !/^(?:[.#][a-zA-Z_][\w-]*|[A-Za-z][A-Za-z0-9-]*)$/.test(selector))
      fail('Unsupported selector: ' + selector);
    const style = decls(r[2]);
    if (state) validateState(state, style);
    rules.push({
      selector,
      state,
      style,
      specificity: selector[0] === '#' ? 100 : selector[0] === '.' || selector === ':root' ? 10 : 1,
    });
  }
  if (css.replace(/([^{}]+)\{([^{}]*)\}/g, '').trim()) fail('Malformed CSS');
  rules.sort((a, b) => a.specificity - b.specificity);
  const frames = [];
  function styleFor({ tag, attrs }, output, depth) {
    const parent = frames[depth - 1];
    const vars = { ...parent?.vars };
    const style = { ...output.defaults };
    const classes = new Set((attrs.class || '').split(/\s+/));
    for (const rule of rules) {
      const s = rule.selector;
      if (
        (s === ':root' && !depth) ||
        s === tag ||
        (s[0] === '#' && s.slice(1) === attrs.id) ||
        (s[0] === '.' && classes.has(s.slice(1)))
      ) {
        if (rule.state) {
          if (output.tag !== 'button' && !output.native)
            fail('State selectors require a button or native widget');
          output.states ??= {};
          Object.assign((output.states[rule.state] ??= {}), rule.style);
        } else Object.assign(style, rule.style);
      }
    }
    if (attrs.style) Object.assign(style, decls(attrs.style));
    const local = [];
    for (const key of Object.keys(style))
      if (key.startsWith('--')) {
        local.push(key);
        vars[key] = style[key];
        delete style[key];
      }
    // Resolve aliases at their declaration site before descendants shadow a name.
    const computed = local.map((key) => substitute(vars[key], vars));
    local.forEach((key, i) => {
      vars[key] = computed[i];
    });
    function resolve(block) {
      const ordered = Object.keys(block).sort(
        (a, b) => Number(a === 'border-radius') - Number(b === 'border-radius'),
      );
      for (const key of ordered) {
        const value = block[key];
        if (typeof value === 'string' && /var\(|calc\(|%/.test(value)) {
          delete block[key];
          Object.assign(block, decls(key + ':' + value, vars, parent?.box, output.fixed ?? style));
        }
      }
    }
    resolve(style);
    for (const block of Object.values(output.states ?? {})) resolve(block);
    if (style['background-color'] === null) delete style['background-color'];
    if (output.fixed && output.tag !== 'screen' && ('width' in style || 'height' in style))
      fail('Use size instead of CSS dimensions on ' + tag);
    if (output.arc && Object.keys(style).some((k) => !['left', 'top'].includes(k)))
      fail('Use arc attributes for appearance and CSS left/top for placement');
    Object.assign(style, output.fixed);
    const inset = 2 * ((style.padding || 0) + (style['border-width'] || 0));
    const box = {};
    for (const axis of ['width', 'height'])
      if (style[axis] > inset) box[axis] = style[axis] - inset;
    frames[depth] = { vars, box };
    return style;
  }

  const root = expand(roots, styleFor);
  require('./layout.cjs').resolve(root);
  function loadScene(n) {
    if (n.attrs.scene !== undefined) {
      if (root.scene || n.tag !== 'div' || !n.attrs.id || !n.attrs.size || n.children.length)
        fail('Expected one empty scene div with id and size');
      const name = n.attrs.scene;
      if (!/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.json$/.test(name)) fail('Invalid scene path');
      root.scene = { index: n.index, model: require('./scene.cjs').read(loadModule?.(name)) };
    }
    n.children.forEach(loadScene);
  }
  loadScene(root);
  if (root.scene?.model.overlay) {
    const target = root.children.find((n) => n.attrs.id === root.scene.model.overlay && n.radial);
    if (!target) fail('Scene overlay must reference a radial screen child');
    root.scene.overlay = target.index;
    const overlays = [target];
    for (const spec of root.scene.model.extraOverlays ?? []) {
      const node = root.children.find((n) => n.attrs.id === spec.id && n.radial && n.when);
      if (!node || spec.bands.some(([group, child]) => !node.children[group]?.children[child]))
        fail('Invalid radial overlay or band target');
      spec.index = node.index;
      overlays.push(node);
    }
    if (overlays.length > 1) {
      for (const node of overlays) {
        if (!node.when) fail('Grouped radial overlays must be conditional');
        node.radial.peers = overlays.filter((o) => o !== node).map((o) => o.index);
      }
    }
  }
  require('./paints.cjs').bind(root);
  require('./routes.cjs').collect(root);
  require('./data.cjs').collect(root, entry.encoders, entry.buttons);
  require('./paints.cjs').bindVariants(root);
  linkWidgets(root);
  if (
    entry.native?.tasks.length ||
    entry.native?.flows.length ||
    entry.native?.json.length ||
    entry.native?.workers.length ||
    entry.native?.http.length ||
    entry.native?.rows.length ||
    entry.native?.policies.length
  )
    root.nativeBridge = {
      groups: entry.native.groups,
      tasks: entry.native.tasks,
      flows: entry.native.flows,
      json: entry.native.json,
      libraries: entry.native.libraries,
      workers: entry.native.workers,
      http: entry.native.http,
      rows: entry.native.rows,
      policies: entry.native.policies,
    };
  return root;
}
const cstr = (s) =>
  '"' +
  Buffer.from(String(s), 'utf8').reduce(
    (acc, b) =>
      acc +
      (b === 34
        ? '\\"'
        : b === 92
          ? '\\\\'
          : b >= 32 && b < 127 && b !== 63
            ? String.fromCharCode(b)
            : '\\' + b.toString(8).padStart(3, '0')),
    '',
  ) +
  '"';
function compile(source, loadModule, filename, { modular = false, memory, hardware, target, device } = {}) {
  const root = parse(source, loadModule, filename),
    lines = [],
    fontsUsed = new Set(),
    actions = [];
  if (root.data) actions.push(...root.data.commands);
  let styledIcons = false;
  const connections = [];
  const mounts = [];
  const emit = (s) => lines.push('    ' + s);
  if (root.nativeBridge && !modular)
    throw Error('Native bindings and worker libraries require modular output');
  if (modular && !root.application) throw Error('Modular output requires application logic');
  const sdk = require('./hardware.cjs').generate(hardware,root.nativeBridge?.tasks??[],target,device);
  const plan = require('./memory.cjs').plan(root, memory);
  const state = stateC(root, cstr, modular, plan);
  state?.init.forEach(emit);
  const props = { 'border-width': 'border_width', 'border-radius': 'radius', padding: 'pad_all' };
  function node(n, parent, swipeParent = false, horizontal = false) {
    const v = 'obj_' + n.index,
      s = n.style,
      label = TEXT.has(n.tag),
      button = n.tag === 'button';
    emit(
      'lv_obj_t *' +
        v +
        ' = ' +
        (n.data?.keyboard
          ? 'lv_buttonmatrix_create'
          : n.native
            ? 'lv_' + (n.native.kind === 'icon' ? 'image' : n.native.kind) + '_create'
            : n.arc
              ? 'lv_arc_create'
              : label
                ? 'lv_label_create'
                : button
                  ? 'lv_button_create'
                  : 'lv_obj_create') +
        '(' +
        parent +
        ');',
    );
    if (root.scene && n.attrs.id) mounts.push([n.attrs.id, v]);
    if (!n.native) emit('lv_obj_remove_style_all(' + v + ');');
    if (n.scroll) {
      emit(
        'lv_obj_add_flag(' +
          v +
          ', LV_OBJ_FLAG_SCROLLABLE | LV_OBJ_FLAG_CLICKABLE | LV_OBJ_FLAG_PRESS_LOCK);',
      );
      emit('lv_obj_remove_flag(' + v + ', LV_OBJ_FLAG_SCROLL_ELASTIC);');
      emit('lv_obj_set_scroll_dir(' + v + ', LV_DIR_VER);');
      emit('lv_obj_set_scrollbar_mode(' + v + ', LV_SCROLLBAR_MODE_OFF);');
    } else if (!n.native) emit('lv_obj_clear_flag(' + v + ', LV_OBJ_FLAG_SCROLLABLE);');
    if (n.tag === 'screen' || s.width !== undefined)
      emit('lv_obj_set_width(' + v + ', ' + s.width + ');');
    if (n.tag === 'screen' || s.height !== undefined)
      emit('lv_obj_set_height(' + v + ', ' + s.height + ');');
    if (n.native && !n.centered) emit('lv_obj_set_align(' + v + ', LV_ALIGN_TOP_LEFT);');
    if (n.tag !== 'screen' && !n.centered)
      emit('lv_obj_set_pos(' + v + ', ' + (s.left || 0) + ', ' + (s.top || 0) + ');');
    for (const [k, fn] of Object.entries(props))
      if (s[k] !== undefined) emit('lv_obj_set_style_' + fn + '(' + v + ', ' + s[k] + ', 0);');
    if (s['background-color']) {
      emit(
        'lv_obj_set_style_bg_color(' +
          v +
          ', lv_color_hex(0x' +
          s['background-color'].slice(1) +
          '), 0);',
      );
      emit('lv_obj_set_style_bg_opa(' + v + ', LV_OPA_COVER, 0);');
    } else if (!n.native) emit('lv_obj_set_style_bg_opa(' + v + ', LV_OPA_TRANSP, 0);');
    if (s['border-color'])
      emit(
        'lv_obj_set_style_border_color(' +
          v +
          ', lv_color_hex(0x' +
          s['border-color'].slice(1) +
          '), 0);',
      );
    if (s.color)
      emit('lv_obj_set_style_text_color(' + v + ', lv_color_hex(0x' + s.color.slice(1) + '), 0);');
    if (s['font-size']) {
      fontsUsed.add(s['font-size']);
      emit('lv_obj_set_style_text_font(' + v + ', &lv_font_montserrat_' + s['font-size'] + ', 0);');
    }
    if (s['text-align'])
      emit(
        'lv_obj_set_style_text_align(' +
          v +
          ', LV_TEXT_ALIGN_' +
          s['text-align'].toUpperCase() +
          ', 0);',
      );
    if (n.native?.styled) styledIcons = true;
    if (n.data?.keyboard) {
      emit(`lv_obj_set_style_pad_all(${v},4,0);`);
      emit(`lv_obj_set_style_pad_gap(${v},3,0);`);
      emit(`lv_obj_set_style_bg_opa(${v},LV_OPA_COVER,LV_PART_ITEMS);`);
      emit(`lv_obj_set_style_bg_color(${v},lv_color_hex(0xFFFFFF),LV_PART_ITEMS);`);
      emit(
        `lv_obj_set_style_radius(${v},${n.data.form.form.pillKeys ? 'LV_RADIUS_CIRCLE' : 4},LV_PART_ITEMS);`,
      );
      if (n.data.form.form.keyPopovers) {
        const ink = (s.color ?? '#000000').slice(1);
        emit(
          `lv_obj_set_style_bg_color(${v},lv_color_hex(0x${ink}),LV_PART_ITEMS | LV_STATE_PRESSED);`,
        );
        emit(
          `lv_obj_set_style_text_color(${v},lv_color_white(),LV_PART_ITEMS | LV_STATE_PRESSED);`,
        );
      }
    }
    if (n.native) emitNative(n, v, emit, cstr, connections);
    if (n.arc) emitArc(emit, v, n.arc);
    if (label) emit('lv_label_set_text(' + v + ', ' + cstr(n.text) + ');');
    if (button && (n.text || n.binding || (n.data?.row !== undefined && !n.data.customRow))) {
      emit('lv_obj_t *label_' + n.index + ' = lv_label_create(' + v + ');');
      emit('lv_label_set_text(label_' + n.index + ', ' + cstr(n.text) + ');');
      emit('lv_obj_center(label_' + n.index + ');');
    }
    if (n.data?.text || (n.data?.row !== undefined && !n.data.customRow)) {
      const t = button ? 'label_' + n.index : v;
      if (button && s.width) emit('lv_obj_set_width(' + t + ',' + Math.max(1, s.width - 12) + ');');
      emit('lv_label_set_long_mode(' + t + ',LV_LABEL_LONG_DOT);');
    }
    if (n.states) emitStates(n, v, emit);
    if (n.centered) emit('lv_obj_center(' + v + ');');
    if (state && !n.index)
      emit('lv_obj_add_event_cb(obj_0, forge_release, LV_EVENT_DELETE, state);');
    if (n.hidden) emit('lv_obj_add_flag(' + v + ', LV_OBJ_FLAG_HIDDEN);');
    if (state && n.when) emit('state->branch' + n.index + ' = ' + v + ';');
    if (state && n.binding)
      emit('state->target' + n.index + ' = ' + (button ? 'label_' + n.index : v) + ';');
    if (n.slide && !n.when) fail('slideFrom requires a conditional div');
    if (n.hint && !n.hidden) state.mount.push(`forge_hint(${v}, ${n.hint});`);
    if (n.swipe) {
      emit('lv_obj_add_flag(' + v + ', LV_OBJ_FLAG_CLICKABLE | LV_OBJ_FLAG_PRESS_LOCK);');
      emit('lv_obj_add_event_cb(' + v + ', forge_swipe_' + n.index + ', LV_EVENT_ALL, state);');
    }
    const hit = !!(n.click || n.data?.['on-click']);
    if (hit && !button)
      emit('lv_obj_add_flag(' + v + ', LV_OBJ_FLAG_CLICKABLE | LV_OBJ_FLAG_PRESS_LOCK);');
    if (n.click)
      emit('lv_obj_add_event_cb(' + v + ', forge_click_' + n.index + ', LV_EVENT_CLICKED, state);');
    if (n.attrs['data-action']) {
      actions.push(n.attrs['data-action']);
      emit(
        'lv_obj_add_event_cb(' +
          v +
          ', forge_on_click, ' +
          (n.native?.onChange ? 'LV_EVENT_VALUE_CHANGED' : 'LV_EVENT_CLICKED') +
          ', (void *)' +
          cstr(n.attrs['data-action']) +
          ');',
      );
    }
    // Decorative descendants must not intercept pointer events in a swipe surface.
    const passive =
      !n.data?.keyboard && swipeParent && !hit && !n.swipe && !n.native && n.tag !== 'button';
    if ((passive && !n.scroll) || n.decoration)
      emit('lv_obj_remove_flag(' + v + ', LV_OBJ_FLAG_CLICKABLE);');
    if ((horizontal || (swipeParent && !button)) && !n.swipe && !n.native) {
      emit('lv_obj_add_flag(' + v + ', LV_OBJ_FLAG_EVENT_BUBBLE);');
      if (button) emit('lv_obj_add_flag(' + v + ', LV_OBJ_FLAG_PRESS_LOCK);');
    }
    n.children.forEach((c) =>
      node(c, v, passive || !!n.swipe, n.swipe ? !!n.swipe.right : horizontal),
    );
  }
  node(root, 'NULL');
  connections.forEach(emit);
  state?.mount.forEach(emit);
  for (const [id, v] of mounts) emit('if (mount) mount(' + v + ', ' + cstr(id) + ', context);');
  emit('return obj_0;');
  const bindings =
    (root.data ? require('./data-c.cjs').header : '') +
    (root.data?.buttons.length
      ? 'bool forge_button(lv_obj_t *screen,const char *id,bool down);\n'
      : '') +
    (root.routes && root.data ? 'const char *forge_current_route(lv_obj_t *screen);\n' : '') +
    (root.routes ? require('./routes.cjs').api + ';\n' : '') +
    require('./channels.cjs').declaration +
    '\n';
  const services = root.application ? require('./application-c.cjs').header : '';
  if (modular) {
    const wrap = (api) =>
      '#pragma once\n#include <lvgl.h>\n#ifdef __cplusplus\nextern "C" {\n#endif\n' +
      api +
      '\n#ifdef __cplusplus\n}\n#endif\n';
    state.modules['bindings.h'] = wrap(bindings);
    state.modules['services.h'] = wrap(services);
    if (root.nativeBridge)
      Object.assign(
        state.modules,
        require('./native-bridge.cjs').generate(root.nativeBridge, root, cstr),
      );
    if(sdk)state.modules['forge_hardware.h']=sdk;
    require('./library-output.cjs').mark(state.modules);
  }
  const header =
    '#ifndef LVGL_FORGE_UI_H\n#define LVGL_FORGE_UI_H\n#include <lvgl.h>\n#ifdef __cplusplus\nextern "C" {\n#endif\ntypedef void (*forge_action_handler_t)(const char *action);\nvoid forge_set_action_handler(forge_action_handler_t handler);\n' +
    (plan?.api ?? '') +
    (root.scene
      ? 'typedef void (*forge_mount_t)(lv_obj_t *, const char *, void *);\nlv_obj_t *forge_mount_screen(forge_mount_t mount, void *context);\n'
      : '') +
    (root.scene?.model.paints ? require('./paints.cjs').api + ';\n' : '') +
    (modular ? '#include "bindings.h"\n#include "services.h"\n' : bindings + services) +
    'uint32_t forge_animation_ticks(void);\nlv_obj_t *forge_create_screen(void);\n#ifdef __cplusplus\n}\n#endif\n#endif\n';
  const checks = [...fontsUsed]
    .sort((a, b) => a - b)
    .map(
      (n) =>
        '#if !LV_FONT_MONTSERRAT_' +
        n +
        '\n#error "Enable LV_FONT_MONTSERRAT_' +
        n +
        ' in lv_conf.h"\n#endif',
    )
    .join('\n');
  const code =
    '#include "ui.h"\n' +
    (root.data || root.channels || root.routes ? '#include <string.h>\n' : '') +
    (plan?.code ?? '') +
    checks +
    '\nstatic uint32_t forge_motion_steps;\nuint32_t forge_animation_ticks(void) { return forge_motion_steps; }\nstatic forge_action_handler_t action_handler = NULL;\nvoid forge_set_action_handler(forge_action_handler_t handler) { action_handler = handler; }\n' +
    (root.channels ? '' : require('./channels.cjs').unsubscribed) +
    (styledIcons ? require('./icon-paint.cjs').runtime : '') +
    (state?.code ?? '') +
    (actions.length > (root.data?.commands.length ?? 0)
      ? 'static void forge_on_click(lv_event_t *event) {\n    if (action_handler) action_handler((const char *)lv_event_get_user_data(event));\n}\n'
      : '') +
    (root.scene
      ? '\nlv_obj_t *forge_create_screen(void) { return forge_mount_screen(NULL, NULL); }\nlv_obj_t *forge_mount_screen(forge_mount_t mount, void *context) {\n'
      : '\nlv_obj_t *forge_create_screen(void) {\n') +
    lines.join('\n') +
    '\n}\n';
  if (plan && state?.modules) state.modules['app.c'] = plan.access(state.modules['app.c']);
  return {
    root,
    modules: state?.modules,
    header,
    code: plan ? plan.access(code) : code,
    fonts: [...fontsUsed].sort((a, b) => a - b),
    actions: [...new Set(actions)],
  };
}
function preview(
  root,
  {
    peripherals,
    controls = false,
    projectFile,
    simulation,
    workspace,
    labels,
    devtools = controls && !!(root.location || root.application),
  } = {},
) {
  const devices =
    peripherals === undefined
      ? simulation || devtools
        ? []
        : undefined
      : require('./board.cjs').resolve(root, peripherals, projectFile);
  const panel = controls && devices?.length;
  const simulator = devices && {
    available: devices.map((d) => d.id),
    devices: panel ? devices : devices.filter((d) => d.shortcuts),
    panel: !!panel,
    editor: controls,
    tools: devtools ? { workspace, panel: !!panel, labels, names: root.stateNames } : undefined,
  };
  if (simulation !== undefined)
    require('./data-preview.cjs').validate(root.data, simulation, projectFile);
  if (simulator) simulator.simulation = simulation;
  const { policy = '', script = '' } = scriptFor(root, escape, simulator);
  let stateCSS = '';
  function draw(n, inset = 0) {
    const s = n.style,
      style = [
        'position:' + (n.tag === 'screen' ? 'relative' : 'absolute'),
        'box-sizing:border-box',
        n.overflow ? 'overflow:visible' : 'overflow:hidden',
      ];
    for (const [k, v] of Object.entries(s)) {
      style.push(k + ':' + (numeric.has(k) || k === 'font-size' ? v + 'px' : v));
    }
    if (inset && !n.centered) {
      style.push('left:' + ((s.left ?? 0) + inset) + 'px', 'top:' + ((s.top ?? 0) + inset) + 'px');
    }
    if (n.data?.text || n.data?.row !== undefined)
      style.push('text-overflow:ellipsis;white-space:nowrap;overflow:hidden');
    if (n.scroll)
      style.push(
        'overflow-y:auto;scrollbar-width:none;overscroll-behavior:contain;touch-action:none;user-select:none',
      );
    if (n.decoration || n.native?.kind === 'icon') style.push('pointer-events:none');
    if (n.centered) style.push('left:50%;top:50%;transform:translate(-50%,-50%)');
    if (s['border-width']) style.push('border-style:solid');
    if (n.tag === 'screen' && n.attrs.shape === 'round') style.push('border-radius:50%');
    if (n.tag === 'button' && !n.children.length)
      style.push('display:flex;align-items:center;justify-content:center');
    if (TEXT.has(n.tag) && !n.data?.text && n.data?.row === undefined)
      style.push('white-space:pre-wrap;overflow-wrap:break-word');
    if (n.binding && n.arc?.cap === 'round')
      stateCSS += '#forge-' + n.index + ' circle[stroke-dasharray="0 100"]{stroke-linecap:butt}';
    if (n.data?.keyboard && n.data.form.form.keyPopovers) {
      style.push('overflow:visible');
      const radius = n.data.form.form.pillKeys ? '999px 999px' : '4px 4px';
      const selector = '#forge-' + n.index + ' button:active';
      stateCSS +=
        selector +
        '{position:relative;z-index:1;overflow:visible;background:' +
        (s.color ?? '#000000') +
        '!important;color:transparent!important;border-radius:0 0 ' +
        radius +
        '!important}' +
        selector +
        '::before{content:attr(data-key);pointer-events:none;position:absolute;inset:-100% 0 100%;display:grid;place-items:center;background:inherit;color:white;border-radius:' +
        radius +
        ' 0 0}';
    }
    if (n.states) stateCSS += previewStates(n);
    const hit = n.tag !== 'button' && (n.click || n.data?.['on-click']);
    if (hit) style.push('cursor:pointer');
    const tag = n.tag === 'button' ? 'button' : 'div';
    return (
      '<' +
      tag +
      (n.data ||
      devices?.some((d) => d.captureWithin === n.index) ||
      n.paint ||
      n.previewVariant ||
      n.scroll ||
      n.attrs.scene ||
      n.carouselItem ||
      n.swipe ||
      n.states ||
      n.binding ||
      n.click ||
      n.when
        ? ' id="forge-' + n.index + '"'
        : '') +
      (devtools && n.location
        ? ' data-node="' +
          escape(
            [...(n.components ?? []), n.tag].join(' › ') +
              (n.attrs.id ? ' #' + n.attrs.id : '') +
              (n.route ? ' ' + n.route : ''),
          ) +
          '" data-source="' +
          n.index +
          '" data-widget="' +
          escape(n.tag + ' · ' + n.location.file + ' (' + (n.location.line + 1) + ')') +
          '"'
        : '') +
      (hit ? ' role="button" tabindex="0" data-forge-click' : '') +
      (n.scroll ? ' data-forge-scroll' : '') +
      (n.hidden ? ' hidden' : '') +
      ' style="' +
      escape(style.join(';')) +
      '" ' +
      (n.attrs['data-action'] ? 'title="Action: ' + escape(n.attrs['data-action']) + '"' : '') +
      '>' +
      (n.native ? previewNative(n, escape) : n.arc ? previewArc(n) : escape(n.text)) +
      n.children.map((child) => draw(child, s.padding)).join('') +
      '</' +
      tag +
      '>'
    );
  }
  const body = draw(root);
  return (
    '<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'' +
    policy +
    '"><style>[hidden]{display:none!important}body{display:grid;place-items:center;min-height:100vh;margin:0;background:#181b22;font-family:Arial,sans-serif}button{font:inherit;border:0;background:transparent;padding:0}div{line-height:1.15}' +
    (panel || devtools ? require('./peripherals.cjs').css : '') +
    (devtools ? require('./devtools.cjs').css + require('./workspace.cjs').css : '') +
    stateCSS +
    '</style></head><body>' +
    (devtools
      ? '<div id="forge-workspace"><article class="forge-stage"><header></header><main aria-label="Preview canvas"><div>' +
        body +
        '</div></main></article></div>'
      : body) +
    script +
    '</body></html>'
  );
}
module.exports = { parse, compile, preview };
