'use strict';
function emit(buttons, { lines, init, release, mount }, q, routed) {
  if (!buttons.length) return '';
  const cases = [],
    timers = [],
    resets = [];
  lines.push('    lv_obj_t *button_screen;');
  mount.push('state->button_screen=obj_0;');
  buttons.forEach((b, i) => {
    const f = 'button' + i,
      p = 's->' + f;
    const run = (a) => {
      if (!a) return '';
      if (a.button !== undefined)
        return `{
        lv_obj_t *target=s->data${a.button};
        bool enabled=true;
        for(lv_obj_t *o=target;o;o=lv_obj_get_parent(o))
            if(lv_obj_has_flag(o,LV_OBJ_FLAG_HIDDEN)||lv_obj_has_state(o,LV_STATE_DISABLED)) {enabled=false; break;}
        if(enabled) lv_obj_send_event(target,LV_EVENT_CLICKED,NULL);
      }`;
      if (a.op === 'app') return 'forge_app(s,' + a.arg + ',0);';
      if (a.op === 'dispatch')
        return 'if(s->dispatch) s->dispatch(s->dispatch_context,' + q(a.arg) + ',NULL,NULL);';
      if (a.op === 'navigate') return 'forge_navigate(s->button_screen,' + q(a.arg) + ');';
      return (
        'switch(' +
        p +
        '.selection) {\n' +
        a.paths
          .map(
            (path, j) =>
              '        case ' + j + ': forge_navigate(s->button_screen,' + q(path) + '); break;',
          )
          .join('\n') +
        '\n    }'
      );
    };
    const selection = b.selectionSlot === undefined ? '0' : 's->s' + b.selectionSlot;
    lines.push(
      '    struct { lv_timer_t *timer; bool down, pending, held; int selection; uint32_t at; } ' +
        f +
        ';',
    );
    init.push('memset(&state->' + f + ',0,sizeof(state->' + f + '));');
    const timed = b.onLongPress || (b.onClick && b.onDoubleClick);
    if (timed)
      mount.push(
        'state->' + f + '.timer=lv_timer_create(forge_' + f + ',10,state);',
        'if(!state->' + f + '.timer){lv_obj_delete(obj_0);return NULL;}',
        'lv_timer_pause(state->' + f + '.timer);',
      );
    if (timed)
      release.push('    if(state->' + f + '.timer) lv_timer_delete(state->' + f + '.timer);');
    resets.push(`    ${p}.down=${p}.pending=${p}.held=false;
    ${timed ? `lv_timer_pause(${p}.timer);` : ''}`);
    if (timed)
      timers.push(`static void forge_${f}(lv_timer_t *timer) {
    forge_state_t *s=lv_timer_get_user_data(timer);
    uint32_t elapsed=lv_tick_elaps(${p}.at);
    (void)elapsed;
    ${
      b.onLongPress
        ? `if(${p}.down && elapsed>=${b.longPressMs}) {
        lv_timer_pause(timer);
        ${p}.held=true;
        ${p}.pending=false;
        ${run(b.onLongPress)}
    }`
        : ''
    }
    ${
      b.onClick && b.onDoubleClick
        ? `if(!${p}.down && ${p}.pending && elapsed>=${b.doubleClickMs}) {
        lv_timer_pause(timer);
        ${p}.pending=false;
        ${run(b.onClick)}
    }`
        : ''
    }
}`);
    cases.push(`    if(s->route_index==${b.page} && !strcmp(id,${q(b.id)})) {
        if(down==${p}.down) return true;
        ${timed ? `lv_timer_pause(${p}.timer);` : ''}
        if(down) {
            ${
              b.onDoubleClick
                ? `if(${p}.pending && lv_tick_elaps(${p}.at)>=${b.doubleClickMs}) {
                ${p}.pending=false;
                ${run(b.onClick)}
                if(s->route_index!=${b.page}) return true;
            }`
                : ''
            }
            ${p}.selection=${selection};
            ${p}.at=lv_tick_get();
            ${p}.down=true;
            ${p}.held=false;
            ${b.onLongPress ? 'lv_timer_resume(' + p + '.timer);' : ''}
            ${run(b.onPress)}
        } else {
            ${b.onLongPress ? 'if(!' + p + '.held) forge_' + f + '(' + p + '.timer);' : ''}
            if(!${p}.down) return true;
            ${p}.down=false;
            ${run(b.onRelease)}
            if(s->route_index!=${b.page} || ${p}.held) return true;
            ${
              b.onDoubleClick
                ? `if(${p}.pending) {
                ${p}.pending=false;
                ${run(b.onDoubleClick)}
            } else {
                ${p}.pending=true;
                ${p}.at=lv_tick_get();
                ${b.onClick ? 'lv_timer_resume(' + p + '.timer);' : ''}
            }`
                : run(b.onClick)
            }
        }
        return true;
    }`);
  });
  return (
    timers.join('\n') +
    `
${
  routed
    ? `static void forge_cancel_buttons(forge_state_t *s) {
${resets.join('\n')}
}`
    : ''
}
bool forge_button(lv_obj_t *screen,const char *id,bool down) {
    forge_state_t *s=forge_data_state(screen);
    if(!s || !id) return false;
${cases.join('\n')}
    return false;
}`
  );
}
module.exports = { emit };
