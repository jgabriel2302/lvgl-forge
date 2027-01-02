'use strict';
function validate(data, simulation, marker = 'device-forge.json') {
  const object = (x) => x && typeof x === 'object' && !Array.isArray(x);
  const string = (s, n) => typeof s === 'string' && !s.includes('\0') && Buffer.byteLength(s) <= n;
  const bad = () => {
    throw Object.assign(
      Error('Invalid ' + marker + ' simulation command, delay or channel value'),
      { sourceFile: marker },
    );
  };
  if (!object(simulation)) bad();
  for (const [cmd, steps] of Object.entries(simulation)) {
    if (
      (!data?.commands.includes(cmd) && !data?.app?.services.some((m) => m.key === cmd)) ||
      !Array.isArray(steps) ||
      !steps.length ||
      steps.length > 16
    )
      bad();
    for (const step of steps) {
      if (
        !object(step) ||
        !Number.isInteger(step.ms) ||
        step.ms < 0 ||
        step.ms > 60000 ||
        !object(step.publish)
      )
        bad();
      if (step.reply !== undefined) {
        const method = data.app?.services.find((m) => m.key === cmd);
        if (
          !method ||
          !object(step.reply) ||
          typeof step.reply.ok !== 'boolean' ||
          (step.reply.ok &&
            (typeof step.reply.value !== method.output ||
              (method.output === 'number' &&
                (!Number.isInteger(step.reply.value) ||
                  step.reply.value < -2147483648 ||
                  step.reply.value > 2147483647))))
        )
          bad();
      }
      if (step.when !== undefined) {
        if (!object(step.when)) bad();
        for (const [key, v] of Object.entries(step.when)) {
          const c = data.channels.find((c) => c.name === key);
          if (
            c?.type === 'string' &&
            object(v) &&
            v.selected === true &&
            Object.keys(v).length === 1
          )
            continue;
          if (!c || typeof v !== c.type || (c.type === 'string' && !string(v, 95))) bad();
        }
      }
      for (const [key, v] of Object.entries(step.publish)) {
        const c = data.channels.find((c) => c.name === key);
        if (!c && data.integers.some((c) => c.name === key)) {
          if (
            !object(v) ||
            ![v.step, v.min, v.max].every(
              (x) => Number.isInteger(x) && x >= -2147483648 && x <= 2147483647,
            ) ||
            !v.step ||
            v.min >= v.max
          )
            bad();
          continue;
        }
        if (!c) bad();
        if (c.type === 'list') {
          if (
            object(v) &&
            Object.keys(v).length === 1 &&
            ['prepend', 'remove'].includes(v.selected)
          )
            continue;
          if (
            !Array.isArray(v) ||
            v.length > c.capacity ||
            v.some(
              (x) =>
                !object(x) ||
                !string(x.label, c.form?.readOnly ? 95 : 63) ||
                (x.detail !== undefined && (!c.form?.readOnly || !string(x.detail, 79))) ||
                typeof x.flag !== 'boolean' ||
                (x.level !== undefined &&
                  (!Number.isInteger(x.level) || x.level < 0 || x.level > 255)),
            )
          )
            bad();
        } else if (
          c.type === 'string'
            ? !(string(v, 95) || (object(v) && v.selected === true))
            : typeof v !== 'boolean'
        )
          bad();
      }
    }
  }
}
function install(
  { app, channels, nodes, layouts, encoders, buttons, integers },
  values,
  element,
  simulation = {},
  swipes,
  update,
  available = [],
  installApp,
  editor,
) {
  const byName = new Map(channels.map((c, i) => [c.name, i]));
  function clear(c) {
    c.chars?.fill(0);
    Object.assign(c, {
      editing: false,
      discarding: false,
      destination: null,
      invalid: false,
      layout: 0,
      length: 0,
      mask: '',
      label: '',
      flag: false,
    });
  }
  for (const c of channels) {
    c.value = c.device ? available.includes(c.device) : (c.initial ?? []);
    c.offset = 0;
    if (c.form?.revealLast) c.chars = new Uint8Array(c.form.maxLength);
    clear(c);
  }
  function get(e) {
    if (e.appSlot !== undefined) return values[e.appSlot];
    if (e.op) {
      const a = get(e.a);
      if (e.op === '!') return !a;
      if (e.op === '?') return get(a ? e.b : e.c);
      const b = get(e.b);
      if (e.op === '>=') return a >= b;
      return e.op === '===' ? a === b : e.op === '!==' ? a !== b : e.op === '&&' ? a && b : a || b;
    }
    if (e.value !== undefined) return e.value;
    const c = channels[e.id];
    if (e.rowIndex !== undefined) {
      const item = c.value[c.offset + e.rowIndex];
      if (e.field === 'rowDetail') return item?.detail ?? '';
      if (e.field === 'rowLabel') return item?.label ?? '';
      if (e.field === 'rowFlag') return !!item?.flag;
      if (e.field === 'rowLevel') return item?.level ?? 0;
      return (
        !!item &&
        channels[byName.get(e.form.matchChannel)].value.some((x) => x.label === item.label)
      );
    }
    if (e.field === 'canSubmit')
      return c.editing && !c.discarding && (!c.flag || c.length >= c.form.minLength);
    if (e.field === 'previous') return c.offset > 0;
    if (e.field === 'next') return c.offset + c.form.pageSize < c.value.length;
    if (e.field === 'empty') return !c.value.length;
    return e.field ? c[e.field] : c.value;
  }
  function publish(name, v) {
    const c = channels[byName.get(name)];
    if (!c) return false;
    const str = (s, max) =>
      typeof s === 'string' && !s.includes('\0') && new TextEncoder().encode(s).length <= max;
    if (c.type === 'list') {
      if (
        !Array.isArray(v) ||
        v.length > c.capacity ||
        v.some(
          (x) =>
            !str(x?.label, c.form?.readOnly ? 95 : 63) ||
            (x.detail !== undefined && (!c.form?.readOnly || !str(x.detail, 79))) ||
            typeof x.flag !== 'boolean' ||
            (x.level !== undefined && (!Number.isInteger(x.level) || x.level < 0 || x.level > 255)),
        )
      )
        return false;
      clear(c);
      c.offset = 0;
      if (c.viewport) c.viewport.scrollTop = 0;
      v = v.map(({ label, flag, level = 0, detail }) => ({ label, flag, level, detail }));
    } else if (c.type === 'string' ? !str(v, 95) : typeof v !== 'boolean') return false;
    c.value = v;
    editor?.event('Channel', name);
    refresh();
    return true;
  }
  window.forgePublish = publish;
  const pending = new Map();
  function command(name, selected = '', delta, request) {
    // Only the mock selection is exposed. Never send typed characters to simulation handlers.
    if (!request)
      window.dispatchEvent(
        new CustomEvent('forge-dispatch', {
          detail: delta === undefined ? { name, selected } : { name, delta },
        }),
      );
    if (!Object.hasOwn(simulation, name)) return;
    const steps = simulation[name].filter((step) =>
      Object.entries(step.when ?? {}).every(
        ([k, v]) => channels[byName.get(k)].value === (v?.selected === true ? selected : v),
      ),
    );
    if (!request)
      for (const step of steps)
        for (const k of Object.keys(step.publish)) clearTimeout(pending.get(k));
    for (const step of steps) {
      const apply = () => {
        if (request && !request.current()) return;
        for (const [k, v] of Object.entries(step.publish)) {
          const c = integers.find((c) => c.name === k);
          if (c)
            window.forgePublishInt(
              k,
              Math.max(v.min, Math.min(v.max, values[c.slot] + (delta ?? 1) * v.step)),
            );
          else if (v?.selected === 'prepend' || v?.selected === 'remove') {
            if (!selected) continue;
            const list = channels[byName.get(k)];
            const items = list.value.filter((item) => item.label !== selected);
            if (v.selected === 'prepend') {
              if (items.length >= list.capacity) continue;
              items.unshift({ label: selected, flag: false });
            }
            publish(k, items);
          } else publish(k, v?.selected === true ? selected : v);
        }
        if (request && step.reply)
          window.forgeResolve(request.token, step.reply.ok, step.reply.value ?? 0);
      };
      if (!step.ms) apply();
      else {
        const timer = setTimeout(apply, step.ms);
        if (request) request.timers.push(timer);
        else for (const k of Object.keys(step.publish)) pending.set(k, timer);
      }
    }
  }
  if (buttons.length) {
    const cancel = (b) => {
      clearTimeout(b.timer);
      b.down = b.pending = b.held = false;
    };
    window.forgeCancelButtons = () => buttons.forEach(cancel);
    const fire = (b, a) => {
      if (!a) return;
      if (a.button !== undefined) {
        const target = element(a.button);
        if (!target.closest('[hidden],:disabled')) target.click();
      } else if (a.op === 'app') logic.run(a.arg);
      else if (a.op === 'dispatch') command(a.arg);
      else window.forgeNavigate(a.paths ? a.paths[b.selection] : a.arg);
    };
    function single(b) {
      if (!b.pending || b.down) return;
      b.pending = false;
      fire(b, b.onClick);
    }
    function hold(b) {
      if (!b.down || b.held) return;
      b.held = true;
      b.pending = false;
      fire(b, b.onLongPress);
    }
    window.forgeButton = (id, down) => {
      editor?.event('Button', id + (down ? ' down' : ' up'));
      const current = () => window.forgeRoute ?? '/';
      const b = buttons.find((b) => b.id === id && b.route === current());
      if (!b || typeof down !== 'boolean') return false;
      if (!!b.down === down) return true;
      clearTimeout(b.timer);
      const now = performance.now();
      if (down) {
        if (b.pending && now - b.at >= b.doubleClickMs) single(b);
        if (b.route !== current()) return true;
        b.selection = values[b.selectionSlot];
        b.down = true;
        b.held = false;
        b.at = now;
        if (b.onLongPress) b.timer = setTimeout(() => hold(b), b.longPressMs);
        fire(b, b.onPress);
      } else {
        if (b.onLongPress && now - b.at >= b.longPressMs) hold(b);
        if (!b.down) return true;
        b.down = false;
        fire(b, b.onRelease);
        if (b.route !== current() || b.held) return true;
        if (!b.onDoubleClick) fire(b, b.onClick);
        else if (b.pending) {
          b.pending = false;
          fire(b, b.onDoubleClick);
        } else {
          b.pending = true;
          b.at = now;
          if (b.onClick) b.timer = setTimeout(() => single(b), b.doubleClickMs);
        }
      }
      return true;
    };
    window.addEventListener('pagehide', window.forgeCancelButtons);
  }
  if (encoders.length)
    window.forgeRotate = (id, delta) => {
      editor?.event('Encoder', id + ' ' + delta);
      if (!Number.isInteger(delta) || !delta || delta < -2147483648 || delta > 2147483647)
        return false;
      const e = encoders.find((e) => e.id === id && e.route === (window.forgeRoute ?? '/'));
      if (
        !e ||
        (e.available !== undefined && !channels[e.available].value) ||
        (e.blocker !== undefined && !element(e.blocker).hidden)
      )
        return false;
      if (e.target) {
        const pair = swipes.find((s) => s.index === e.index);
        if (element(e.index).closest('[hidden]')) return false;
        update(delta > 0 ? pair : pair.right);
      } else if (e.handler !== undefined) logic.run(e.handler, delta);
      else command(get(e.onRotate), '', delta);
      return true;
    };
  function act(a) {
    const c = channels[a.id];
    switch (a.kind) {
      case 'app':
        logic.run(a.handler);
        break;
      case 'dispatch':
        command(a.command);
        break;
      case 'prevPage':
        if (c.offset) c.offset -= c.form.pageSize;
        break;
      case 'nextPage':
        if (c.offset + c.form.pageSize < c.value.length) c.offset += c.form.pageSize;
        break;
      case 'select': {
        const item = c.value[c.offset + a.row];
        if (!item) return;
        const target = channels[a.matchId];
        const match = target?.value.find((entry) => entry.label === item.label);
        if (match) {
          if (!target.editing) {
            Object.assign(target, match, { editing: true });
            if (!window.forgeNavigate(a.form.matchRoute)) clear(target);
          }
          break;
        }
        clear(c);
        Object.assign(c, item, { editing: true });
        break;
      }
      case 'clear':
        c.offset = 0;
        clear(c);
        break;
      case 'resume':
        c.discarding = false;
        c.destination = null;
        break;
      case 'discard': {
        if (!c.discarding) return;
        const dest = c.destination;
        clear(c);
        if (dest) window.forgeNavigate(dest);
        break;
      }
      case 'cancel':
        if (c.form.confirmDiscard && c.editing && c.length) c.discarding = true;
        else clear(c);
        break;
      case 'submit': {
        if (!c.editing || c.discarding) return;
        if (c.flag && c.length < c.form.minLength) {
          c.invalid = true;
          break;
        }
        const label = c.label;
        clear(c);
        command(a.command, label);
        break;
      }
    }
  }
  function keys(el, c) {
    el.replaceChildren();
    el.style.display = 'flex';
    el.style.flexDirection = 'column';
    el.style.gap = '3px';
    el.style.padding = '4px';
    for (const labels of layouts[c.layout]) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;flex:1;gap:3px;min-height:0';
      for (const key of labels) {
        const b = document.createElement('button');
        b.textContent = key;
        if (c.form.keyPopovers) b.dataset.key = key;
        b.type = 'button';
        b.style.cssText =
          'flex:1;min-width:0;background:white;border-radius:4px;padding:0;color:inherit;font:inherit;cursor:pointer';
        if (c.form.pillKeys) b.style.borderRadius = '999px';
        b.addEventListener('click', () => {
          if (!c.editing || c.discarding) return;
          if (key === 'Del') {
            if (c.length) {
              c.length--;
              if (c.chars) c.chars[c.length] = 0;
            }
          } else if (key === 'Space' || key.length === 1) {
            if (c.length < c.form.maxLength) {
              if (c.chars && c.flag) c.chars[c.length] = key === 'Space' ? 32 : key.charCodeAt(0);
              c.length++;
            }
          } else c.layout = key === 'ABC' ? 1 : key === '123' ? 2 : key === 'More' ? 3 : 0;
          c.invalid = false;
          const last = c.flag && c.length && c.chars ? c.chars[c.length - 1] : 0;
          const tail = !last ? '*' : last === 32 ? '[ ]' : String.fromCharCode(last);
          c.mask = c.length
            ? '*'.repeat(Math.min(16, c.length) - 1) + tail + '  (' + c.length + ')'
            : '';
          refresh();
        });
        row.append(b);
      }
      el.append(row);
    }
  }
  let logic;
  function refresh() {
    const started = editor?.start();
    logic?.derive();
    for (const n of nodes) {
      const el = element(n.index);
      if (n['on-show'] || n['on-hide']) {
        const show = n.guards.every((g) => values[g.slot] === g.expected);
        if (show !== !!n.shown) {
          n.shown = show;
          const a = n[show ? 'on-show' : 'on-hide'];
          if (a) act(a);
        }
      }
      if (n.visible) el.hidden = !get(n.visible);
      if (n.disabled) el.disabled = get(n.disabled);
      if (n.text) el.textContent = String(get(n.text));
      if (n.form) {
        const c = channels[n.form.id];
        if (n.keyboard && n.layout !== c.layout) {
          n.layout = c.layout;
          keys(el, c);
        }
        if (n.row !== undefined) {
          if (n.virtual) {
            const { stride, top, height } = n.virtual;
            if (!n.row) {
              if (!c.viewport) {
                const box = (c.viewport = el.parentElement);
                c.extent = document.createElement('span');
                c.extent.style.cssText =
                  'position:absolute;width:1px;height:1px;pointer-events:none';
                box.append(c.extent);
                box.addEventListener('scroll', () => {
                  const first = Math.max(
                    0,
                    Math.min(
                      c.value.length - c.form.pageSize,
                      Math.floor((box.scrollTop - top) / stride),
                    ),
                  );
                  if (first !== c.offset) {
                    c.offset = first;
                    refresh();
                  }
                });
              }
              c.extent.style.top =
                (c.value.length ? top + height - 1 + (c.value.length - 1) * stride : 0) + 'px';
            }
            el.style.top = top + (c.offset + n.row) * stride + 'px';
          }
          const item = c.value[c.offset + n.row];
          el.hidden = !item || (!!n.visible && !get(n.visible));
          if (!n.customRow) el.textContent = item?.label ?? '';
        }
      }
    }
    editor?.sample('Refresh', started);
  }
  for (const n of nodes)
    if (n['on-click']) {
      const el = element(n.index);
      el.addEventListener('click', () => {
        if (!el.disabled && !el.hidden) {
          act(n['on-click']);
          refresh();
        }
      });
    }
  if (channels.some((c) => c.chars))
    window.addEventListener('pagehide', () => {
      for (const c of channels) if (c.chars) clear(c);
      refresh();
    });
  if (app) {
    logic = installApp(app, values, channels, update, command, refresh, editor);
    refresh.run = logic.run;
  }
  refresh();
  refresh.beforeNavigate = (path) => {
    const c = channels.find((c) => c.form?.confirmDiscard && c.editing && c.length);
    if (!c) return true;
    c.discarding = true;
    c.destination = path;
    refresh();
    return false;
  };
  return refresh;
}
module.exports = { install, validate };
