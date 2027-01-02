'use strict';
// A fixed function serialized into the editor preview. Never evaluate project code.
function install(config, values, data, integers, routes, update, available, workspace) {
  const app = data?.app,
    channels = data?.channels || [],
    defaults = values.slice();
  const make = (tag, parent, text) => {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    parent?.append(el);
    return el;
  };
  const row = (parent, name) => {
    const r = make('div', parent);
    if (name) make('span', r, name);
    return r;
  };
  function button(parent, name, fn) {
    const b = make('button', parent, name);
    b.type = 'button';
    b.onclick = fn;
    return b;
  }
  function field(parent, name, type, value) {
    const f = make('input', parent);
    f.type = type;
    f.setAttribute('aria-label', name);
    if (type === 'checkbox') f.checked = value;
    else f.value = value;
    return f;
  }
  function select(parent, name, items) {
    const f = make('select', parent);
    f.setAttribute('aria-label', name);
    for (const x of items) f.add(new Option(x, x));
    return f;
  }
  const api = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;
  const saved = api?.getState?.();
  const prefs =
    saved?.workspace === config.workspace ? { ...saved } : { workspace: config.workspace };
  const box = make('aside');
  box.className = 'forge-controls forge-tools';
  make('h2', box, 'Developer tools');
  const peripherals = config.panel ? make('details', box) : null;
  if (peripherals) {
    peripherals.open = prefs.peripherals !== false;
    peripherals.ontoggle = () => {
      prefs.peripherals = peripherals.open;
      save();
    };
  }
  function save() {
    api?.setState?.({ ...prefs, active });
  }
  const tabs = make('nav', box);
  tabs.setAttribute('aria-label', 'Developer tools');
  const panels = new Map(),
    renderers = new Map();
  let active = 'State',
    scheduled;
  function show(id) {
    if ((id !== 'Component' || box.hidden) && active === 'Component') {
      pick(false);
      selected?.classList.remove('forge-selected');
    }
    active = id;
    save();
    for (const [name, { panel, tab }] of panels) {
      panel.hidden = name !== id;
      tab.setAttribute('aria-pressed', String(name === id));
    }
    paint();
  }
  const sections = [
    'State Inspector',
    'Event Monitor',
    'Service Simulator',
    'Network Simulator',
    'Storage Inspector',
    'Navigation Inspector',
    'Performance Monitor',
    'Memory Analyzer',
    'Component Inspector',
    ...(api ? ['USB Telemetry'] : []),
  ];
  for (const label of sections) {
    const id = label.split(' ')[0],
      tab = button(tabs, id, () => show(id));
    const panel = make('section', box);
    tab.title = label;
    tab.setAttribute('aria-label', label);
    make('h3', panel, label);
    panels.set(id, { panel, tab });
  }
  const page = (id) => panels.get(id).panel;
  function paint() {
    if (!box.hidden) renderers.get(active)?.();
  }
  function render() {
    if (!box.hidden && !scheduled)
      scheduled = setTimeout(() => {
        scheduled = 0;
        paint();
      }, 60);
  }

  const log = [],
    history = ['/'],
    stats = new Map(),
    settings = new Map();
  const start = () => performance.now();
  function event(kind, detail) {
    log.unshift((start() / 1000).toFixed(2) + 's  ' + kind + '  ' + detail);
    if (log.length > 120) log.pop();
    render();
  }
  function sample(kind, t) {
    const elapsed = start() - t;
    let m = stats.get(kind);
    if (!m) {
      m = { count: 0, sum: 0, max: 0 };
      stats.set(kind, m);
    }
    m.count++;
    m.sum += elapsed;
    m.last = elapsed;
    m.max = Math.max(m.max, elapsed);
    render();
  }
  for (const type of ['forge-dispatch', 'forge-request', 'forge-cancel']) {
    window.addEventListener(type, ({ detail: d }) =>
      event(
        type.slice(6),
        d.name +
          (d.token ? ' #' + d.token : '') +
          (Number.isInteger(d.delta) ? ' Δ' + d.delta : ''),
      ),
    );
  }
  let sync,
    mirrored = false,
    inbound = false,
    pendingSync,
    syncSlot;
  function changed(slot) {
    if (!sync || !mirrored || inbound || (slot !== undefined && slot !== syncSlot)) return;
    clearTimeout(pendingSync);
    pendingSync = setTimeout(() => {
      pendingSync = undefined;
      if (!sync || !mirrored) return;
      const path = window.forgeRoute ?? '/';
      if (!sync.routes.includes(path)) return;
      const index = sync.selection?.route === path ? values[syncSlot] : -1;
      api.postMessage({ type: 'usb.event', event: { id: sync.id, path, index } });
    }, 25);
  }
  function mirror(e) {
    if (!sync || e.id !== sync.id || !sync.routes.includes(e.path) || !window.forgeNavigate) return;
    const here = window.forgeRoute ?? '/';
    if (!sync.routes.includes(here) || pendingSync !== undefined) return;
    inbound = true;
    try {
      if (here !== e.path && !window.forgeNavigate(e.path)) return;
      if (e.index >= 0 && syncSlot !== undefined && values[syncSlot] !== e.index)
        update({ slot: syncSlot, arg: e.index });
      if (!mirrored) event('USB', 'Sync active');
      mirrored = true;
    } finally {
      inbound = false;
    }
  }
  function navigate(path) {
    changed();
    if (history.at(-1) !== path) {
      history.push(path);
      if (history.length > 50) history.shift();
      event('Route', path);
    }
    render();
  }
  const actions = row(page('Event'));
  const search = field(actions, 'Filter events', 'search', '');
  search.placeholder = 'Filter events';
  const trail = make('pre', page('Event'));
  let paused = false;
  const pause = button(actions, 'Pause', () => {
    paused = !paused;
    pause.textContent = paused ? 'Resume' : 'Pause';
    paint();
  });
  button(actions, 'Clear', () => {
    log.length = 0;
    trail.textContent = '';
    paint();
  });
  renderers.set('Event', () => {
    if (!paused)
      trail.textContent =
        log.filter((x) => x.toLowerCase().includes(search.value.toLowerCase())).join('\n') ||
        'Waiting for events';
  });
  search.oninput = paint;
  const net = page('Network'),
    offline = field(row(net, 'Offline'), 'Offline', 'checkbox', false);
  const latency = field(row(net, 'Extra latency · ms'), 'Extra latency', 'number', 0),
    failure = field(row(net, 'Failure rate · %'), 'Failure rate', 'number', 0);
  for (const [el, max] of [
    [latency, 60000],
    [failure, 100],
  ]) {
    el.min = 0;
    el.max = max;
    el.onchange = () => {
      el.value = Math.min(max, Math.max(0, Math.round(Number(el.value))));
    };
  }
  make(
    'p',
    net,
    'Applies to simulated service requests. Going offline rejects in-flight calls and stops scheduled replies. Device radios are unchanged.',
  );
  offline.onchange = () => {
    event('Network', offline.checked ? 'Offline' : 'Online');
    if (offline.checked)
      for (const call of [...(tools.pending?.values() || [])])
        window.forgeResolve(call.token, false);
  };
  const status = make('output', page('Service'));
  if (app?.services.length)
    make(
      'p',
      page('Service'),
      'Project uses configured mocks. Manual holds a request until Resolve or Reject. Success and Failure reply automatically.',
    );
  for (const [i, m] of (app?.services || []).entries()) {
    const r = row(page('Service'), m.key),
      mode = select(r, m.key + ' mode', ['Project', 'Manual', 'Success', 'Failure']);
    const reply = row(page('Service'), m.output === 'boolean' ? 'Boolean' : 'Integer');
    const value =
      m.output === 'boolean'
        ? select(reply, m.key + ' response', ['true', 'false'])
        : field(reply, m.key + ' response', 'number', 0);
    const get = () => (m.output === 'boolean' ? value.value === 'true' : Number(value.value));
    function resolve(ok) {
      if (!window.forgeResolve(tools.pending.get(i)?.token, ok, get()))
        event('Invalid reply', m.key);
    }
    const yes = button(reply, 'Resolve', () => resolve(true)),
      no = button(reply, 'Reject', () => resolve(false));
    settings.set(i, { mode, get, yes, no });
  }
  renderers.set('Service', () => {
    status.textContent = !settings.size
      ? 'No typed services declared'
      : tools.pending?.size
        ? 'Pending ' + [...tools.pending.values()].map((s) => s.key + ' #' + s.token).join(', ')
        : 'Ready';
    for (const [i, s] of settings) s.yes.disabled = s.no.disabled = !tools.pending?.has(i);
  });
  function request(call, project) {
    const { mode, get } = settings.get(call.endpoint);
    const policy = mode.value,
      result = get(),
      delay = Math.max(0, Math.min(60000, Number(latency.value)));
    const fail = offline.checked || Math.random() * 100 < Number(failure.value);
    function deliver() {
      if (tools.pending.get(call.endpoint) !== call) return;
      if (fail || policy === 'Failure') window.forgeResolve(call.token, false);
      else if (policy === 'Success') {
        if (!window.forgeResolve(call.token, true, result)) {
          event('Invalid reply', call.key);
          window.forgeResolve(call.token, false);
        }
      } else if (policy === 'Project') project();
    }
    if (delay && !offline.checked) call.timer = setTimeout(deliver, delay);
    else deliver();
  }
  const perf = page('Performance'),
    report = make('pre', perf);
  button(perf, 'Reset measurements', () => {
    stats.clear();
    paint();
  });
  make(
    'p',
    perf,
    'Synchronous preview time in ms. Actions include nested updates. Excludes GPU paint, network waits and device timing.',
  );
  renderers.set('Performance', () => {
    report.textContent =
      [...stats]
        .map(
          ([k, m]) =>
            k +
            ' × ' +
            m.count +
            '\nLast ' +
            m.last.toFixed(2) +
            '   Mean ' +
            (m.sum / m.count).toFixed(2) +
            '   Peak ' +
            m.max.toFixed(2),
        )
        .join('\n\n') || 'Waiting for updates';
  });
  const memory = page('Memory');
  const tracked = make('article', memory);
  tracked.className = 'forge-allocations';
  if (!api) tracked.hidden = true;
  const summary = make('output', tracked, 'Connect USB to inspect live allocations');
  const table = make('table', tracked);
  table.setAttribute('aria-label', 'Tracked allocation payload in bytes');
  const head = make('tr', make('thead', table));
  for (const name of ['Owner', 'RAM', 'PSRAM', 'Peak']) make('th', head, name);
  const body = make('tbody', table);
  table.hidden = true;
  const note = make(
    'p',
    tracked,
    'Bytes in tracked blocks only. Peaks combine both regions per owner. Already included in device totals.',
  );
  note.hidden = true;
  function showAllocations(rows, status) {
    table.hidden = note.hidden = !rows.length;
    if (!rows.length) {
      summary.textContent =
        status === 'Live'
          ? 'Waiting for a complete allocation sample'
          : 'Connect USB to inspect live allocations';
      return;
    }
    const format = (n) => n.toLocaleString('en-US');
    const total = rows.reduce((n, r) => n + r.internal + r.psram, 0);
    summary.textContent = 'USB · ' + format(total) + ' B tracked · ' + rows.length + ' owners';
    const fragment = document.createDocumentFragment();
    for (const r of rows.slice().sort((a, b) => a.owner.localeCompare(b.owner))) {
      const tr = make('tr', fragment);
      const name = make('td', tr);
      const [kind, id] = r.owner.split('.');
      make('small', name, kind);
      make('b', name, id);
      make('small', name, r.blocks + ' live · ' + r.failed + ' failed');
      if (r.failed) name.className = 'failed';
      for (const value of [r.internal, r.psram, r.peak]) make('td', tr, format(value));
    }
    body.replaceChildren(fragment);
  }
  make('h4', memory, 'Static estimates');
  const bytes =
    app?.payloadBytes ?? values.reduce((sum, v) => sum + (typeof v === 'boolean' ? 1 : 4), 0);
  const listBytes = channels.reduce(
    (sum, c) => sum + (c.type === 'list' ? c.capacity * (c.form?.readOnly ? 178 : 66) : 0),
    0,
  );
  const scalar = channels.reduce(
    (sum, c) => sum + (c.type === 'string' ? 96 : c.type === 'boolean' ? 1 : 0),
    0,
  );
  make(
    'output',
    memory,
    'Estimated payload · ' + (bytes + listBytes + scalar).toLocaleString('en-US') + ' B',
  );
  for (const [label, n] of [
    ['State · ' + values.length + ' slots', bytes],
    ['Channel scalars', scalar],
    ['List buffers', listBytes],
  ]) {
    const r = row(memory, label);
    make('strong', r, n + ' B');
    const bar = make('progress', memory);
    bar.max = Math.max(1, bytes + listBytes + scalar);
    bar.value = n;
  }
  for (const c of channels.filter((c) => c.type === 'list'))
    make(
      'p',
      memory,
      c.name +
        ' · ' +
        c.capacity +
        ' records × ' +
        (c.form?.readOnly ? 178 : 66) +
        ' B' +
        (c.form?.readOnly ? ' · pool ' + c.form.pageSize : ''),
    );
  make(
    'p',
    memory,
    '32-bit C payload estimate. Excludes alignment, form metadata, widgets, timers, stacks, flash assets and frame buffers.',
  );
  if (api) {
    const usb = page('USB');
    const actions = row(usb);
    const connect = button(actions, 'Connect USB', () => api.postMessage({ type: 'usb.connect' }));
    const disconnect = button(actions, 'Disconnect', () =>
      api.postMessage({ type: 'usb.disconnect' }),
    );
    const state = make('output', usb, 'Disconnected');
    const live = make('article', usb);
    const rate = make('strong', live);
    const animation = make('p', live);
    const graph = make('aside', live);
    graph.className = 'forge-fps';
    graph.setAttribute('aria-label', 'Presented frames per second, last 60 samples');
    const bars = Array.from({ length: 60 }, () => make('i', graph));
    const timing = make('p', live);
    const pools = ['Internal RAM', 'PSRAM'].map((name) => {
      const r = row(live, name),
        size = make('strong', r);
      const bar = make('progress', live);
      bar.setAttribute('aria-label', name + ' usage');
      const detail = make('p', live);
      return { size, bar, detail };
    });
    const metricsView = make('pre', live);
    metricsView.style.whiteSpace = 'pre-wrap';
    const mini = make('output', perf),
      usage = make('output', memory);
    make(
      'p',
      usb,
      'Presented FPS may drop to zero on static screens. Heap figures apply to the entire device. Disconnect before flashing.',
    );
    const kib = (n) => (n / 1024).toFixed(1) + ' KiB';
    function display({
      state: status,
      port,
      message,
      sample: s,
      history = [],
      motion = [],
      metrics = {},
      allocations = [],
      sync: policy,
    }) {
      showAllocations(status === 'Live' ? allocations : [], status);
      if (status !== 'Live' || policy?.id !== sync?.id) {
        mirrored = false;
        clearTimeout(pendingSync);
        pendingSync = undefined;
      }
      sync = policy;
      const matches = config.names?.filter((x) => x.id === sync?.selection?.state);
      syncSlot = matches?.length === 1 ? matches[0].slot : undefined;
      if (sync?.selection && typeof values[syncSlot] !== 'number') sync = undefined;
      metricsView.textContent = Object.entries(metrics)
        .map(([k, v]) => {
          const text = config.labels?.[k]?.[v];
          return k + '  ' + (typeof text === 'string' ? text + ' (' + v + ')' : v);
        })
        .join('\n');
      state.textContent = [
        status,
        port,
        message,
        policy ? (mirrored ? 'Sync on' : 'Waiting for compatible view') : null,
      ]
        .filter(Boolean)
        .join(' · ');
      const active = status !== 'Disconnected';
      disconnect.disabled = !active;
      connect.disabled = active;
      live.hidden = status !== 'Live' || !s;
      if (live.hidden) {
        mini.textContent = usage.textContent = 'USB · ' + status;
        return;
      }
      mini.textContent = 'USB · ' + s.fps.toFixed(1) + ' FPS presented';
      rate.textContent = s.fps.toFixed(1) + ' FPS';
      const ms = motion.reduce((sum, x) => sum + x.ms, 0);
      animation.textContent =
        s.motionMs === undefined
          ? 'Animation FPS unavailable'
          : 'Animation · ' +
            (s.motionMs ? ((1000 * s.motionFrames) / s.motionMs).toFixed(1) + ' FPS' : 'Idle') +
            (ms
              ? ' · active mean ' +
                ((1000 * motion.reduce((sum, x) => sum + x.frames, 0)) / ms).toFixed(1) +
                ' FPS over ' +
                (ms / 1000).toFixed(2) +
                ' s'
              : '');
      const max = Math.max(30, ...history);
      bars.forEach((bar, i) => {
        const value = history[history.length - bars.length + i];
        bar.style.height = value === undefined ? '0' : Math.max(2, (value * 100) / max) + '%';
        bar.title = value === undefined ? '' : value.toFixed(1) + ' FPS';
      });
      const avg = history.reduce((sum, n) => sum + n, 0) / history.length;
      timing.textContent =
        'Mean ' +
        avg.toFixed(1) +
        ' · Peak ' +
        Math.max(...history).toFixed(1) +
        ' FPS over ' +
        history.length +
        ' samples · ' +
        s.frames +
        ' frames / ' +
        s.ms +
        ' ms · ' +
        s.timeouts +
        ' display timeouts · uptime ' +
        Math.floor(s.uptime / 1000) +
        ' s';
      usage.textContent =
        'USB · ' +
        kib(s.ram.used) +
        ' internal allocated · ' +
        kib(s.psram.used) +
        ' PSRAM allocated';
      [s.ram, s.psram].forEach(({ used, free, min, largest }, i) => {
        const { bar, detail, size } = pools[i],
          total = used + free;
        size.textContent = total
          ? kib(used) + ' used · ' + Math.round((used * 100) / total) + '%'
          : 'Unavailable';
        bar.hidden = !total;
        bar.max = total || 1;
        bar.value = used;
        detail.textContent = total
          ? kib(free) +
            ' free · ' +
            kib(min) +
            ' low watermark · ' +
            kib(largest) +
            ' largest block'
          : '';
      });
    }
    display({ state: 'Disconnected' });
    window.addEventListener('message', (e) => {
      if (e.data?.type === 'device.debug') show('USB');
      if (e.data?.type === 'usb.event') mirror(e.data.event);
      if (e.data?.type === 'usb.status') display(e.data);
    });
    api.postMessage({ type: 'usb.ready' });
  }
  const nav = page('Navigation'),
    current = make('output', nav);
  const paths = (routes?.entries || [])
    .filter((e) => !e.requires || e.requires.every((id) => available.includes(id)))
    .map((e) => e.path);
  if (paths.length) {
    const r = row(nav),
      picker = select(r, 'Open route', paths);
    button(r, 'Go', () => {
      if (!window.forgeNavigate(picker.value)) event('Blocked', picker.value);
    });
    const back = button(r, 'Back', () => {
      const prev = history.at(-2),
        prior = history.slice(0, -1);
      if (prev && window.forgeNavigate(prev)) history.splice(0, history.length, ...prior);
      paint();
    });
    const list = make('pre', nav);
    renderers.set('Navigation', () => {
      current.textContent = 'Current · ' + (window.forgeRoute || '/');
      back.disabled = history.length < 2;
      list.textContent = history.slice().reverse().join('\n');
    });
  } else current.textContent = 'No routes declared';
  const component = page('Component'),
    source = make('output', component, 'Alt + click a component to open its source');
  let picking = false,
    highlight,
    selected;
  function pick(on) {
    picking = on;
    picker.setAttribute('aria-pressed', String(on));
    picker.textContent = on ? 'Cancel selection' : 'Select element';
    if (!on) highlight?.classList.remove('forge-focus');
  }
  const controls = make('footer', component);
  controls.className = 'forge-selection';
  const picker = button(controls, 'Select element', () => pick(!picking));
  const open = button(controls, 'Open TSX', () =>
    api?.postMessage({ type: 'source', index: Number(selected.dataset.source) }),
  );
  open.disabled = true;
  // Only inspect compiler-mapped elements. Never copy runtime label or input values.
  const entries = new Map();
  let filter, tree, count;
  function selectWidget(el, reveal = false) {
    pick(false);
    selected?.classList.remove('forge-selected');
    entries.get(selected)?.label.removeAttribute('aria-current');
    selected = el;
    open.disabled = !api;
    const item = entries.get(el);
    if (item) {
      if (reveal && filter.value) {
        filter.value = '';
        filterTree();
      }
      for (let p = item.parent; p; p = p.parent) {
        p.expanded = true;
        setExpanded(p, true);
      }
      item.label.setAttribute('aria-current', 'true');
      if (reveal && active === 'Component' && !box.hidden)
        item.label.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    inspect();
  }
  function inspect() {
    if (!selected) return;
    const visible = !selected.closest('[hidden]') && selected.getClientRects().length;
    selected.classList.toggle('forge-selected', !!visible && active === 'Component' && !box.hidden);
    const description =
      selected.dataset.widget +
      ' · ' +
      (visible ? selected.offsetWidth + ' × ' + selected.offsetHeight + ' px' : 'Hidden');
    if (source.textContent !== description) source.textContent = description;
  }
  function setExpanded(item, on) {
    if (!item.group) return;
    item.group.hidden = !on;
    item.arrow.setAttribute('aria-expanded', String(on));
    item.arrow.textContent = on ? '▾' : '▸';
  }
  function filterTree() {
    const query = filter.value.trim().toLowerCase();
    let matches = 0;
    for (const item of entries.values()) {
      item.match = item.search.includes(query);
      item.li.hidden = !item.match;
      if (item.match) matches++;
      setExpanded(item, query ? false : item.expanded);
    }
    if (query)
      for (const item of entries.values()) {
        if (item.match)
          for (let p = item.parent; p; p = p.parent) {
            p.li.hidden = false;
            setExpanded(p, true);
          }
      }
    count.textContent = query ? matches + ' of ' + entries.size : entries.size + ' elements';
  }
  function buildTree() {
    filter = field(component, 'Filter components', 'search', '');
    filter.placeholder = 'Find component, #id or file';
    filter.oninput = filterTree;
    const actions = make('footer', component);
    count = make('small', actions);
    for (const on of [true, false])
      button(actions, on ? 'Expand all' : 'Collapse all', () => {
        filter.value = '';
        for (const item of entries.values()) item.expanded = on;
        filterTree();
      });
    tree = make('ul', component);
    tree.className = 'forge-tree';
    tree.setAttribute('aria-label', 'Component hierarchy');
    for (const el of document.querySelectorAll('main [data-source]')) {
      const parent = entries.get(el.parentElement.closest('[data-source]'));
      if (parent && !parent.group) {
        parent.group = make('ul', parent.li);
        parent.arrow = button(parent.row, '', () => {
          const next = parent.group.hidden;
          if (!filter.value.trim()) parent.expanded = next;
          setExpanded(parent, next);
        });
        parent.row.prepend(parent.arrow);
        parent.arrow.setAttribute('aria-label', 'Toggle ' + parent.name);
      }
      const li = make('li', parent?.group ?? tree);
      const row = make('header', li);
      const name = el.dataset.node;
      const label = button(row, name, () => selectWidget(el));
      label.title = el.dataset.widget;
      entries.set(el, {
        el,
        parent,
        li,
        row,
        name,
        label,
        expanded: !parent,
        search: (name + ' ' + el.dataset.widget).toLowerCase(),
      });
    }
    filterTree();
  }
  renderers.set('Component', () => {
    if (!document.querySelectorAll || picker.disabled) return;
    if (!tree) {
      buildTree();
      if (selected) selectWidget(selected, true);
    }
    for (const item of entries.values()) {
      const hidden = !!item.el.closest('[hidden]');
      if (hidden !== item.hidden) {
        item.hidden = hidden;
        item.label.classList.toggle('forge-muted', hidden);
        item.label.title = item.el.dataset.widget + (hidden ? ' · Hidden' : '');
      }
    }
    inspect();
  });

  document.addEventListener(
    'pointerover',
    (e) => {
      if (!picking) return;
      highlight?.classList.remove('forge-focus');
      highlight = e.target.closest('[data-source]');
      highlight?.classList.add('forge-focus');
    },
    true,
  );
  for (const type of ['pointerdown', 'pointerup', 'click'])
    document.addEventListener(
      type,
      (e) => {
        const el = e.target.closest('[data-source]');
        if (!el) return;
        if (!picking && !e.altKey) {
          if (type === 'click') event('Click', el.dataset.widget);
          return;
        }
        e.preventDefault();
        e.stopImmediatePropagation();
        if (type !== 'click') return;
        selectWidget(el, true);
        if (e.altKey && api) open.click();
      },
      true,
    );
  if (!document.querySelector('[data-source]')) {
    picker.disabled = true;
    source.textContent = 'Source selection requires JSX or TSX.';
  }

  function mount(refresh) {
    const state = page('State'),
      storage = page('Storage'),
      fields = [],
      stores = [];
    const filter = field(state, 'Filter state', 'search', '');
    filter.placeholder = 'Filter names';
    filter.oninput = paint;
    const names = new Map(
      [...(config.names || []), ...(app?.labels || [])].map((x) => [x.slot, x.id]),
    );
    function input(parent, key, read, set) {
      const r = row(parent, key);
      if (!set) {
        const out = make('strong', r);
        return () => {
          out.textContent = String(read());
        };
      }
      const type = typeof read(),
        f = field(
          r,
          key,
          type === 'boolean' ? 'checkbox' : type === 'string' ? 'text' : 'number',
          read(),
        );
      f.onchange = () => {
        const v = type === 'boolean' ? f.checked : type === 'string' ? f.value : f.valueAsNumber;
        const invalid =
          (type === 'number' && (!Number.isInteger(v) || v < -2147483648 || v > 2147483647)) ||
          (type === 'string' && (v.includes('\0') || new TextEncoder().encode(v).length > 95));
        f.setCustomValidity(invalid ? 'Use an int32 or text up to 95 UTF-8 bytes.' : '');
        if (invalid) {
          f.reportValidity();
          return;
        }
        set(v);
        event('Edit', key);
        paint();
      };
      return () => {
        if (document.activeElement !== f) {
          if (type === 'boolean') f.checked = read();
          else f.value = read();
        }
      };
    }
    function add(key, read, write) {
      const sync = input(state, key, read, write),
        r = state.lastChild;
      fields.push(() => {
        r.hidden = !key.toLowerCase().includes(filter.value.toLowerCase());
        if (!r.hidden) sync();
      });
    }
    const seen = new Set();
    values.forEach((v, i) => {
      const shared = app?.shared.find((x) => x.slot === i);
      if (shared && seen.has(shared.key)) return;
      if (shared) seen.add(shared.key);
      const set = (arg, persist = true) => {
        if (tools.write) {
          tools.write(i, arg, persist);
          refresh();
        } else update({ slot: i, arg });
      };
      if (shared?.storage) {
        const name = shared.storage;
        const sync = input(
          storage,
          name,
          () => values[i],
          (arg) => set(arg),
        );
        const r = row(storage);
        const persisted = make('span', r);
        button(r, 'Reset', () => {
          try {
            localStorage.removeItem(tools.key(shared));
            set(defaults[i], false);
            event('Reset', name);
          } catch {
            event('Storage', 'Unavailable');
          }
          paint();
        });
        stores.push(() => {
          sync();
          try {
            persisted.textContent =
              'Saved · ' + (localStorage.getItem(tools.key(shared)) ?? 'Default');
          } catch {
            persisted.textContent = 'Unavailable';
          }
        });
      }
      if (routes?.slots.includes(i) || integers.some((c) => i === c.slot || i === c.slot + 1))
        return;
      const key = (names.get(i) || 'Internal') + ' #' + i;
      add(
        key,
        () => values[i],
        !names.has(i) || app?.computed.some((d) => d.slot === i) ? null : (arg) => set(arg),
      );
    });
    for (const c of integers)
      add(
        c.name,
        () => values[c.slot],
        (v) => window.forgePublishInt(c.name, v),
      );
    for (const c of channels) {
      if (c.type === 'list') add(c.name, () => c.value.length + '/' + c.capacity);
      else add(c.name, () => c.value, c.device ? null : (v) => window.forgePublish(c.name, v));
    }
    if (!stores.length) make('p', storage, 'No persistent preferences declared');
    if (!fields.length) make('p', state, 'No state declared');
    renderers.set('State', () => fields.forEach((f) => f()));
    renderers.set('Storage', () => stores.forEach((f) => f()));
    if (panels.has(prefs.active)) active = prefs.active;
    if (window.ResizeObserver) workspace(box, prefs, save, button, make, () => show(active), api);
    else document.body.append(box);
    show(active);
  }
  const tools = {
    peripherals,
    workspace: config.workspace,
    render,
    event,
    start,
    sample,
    changed,
    navigate,
    request,
    mount,
  };
  return tools;
}
const css = `
.forge-tools{width:min(540px,95vw);background:#202630}
.forge-tools nav{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;margin:12px 0}
.forge-tools nav button,.forge-tools section>input{max-width:100%;width:100%}
.forge-tools nav button{padding:7px 2px;font-size:12px}
.forge-tools section{padding:2px 6px 6px}
.forge-tools h3{margin:4px 0 10px;font-size:14px}
.forge-tools :is(pre,p){color:#c1cedd;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.55}
.forge-tools pre{overflow:auto}
.forge-tools input[type=checkbox]{width:18px;height:18px;accent-color:#58cec5}
.forge-tools input[type=text]{width:44%}
.forge-tools :is(strong,button){overflow-wrap:anywhere}
.forge-tools button:disabled{opacity:.52;cursor:default}
.forge-tools progress{width:100%;height:6px;accent-color:#60d4c3}
.forge-tools output{margin-bottom:10px}
.forge-tools .forge-fps{display:flex;align-items:flex-end;gap:2px;height:68px;margin:10px 0;background:linear-gradient(#2c3643,#202630)}
.forge-tools .forge-fps i{flex:1;background:#60d4c3;border-radius:2px 2px 0 0}
.forge-tools article>strong{font-size:24px;color:#90f4df;font-variant-numeric:tabular-nums}
.forge-tools nav button:last-child:nth-child(10){grid-column:1/-1}
.forge-tools section>footer{display:flex;align-items:center;gap:4px;margin:10px 0}
.forge-tools section>.forge-selection{justify-content:flex-start;gap:6px;margin:12px 0}
.forge-tools .forge-selection button{font-size:12px;padding:6px 8px}
.forge-tools footer small{margin-right:auto;color:#acbac9}
.forge-tools footer button{font-size:11px;padding:4px 6px}
.forge-tools .forge-tree{margin:0;max-height:clamp(200px,45vh,680px);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;padding:4px 0;border-top:1px solid #39424f}
.forge-tree,.forge-tree ul{list-style:none;padding:0}
.forge-tree ul{margin:0 0 0 10px;padding-left:4px;border-left:1px solid #39424f}
.forge-tree header{display:flex;align-items:center;min-height:27px}
.forge-tools .forge-tree button{background:transparent;border:none;text-align:left;max-width:none;padding:5px 4px;line-height:17px;font-size:12px;border-radius:4px}
.forge-tree button:last-child{flex:1;min-width:0}
.forge-tree button:only-child{margin-left:21px}
.forge-tree button[aria-expanded]{width:21px;color:#a6c4ce;text-align:center}
.forge-tools .forge-tree button:hover{background:#343e4c}
.forge-tools .forge-tree button.forge-muted{color:#99a7b6}
.forge-muted:after{content:' · hidden';font-size:10px}
.forge-tools .forge-tree button[aria-current]{background:#14595d;color:#dcfffa}
.forge-tools .forge-tree button:focus-visible{outline-offset:-2px}
.forge-allocations table{width:100%;border-collapse:collapse;font-size:11px;font-variant-numeric:tabular-nums}
.forge-allocations :is(th,td){text-align:right;padding:6px 2px;border-bottom:1px solid #39424f}
.forge-allocations :is(th,td):first-child{text-align:left;overflow-wrap:anywhere}
.forge-allocations small{display:block;color:#a6b6c4;font-size:10px}
.forge-allocations .failed small:last-child{color:#ffb08d}
.forge-allocations td:nth-child(3){color:#90e2d6}
.forge-selected{outline:2px solid #15bcb0!important;outline-offset:-2px}
.forge-focus{outline:2px solid #ff9850!important;outline-offset:-2px}
`;
module.exports = { install, css };
