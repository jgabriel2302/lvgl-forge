'use strict';
const ts = require('typescript');

// One channel exposes the last integer and an independent activity flag.
function parseChannel(call, slot, literal, fail) {
  const [key, config] = call.arguments;
  if (!ts.isStringLiteralLike(key) || !/^[a-zA-Z_][\w.-]{0,63}$/.test(key.text))
    fail(key, 'Expected a channel name such as sensor.value');
  if (!ts.isObjectLiteralExpression(config)) fail(config, 'Expected channel options');
  const options = Object.create(null);
  for (const prop of config.properties) {
    if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name))
      fail(prop, 'Use literal channel options');
    const k = prop.name.text;
    if (
      !['initial', 'timeout', 'previewStep', 'previewMin', 'previewMax'].includes(k) ||
      Object.hasOwn(options, k)
    )
      fail(prop, 'Unknown or duplicate channel option: ' + k);
    const v = literal(prop.initializer);
    if (typeof v !== 'number') fail(prop, 'Channel options must be integers');
    options[k] = v;
  }
  const { initial = 0, timeout = 2000, previewStep, previewMin = 0, previewMax = 100 } = options;
  if (timeout < 10) fail(config, 'Channel timeout must be at least 10 ms');
  if (previewStep === undefined && ('previewMin' in options || 'previewMax' in options))
    fail(config, 'Preview bounds require previewStep');
  if (
    previewStep !== undefined &&
    (previewStep < 1 || previewMin >= previewMax || initial < previewMin || initial > previewMax)
  )
    fail(config, 'Invalid channel preview range or step');
  return { name: key.text, slot, timeout, initial, previewStep, previewMin, previewMax };
}

const declaration = 'bool forge_publish_int(lv_obj_t *screen, const char *channel, int32_t value);';

function channelC(channels, { lines, init, mount, release }, render) {
  const fields = [],
    callbacks = [];
  channels.forEach(({ slot, timeout }, i) => {
    const timer = 'state->idle' + i;
    fields.push('    lv_timer_t *idle' + i + ';');
    init.push(timer + ' = NULL;');
    mount.push(
      timer + ' = lv_timer_create(forge_idle_' + i + ', ' + timeout + ', state);',
      'if (!' + timer + ') { lv_obj_delete(obj_0); return NULL; }',
      'lv_timer_pause(' + timer + ');',
    );
    release.push('    if (' + timer + ') lv_timer_delete(' + timer + ');');
    callbacks.push(
      'static void forge_idle_' + i + '(lv_timer_t *timer) {',
      '    forge_state_t *state = lv_timer_get_user_data(timer);',
      '    lv_timer_pause(timer);',
      '    state->s' + (slot + 1) + ' = false;',
      ...render(slot + 1),
      '}',
    );
  });
  lines.push(...fields);
  if (!channels.length) return [];
  // Find this screen's state without occupying application-owned LVGL user_data.
  callbacks.push(
    declaration.slice(0, -1) + ' {',
    '    if (!screen || !channel) return false;',
    '    forge_state_t *state = NULL;',
    '    for (uint32_t i = 0; i < lv_obj_get_event_count(screen); ++i) {',
    '        lv_event_dsc_t *d = lv_obj_get_event_dsc(screen, i);',
    '        if (d && lv_event_dsc_get_cb(d) == forge_release) {',
    '            state = lv_event_dsc_get_user_data(d);',
    '            break;',
    '        }',
    '    }',
    '    if (!state) return false;',
    '    bool delivered = false;',
  );
  channels.forEach(({ name, slot }, i) => {
    callbacks.push(
      '    if (strcmp(channel, "' + name + '") == 0) {',
      '        state->s' + slot + ' = value;',
      '        state->s' + (slot + 1) + ' = true;',
      ...[...render(slot), ...render(slot + 1)].map((line) => '    ' + line),
      '        lv_timer_reset(state->idle' + i + ');',
      '        lv_timer_resume(state->idle' + i + ');',
      '        delivered = true;',
      '    }',
    );
  });
  return [...callbacks, '    return delivered;', '}'];
}
const unsubscribed =
  declaration.slice(0, -1) +
  ' {\n    (void)screen; (void)channel; (void)value;\n    return false;\n}\n';
module.exports = { parseChannel, channelC, declaration, unsubscribed };
