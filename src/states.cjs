'use strict';
// Later selectors win in the web preview when multiple states match.
const selectors = {
  disabled: 'LV_STATE_DISABLED',
  hover: 'LV_STATE_HOVERED',
  'focus-visible': 'LV_STATE_FOCUS_KEY',
  active: 'LV_STATE_PRESSED',
};
const properties = {
  'background-color': 'bg_color',
  color: 'text_color',
  'border-color': 'border_color',
  'border-width': 'border_width',
  'border-radius': 'radius',
};

function validateState(state, style) {
  if (!Object.hasOwn(selectors, state)) throw Error('Unsupported pseudo-class: ' + state);
  for (const key of Object.keys(style))
    if (!Object.hasOwn(properties, key)) throw Error('Unsupported state property: ' + key);
}
function emitStates(node, v, emit) {
  for (const [pseudo, state] of Object.entries(selectors)) {
    const style = node.states?.[pseudo];
    if (!style) continue;
    for (const [key, value] of Object.entries(style)) {
      if (key === 'background-color') {
        if (pseudo === 'disabled' && node.paint)
          emit('lv_obj_set_style_bg_grad_dir(' + v + ',LV_GRAD_DIR_NONE,' + state + ');');
        emit(
          'lv_obj_set_style_bg_opa(' +
            v +
            ', ' +
            (value === null ? 'LV_OPA_TRANSP' : 'LV_OPA_COVER') +
            ', ' +
            state +
            ');',
        );
      }
      if (value === null) continue;
      const literal = typeof value === 'number' ? value : 'lv_color_hex(0x' + value.slice(1) + ')';
      emit('lv_obj_set_style_' + properties[key] + '(' + v + ', ' + literal + ', ' + state + ');');
    }
  }
}
function previewStates(node) {
  let css = '';
  for (const state of Object.keys(selectors)) {
    const style = node.states?.[state];
    if (!style) continue;
    css += '#forge-' + node.index + ':' + state + '{';
    if (state === 'disabled' && Object.hasOwn(style, 'background-color'))
      css += 'background-image:none!important;';
    for (const [key, v] of Object.entries(style)) {
      css +=
        key +
        ':' +
        (v === null ? 'transparent' : typeof v === 'number' ? v + 'px' : v) +
        '!important;';
    }
    if (style['border-width']) css += 'border-style:solid!important;';
    css += '}';
  }
  return css;
}
module.exports = { validateState, emitStates, previewStates };
