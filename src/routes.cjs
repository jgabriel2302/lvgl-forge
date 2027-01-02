'use strict';

function valid(path) {
  return (
    typeof path === 'string' &&
    path.length <= 128 &&
    (path === '/' || /^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(path))
  );
}
// A nav and its routes are compile-time constructs. Only the page roots mount.
function collect(root) {
  const indexes = new Map(),
    pageSlots = new Set(),
    slots = new Set(),
    paths = new Map(),
    assignments = new Set(),
    links = [];
  function visit(n, parents, ancestor) {
    for (const a of [n.click, n.swipe, n.swipe?.right, n.swipe?.down])
      if (a?.op === 'navigate') links.push(a.arg);
    const guards = parents.concat(n.when ?? []);
    let current = ancestor;
    if (n.route !== undefined) {
      const path = n.route;
      // A scoped index may refine its own enclosing page, but never a sibling.
      const index = n.nav?.index && ancestor && paths.get(path) === ancestor;
      if (!valid(path) || (!n.nav && path === '/') || (paths.has(path) && !index))
        throw Error('Invalid or duplicate route: ' + path);
      if (!guards.length) throw Error('A route needs a conditional ancestor or branch');
      if (n.nav) pageSlots.add(n.nav.slot);
      // Keep the index painted while its parent slides out, without leaving detail pages active.
      if (index && ancestor.slot !== undefined) indexes.set(n.nav.slot, ancestor.slot);
      const tests = new Map();
      for (const { slot, expected } of guards) {
        if (tests.has(slot) && tests.get(slot) !== expected)
          throw Error('Conflicting route guards: ' + path);
        if (root.channels?.some((c) => c.slot + 1 === slot))
          throw Error('Route guards must use local boolean state');
        tests.set(slot, expected);
        slots.add(slot);
      }
      const enter = new Map(ancestor?.enter);
      if (n.nav?.enter) {
        const { slot, arg } = n.nav.enter;
        assignments.add(slot);
        enter.set(slot, arg);
      }
      const requires = [...(ancestor?.requires ?? [])];
      if (n.nav?.requires !== undefined) {
        if (path === '/') throw Error('Home route cannot require a peripheral');
        requires.push(n.nav.requires);
      }
      current = { tests, enter, slot: n.nav?.slot, requires };
      paths.set(path, current);
    }
    n.children.forEach((child) => visit(child, guards, current));
  }
  visit(root, [], null);
  for (const path of links)
    if (!paths.size || (path !== '/' && !paths.has(path)))
      throw Error('Unknown navigation route: ' + path);
  if (!paths.size) return;
  if (paths.size > 64) throw Error('At most 64 routes');
  for (const k of assignments)
    if (slots.has(k)) throw Error('Route onEnter cannot change a route guard');
  const keys = [...slots, ...assignments];
  // Route slots are exclusive. Legacy guards retain their declared defaults.
  const defaults = [...root.initial];
  for (const slot of pageSlots) defaults[slot] = false;
  const names = ['/', ...[...paths.keys()].filter((p) => p !== '/')];
  root.routes = {
    slots: keys,
    entries: names.map((path) => {
      const record = paths.get(path);
      return {
        path,
        ...(record?.requires.length ? { requires: record.requires } : {}),
        values: keys.map((k) => {
          if (assignments.has(k)) return record?.enter.get(k) ?? null;
          if (indexes.has(k) && !record?.tests.has(indexes.get(k))) return true;
          return record?.tests.get(k) ?? defaults[k];
        }),
      };
    }),
  };
}
const api = 'bool forge_navigate(lv_obj_t *screen, const char *path)';
function emit({ slots, entries }, render, data) {
  const fields = slots.map(
    (slot, i) => `    bool changed${i}=target[${i}]>=0 && state->s${slot}!=target[${i}];
    if(changed${i}) state->s${slot}=target[${i}];`,
  );
  const refresh = slots.map(
    (slot, i) => `    if(changed${i}) {
${render(slot)
  .map((line) => '    ' + line)
  .join('\n')}
    }`,
  );
  const getter = data
    ? 'const char *forge_current_route(lv_obj_t *screen){\nstatic const char *const paths[] = {' +
      entries.map((e) => JSON.stringify(e.path)).join(',') +
      '};\nforge_state_t *s=forge_data_state(screen);return s && s->route_index<' +
      entries.length +
      ' ? paths[s->route_index]:NULL;\n}'
    : '';
  return `
${getter}
${api} {
    if (!screen || !path) return false;
    static const char *const paths[] = {${entries.map((e) => JSON.stringify(e.path)).join(',')}};
    static const int8_t states[][${slots.length}] = {${entries.map((e) => '{' + e.values.map((v) => v ?? -1).join(',') + '}').join(',')}};
    const int8_t *target = NULL;
    ${data ? 'unsigned page=0;' : ''}
    for(unsigned i=0; i<${entries.length}; ++i)
        if(strcmp(path, paths[i])==0) {target=states[i]; ${data ? 'page=i;' : ''} break;}
    if(!target) return false;
    forge_state_t *state=NULL;
    for(uint32_t i=0; i<lv_obj_get_event_count(screen); ++i) {
        lv_event_dsc_t *event=lv_obj_get_event_dsc(screen,i);
        if(event && lv_event_dsc_get_cb(event)==forge_release) {
            state=lv_event_dsc_get_user_data(event);
            break;
        }
    }
    if(!state) return false;
 ${entries.map((e, i) => (e.checks ? `    if(page==${i} && !(${e.checks.map((k) => 'state->d' + k).join(' && ')}))return false;` : '')).join('\n')}
    ${(data?.channels ?? [])
      .map((c, i) =>
        c.form?.confirmDiscard
          ? `if(state->route_index!=page && state->d${i}.editing && state->d${i}.length) {
        state->d${i}.discarding=true;
        state->d${i}.destination=paths[page];
        forge_refresh_data(state);
        return false;
    }`
          : '',
      )
      .join('\n')}
    ${data?.buttons.length ? 'if(state->route_index!=page) forge_cancel_buttons(state);' : ''}
    ${data ? 'state->route_index=page;' : ''}
${fields.join('\n')}
${refresh.join('\n')}
    ${data ? 'forge_refresh_data(state);' : ''}
    return true;
}
`;
}
function install({ slots, entries }, values, update, editor, available = [], beforeNavigate) {
  entries = entries.filter((e) => !e.requires || e.requires.every((id) => available.includes(id)));
  let picker;
  function navigate(path) {
    const entry = entries.find((e) => e.path === path);
    if (!entry) return false;
    if ((window.forgeRoute ?? '/') !== path && beforeNavigate?.(path) === false) return false;
    if (window.forgeRoute !== entry.path) window.forgeCancelButtons?.();
    window.forgeRoute = entry.path;
    editor?.navigate?.(path);
    const changes = [];
    slots.forEach((slot, i) => {
      const arg = entry.values[i];
      if (arg === null) return;
      if (values[slot] !== arg) changes.push({ slot, arg });
      values[slot] = arg;
    });
    for (const change of changes) update(change);
    return true;
  }
  window.forgeNavigate = navigate;
  const fromLocation = () => navigate(window.location.hash.slice(1) || '/');
  window.addEventListener('hashchange', fromLocation);
  if (window.location.hash) fromLocation();
  if (editor === true) {
    picker = document.createElement('select');
    picker.setAttribute('aria-label', 'Open route');
    picker.style.cssText =
      'max-width:90vw;padding:6px;border-radius:6px;color:#edf1f8;background:#323d4b';
    for (const path of ['Open route…', ...entries.map((e) => e.path)]) {
      const option = document.createElement('option');
      option.textContent = path;
      picker.append(option);
    }
    picker.addEventListener('change', () => {
      navigate(picker.value);
      picker.selectedIndex = 0;
    });
    document.body.append(picker);
  }
}
module.exports = { valid, collect, api, emit, install };
