'use strict';
const layouts = [
  ['qwertyuiop', 'asdfghjkl', 'zxcvbnm', ['ABC', '123', 'Space', 'Del']],
  ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM', ['abc', '123', 'Space', 'Del']],
  ['1234567890', '!@#$%^&*()', '-_=+.,:;/?', ['abc', 'More', 'Space', 'Del']],
  ['[]{}<>', '~`|\\', '\'"', ['abc', '123', 'Space', 'Del']],
].map((layout) => layout.map((row) => [...row]));
const header = `
typedef void (*forge_delta_t)(void *context,const char *command,int32_t delta);
bool forge_bind_delta(lv_obj_t *screen,forge_delta_t fn,void *context);
bool forge_rotate(lv_obj_t *screen,const char *id,int32_t delta);
typedef struct { char label[64]; bool flag; uint8_t level; } forge_item_t;
typedef void (*forge_dispatch_t)(void *context, const char *command, const forge_item_t *item, const char *input);
bool forge_bind_dispatch(lv_obj_t *screen, forge_dispatch_t fn, void *context);
bool forge_publish_string(lv_obj_t *screen, const char *name, const char *value);
bool forge_publish_bool(lv_obj_t *screen, const char *name, bool value);
typedef struct { char label[96], detail[80]; bool flag; uint8_t level; } forge_row_t;
bool forge_publish_rows(lv_obj_t *screen, const char *name, const forge_row_t *items, size_t count);
bool forge_publish_list(lv_obj_t *screen, const char *name, const forge_item_t *items, size_t count);
`;
function emit({ app, channels, nodes, encoders, buttons }, out, q, routed, modular = false) {
  const linkage = modular ? '' : 'static ';
  const { lines, init, release, mount } = out;
  const body = [],
    paint = [],
    sync = [],
    callbacks = [];
  const field = (k) => 's->d' + k;
  let usesMembership = false;
  const expr = (e) => {
    if (e.appSlot !== undefined) return 's->s' + e.appSlot;
    if (e.op) {
      const a = expr(e.a);
      if (e.op === '!') return '(!' + a + ')';
      const b = expr(e.b);
      if (e.op === '?') return '(' + a + ' ? ' + b + ' : ' + expr(e.c) + ')';
      if (e.op === '===' || e.op === '!==')
        return (
          '(' +
          (e.a.type === 'string'
            ? 'strcmp(' + a + ', ' + b + ') ' + e.op.slice(0, 2) + ' 0'
            : a + ' ' + e.op.slice(0, 2) + ' ' + b) +
          ')'
        );
      return '(' + a + ' ' + e.op + ' ' + b + ')';
    }
    if (e.value !== undefined) return typeof e.value === 'string' ? q(e.value) : String(e.value);
    const f = field(e.id);
    if (!e.field) return f;
    if (e.rowIndex !== undefined) {
      const j = f + '.offset+' + e.rowIndex;
      const item = f + '.items[' + j + ']';
      const valid = j + '<' + f + '.count';
      if (e.field === 'rowDetail') return '(' + valid + ' ? ' + item + '.detail : "")';
      if (e.field === 'rowLabel') return '(' + valid + ' ? ' + item + '.label : "")';
      if (e.field === 'rowLevel') return '(' + valid + ' ? ' + item + '.level : 0)';
      if (e.field === 'rowFlag') return '(' + valid + ' && ' + item + '.flag)';
      usesMembership = true;
      const t = field(channels.findIndex((c) => c.name === e.form.matchChannel));
      return (
        '(' + valid + ' && forge_list_contains(' + t + '.items,' + t + '.count,' + item + '.label))'
      );
    }
    const index = f + '.selected';
    return {
      editing: f + '.editing',
      invalid: f + '.invalid',
      discarding: f + '.discarding',
      canSubmit: `(${f}.editing && !${f}.discarding && (!${f}.items[${index}].flag || ${f}.length>=${e.form.minLength}))`,
      mask: f + '.mask',
      empty: '(' + f + '.count==0)',
      flag: '(' + f + '.editing && ' + f + '.items[' + index + '].flag)',
      label: '(' + f + '.editing ? ' + f + '.items[' + index + '].label : "")',
      previous: '(' + f + '.offset>0)',
      next: '(' + f + '.offset+' + e.form.pageSize + '<' + f + '.count)',
    }[e.field];
  };
  lines.push('    unsigned route_index; forge_delta_t delta; void *delta_context;');
  init.push('state->route_index=0; state->delta=NULL; state->delta_context=NULL;');
  lines.push('    forge_dispatch_t dispatch; void *dispatch_context;');
  init.push('state->dispatch=NULL; state->dispatch_context=NULL;');
  const lists = channels.some((c) => c.type === 'list');
  if (lists)
    body.push(`static void forge_wipe(char *p, size_t n) {
    volatile char *v=p;
    while(n--) *v++=0;
}`);
  channels.forEach((c, i) => {
    const f = field(i);
    if (c.type === 'list') {
      lines.push(
        `    struct { ${c.form?.readOnly ? 'forge_row_t' : 'forge_item_t'} items[${c.capacity}]; int count, offset, selected, length, layout; bool editing, invalid, discarding; const char *destination; char input[96], mask[28]; } d${i};`,
      );
      init.push(`memset(&state->d${i},0,sizeof(state->d${i}));`);
      release.push(
        `    forge_wipe(state->d${i}.input,sizeof(state->d${i}.input));\n    forge_wipe(state->d${i}.mask,sizeof(state->d${i}.mask));`,
      );
      body.push(`static void forge_clear_${i}(forge_state_t *s) {
    forge_wipe(${f}.input,sizeof(${f}.input));
    ${f}.editing=${f}.invalid=${f}.discarding=false;
    ${f}.destination=NULL;
    ${f}.length=${f}.layout=0;
    forge_wipe(${f}.mask,sizeof(${f}.mask));
}`);
    } else {
      lines.push(c.type === 'string' ? `    char d${i}[96];` : `    bool d${i};`);
      init.push(
        c.type === 'string'
          ? `strcpy(state->d${i},${q(c.initial)});`
          : `state->d${i}=${c.initial};`,
      );
    }
  });
  const keyboard = nodes.some((n) => n.keyboard);
  if (keyboard) {
    for (const [i, map] of layouts.entries()) {
      const keys = map.flatMap((row, r) => [...(r ? ['\n'] : []), ...row]);
      body.push(
        `static const char *forge_keys_${i}[]={${keys.map((x) => (x === '\n' ? '"\\n"' : q(x))).join(',')},""};`,
      );
    }
    body.push(
      'static const char **forge_maps[]={forge_keys_0,forge_keys_1,forge_keys_2,forge_keys_3};',
    );
  }
  function action(a) {
    if (a.kind === 'app') return 'forge_app(s,' + a.handler + ',0);';
    if (a.kind === 'dispatch')
      return `if(s->dispatch) s->dispatch(s->dispatch_context,${q(a.command)},NULL,NULL);`;
    const f = field(a.id),
      clear = `forge_clear_${a.id}(s);`,
      size = a.form.pageSize;
    switch (a.kind) {
      case 'clear':
        return clear + f + '.offset=0;';
      case 'cancel':
        return a.form.confirmDiscard
          ? `if(${f}.editing && ${f}.length) ${f}.discarding=true; else ${clear}`
          : clear;
      case 'resume':
        return `${f}.discarding=false; ${f}.destination=NULL;`;
      case 'discard':
        return `if(${f}.discarding) {
            ${routed ? 'const char *dest=' + f + '.destination;' : ''}
            ${clear}
            ${routed ? 'if(dest) forge_navigate(lv_obj_get_screen(lv_event_get_current_target(event)),dest);' : ''}
        }`;
      case 'prevPage':
        return `if(${f}.offset>=${size}) ${f}.offset-=${size};`;
      case 'nextPage':
        return `if(${f}.offset+${size}<${f}.count) ${f}.offset+=${size};`;
      case 'select':
        if (a.matchId !== undefined) {
          const t = field(a.matchId);
          return `if(${f}.offset+${a.row}<${f}.count) {
            const int row=${f}.offset+${a.row};
            int match=0;
            while(match<${t}.count && strcmp(${t}.items[match].label,${f}.items[row].label)) ++match;
            if(match<${t}.count) {
                if(!${t}.editing) {
                    ${t}.selected=match;
                    ${t}.editing=true;
                    if(!forge_navigate(lv_obj_get_screen(lv_event_get_current_target(event)),${q(a.form.matchRoute)})) forge_clear_${a.matchId}(s);
                }
            } else { ${clear} ${f}.selected=row; ${f}.editing=true; }
        }`;
        }
        return `if(${f}.offset+${a.row}<${f}.count) { ${clear} ${f}.selected=${f}.offset+${a.row}; ${f}.editing=true; }`;
      case 'submit':
        return `if(${f}.editing && !${f}.discarding && s->dispatch) {
        forge_item_t item=${f}.items[${f}.selected];
        if(item.flag && ${f}.length<${a.form.minLength}) ${f}.invalid=true;
        else {
            char input[96];
            memcpy(input,${f}.input,sizeof(input));
            ${clear}
            s->dispatch(s->dispatch_context,${q(a.command)},&item,item.flag?input:NULL);
            forge_wipe(input,sizeof(input));
        }
    }`;
    }
  }
  for (const n of nodes) {
    const i = n.index,
      v = 's->data' + i,
      f = field(n.form?.id);
    lines.push(`    lv_obj_t *data${i};`);
    mount.push(`state->data${i}=obj_${i};`);
    let visible = n.visible ? expr(n.visible) : 'true';
    let text = n.text
      ? n.text.type === 'boolean'
        ? '(' + expr(n.text) + '?"true":"false")'
        : expr(n.text)
      : null;
    if (n.virtual) {
      const { top, stride, height } = n.virtual;
      if (n.row === 0) {
        const pool = n.form.form.pageSize;
        lines.push('    lv_obj_t *extent' + i + ';');
        mount.push(`{lv_obj_t *box=lv_obj_get_parent(obj_${i});
        state->extent${i}=lv_obj_create(box);
        lv_obj_remove_style_all(state->extent${i});
        lv_obj_remove_flag(state->extent${i},LV_OBJ_FLAG_CLICKABLE|LV_OBJ_FLAG_SCROLLABLE);
        lv_obj_set_size(state->extent${i},1,1);
        lv_obj_add_event_cb(box,forge_window_${i},LV_EVENT_SCROLL,state);}`);
        callbacks.push(`static void forge_window_${i}(lv_event_t *event){
          forge_state_t *s=lv_event_get_user_data(event);
          int first=(lv_obj_get_scroll_y(lv_event_get_target(event))-${top})/${stride};
          first=LV_CLAMP(0,first,LV_MAX(0,${f}.count-${pool}));
          if(${f}.offset!=first){${f}.offset=first;forge_refresh_data(s);}
        }`);
        paint.push(
          `    lv_obj_set_y(s->extent${i},${f}.count?${top + height - 1}+(${f}.count-1)*${stride}:0);`,
        );
      }
      paint.push(`    lv_obj_set_y(${v},${top + n.row * stride}+${f}.offset*${stride});`);
    }
    if (n.row !== undefined) {
      const j = f + '.offset+' + n.row;
      visible = '(' + visible + ' && ' + j + '<' + f + '.count)';
      if (!n.customRow)
        text = '(' + j + '<' + f + '.count ? ' + f + '.items[' + j + '].label : "")';
    }
    if (n.visible || n.row !== undefined)
      paint.push(`    lv_obj_update_flag(${v},LV_OBJ_FLAG_HIDDEN,!(${visible}));`);
    if (n.disabled)
      paint.push(
        `    if(${expr(n.disabled)}) lv_obj_add_state(${v},LV_STATE_DISABLED); else lv_obj_remove_state(${v},LV_STATE_DISABLED);`,
      );
    if (text) {
      const target = n.tag === 'button' ? `lv_obj_get_child(${v},0)` : v;
      paint.push(
        `    { lv_obj_t *label=${target}; const char *next=${text}; if(strcmp(lv_label_get_text(label),next)) lv_label_set_text(label,next); }`,
      );
    }
    if (n.keyboard) {
      lines.push(`    int map${i};`);
      init.push(`state->map${i}=-1;`);
      paint.push(
        `    if(s->map${i}!=${f}.layout) { s->map${i}=${f}.layout; lv_buttonmatrix_set_map(${v},forge_maps[${f}.layout]);${n.form.form.keyPopovers ? ` lv_buttonmatrix_set_button_ctrl_all(${v}, LV_BUTTONMATRIX_CTRL_POPOVER | LV_BUTTONMATRIX_CTRL_NO_REPEAT);` : ''} }`,
      );
    }
    if (n['on-click'] || n.keyboard) {
      mount.push(
        `lv_obj_add_event_cb(obj_${i},forge_input_${i},${n.keyboard ? 'LV_EVENT_VALUE_CHANGED' : 'LV_EVENT_CLICKED'},state);`,
      );
      callbacks.push(`static void forge_input_${i}(lv_event_t *event) {
    forge_state_t *s=lv_event_get_user_data(event);
    if(lv_obj_has_flag(${v},LV_OBJ_FLAG_HIDDEN)||lv_obj_has_state(${v},LV_STATE_DISABLED)) return;
    ${
      n.keyboard
        ? `uint32_t id=lv_buttonmatrix_get_selected_button(${v});
    if(id==LV_BUTTONMATRIX_BUTTON_NONE) return;
    const char *key=lv_buttonmatrix_get_button_text(${v},id);
    if(!key||!${f}.editing||${f}.discarding) return;
    if(!strcmp(key,"Del")) { if(${f}.length) ${f}.input[--${f}.length]=0; }
    else if(!strcmp(key,"Space")||strlen(key)==1) {
        if(${f}.length<${n.form.form.maxLength}) ${f}.input[${f}.length++]=key[1]?' ':key[0];
    } else ${f}.layout=!strcmp(key,"ABC")?1:!strcmp(key,"123")?2:!strcmp(key,"More")?3:0;
    ${f}.invalid=false;
    forge_wipe(${f}.mask,sizeof(${f}.mask));
    if(${f}.length) {
        int count=${f}.length<16?${f}.length:16;
        memset(${f}.mask,'*',count);
        ${
          n.form.form.revealLast
            ? `if(${f}.items[${f}.selected].flag) {
            char last=${f}.input[${f}.length-1];
            if(last==' ') { memcpy(${f}.mask+count-1,"[ ]",3); count+=2; }
            else ${f}.mask[count-1]=last;
        }`
            : ''
        }
        lv_snprintf(${f}.mask+count,sizeof(${f}.mask)-count,"  (%d)",${f}.length);
    }`
        : action(n['on-click'])
    }
    forge_refresh_data(s);
}`);
    }
    if (n['on-show'] || n['on-hide']) {
      lines.push(`    bool shown${i};`);
      init.push(`state->shown${i}=false;`);
      const show = n.guards.map((g) => (g.expected ? '' : '!') + 's->s' + g.slot).join(' && ');
      const lifecycle = [n['on-show'], n['on-hide']].filter(Boolean).every((a) => a.kind === 'app');
      const ready = lifecycle
        ? app.services.length
          ? 's->app_ready && s->request'
          : 's->app_ready'
        : 's->dispatch';
      sync.push(`    if(${ready} && s->shown${i}!=(${show})) {
        s->shown${i}=!s->shown${i};
        if(s->shown${i}) { ${n['on-show'] ? action(n['on-show']) : ''} }
        else { ${n['on-hide'] ? action(n['on-hide']) : ''} }
    }`);
    }
  }
  function requiresDelta(body) {
    return body.some(
      (s) =>
        (s.kind === 'dispatch' && s.a) ||
        (s.kind === 'if' && requiresDelta(s.yes) && requiresDelta(s.no)),
    );
  }
  const turns = encoders.map((e, i) => {
    function ref(role, index) {
      if (index === undefined) return;
      const name = 'encoder_' + role + '_' + i;
      lines.push('    lv_obj_t *' + name + ';');
      mount.push('state->' + name + '=obj_' + index + ';');
      return 's->' + name;
    }
    const field = ref('target', e.index),
      blocker = ref('blocker', e.blocker);
    return `    if(${e.available === undefined ? '' : 's->d' + e.available + ' && '}s->route_index==${e.page} && !strcmp(id,${q(e.id)})) {
        ${blocker ? `if(!lv_obj_has_flag(${blocker},LV_OBJ_FLAG_HIDDEN))return false;` : ''}
        ${
          e.target
            ? `for(lv_obj_t *o=${field};o;o=lv_obj_get_parent(o)) if(lv_obj_has_flag(o,LV_OBJ_FLAG_HIDDEN))return false;
        uint32_t key=delta>0?LV_KEY_RIGHT:LV_KEY_LEFT;
        lv_obj_send_event(${field},LV_EVENT_KEY,&key);`
            : e.handler !== undefined
              ? `${requiresDelta(app.handlers[e.handler]) ? 'if(!s->delta){return false;}' : ''}forge_app(s,${e.handler},delta);`
              : `if(!s->delta)return false;
        s->delta(s->delta_context,${expr(e.onRotate)},delta);`
        }
        return true;
    }`;
  });
  mount.push('forge_refresh_data(state);');
  body.push(
    `${linkage}void forge_refresh_data(forge_state_t *s) {
    (void)s;
    ${app ? 'forge_derive(s);' : ''}
${sync.join('\n')}
${paint.join('\n')}
}`,
    ...callbacks,
    `${linkage}forge_state_t *forge_data_state(lv_obj_t *screen) {
    if(!screen) return NULL;
    for(uint32_t i=0;i<lv_obj_get_event_count(screen);++i){
        lv_event_dsc_t *e=lv_obj_get_event_dsc(screen,i);
        if(e && lv_event_dsc_get_cb(e)==forge_release) return lv_event_dsc_get_user_data(e);
    }
    return NULL;
}
bool forge_bind_delta(lv_obj_t *screen,forge_delta_t fn,void *context) {
    forge_state_t *s=forge_data_state(screen);
    if(!s)return false;
    s->delta=fn;
    s->delta_context=context;
    return true;
}
bool forge_rotate(lv_obj_t *screen,const char *id,int32_t delta) {
    forge_state_t *s=forge_data_state(screen);
    if(!s||!id||!delta)return false;
${turns.join('\n')}
    return false;
}
bool forge_bind_dispatch(lv_obj_t *screen,forge_dispatch_t fn,void *context) {
    forge_state_t *s=forge_data_state(screen);
    if(!s) return false;
    s->dispatch=fn;
    s->dispatch_context=context;
    forge_refresh_data(s);
    return true;
}`,
  );
  body.push(require('./button-c.cjs').emit(buttons, out, q, routed));
  for (const [kind, type] of [
    ['string', 'const char *value'],
    ['boolean', 'bool value'],
    ['list', 'const forge_item_t *items,size_t count'],
    ['rows', 'const forge_row_t *items,size_t count'],
  ]) {
    const cases = [];
    channels.forEach((c, i) => {
      if ((c.form?.readOnly ? 'rows' : c.type) !== kind) return;
      const f = field(i);
      const adjust =
        kind === 'rows'
          ? nodes
              .filter((n) => n.row === 0 && n.form.id === i)
              .map(
                (n) => `{ lv_obj_t *box=lv_obj_get_parent(s->data${n.index});
            ${n.virtual ? 'lv_obj_scroll_to_y(box,0,LV_ANIM_OFF);' : ''}if(lv_obj_has_flag(box, LV_OBJ_FLAG_SCROLLABLE)) lv_obj_readjust_scroll(box,LV_ANIM_OFF); }`,
              )
              .join('\n')
          : '';
      cases.push(`    if(!strcmp(name,${q(c.name)})) {
        ${
          kind === 'list' || kind === 'rows'
            ? `if(count>${c.capacity}||(!items&&count)) return false;
        for(size_t i=0;i<count;++i) if(!memchr(items[i].label,0,sizeof(items[i].label))${kind === 'rows' ? '||!memchr(items[i].detail,0,sizeof(items[i].detail))' : ''}) return false;
        forge_clear_${i}(s);
        ${f}.offset=0;
        ${f}.count=(int)count;
        if(count) memcpy(${f}.items,items,count*sizeof(*items));`
            : kind === 'string'
              ? `if(!value||strlen(value)>=sizeof(${f})) return false;
        strcpy(${f},value);`
              : `${f}=value;`
        }
        forge_refresh_data(s);
        ${adjust}
        return true;
    }`);
    });
    body.push(`bool forge_publish_${kind === 'boolean' ? 'bool' : kind}(lv_obj_t *screen,const char *name,${type}) {
    forge_state_t *s=forge_data_state(screen);
    if(!s||!name) return false;
    ${kind === 'list' || kind === 'rows' ? '(void)items; (void)count;' : '(void)value;'}
${cases.join('\n')}
    return false;
}`);
  }
  if (usesMembership)
    body.unshift(`static bool forge_list_contains(const forge_item_t *items,int count,const char *label) {
    for(int i=0;i<count;++i) if(!strcmp(items[i].label,label)) return true;
    return false;
}`);
  return body.join('\n');
}
module.exports = { header, emit, layouts };
