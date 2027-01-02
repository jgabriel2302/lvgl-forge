'use strict';
// This interpreter is bundled into the fixed, CSP-hashed preview script.
function install(app, values, channels, update, command, refresh, editor) {
  const pending = new Map();
  let serial = 0,
    dead = false;
  const timers = [],
    animations = new Map();
  const bound = (n) => Math.min(2147483647, Math.max(-2147483648, n)) || 0;
  function calc(e, vars = [], delta = 0) {
    if (e.slot !== undefined) return values[e.slot];
    if (e.page !== undefined) return (window.forgeRoute ?? '/') === e.path;
    if (e.source) return e.count ? channels[e.id].value.length : channels[e.id].value;
    if (e.local !== undefined) return vars[e.local];
    if (e.delta) return delta;
    if (!e.op) return e.value;
    const a = calc(e.a, vars, delta),
      b = e.b && calc(e.b, vars, delta);
    switch (e.op) {
      case '?':
        return a ? b : calc(e.c, vars, delta);
      case 'neg':
        return bound(-a);
      case '!':
        return !a;
      case '+':
        return bound(a + b);
      case '-':
        return bound(a - b);
      case '*':
        return bound(a * b);
      case '/':
        return b ? bound(Math.trunc(a / b)) : 0;
      case '%':
        return b ? bound(a % b) : 0;
      case 'max':
        return Math.max(a, b);
      case 'min':
        return Math.min(a, b);
      case '===':
        return a === b;
      case '!==':
        return a !== b;
      case '&&':
        return a && b;
      case '||':
        return a || b;
      case '>':
        return a > b;
      case '<':
        return a < b;
      case '>=':
        return a >= b;
      case '<=':
        return a <= b;
    }
  }
  const key = (x) => 'forge:' + (editor?.workspace || location.pathname) + ':' + x.storage;
  function write(slot, arg, persist = true) {
    const shared = app.shared.find((x) => x.slot === slot);
    for (const t of shared ? app.shared.filter((x) => x.key === shared.key) : [{ slot }])
      if (values[t.slot] !== arg) update({ slot: t.slot, arg, application: true });
    if (persist && shared?.storage)
      try {
        localStorage.setItem(key(shared), JSON.stringify(arg));
      } catch {
        editor?.event('Storage', 'Write failed');
      }
  }
  for (const x of app.shared)
    if (x.storage)
      try {
        const v = JSON.parse(localStorage.getItem(key(x)));
        if (
          typeof v === x.type &&
          (x.type === 'boolean' ||
            (x.type === 'string' && !v.includes('\0') && new TextEncoder().encode(v).length < 96) ||
            (x.type === 'number' && bound(v) === v))
        )
          write(x.slot, v, false);
      } catch {}
  function cancel(endpoint) {
    for (const [index, s] of [...pending]) {
      if (endpoint !== undefined && endpoint !== index) continue;
      pending.delete(index);
      clearTimeout(s.timer);
      s.timers.forEach((t) => clearTimeout(t));
      window.dispatchEvent(
        new CustomEvent('forge-cancel', { detail: { token: s.token, name: s.key } }),
      );
    }
  }
  window.forgeResolve = (token, ok, value = 0) => {
    const call = [...pending.values()].find((s) => s.token === token);
    if (dead || !call || typeof ok !== 'boolean') return false;
    if (ok) {
      if (app.services[call.endpoint].output === 'boolean') {
        if (![true, false, 1, 0].includes(value)) return false;
        value = !!value;
      } else if (!Number.isInteger(value) || bound(value) !== value) return false;
    }
    editor?.event(ok ? 'Resolved' : 'Rejected', call.key + ' #' + token);
    pending.delete(call.endpoint);
    clearTimeout(call.timer);
    call.timers.forEach((t) => clearTimeout(t));
    run(ok ? call.ok : call.error, value);
    return true;
  };
  function run(id, delta = 0) {
    if (dead) return;
    const before = editor?.start();
    const vars = [];
    function block(body) {
      for (const s of body) {
        const a = s.a && calc(s.a, vars, delta);
        switch (s.kind) {
          case 'return':
            return true;
          case 'if':
            if (block(a ? s.yes : s.no)) return true;
            break;
          case 'local':
          case 'assign':
            vars[s.ref.local] = a;
            break;
          case 'write':
            write(s.slot, a);
            break;
          case 'dispatch':
            command(s.key, '', a);
            break;
          case 'navigate':
            window.forgeNavigate(s.key);
            break;
          case 'cancel':
            for (const step of s.supersede || [])
              if (pending.get(step.endpoint)?.ok === step.ok) cancel(step.endpoint);
            cancel(s.endpoint);
            break;
          case 'request': {
            for (const step of s.supersede || [])
              if (pending.get(step.endpoint)?.ok === step.ok) cancel(step.endpoint);
            cancel(s.endpoint);
            const token = ++serial,
              call = { ...s, token, timers: [] };
            pending.set(s.endpoint, call);
            window.dispatchEvent(
              new CustomEvent('forge-request', { detail: { name: s.key, token, value: a } }),
            );
            const current = () => pending.get(s.endpoint) === call;
            if (!current()) break;
            const project = () => command(s.key, '', a, { token, current, timers: call.timers });
            if (editor) editor.request(call, project);
            else project();
            break;
          }
        }
      }
    }
    editor?.event('Action', '#' + id);
    block(app.handlers[id]);
    refresh();
    editor?.sample('Action', before);
  }
  if (editor) Object.assign(editor, { write, key, pending });
  function derive() {
    for (const d of app.computed) {
      const target = calc(d.a);
      if (!d.ms) {
        write(d.slot, target);
        continue;
      }
      const prev = animations.get(d.slot);
      if (prev?.target === target) continue;
      if (prev) cancelAnimationFrame(prev.frame);
      const start = performance.now(),
        from = values[d.slot],
        entry = { target };
      animations.set(d.slot, entry);
      function step(now) {
        if (dead || animations.get(d.slot) !== entry) return;
        const phase = Math.min(1024, Math.max(0, Math.floor(((now - start) * 1024) / d.ms)));
        write(d.slot, from + Math.trunc(((target - from) * phase) / 1024));
        derive();
        if (phase < 1024) entry.frame = requestAnimationFrame(step);
      }
      if (from !== target) entry.frame = requestAnimationFrame(step);
    }
    app.timers.forEach((t, i) => {
      const deps = t.watch.map((e) => calc(e)),
        old = timers[i];
      if (old && deps.every((v, j) => old.deps[j] === v)) return;
      clearTimeout(old?.handle);
      const rec = (timers[i] = { deps });
      if (!t.guard || calc(t.guard))
        rec.handle = (t.repeat ? setInterval : setTimeout)(() => run(t.id), t.ms);
    });
    editor?.render();
  }
  window.addEventListener('pagehide', () => {
    dead = true;
    animations.clear();
    cancel();
    timers.forEach((t) => clearTimeout(t.handle));
  });
  window.addEventListener('pageshow', () => {
    if (dead) {
      dead = false;
      timers.length = 0;
      derive();
    }
  });
  return { run, derive };
}
module.exports = { install };
