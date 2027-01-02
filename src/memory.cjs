'use strict';
const policies = ['auto', 'internal', 'psram', 'prefer-internal', 'prefer-psram'];
const owner = /^(component|service|store|runtime)\.[A-Za-z_][A-Za-z0-9_]{0,31}$/;
function validate(config) {
  if (config === undefined) return;
  if (
    !config ||
    Array.isArray(config) ||
    typeof config !== 'object' ||
    Object.keys(config).some((k) => !['default', 'owners'].includes(k)) ||
    ('default' in config && !policies.includes(config.default)) ||
    ('owners' in config &&
      (!config.owners || typeof config.owners !== 'object' || Array.isArray(config.owners)))
  )
    throw Error('Invalid memory configuration');
  for (const [k, v] of Object.entries(config.owners || {}))
    if (!owner.test(k) || !policies.includes(v))
      throw Error('Invalid memory owner or policy: ' + k);
}
function options(ts, call, index, fail) {
  if (call.arguments.length <= index) return;
  const opt = call.arguments[index],
    p = opt.properties?.[0];
  if (
    call.arguments.length !== index + 1 ||
    !ts.isObjectLiteralExpression(opt) ||
    opt.properties.length !== 1 ||
    !ts.isPropertyAssignment(p) ||
    p.name.getText() !== 'memory' ||
    !ts.isStringLiteral(p.initializer) ||
    !policies.includes(p.initializer.text)
  )
    fail(opt, 'Expected {memory: ' + policies.join(' | ') + '}');
  return p.initializer.text;
}
function buffer(ts, call, fail) {
  const [id, spec] = call.arguments;
  if (
    call.arguments.length !== 2 ||
    !ts.isStringLiteral(id) ||
    !/^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(id.text) ||
    !ts.isObjectLiteralExpression(spec) ||
    call.questionDotToken ||
    call.typeArguments
  )
    fail(call, 'Expected useBuffer(name, options)');
  const values = Object.create(null);
  for (const p of spec.properties) {
    if (
      !ts.isPropertyAssignment(p) ||
      !ts.isIdentifier(p.name) ||
      !['width', 'height', 'memory', 'format'].includes(p.name.text) ||
      Object.hasOwn(values, p.name.text)
    )
      fail(p, 'Invalid buffer option');
    const x = p.initializer;
    if (['width', 'height'].includes(p.name.text)) {
      if (!ts.isNumericLiteral(x) || !Number.isInteger(+x.text) || +x.text < 1 || +x.text > 4096)
        fail(x, 'Invalid buffer dimensions');
      values[p.name.text] = +x.text;
    } else {
      if (!ts.isStringLiteral(x)) fail(x, 'Expected literal buffer option');
      values[p.name.text] = x.text;
    }
  }
  const { width, height, format, memory } = values;
  if (
    !width ||
    !height ||
    !['RGB565', 'A8', 'ARGB8888'].includes(format) ||
    !policies.includes(memory)
  )
    fail(call, 'Expected width, height, format and memory for buffer');
  return { id: id.text, bytes: width * height * { RGB565: 2, A8: 1, ARGB8888: 4 }[format], memory };
}
function plan(root, config) {
  const buffers = root.buffers || [];
  if (buffers.length > 32 || new Set(buffers.map((b) => b.id)).size !== buffers.length)
    throw Error('Use up to 32 unique buffer names per screen');
  validate(config);
  const names = new Map(),
    members = new Map();
  function add(name, policy) {
    if (!owner.test(name) || !policies.includes(policy))
      throw Error('Invalid memory owner or policy: ' + name);
    if (names.has(name) && names.get(name) !== policy)
      throw Error('Conflicting memory policies for ' + name);
    names.set(name, policy);
  }
  const slot = (i, name) => {
    members.set('s' + i, name);
    members.set('string' + i, name);
  };
  for (const [name, policy] of Object.entries(config?.owners || {})) add(name, policy);
  for (const b of buffers) add(b.owner, b.memory);
  for (const x of root.stateNames || [])
    if (x.memory) {
      const name = 'component.' + x.owner;
      add(name, x.memory);
      slot(x.slot, name);
    }
  for (const x of root.application?.shared || [])
    if (!x.storage) {
      const name = 'store.' + x.key.split('#').at(-1).split('.')[0];
      if (x.memory) add(name, x.memory);
      if (x.memory || config) slot(x.slot, name);
    }
  for (const method of root.application?.services || [])
    if (method.memory) add('service.' + method.key.split('.')[0], method.memory);
  if (!config && !names.size) return;
  for (const name of members.values()) if (!names.has(name)) add(name, config?.default ?? 'auto');
  if (!names.has('runtime.ui')) add('runtime.ui', config?.default ?? 'auto');
  root.data?.channels.forEach((c, i) => {
    const name = 'service.' + c.name.split('.')[0];
    if (names.has(name)) members.set('d' + i, name);
  });
  if (names.size > 32) throw Error('At most 32 memory owners');
  const entries = [...names];
  const api =
    (buffers.length
      ? 'void *forge_buffer(lv_obj_t *screen,const char *name,size_t expected_bytes);\n'
      : '') +
    `
typedef enum { FORGE_AUTO, FORGE_INTERNAL, FORGE_PSRAM, FORGE_PREFER_INTERNAL, FORGE_PREFER_PSRAM } forge_policy_t;
typedef void *(*forge_allocator_t)(unsigned,forge_policy_t,size_t);
typedef void (*forge_deallocator_t)(void *);
bool forge_memory_bind(forge_allocator_t,forge_deallocator_t);
void *forge_alloc(const char *owner,size_t bytes);
void forge_free(void *);
const char *forge_owner(unsigned);
#define FORGE_OWNER_COUNT ${names.size}
`;
  const code = `
#include <string.h>
static const char *const forge_owners[]={${entries.map(([name]) => JSON.stringify(name)).join(',')}};
static const forge_policy_t forge_policies[]={${entries.map(([, p]) => 'FORGE_' + p.toUpperCase().replace('-', '_')).join(',')}};
static forge_allocator_t forge_allocator;
static forge_deallocator_t forge_deallocator;
static bool forge_started;
bool forge_memory_bind(forge_allocator_t alloc,forge_deallocator_t release){
 if(forge_started||forge_allocator||!alloc||!release)return false;
 forge_allocator=alloc;forge_deallocator=release;return true;
}
const char *forge_owner(unsigned i){return i<FORGE_OWNER_COUNT?forge_owners[i]:NULL;}
void *forge_alloc(const char *owner,size_t bytes){
 if(!owner||!bytes)return NULL;
 if(!forge_allocator)forge_started=true;
 for(unsigned i=0;i<FORGE_OWNER_COUNT;i++)if(!strcmp(owner,forge_owners[i])){
   forge_policy_t p=forge_policies[i];
   if(forge_allocator)return forge_allocator(i,p,bytes);
   return p==FORGE_INTERNAL||p==FORGE_PSRAM?NULL:lv_malloc(bytes);
 }
 return NULL;
}
void forge_free(void *ptr){if(ptr){if(forge_deallocator)forge_deallocator(ptr);else lv_free(ptr);}}
`;
  // Split the generated state before initializing any LVGL objects or timers.
  const paths = new Map();
  function split(lines, init, release) {
    const groups = new Map();
    for (let i = lines.length - 1; i >= 0; i--) {
      const field = lines[i].match(/\s((?:s|string|d)\d+)(?:\[\d+\])?;$/)?.[1];
      const key = members.get(field);
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).unshift(lines.splice(i, 1)[0]);
      paths.set(field, 'mem' + entries.findIndex(([k]) => k === key));
    }
    const start = [
      'forge_state_t *state = forge_alloc("runtime.ui",sizeof(*state));',
      'if(!state)return NULL;',
    ];
    const cleanup = ['forge_free(state);'];
    buffers.forEach((b, i) => {
      lines.push('void *buffer' + i + ';');
      init.push('state->buffer' + i + '=NULL;');
      release.push('forge_free(state->buffer' + i + ');');
    });
    for (const [name, fields] of groups) {
      const ptr = 'mem' + entries.findIndex(([k]) => k === name);
      lines.push('struct {', ...fields, '} *' + ptr + ';');
      start.push(
        'state->' + ptr + ' = forge_alloc("' + name + '",sizeof(*state->' + ptr + '));',
        'if(!state->' + ptr + '){' + cleanup.join('') + 'return NULL;}',
      );
      cleanup.unshift('forge_free(state->' + ptr + ');');
    }
    init.splice(0, 2, ...start);
    release.push(...cleanup);
  }
  // Rewrite only generated member tokens, never user strings, comments or identifiers.
  function access(s) {
    return s.replace(
      /"(?:\\.|[^"\\])*"|\/\*[^]*?\*\/|\/\/[^\n]*|->((?:s|string|d)\d+)\b/g,
      (token, id) => (paths.has(id) ? '->' + paths.get(id) + token : token),
    );
  }
  const bufferCode = buffers.length
    ? `
void *forge_buffer(lv_obj_t *screen,const char *name,size_t expected_bytes){
 if(!screen||!name)return NULL;
 for(uint32_t i=0;i<lv_obj_get_event_count(screen);++i){
    lv_event_dsc_t *e=lv_obj_get_event_dsc(screen,i);
    if(!e||lv_event_dsc_get_cb(e)!=forge_release)continue;
    forge_state_t *s=lv_event_dsc_get_user_data(e);
    ${buffers
      .map(
        (b, i) => `if(expected_bytes==${b.bytes} && !strcmp(name,"${b.id}")){
      if(!s->buffer${i})s->buffer${i}=forge_alloc("${b.owner}",${b.bytes});
      return s->buffer${i};
    }`,
      )
      .join('\n')}
    break;
 }
 return NULL;
}`
    : '';
  return { api, code, split, access, bufferCode };
}
module.exports = { plan, options, validate, buffer };
