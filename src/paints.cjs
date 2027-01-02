'use strict';
// Bind scene colors to resolved nodes once. Keep application IDs out of the C renderer.
function bind(root) {
  const model = root.scene?.model;
  if (!model) return;
  const valid = (i) =>
    Number.isInteger(i) && i >= 0 && model.themes.every((t) => i < t.colors.length);
  if (model.editBackground !== undefined && !valid(model.editBackground))
    throw Error('Invalid scene edit background');
  if (model.paints === undefined) return;
  if (!Array.isArray(model.paints) || model.paints.length < 1 || model.paints.length > 64)
    throw Error('Expected 1–64 scene paints');
  const nodes = new Map();
  function visit(n) {
    if (n.attrs.id) nodes.set(n.attrs.id, n);
    n.children.forEach(visit);
  }
  visit(root);
  model.paints = model.paints.map((p) => {
    const n = nodes.get(p?.target);
    if (
      !n ||
      n.paint ||
      (!n.native?.styled && !['button', 'div'].includes(n.tag)) ||
      !valid(p.fill) ||
      [p.gradient, p.border].some((i) => i !== undefined && !valid(i))
    )
      throw Error('Invalid scene paint target or color');
    n.paint = true;
    return {
      ...(n.native?.styled ? { icon: true } : {}),
      index: n.index,
      fill: p.fill,
      gradient: p.gradient,
      border: p.border,
    };
  });
}
const api = 'bool forge_set_theme(lv_obj_t *screen, uint32_t theme)';
function emit(model, lines, mount) {
  const { paints, themes } = model;
  const sets = [],
    indices = [];
  for (const p of paints) {
    const key = [p.fill, p.gradient ?? p.fill, p.border ?? p.fill].join(',');
    if (!sets.includes(key)) sets.push(key);
    indices.push(sets.indexOf(key));
  }
  lines.push('    lv_obj_t *paint[' + paints.length + '];');
  paints.forEach((p, i) => mount.push('state->paint[' + i + '] = obj_' + p.index + ';'));
  mount.push('forge_set_theme(obj_0, 0);');
  const rows = themes.map(
    (t) =>
      '{' +
      sets
        .map(
          (key) =>
            '{' +
            key
              .split(',')
              .map((i) => '0x' + t.colors[i].slice(1))
              .join(',') +
            '}',
        )
        .join(',') +
      '}',
  );
  const ids = paints.map(
    (p, i) =>
      '{' +
      [
        indices[i],
        Number(p.gradient !== undefined),
        Number(p.border !== undefined),
        Number(!!p.icon),
      ].join(',') +
      '}',
  );
  return `
${api} {
    if (!screen || theme >= ${themes.length}) return false;
    static const uint32_t colors[][${sets.length}][3] = { ${rows.join(',')} };
    static const uint8_t bindings[][4] = { ${ids.join(',')} };
    for (uint32_t i = 0; i < lv_obj_get_event_count(screen); ++i) {
        lv_event_dsc_t *event = lv_obj_get_event_dsc(screen, i);
        if (!event || lv_event_dsc_get_cb(event) != forge_release) continue;
        forge_state_t *state = lv_event_dsc_get_user_data(event);
        for (unsigned j = 0; j < ${paints.length}; ++j) {
            lv_obj_t *obj = state->paint[j];
            const uint32_t *c = colors[theme][bindings[j][0]];
            ${paints.some((p) => p.icon) ? 'if (bindings[j][3]) { forge_icon_colors(obj,c[0],c[1],c[2]); continue; }' : ''}
            lv_obj_set_style_bg_opa(obj, LV_OPA_COVER, 0);
            lv_obj_set_style_bg_color(obj, lv_color_hex(c[0]), 0);
            if (bindings[j][1]) {
                lv_obj_set_style_bg_grad_color(obj, lv_color_hex(c[1]), 0);
                lv_obj_set_style_bg_grad_dir(obj, LV_GRAD_DIR_VER, 0);
            }
            if (bindings[j][2]) lv_obj_set_style_border_color(obj, lv_color_hex(c[2]), 0);
        }
        return true;
    }
    return false;
}
`;
}
// Preview substitutes for hardware-rendered surfaces. Resolve IDs at compile time.
function bindVariants(root) {
  const model = root.scene?.model;
  const groups = model?.previewVariants;
  if (groups === undefined) return;
  const check = (ok) => {
    if (!ok) throw Error('Invalid scene preview variant');
  };
  check(Array.isArray(groups) && groups.length > 0 && groups.length <= 8);
  const nodes = new Map();
  function visit(n) {
    if (n.attrs.id && n.tag === 'div' && !n.paint) nodes.set(n.attrs.id, n);
    n.children.forEach(visit);
  }
  visit(root);
  const channel = (name, type) => root.data?.channels.findIndex(c => c.name === name && c.type === type);
  model.previewVariants = groups.map(g => {
    check(g && Array.isArray(g.targets) && g.targets.length && g.targets.length <= 16);
    const key = channel(g.key, 'string'), running = channel(g.running, 'boolean');
    check(key >= 0 && running >= 0 && Number.isInteger(g.period) && g.period >= 100 && g.period <= 3600000);
    const count = g.targets[0]?.fills?.length;
    check(count >= 2 && count <= 32);
    const targets = g.targets.map(t => {
      check(t && nodes.has(t.id) && Array.isArray(t.fills) && t.fills.length === count &&
        t.fills.every(i => Number.isInteger(i) && i >= 0 && model.themes.every(v => i < v.colors.length)) &&
        (t.rotate === undefined || typeof t.rotate === 'boolean'));
      const node = nodes.get(t.id); node.previewVariant = true; const index = node.index;
      nodes.delete(t.id);
      return { index, fills: t.fills, rotate: !!t.rotate };
    });
    return { key, running, period: g.period, targets };
  });
}
module.exports = { bindVariants, bind, api, emit };
