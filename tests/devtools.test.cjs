'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { compile, preview } = require('../src/compiler.cjs');
const vm = require('node:vm');

function editor(source, load, api, peripherals) {
  const result = compile(source, load, 'index.tsx');
  const plain = preview(result.root);
  assert.doesNotMatch(plain, /Developer tools|data-source=|forge-workspace/);
  const html = preview(result.root, { controls: true, workspace: 'demo', peripherals });
  const [, data, script] = html.match(/<script data-forge="([^"]+)">([\s\S]+?)<\/script>/);
  const hash = require('node:crypto').createHash('sha256').update(script).digest('base64');
  assert.ok(html.includes("script-src 'sha256-" + hash + "'"));
  const nodes = [],
    events = {},
    storage = new Map(),
    widgets = {},
    jobs = new Map();
  let counter = 0;
  function createElement(tag) {
    const el = {
      tag,
      children: [],
      style: {},
      value: '',
      append(...children) {
        this.children.push(...children);
        this.lastChild = children.at(-1);
      },
      add(opt) {
        if (!this.children.length) this.value = opt.value;
        this.append(opt);
      },
      setAttribute(k, v) {
        this[k] = v;
      },
      addEventListener(k, fn) {
        this[k] = fn;
      },
      setCustomValidity(v) {
        this.error = v;
      },
      reportValidity() {},
    };
    nodes.push(el);
    return el;
  }
  const document = {
    body: createElement('body'),
    currentScript: { dataset: { forge: data.replaceAll('&quot;', '"').replaceAll('&amp;', '&') } },
    createElement,
    querySelector() {
      return true;
    },
    addEventListener(k, fn) {
      events[k] = fn;
    },
    getElementById(id) {
      return (widgets[id] ??= createElement('widget'));
    },
  };
  const window = {
    location: { hash: '' },
    addEventListener(k, fn) {
      events[k] = fn;
    },
    dispatchEvent(e) {
      events[e.type]?.(e);
    },
  };
  vm.runInNewContext(script, {
    acquireVsCodeApi: api ? () => api : undefined,
    document,
    window,
    performance,
    TextEncoder,
    localStorage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, v),
      removeItem: (k) => storage.delete(k),
    },
    setTimeout(fn, ms) {
      jobs.set(++counter, { fn, ms });
      return counter;
    },
    clearTimeout(k) {
      jobs.delete(k);
    },
    Option: class {
      constructor(label, value) {
        this.value = value;
      }
    },
    CustomEvent: class {
      constructor(type, { detail }) {
        Object.assign(this, { type, detail });
      }
    },
  });
  const find = (key) =>
    nodes.find((n) => n['aria-label'] === key) ?? nodes.find((n) => n.textContent === key);
  const panel = nodes.find((n) => n.className?.includes('forge-tools'));
  assert.equal(panel.tag, 'aside');
  return { widgets, find, storage, jobs, window, nodes };
}
test('editor exposes ordinary state and rejects invalid input without changing the label', () => {
  const { widgets, find, nodes } = editor(`export default function App(){
   const [count,setCount]=useState(3);
   return <screen><label>{count}</label></screen>;
 }`);
  assert.equal(nodes.filter((n) => n.tag === 'section').length, 9);
  const input = find('count #0');
  input.valueAsNumber = 6;
  input.onchange();
  assert.equal(widgets['forge-1'].textContent, '6');
  input.valueAsNumber = 1.5;
  input.onchange();
  assert(input.error);
  assert.equal(widgets['forge-1'].textContent, '6');
});
test('service latency, disconnect, manual reply and isolated preference reset', () => {
  const { widgets, find, storage, jobs, window, nodes } = editor(
    `import { svc } from './svc.ts';
 export default function App(){
  const [level,setLevel]=useStorage('level',10);
  async function go(){try{const n=await svc.read();setLevel(n);}catch{setLevel(-1);}}
  return <screen><button onClick={go}>Read</button><label>{level}</label></screen>
 }`,
    () => "export const svc=defineService('api',{read:command<void,number>()});",
  );
  const control = find('api.read mode');
  control.value = 'Success';
  find('Extra latency').value = 805;
  widgets['forge-1'].click();
  assert([...jobs.values()].some((t) => t.ms === 805));
  const offline = find('Offline');
  offline.checked = true;
  offline.onchange();
  assert(![...jobs.values()].some((t) => t.ms === 805));
  assert.equal(window.forgeResolve(1, true, 5), false);
  assert.equal(widgets['forge-2'].textContent, '-1');
  offline.checked = false;
  offline.onchange();
  find('Extra latency').value = 0;
  control.value = 'Manual';
  widgets['forge-1'].click();
  find('api.read response').value = 30;
  find('Resolve').onclick();
  assert.equal(storage.get('forge:demo:level'), '30');
  storage.set('forge:other:level', '17');
  find('Storage').onclick();
  nodes.find((n) => n.tag === 'button' && n.textContent === 'Reset').onclick();
  assert.equal(storage.get('forge:other:level'), '17');
  assert(!storage.has('forge:demo:level'));
  assert.equal(widgets['forge-2'].textContent, '10');
});
test('USB mirrors a navigation and selection without echoing to the serial port', () => {
  const messages = [];
  const { window, jobs, find } = editor(
    `export default function App(){
    const [item,setItem]=useState(0);
    return <screen><nav><route path="/menu"><div><label>{item}</label></div></route></nav></screen>
 }`,
    undefined,
    { postMessage: (m) => messages.push(m) },
  );
  const send = (data) => window.dispatchEvent({ type: 'message', data });
  const ram = { used: 10, free: 20, min: 10, largest: 20 };
  send({
    type: 'usb.status',
    state: 'Live',
    sample: { fps: 10, ms: 1000, frames: 10, uptime: 5, ram, psram: ram },
    history: [10],
    sync: {
      id: 'demo',
      routes: ['/', '/menu'],
      selection: { state: 'item', route: '/menu', max: 2 },
    },
  });
  send({ type: 'usb.event', event: { id: 'demo', path: '/menu', index: 2 } });
  assert.equal(window.forgeRoute, '/menu');
  assert.equal(messages.filter((m) => m.type === 'usb.event').length, 0);
  assert.ok(![...jobs.values()].some((j) => j.ms === 25));
  window.forgeNavigate('/');
  for (const j of jobs.values()) if (j.ms === 25) j.fn();
  assert.equal(messages.at(-1).event.path, '/');
});
test('the sidebar embeds declared peripherals alongside the inspector', () => {
  const { nodes, find } = editor(
    "export default function App(){useEncoder('wheel',{onRotate:d=>dispatch('adjust',d)});return <screen/>}",
    undefined,
    undefined,
    [{ type: 'encoder', id: 'wheel', label: 'Dial' }],
  );
  const aside = nodes.find((el) => el.tag === 'aside');
  const inputs = aside.children.find((el) => el.tag === 'details');
  assert.equal(inputs.children[0], find('Peripherals'));
  assert.equal(inputs.open, true);
  assert.ok(inputs.children.some((row) => row.children.includes(find('Dial'))));
  assert.ok(aside.children.some((el) => el.tag === 'nav'));
});

test('component hierarchy maps TSX wrappers, native tags and IDs only in the editor', () => {
  const r = compile(
    "import Card from './Card.tsx'; export default function App(){return <screen><Card/></screen>}",
    () =>
      'export default function Card(){return <div id="card"><label id="caption">Hi</label></div>}',
    'index.tsx',
  );
  const page = preview(r.root, { controls: true });
  assert.match(page, /data-node="Card › div #card" data-source="1" data-widget="div · Card.tsx/);
  assert.match(page, /data-node="label #caption" data-source="2"/);
  assert.doesNotMatch(preview(r.root), /data-node=|forge-tree/);
});
