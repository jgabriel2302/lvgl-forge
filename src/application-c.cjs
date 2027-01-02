'use strict';
const header = `
typedef void (*forge_request_t)(void *,const char *,int32_t,uint32_t);
typedef void (*forge_cancel_t)(void *,uint32_t);
typedef bool (*forge_text_storage_t)(void *,const char *,bool,char *,size_t);
bool forge_bind_text_storage(lv_obj_t *,forge_text_storage_t,void *);
typedef bool (*forge_storage_t)(void *,const char *,bool,int32_t *);
bool forge_bind_services(lv_obj_t *,forge_request_t,forge_cancel_t,void *);
bool forge_resolve(lv_obj_t *,uint32_t,bool,int32_t);
bool forge_bind_storage(lv_obj_t *,forge_storage_t,void *);
`;
function emit(app, { lines, init, release, mount }, q, render, modular = false) {
  const linkage = modular ? '' : 'static ';
  const painters = [],
    declarations = [];
  const fields = [],
    body = [],
    sync = [],
    writes = new Set(),
    storage = app.shared.filter((x) => x.storage);
  const put = (field, value) => {
    fields.push(field + ';');
    init.push('state->' + value + ';');
  };
  put('lv_obj_t *app_screen', 'app_screen=NULL');
  put('bool app_ready', 'app_ready=false');
  put('forge_request_t request', 'request=NULL');
  put('forge_cancel_t cancel', 'cancel=NULL');
  put('void *service_ctx', 'service_ctx=NULL');
  put('uint32_t serial', 'serial=0');
  const count = Math.max(1, app.services.length);
  fields.push(
    'struct {uint32_t token; unsigned success, failure;bool boolean;} calls[' + count + '];',
  );
  init.push('memset(state->calls,0,sizeof(state->calls));');
  put('forge_text_storage_t text_storage', 'text_storage=NULL');
  put('void *text_ctx', 'text_ctx=NULL');
  put('forge_storage_t storage', 'storage=NULL');
  put('void *store_ctx', 'store_ctx=NULL');
  const prototypes = `${linkage}void forge_app(forge_state_t *,unsigned,int32_t);\n${linkage}void forge_derive(forge_state_t *);`;
  release.push(
    `    state->app_ready=false; for(unsigned i=0;i<${count};i++)if(state->calls[i].token && state->cancel) state->cancel(state->service_ctx,state->calls[i].token);`,
  );
  mount.push('state->app_screen=obj_0;');
  const val = (e) => {
    if (e.slot !== undefined) return 'state->s' + e.slot;
    if (e.page !== undefined) return '(state->route_index==' + e.page + ')';
    if (e.source) return 'state->d' + e.id + (e.count ? '.count' : '');
    if (e.local !== undefined) return 'v' + e.local;
    if (e.delta) return 'delta';
    if (!e.op) return e.type === 'string' ? q(e.value) : String(e.value);
    const a = val(e.a),
      b = e.b && val(e.b);
    switch (e.op) {
      case '?':
        return '(' + a + ' ? ' + b + ' : ' + val(e.c) + ')';
      case '!':
        return '(!' + a + ')';
      case 'neg':
        return 'forge_bound(-(int64_t)(' + a + '))';
      case '===':
      case '!==':
        return e.a.type === 'string'
          ? '(strcmp(' + a + ',' + b + ')' + e.op.slice(0, 2) + '0)'
          : '(' + a + e.op.slice(0, 2) + b + ')';
      case 'max':
      case 'min':
        return 'forge_' + e.op + '(' + a + ',' + b + ')';
      case '/':
      case '%':
        return 'forge_div(' + a + ',' + b + ',' + (e.op === '%') + ')';
      case '+':
      case '-':
      case '*':
        return 'forge_bound((int64_t)(' + a + ') ' + e.op + ' (' + b + '))';
      default:
        return '(' + a + ' ' + e.op + ' ' + b + ')';
    }
  };
  const types = { number: 'int32_t', boolean: 'bool', string: 'const char *' };
  const strings = new Set();
  function write(slot, a, persist) {
    writes.add(slot);
    if (a.type === 'string') {
      const cells = app.shared.find((x) => x.slot === slot);
      const targets = cells ? app.shared.filter((x) => x.key === cells.key) : [{ slot }];
      for (const t of targets) {
        if (!strings.has(t.slot)) {
          strings.add(t.slot);
          fields.push('char string' + t.slot + '[96];');
        }
      }
      return (
        '{const char *fresh=' +
        val(a) +
        ';if(strlen(fresh)<96){' +
        (cells?.storage && persist
          ? 'bool accepted=true;if(state->text_storage){char buf[96];strcpy(buf,fresh);accepted=state->text_storage(state->text_ctx,' +
            q(cells.storage) +
            ',true,buf,sizeof(buf));}if(accepted){'
          : '{') +
        targets
          .map((t) => {
            const k = t.slot;
            return (
              'if(strcmp(state->s' +
              k +
              ',fresh)){memmove(state->string' +
              k +
              ',fresh,strlen(fresh)+1);state->s' +
              k +
              '=state->string' +
              k +
              ';forge_paint_' +
              k +
              '(state);}'
            );
          })
          .join('') +
        '}' +
        '}}'
      );
    }
    const cells = app.shared.find((x) => x.slot === slot);
    const targets = cells ? app.shared.filter((x) => x.key === cells.key) : [{ slot }];
    return (
      '{ ' +
      types[a.type] +
      ' fresh=' +
      val(a) +
      '; ' +
      (cells?.storage && persist
        ? 'bool accepted=true;if(state->storage){int32_t temp=fresh;accepted=state->storage(state->store_ctx,' +
          q(cells.storage) +
          ',true,&temp);}if(accepted){'
        : '{') +
      targets
        .map((t) => {
          const k = t.slot;
          return (
            'if(state->s' + k + '!=fresh){ state->s' + k + '=fresh; forge_paint_' + k + '(state); }'
          );
        })
        .join('\n') +
      '}' +
      ' }'
    );
  }
  const cancelStages = (s) =>
    (s.supersede || [])
      .map(
        ({ endpoint, ok }) =>
          'if(state->calls[' + endpoint + '].success==' + ok + '){' + cancel(endpoint) + '}',
      )
      .join('') + cancel(s.endpoint);
  const cancel = (i) =>
    i === undefined
      ? `for(unsigned j=0;j<${count};j++){${cancel('j')}}`
      : `if(state->calls[${i}].token){uint32_t old=state->calls[${i}].token;state->calls[${i}].token=0;if(state->cancel)state->cancel(state->service_ctx,old);}`;
  function block(list) {
    return list
      .map((s) => {
        const a = s.a && val(s.a);
        switch (s.kind) {
          case 'return':
            return 'goto finish;';
          case 'if':
            return 'if(!!(' + a + ')){\n' + block(s.yes) + '\n}else{\n' + block(s.no) + '\n}';
          case 'write':
            return write(s.slot, s.a, true);
          case 'local':
            return (
              types[s.ref.type] + ' v' + s.ref.local + '=' + a + ';(void)v' + s.ref.local + ';'
            );
          case 'assign':
            return val(s.ref) + '=' + a + ';';
          case 'navigate':
            return 'forge_navigate(state->app_screen,' + q(s.key) + ');';
          case 'dispatch':
            return a
              ? 'if(state->delta)state->delta(state->delta_context,' + q(s.key) + ',' + a + ');'
              : 'if(state->dispatch)state->dispatch(state->dispatch_context,' +
                  q(s.key) +
                  ',NULL,NULL);';
          case 'cancel':
            return cancelStages(s);
          case 'request':
            return (
              cancelStages(s) +
              `
         if(!state->request){forge_app(state,${s.error},0);break;}
         if(!++state->serial)++state->serial;
         state->calls[${s.endpoint}].token=state->serial;
         state->calls[${s.endpoint}].success=${s.ok};state->calls[${s.endpoint}].failure=${s.error};
         state->calls[${s.endpoint}].boolean=${app.services[s.endpoint].output === 'boolean'};
         state->request(state->service_ctx,${q(s.key)},${a},state->serial);`
            );
        }
      })
      .join('\n');
  }
  const cases = app.handlers
    .map((list, i) => 'case ' + i + ': {\n' + block(list) + '\nbreak; }')
    .join('\n');
  const animations = [];
  for (const d of app.computed) {
    if (!d.ms) {
      sync.push(write(d.slot, d.a, false));
      continue;
    }
    const i = d.slot;
    writes.add(i);
    put('int32_t from' + i + ', to' + i, 'to' + i + '=state->s' + i);
    release.push(`    lv_anim_delete(state,forge_animate_${i});`);
    // Emit the prototype before the delete callback.
    animations.push(i);
    sync.push(`if(state->to${i}!=${val(d.a)}){
      state->from${i}=state->s${i}; state->to${i}=${val(d.a)};
      lv_anim_t a;lv_anim_init(&a);lv_anim_set_var(&a,state);
      lv_anim_set_exec_cb(&a,forge_animate_${i});lv_anim_set_values(&a,0,1024);
      lv_anim_set_duration(&a,${d.ms});lv_anim_set_early_apply(&a,false);
      if(!lv_anim_start(&a))forge_animate_${i}(state,1024);
   }`);
  }
  const restore = storage
    .filter((t) => t.type !== 'string')
    .map(
      (t) =>
        `{int32_t saved=0;if(fn(context,${q(t.storage)},false,&saved)){state->s${t.slot}=saved;forge_paint_${t.slot}(state);}}`,
    )
    .join('\n');
  for (const item of app.shared) {
    if (
      item.storage ||
      app.shared.some((other) => other.key === item.key && writes.has(other.slot))
    )
      writes.add(item.slot);
    if (item.type === 'string' && item.storage && !strings.has(item.slot)) {
      strings.add(item.slot);
      fields.push('char string' + item.slot + '[96];');
    }
  }
  for (const slot of writes) declarations.push('void forge_paint_' + slot + '(forge_state_t *);');
  for (const [i] of app.timers.entries())
    declarations.push('void forge_clock' + i + '(lv_timer_t *);');
  for (const slot of writes)
    (modular ? painters : body).push(
      (modular ? '' : 'static inline ') +
        'void forge_paint_' +
        slot +
        '(forge_state_t *state){ (void)state;\n' +
        render(slot).join('\n') +
        '\n}',
    );
  for (const i of animations)
    body.push(`${linkage}void forge_animate_${i}(void *ptr,int32_t phase){
    forge_state_t *state=ptr;
    int32_t next=state->from${i}+((int64_t)state->to${i}-state->from${i})*phase/1024;
    if(state->app_ready && next!=state->s${i}){state->s${i}=next;forge_paint_${i}(state);forge_derive(state);}
 }`);
  app.timers.forEach((t, i) => {
    const key = 'clock' + i,
      timer = 'state->' + key;
    put('lv_timer_t *' + key, key + '=NULL');
    put('bool armed' + i, 'armed' + i + '=false');
    const tests = ['!state->armed' + i],
      save = [];
    t.watch.forEach((e, j) => {
      const k = 'watch' + i + '_' + j;
      if (e.type === 'string') {
        put('char ' + k + '[96]', k + '[0]=0');
        tests.push('strcmp(state->' + k + ',' + val(e) + ')!=0');
        save.push('strcpy(state->' + k + ',' + val(e) + ');');
        return;
      }
      put('int32_t ' + k, k + '=0');
      tests.push('state->' + k + '!=' + val(e));
      save.push('state->' + k + '=' + val(e) + ';');
    });
    body.push(`${linkage}void forge_clock${i}(lv_timer_t *t){
    forge_state_t *s=lv_timer_get_user_data(t);
    ${t.repeat ? '' : 'lv_timer_pause(t);'}
    forge_app(s,${t.id},0);
   }`);
    mount.push(
      `${timer}=lv_timer_create(forge_clock${i},${t.ms},state); if(!${timer}){lv_obj_delete(obj_0);return NULL;}lv_timer_pause(${timer});`,
    );
    release.push('    if(' + timer + ')lv_timer_delete(' + timer + ');');
    sync.push(`if(${timer} && (${tests.join('||')})){
    state->armed${i}=true;${save.join('')}
    lv_timer_pause(${timer});
    if(!!(${t.guard ? val(t.guard) : 'true'})){lv_timer_reset(${timer});lv_timer_resume(${timer});}
   }`);
  });
  mount.push('state->app_ready=true;forge_refresh_data(state);');
  lines.push(...fields);
  body.push(`${linkage}void forge_derive(forge_state_t *state){
    if(!state->app_ready)return;
    ${sync.join('\n')}
 }
 ${linkage}void forge_app(forge_state_t *state,unsigned action,int32_t delta){
    (void)delta;
    if(!state->app_ready)return;
    switch(action){
    ${cases}
    default: goto finish;
    }
 finish:
    forge_refresh_data(state);
 }
 bool forge_bind_services(lv_obj_t *screen,forge_request_t fn,forge_cancel_t stop,void *context){
    forge_state_t *state=forge_data_state(screen);
    if(!state)return false;
    for(unsigned i=0;i<${count};i++)if(state->calls[i].token)return false;
    state->request=fn;state->cancel=stop;state->service_ctx=context;forge_refresh_data(state);return true;
 }
 bool forge_resolve(lv_obj_t *screen,uint32_t token,bool ok,int32_t result){
    forge_state_t *state=forge_data_state(screen);
    if(!state||!state->app_ready||!token)return false;
    for(unsigned i=0;i<${count};i++)if(state->calls[i].token==token){
      if(ok && state->calls[i].boolean && result!=0 && result!=1)return false;
      state->calls[i].token=0;
      forge_app(state,ok?state->calls[i].success:state->calls[i].failure,result);
      return true;
    }
    return false;
 }
 bool forge_bind_text_storage(lv_obj_t *screen,forge_text_storage_t fn,void *context){
    forge_state_t *state=forge_data_state(screen);
    if(!state)return false;
    state->text_storage=fn;state->text_ctx=context;
    if(fn){${storage
      .filter((t) => t.type === 'string')
      .map(
        (
          t,
        ) => `{char buf[96]={0};if(fn(context,${q(t.storage)},false,buf,sizeof(buf))&&memchr(buf,0,sizeof(buf))){
      strcpy(state->string${t.slot},buf);state->s${t.slot}=state->string${t.slot};forge_paint_${t.slot}(state);}}`,
      )
      .join('\n')}}
    forge_refresh_data(state);return true;
 }
 bool forge_bind_storage(lv_obj_t *screen,forge_storage_t fn,void *context){
    forge_state_t *state=forge_data_state(screen);
    if(!state)return false;
    state->storage=fn;state->store_ctx=context;
    if(fn){${restore}}
    forge_refresh_data(state);return true;
 }`);
  const helpers = [
    'int32_t forge_bound(int64_t v){return v>INT32_MAX?INT32_MAX:v<INT32_MIN?INT32_MIN:(int32_t)v;}',
    'int32_t forge_min(int32_t a,int32_t b){return a<b?a:b;}',
    'int32_t forge_max(int32_t a,int32_t b){return a>b?a:b;}',
    'int32_t forge_div(int32_t a,int32_t b,bool rem){return b?forge_bound(rem?(int64_t)a%b:(int64_t)a/b):0;}',
  ];
  const code = body.join('\n');
  return {
    beforeRelease: animations
      .map((i) => linkage + 'void forge_animate_' + i + '(void *,int32_t);')
      .join('\n'),
    painters,
    declarations,
    prototypes,
    code:
      helpers
        .filter(
          (h, i) =>
            code.includes(h.split(' ')[1].split('(')[0] + '(') ||
            (!i && code.includes('forge_div(')),
        )
        .map((h) => 'static inline ' + h)
        .join('\n') +
      '\n' +
      code,
  };
}
module.exports = { header, emit };
