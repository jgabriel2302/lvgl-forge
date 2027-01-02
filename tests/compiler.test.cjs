'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { compile, preview } = require('../src/compiler.cjs');
const { handle } = require('../src/mcp.cjs');
const sample = fs.readFileSync(
  require('node:path').join(__dirname, '../examples/timer.html'),
  'utf8',
);
test('sample compiles to native LVGL with fonts and actions', () => {
  const r = compile(sample);
  assert.match(r.code, /lv_button_create/);
  assert.match(r.code, /lv_obj_add_event_cb/);
  assert.deepEqual(r.fonts, [20, 24]);
  assert.deepEqual(r.actions, ['timer.start']);
  assert.match(preview(r.root), /border-radius:50%/);
});
test('rejects script, unsupported CSS and duplicate IDs', () => {
  for (const x of [
    '<screen><script></script></screen>',
    '<screen style="display:table"></screen>',
    '<screen><div id="a"></div><div id="a"></div></screen>',
  ])
    assert.throws(() => compile(x));
});
test('escaped text cannot inject preview HTML or generated C', () => {
  const r = compile('<screen><label>&lt;script&gt; &quot; \\</label></screen>');
  assert.doesNotMatch(preview(r.root), /<script>/);
  assert.match(r.code, /\\\"/);
});
test('MCP returns generated C and errors', () => {
  const call = (html) =>
    handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'lvgl_compile', arguments: { html } },
    });
  assert.equal(call(sample).result.isError, false);
  assert.equal(call('<script/>').result.isError, true);
  assert.equal(handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' }).result.tools.length, 3);
});

test('native controls keep their theme and connect value-change actions', () => {
  const r = compile(
    '<screen><lv-slider style="width:160px;height:20px" value="65" data-action="gain.change"/></screen>',
  );
  assert.match(r.code, /lv_slider_set_value\(obj_1, 65, LV_ANIM_OFF\)/);
  assert.match(r.code, /LV_EVENT_VALUE_CHANGED/);
  assert.doesNotMatch(r.code, /lv_obj_remove_style_all\(obj_1/);
  assert.deepEqual(r.actions, ['gain.change']);
  assert.match(preview(r.root), /width:65%/);
});

test('native widget data is validated before preview and C generation', () => {
  for (const attrs of [
    'slider value="101"',
    'dropdown items="A|B" selected="2"',
    'image symbol="invalid"',
    'calendar date="2026-02-29"',
    'chart values="1|NaN" tint="#112233"',
    'table rows="A|B;C"',
    'keyboard target="missing" mode="text"',
    'led tint="red" brightness="255"',
  ]) {
    assert.throws(
      () => compile('<screen><lv-' + attrs + ' style="width:100px;height:40px"/></screen>'),
      Error,
      attrs,
    );
  }
  const r = compile(
    '<screen><lv-label text="&lt;script&gt;" style="width:100px;height:20px"/></screen>',
  );
  assert.match(preview(r.root), /&lt;script&gt;/);
  assert.doesNotMatch(preview(r.root), /<script>/);
});

test('keyboard reference can point to a later text area', () => {
  const r = compile(
    '<screen><lv-keyboard style="width:300px;height:100px" mode="number" target="pin"/><lv-textarea style="width:120px;height:40px" placeholder="PIN" text="" ref="pin"/></screen>',
  );
  assert.ok(
    r.code.indexOf('lv_keyboard_set_textarea(obj_1, obj_2)') > r.code.indexOf('lv_textarea_create'),
  );
});

test('spinner centers inside its immediate parent and animates at the configured period', () => {
  for (const attr of ['style', 'placement']) {
    const source =
      '<component name="Busy" props="placement"><lv-spinner class="spin" ' +
      attr +
      '="{{placement}}" period="950"/></component>' +
      '<style>.spin {left:20px; width:58px; height:58px;}</style><screen><div size="228"><Busy placement="center"></Busy></div></screen>';
    const r = compile(source);
    assert.match(r.code, /lv_spinner_create\(obj_1\)/);
    assert.match(r.code, /lv_obj_center\(obj_2\)/);
    assert.doesNotMatch(r.code, /lv_obj_set_pos\(obj_2/);
    const html = preview(r.root);
    assert.match(html, /left:50%;top:50%;transform:translate\(-50%,-50%\)/);
    assert.match(html, /forge-spin 950ms/);
    assert.match(
      compile(source.replace('"center"', '"left:22px;top:17px"')).code,
      /lv_obj_set_pos\(obj_2, 22, 17\)/,
    );
    assert.throws(() => compile(source.replace('"center"', '"invalid"')), /Invalid CSS/);
  }
});

test('JSX feedback compiles into state styles and a script-free preview', () => {
  const html = fs.readFileSync(
    require('node:path').join(__dirname, '../examples/feedback.jsx'),
    'utf8',
  );
  const r = compile(html, undefined, 'feedback.jsx');
  for (const [pseudo, state] of [
    ['active', 'PRESSED'],
    ['hover', 'HOVERED'],
    ['focus-visible', 'FOCUS_KEY'],
  ]) {
    assert.ok(r.code.includes('LV_STATE_' + state));
    assert.ok(preview(r.root).includes(':' + pseudo + '{'));
  }
  assert.match(r.code, /LV_EVENT_CLICKED/);
  assert.doesNotMatch(preview(r.root), /<script>/);
  assert.throws(
    () => compile(html.replace('color: #FFFFFF', 'width: 99px'), undefined, 'feedback.jsx'),
    /state property/,
  );
  assert.throws(
    () => compile(html.replace(':active', ':unknown'), undefined, 'feedback.jsx'),
    /pseudo-class/,
  );
});

test('TSX nested imports, typed defaults, children and MCP match the CLI compiler', () => {
  const html =
    'import Box from "./components/Box.tsx"; export default () => <screen><Box><label>Hello</label></Box></screen>';
  const modules = {
    'components/Box.tsx':
      'import Dot from "./Dot.jsx"; type Props = {children: JSX.Element}; export default function Box({children}: Props){return <div><Dot/>{children}</div>}',
    'components/Dot.jsx':
      'export default function Dot({dotColor="#123456"}){return <rect box="0 0 10 10" fill={dotColor}/>}',
  };
  const expected = compile(html, (name) => modules[name], 'index.tsx');
  assert.match(expected.code, /0x123456/);
  assert.match(expected.code, /Hello/);
  const r = handle({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'lvgl_compile', arguments: { html, modules, format: 'tsx' } },
  });
  assert.equal(JSON.parse(r.result.content[0].text).code, expected.code);
});

test('rejects executable JSX, invalid imports and invalid syntax', () => {
  for (const source of [
    'export default <screen>{run()}</screen>',
    'export default <screen {...x}/>',
    'import X from "../X.jsx";export default <X/>',
    'export default <screen>',
    'run();export default <screen/>',
  ]) {
    assert.throws(
      () => compile(source, () => assert.fail('unexpected file read'), 'index.jsx'),
      /index.jsx:/,
    );
  }
  assert.throws(
    () =>
      compile(
        'import A from "./A.tsx";export default <A/>',
        () => 'import A from "./A.tsx"; export default function A(){return <A/>}',
        'index.tsx',
      ),
    /Circular/,
  );
});

test('button event updates state through props, preserves native actions and scopes each instance', () => {
  const files = {
    'Toggle.tsx': `import Key from "./Key.tsx";
    export default function Toggle(){
      const [on, setOn] = useState(false);
      return <div><arc value={on ? 100 : 0}/>
        <Key caption={on ? "Pause" : "Start"} onClick={() => setOn(!on)}/></div>
    }`,
    'Key.tsx': `export default function Key({caption,onClick}){
      return <button data-action="notify" onClick={onClick}>{caption}</button>
    }`,
  };
  const result = compile(
    'import Toggle from "./Toggle.tsx"; export default <screen><Toggle/><Toggle/></screen>',
    (path) => files[path],
    'index.tsx',
  );
  assert.deepEqual(result.actions, ['notify']);
  assert.match(result.code, /state->s1 = !state->s1/);
  assert.match(result.code, /LV_EVENT_DELETE/);
  assert.match(result.code, /lv_arc_set_value\(state->target2/);
  const elements = simulate(result);
  elements['forge-3'].click();
  assert.equal(elements['forge-3'].textContent, 'Pause');
  assert.equal(elements['forge-2']['stroke-dasharray'], '100 100');
  elements['forge-6'].click();
  elements['forge-3'].click();
  assert.equal(elements['forge-3'].textContent, 'Start');
  assert.equal(elements['forge-6'].textContent, 'Pause');
  assert.equal(elements['forge-2']['aria-valuenow'], 0);
});

test('state strings remain data and unsupported event code fails closed', () => {
  const app = (body) =>
    compile('export default function App(){' + body + '}', undefined, 'index.jsx');
  const result = app(`const [s,setS]=useState("");
    return <screen><button onClick={()=>setS("</script><script>bad()")}>{s}</button></screen>`);
  assert.match(result.code, /lv_obj_t \*label_1/);
  assert.doesNotMatch(preview(result.root), /<script>bad/);
  for (const expr of ['setN("x")', 'alert(1)', 'setN(n * 2)', 'setN(fetch())', 'setN(other + 1)'])
    assert.throws(
      () =>
        app(
          'const [n,setN]=useState(0);return <screen><button onClick={()=>' +
            expr +
            '} /></screen>',
        ),
      /index.jsx:/,
    );
  assert.throws(
    () => app('const [n,setN]=useState(0); return <screen width={n}/>'),
    /Unsupported state/,
  );
  assert.throws(() => app('const [n,setN]=useState(0.5); return <screen/>'), /integer/);
  assert.throws(
    () => app('const [n,setN]=useState(1);return <screen><button onClick={n}/></screen>'),
    /onClick/,
  );
});

function simulate(result, runtime = {}) {
  const html = preview(result.root);
  const [, data, script] = html.match(/<script data-forge="([^"]+)">([\s\S]+?)<\/script>/);
  const hash = require('node:crypto').createHash('sha256').update(script).digest('base64');
  assert.ok(html.includes("script-src 'sha256-" + hash + "'"));
  const elements = {};
  const document = {
    currentScript: { dataset: { forge: data.replaceAll('&quot;', '"') } },
    getElementById(id) {
      return (elements[id] ??= {
        style: {},
        addEventListener(name, fn) {
          this[name] = fn;
        },
        querySelector() {
          return this;
        },
        setAttribute(name, val) {
          this[name] = val;
        },
      });
    },
  };
  require('node:vm').runInNewContext(script, { document, ...runtime });
  return elements;
}

const interval = fs.readFileSync(
  require('node:path').join(__dirname, '../examples/interval.jsx'),
  'utf8',
);
test('interval preview starts once, pauses, resumes, wraps and cleans up', () => {
  const result = compile(interval, undefined, 'interval.jsx');
  assert.match(result.code, /lv_timer_create\(forge_tick_0, 150, state\)/);
  assert.match(result.code, /lv_timer_delete/);
  const timers = new Set(),
    events = {};
  const elements = simulate(result, {
    window: {
      addEventListener(name, fn) {
        events[name] = fn;
      },
    },
    setInterval(fn, ms) {
      assert.equal(ms, 150);
      timers.add(fn);
      return fn;
    },
    clearInterval(fn) {
      assert.ok(timers.delete(fn));
    },
  });
  const button = elements['forge-2'];
  assert.equal(timers.size, 0);
  button.click();
  events.pageshow();
  assert.equal(timers.size, 1);
  const tick = () => timers.forEach((fn) => fn());
  const value = () => elements['forge-1']['aria-valuenow'];
  tick();
  assert.equal(value(), 2);
  button.click();
  assert.equal(timers.size, 0);
  tick();
  assert.equal(value(), 2);
  button.click();
  for (let i = 3; i <= 100; i++) {
    tick();
    assert.equal(value(), i);
  }
  tick();
  assert.equal(value(), 0);
  events.pagehide();
  assert.equal(timers.size, 0);
});
test('unconditional effects run without buttons and component slots are isolated', () => {
  const child =
    'export default function Tick(){const [n,setN]=useState(0);useEffect(()=>{const t=setInterval(()=>setN(x=>x+1),100);return ()=>clearInterval(t)},[]);return <label>{n}</label>}';
  const r = compile(
    'import Tick from "./Tick.jsx";export default <screen><Tick/><Tick/></screen>',
    () => child,
    'entry.jsx',
  );
  assert.deepEqual(
    r.root.effects.map((e) => e.slot),
    [0, 1],
  );
  assert.match(preview(r.root), /script data-forge/);
  assert.match(r.code, /forge_tick_1/);
});
test('rejects mismatched cleanup, dependency, unsafe callbacks and invalid delay', () => {
  for (const [from, to] of [
    ['clearInterval(timer)', 'clearInterval(other)'],
    ['[running]', '[progress]'],
    ['150', '0'],
    ['setProgress(', 'fetch('],
    ['return () => clearInterval(timer);', ''],
    ['prev + 1', 'prev + progress'],
    ['setInterval', 'eval'],
  ]) {
    const source = interval.replace(from, to);
    assert.notEqual(source, interval);
    assert.throws(() => compile(source, undefined, 'interval.jsx'), /interval.jsx:/);
  }
});

test('JSX conditional branches and logical AND toggle without rebuilding widgets', () => {
  const src = fs.readFileSync(
    require('node:path').join(__dirname, '../examples/conditional.jsx'),
    'utf8',
  );
  const r = compile(src, undefined, 'conditional.jsx');
  assert.match(preview(r.root), /id="forge-1" hidden/);
  assert.match(preview(r.root), /id="forge-2" style/);
  assert.match(r.code, /lv_obj_remove_flag\(state->branch1, LV_OBJ_FLAG_HIDDEN\)/);
  const el = simulate(r);
  for (const active of [true, false, true, false]) {
    el['forge-4'].click();
    assert.equal(el['forge-1'].hidden, !active);
    assert.equal(el['forge-2'].hidden, active);
    assert.equal(el['forge-3'].hidden, !active);
  }
});

test('variant props switch all case children and preserve local slots across instances', () => {
  const modules = {
    'Panel.tsx': `import Mark from './Mark.tsx';
      export default function Panel() {
        const [on,setOn]=useState(false);
        return <div><Mark variant={on ? 'a' : 'b'}/><button onClick={()=>setOn(!on)}>Go</button></div>
      }`,
    'Mark.tsx': `export default function Mark({variant}){
      return <switch value={variant}><case value="a"><label>A</label><label>B</label></case>
      <case value="b"><label>C</label></case></switch>
    }`,
  };
  const entry = 'import Panel from "./Panel.tsx"; export default <screen><Panel/><Panel/></screen>';
  const build = () => compile(entry, (path) => modules[path], 'index.tsx');
  const r = build();
  const el = simulate(r);
  el['forge-5'].click();
  assert.deepEqual(
    [2, 3, 4].map((i) => el['forge-' + i].hidden),
    [false, false, true],
  );
  el['forge-10'].click();
  el['forge-5'].click();
  assert.deepEqual(
    [2, 3, 4, 7, 8, 9].map((i) => el['forge-' + i].hidden),
    [true, true, false, false, false, true],
  );
  modules['Panel.tsx'] = modules['Panel.tsx'].replace("'a'", "'invalid'");
  assert.throws(build, /Expected one of/);
});

test('conditional prop forwarding, negation, null and unsupported tests', () => {
  const module =
    'export default function Notice({open}) {return <div>{!open ? <label>Ready</label> : null}</div>}';
  const src = `import Notice from "./Notice.tsx"; export default function App(){
    const [on,setOn]=useState(true);
    return <screen><Notice open={on}/><button onClick={()=>setOn(!on)}>Go</button></screen>
  }`;
  const build = (s) => compile(s, () => module, 'index.tsx');
  const r = build(src);
  assert.match(preview(r.root), /id="forge-2" hidden/);
  const el = simulate(r);
  el['forge-3'].click();
  assert.equal(el['forge-2'].hidden, false);
  assert.throws(() => build(src.replace('true', '1').replace('!on', '2')), /boolean state/);
  assert.throws(
    () => compile('export default <screen>{run() && <label/>}</screen>', undefined, 'a.jsx'),
    /boolean state/,
  );
});

test('integer channel drives independent widgets, resets idle timeout and simulates wheel input', () => {
  const source = fs.readFileSync(
    require('node:path').join(__dirname, '../examples/channel.jsx'),
    'utf8',
  );
  const r = compile(source, undefined, 'channel.jsx');
  assert.match(r.header, /bool forge_publish_int/);
  assert.match(preview(r.root), /id="forge-1" hidden/);
  const timers = new Set(),
    events = {};
  const window = {
    addEventListener(name, fn) {
      events[name] = fn;
    },
  };
  const el = simulate(r, {
    window,
    setTimeout(fn, ms) {
      assert.equal(ms, 2000);
      timers.add(fn);
      return fn;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
  });
  assert.equal(window.forgePublishInt('wrong', 10), false);
  assert.equal(window.forgePublishInt('sensor.level', 1.1), false);
  assert.equal(timers.size, 0);
  assert.equal(window.forgePublishInt('sensor.level', 92), true);
  assert.equal(el['forge-1'].hidden, false);
  const first = [...timers][0];
  events.wheel({ deltaY: -5, preventDefault() {} });
  assert.equal(timers.has(first), false);
  assert.equal(el['forge-2'].textContent, '97');
  events.keydown({ key: 'ArrowUp', preventDefault() {} });
  assert.equal(el['forge-1']['aria-valuenow'], 100);
  assert.equal(timers.size, 1);
  [...timers][0]();
  assert.equal(el['forge-1'].hidden, true);
  events.wheel({ deltaY: 5, preventDefault() {} });
  assert.equal(el['forge-1']['aria-valuenow'], 95);
  assert.equal(el['forge-1'].hidden, false);
  events.pagehide();
  assert.equal(timers.size, 0);
});

test('rejects invalid channel names and configuration', () => {
  for (const args of [
    '"a/b",{}',
    '"ok",{timeout:0}',
    '"ok",{initial:read()}',
    '"ok",{previewStep:0}',
    '"ok",{pin:6}',
  ])
    assert.throws(
      () =>
        compile(
          'export default function App(){const [a,b]=useChannel(' + args + ');return <screen/>}',
          undefined,
          'channel.jsx',
        ),
      /channel.jsx:/,
    );
});

test('radial transition preserves center, handles repeated updates and reverses during exit', () => {
  const src = `export default function App(){
    const [level,show] = useChannel('level', {timeout:2000});
    return <screen shape="round">{show && <div size={480} radialInset={14} transitionMs={260}>
      <arc size={480} thickness={6} value={level}/>
    </div>}</screen>
  }`;
  const r = compile(src, undefined, 'ring.jsx');
  const html = preview(r.root);
  assert.match(html, /cx="226" cy="226" r="223" fill="none" stroke-width="6"/);
  assert.match(html, /id="forge-1" hidden/);
  assert.match(r.code, /lv_obj_center\(obj_2\)/);
  assert.match(r.code, /forge_radial\(state->branch1, state->s1, 226, 248, 260\)/);
  let frame,
    idle,
    now = 0;
  const window = { addEventListener() {} };
  const elements = simulate(r, {
    window,
    performance: { now: () => now },
    setTimeout(fn) {
      idle = fn;
      return fn;
    },
    clearTimeout() {},
    requestAnimationFrame(fn) {
      frame = fn;
      return fn;
    },
    cancelAnimationFrame(fn) {
      assert.equal(frame, fn);
      frame = null;
    },
  });
  const circles = [{}, {}].map(() => ({
    setAttribute(key, v) {
      this[key] = v;
    },
  }));
  const box = (elements['forge-1'] = {
    hidden: true,
    firstElementChild: { querySelectorAll: () => circles },
  });
  function advance(ms) {
    now += ms;
    const fn = frame;
    frame = null;
    fn(now);
    assert.equal(circles[0].r, circles[1].r);
  }
  window.forgePublishInt('level', 50);
  assert.equal(circles[0].r, 245);
  advance(90);
  assert.ok(circles[0].r < 245 && circles[0].r > 223);
  window.forgePublishInt('level', 55);
  advance(170);
  assert.equal(circles[0].r, 223);
  assert.equal(frame, null);
  idle();
  advance(160);
  const mid = circles[0].r;
  assert.ok(mid > 223 && mid < 245);
  window.forgePublishInt('level', 75);
  assert.equal(circles[0].r, mid);
  advance(260);
  assert.equal(box.hidden, false);
  assert.equal(elements['forge-2']['aria-valuenow'], 75);
  idle();
  advance(260);
  assert.equal(box.hidden, true);
  for (const bad of [
    src.replace('260', '0'),
    src.replace('14', '240'),
    src.replace('arc size={480}', 'arc size={476}'),
  ])
    assert.throws(() => compile(bad, undefined, 'ring.jsx'), /transitionMs|Radial/);
});

test('animated progress retargets from the displayed value without queuing or restarting', () => {
  const src = `export default function App() {
    const [value,recent] = useChannel('level', {initial:80});
    return <screen><arc value={value} progressMs={160}/></screen>
  }`;
  const r = compile(src, undefined, 'progress.jsx');
  assert.match(r.code, /forge_progress\(state->target1, .*160\)/);
  assert.match(r.code, /lv_arc_get_angle_end/);
  const window = { addEventListener() {} };
  let now = 0;
  const frames = new Set();
  const elements = simulate(r, {
    window,
    performance: { now: () => now },
    setTimeout() {},
    clearTimeout() {},
    requestAnimationFrame(fn) {
      frames.add(fn);
      return fn;
    },
    cancelAnimationFrame(fn) {
      assert.ok(frames.delete(fn));
    },
  });
  const svg = {
    'aria-valuenow': 80,
    'stroke-dasharray': '80 100',
    getAttribute(k) {
      return this[k];
    },
    setAttribute(k, v) {
      this[k] = v;
    },
  };
  elements['forge-1'] = {
    querySelector() {
      return svg;
    },
  };
  const turn = (n) => window.forgePublishInt('level', n);
  const displayed = () => parseFloat(svg['stroke-dasharray']);
  function advance(ms) {
    now += ms;
    assert.equal(frames.size, 1);
    const [fn] = frames;
    frames.clear();
    fn(now);
  }
  turn(85);
  assert.equal(svg['aria-valuenow'], 85);
  assert.equal(displayed(), 80);
  advance(40);
  const pending = [...frames][0];
  const first = displayed();
  assert.ok(first > 80 && first < 85);
  turn(88);
  turn(89);
  turn(90);
  assert.equal([...frames][0], pending, 'retarget in place without cancelling the frame');
  assert.equal(displayed(), first);
  advance(40);
  const second = displayed();
  assert.ok(second > first && second < 90);
  turn(75);
  assert.equal(displayed(), second);
  advance(80);
  assert.ok(displayed() < second && displayed() > 75);
  turn(75);
  advance(80);
  assert.equal(displayed(), 75);
  assert.equal(frames.size, 0);
  for (const [value, expected] of [
    [120, 100],
    [-10, 0],
  ]) {
    turn(value);
    advance(160);
    assert.equal(displayed(), expected);
  }
  const compileMs = (ms) => compile(src.replace('160', String(ms)), undefined, 'progress.jsx');
  assert.doesNotMatch(compileMs(0).code, /forge_progress/);
  for (const ms of [1, 5001]) assert.throws(() => compileMs(ms), /progressMs/);
});
test('scene previews use inert local data and expose named C mounts', () => {
  const view = (name) => '<screen><div size="128" id="sample" scene="' + name + '" /></screen>';
  const model = {
    size: 16,
    themes: [{ name: '</script>', colors: Array(6).fill('#123456') }],
    maps: [{ name: 'Matte', data: Buffer.alloc(256).toString('base64') }],
    frames: [
      { id: 'one', layers: [{ type: 'oval', motion: '', paint: 2, v: [8, 8, 5, 6, 0, 0, 100] }] },
    ],
  };
  const loader = (name) => {
    assert.equal(name, 'assets/model.json');
    return JSON.stringify(model);
  };
  const result = compile(view('assets/model.json'), loader);
  const variants = (fills) =>
    compile(
      `export default function App(){
    const key = useChannel('item', {type:'string'});
    const go = useChannel('go', {type:'boolean'});
    return <screen><div size={128} id="host" scene="theme.json" />
    <div size={48} id="tile" visible={go}><label>{key}</label></div></screen>}`,
      () =>
        JSON.stringify({
          ...model,
          previewVariants: [
            {
              key: 'item',
              running: 'go',
              period: 8000,
              targets: [{ id: 'tile', fills, rotate: true }],
            },
          ],
        }),
      'app.tsx',
    );
  const animated = variants([0, 2]);
  assert.match(preview(animated.root), /previewVariants/);
  const target = animated.root.scene.model.previewVariants[0].targets[0];
  assert.ok(preview(animated.root).includes('id="forge-' + target.index + '"'));
  assert.match(animated.code, /"tile"/);
  assert.throws(() => variants([0, 6]), /Invalid scene preview variant/);
  const overlaySource = `export default function App(){
 const [a,first]=useChannel('a',{initial:0});
 const [b,second]=useChannel('b',{initial:50});
 return <screen><div size={128} id="host" scene="theme.json" />
 {first && <div id="one" size={128} radialInset={10} transitionMs={200}><arc size={128} value={a}/></div>}
 {second && <div id="two" size={128} radialInset={10} transitionMs={200}><arc size={128} value={b}/><div size={40}><rect box="0 0 8 8" fill="#222222"/></div></div>}
 </screen>}`;
  const buildOverlay = (band) =>
    compile(
      overlaySource,
      () =>
        JSON.stringify({ ...model, overlay: 'one', extraOverlays: [{ id: 'two', bands: [band] }] }),
      'overlays.tsx',
    );
  const grouped = buildOverlay([1, 0, 34, 100]);
  assert.match(grouped.code, /forge_radial_clear\(state->branch/);
  assert.match(preview(grouped.root), /extraOverlays/);
  assert.throws(() => buildOverlay([1, 0, 70, 20]), /Invalid scene/);
  assert.throws(() => buildOverlay([1, 1, 1, 100]), /band target/);
  const themed = (paint) =>
    compile(view('theme.json').replace('</screen>', '<button id="disc">OK</button></screen>'), () =>
      JSON.stringify({ ...model, paints: [paint] }),
    );
  const card = themed({ target: 'disc', fill: 0, gradient: 1, border: 2 });
  assert.match(card.code, /lv_obj_set_style_bg_grad_dir/);
  assert.match(card.code, /state->paint\[0\] = obj_2/);
  assert.match(card.header, /forge_set_theme/);
  assert.match(preview(card.root), /id="forge-2"/);
  assert.throws(() => themed({ target: 'disc', fill: 7 }), /Invalid scene paint/);
  assert.throws(() => themed({ target: 'missing', fill: 1 }), /Invalid scene paint/);
  assert.match(result.header, /forge_mount_screen/);
  assert.match(result.code, /mount\(obj_1, "sample", context\)/);
  assert.equal(preview(result.root).match(/<\/script>/g).length, 1);
  assert.match(preview(result.root), /createElement\('canvas'\)/);
  for (const name of ['../model.json', '/model.json', 'test.js', 'a//file.json'])
    assert.throws(() => compile(view(name), loader), /Invalid scene path/);
  model.frames[0].layers[0].type = 'script';
  assert.throws(() => compile(view('assets/model.json'), loader), /Invalid scene data/);
  model.frames[0].layers[0].type = 'oval';
  model.maps[0].data = 'AAAA';
  assert.throws(() => compile(view('assets/model.json'), loader), /Invalid scene data/);
});

test('arc caps are opt-in and match between LVGL and SVG', () => {
  const arc = (attr) => compile('<screen><arc value="65" ' + attr + ' /></screen>');
  const rounded = arc('cap="round"');
  assert.match(rounded.code, /arc_rounded\(obj_1, true, LV_PART_INDICATOR\)/);
  assert.match(preview(rounded.root), /stroke-linecap="round"/);
  assert.doesNotMatch(preview(arc('').root), /stroke-linecap="round"/);
  assert.throws(() => arc('cap="square"'), /Expected one of/);
});

test('compact scene maps validate lookup ranges, seams and color stops', () => {
  const { makeSampler } = require('../src/material.cjs');
  const bytes = (n, v) => Buffer.alloc(n, v).toString('base64');
  const m = {
    name: 'Cloth',
    kind: 'wang',
    light: bytes(81, 128),
    seed: 1,
    gain: 256,
    illumination: 256,
    tiles: bytes(65536, 109),
    cells: bytes(4, 0),
  };
  const t = {
    name: 'A',
    colors: Array(6).fill('#123456'),
    filter: ['#010101', '#456789', '#ffffff'],
  };
  const model = {
    size: 128,
    themes: [t],
    maps: [m],
    frames: [
      { id: 'one', layers: [{ type: 'oval', motion: '', paint: 2, v: [8, 8, 5, 6, 0, 0, 100] }] },
    ],
  };
  const run = () =>
    compile('<screen><div size="128" id="sample" scene="tile.json" /></screen>', () =>
      JSON.stringify(model),
    );
  assert.match(preview(run().root), /function makeSampler/);
  assert.equal(makeSampler(m, 128)(70, 70), 109);
  for (const cells of [[16, 0, 0, 0], [2, 0, 0, 0], [4, 0, 0, 0], [0]]) {
    m.cells = Buffer.from(cells).toString('base64');
    assert.throws(run, /Invalid scene data/);
  }
  m.kind = 'solid';
  assert.equal(makeSampler(m, 128)(1, 2), 128);
  m.kind = 'procedural';
  m.gain = 0;
  assert.equal(makeSampler(m, 128)(11, 35), 128);
  t.filter[0] = 'invalid';
  assert.throws(run, /Invalid scene data/);
});

test('procedural fiber maps are deterministic and bounded', () => {
  const { validateMap, makeSampler } = require('../src/material.cjs');
  const fiber = {
    frequency: 39,
    density: 156,
    slope: 74,
    bend: 3,
    contrast: 114,
    fuzz: 39,
    grain: 8,
  };
  const m = {
    kind: 'procedural',
    seed: 1234,
    illumination: 256,
    gain: 256,
    light: Buffer.alloc(9, 128).toString('base64'),
    fiber,
  };
  validateMap(m, 32, assert.ok);
  for (const change of [
    { frequency: 0 },
    { density: 257 },
    { grain: '4' },
    { slope: -500 },
    { bend: 10 },
    { contrast: null },
  ])
    assert.throws(() => validateMap({ ...m, fiber: { ...fiber, ...change } }, 32, assert.ok));
  const values = (map) => Array.from({ length: 32 }, (_, i) => makeSampler(map, 32)(i, 18));
  assert.deepEqual(values(m), values(m));
  assert.notDeepEqual(values(m), values({ ...m, seed: 1235 }));
  assert.notDeepEqual(values(m), values({ ...m, fiber: { ...fiber, slope: -160 } }));
  assert.ok(values({ ...m, gain: 0 }).every((v) => v === 128));
});

test('numeric label suffix follows channel updates as literal text', () => {
  const src = `export default function App(){
    const [n, active] = useChannel('level', {initial:80});
    return <screen><label suffix="%">{n}</label><label>{n}</label></screen>
  }`;
  const r = compile(src, undefined, 'units.tsx');
  assert.match(r.code, /lv_label_set_text\(obj_1, "80%"\)/);
  assert.match(r.code, /"%d%s", \(int\)state->s0, "%"/);
  assert.match(preview(r.root), />80%<\/div>/);
  const window = { addEventListener() {} };
  const el = simulate(r, { window, setTimeout() {}, clearTimeout() {} });
  for (const n of [5, 85, 100]) {
    window.forgePublishInt('level', n);
    assert.equal(el['forge-1'].textContent, n + '%');
    assert.equal(el['forge-2'].textContent, String(n));
  }
  assert.throws(
    () => compile(src.replace('{n}', '{active}'), undefined, 'units.tsx'),
    /numeric state/,
  );
});

test('swipes use logical pixels, edge bounds, direction, cancellation and one setter per drag', () => {
  const src = `export default function App() {
    const [n,setN]=useState(0);
    return <screen><div size={480} onSwipeDown={()=>setN(n+1)} swipeEdge={72} swipeDistance={64}/>
      <label>{n}</label></screen>;
  }`;
  const r = compile(src, undefined, 'swipe.tsx');
  assert.match(r.code, /lv_indev_wait_release/);
  assert.match(r.code, /point.y - area.y1 <= 72/);
  const el = simulate(r);
  const host = el['forge-1'];
  host.offsetHeight = 480;
  host.getBoundingClientRect = () => ({ top: 10, height: 240 });
  const point = (x, y) => ({
    pointerId: 1,
    button: 0,
    stopPropagation() {},
    clientX: x,
    clientY: y,
    target: {
      closest() {
        return null;
      },
      setPointerCapture() {},
    },
  });
  function drag(y, x2, y2, cancel = false) {
    host.pointerdown(point(100, y));
    if (cancel) host.pointercancel(point(100, y));
    host.pointermove(point(x2, y2));
    host.pointermove(point(x2, y2));
    host.pointerup(point(x2, y2));
  }
  drag(60, 100, 150);
  drag(30, 100, 60);
  drag(30, 200, 75);
  drag(30, 100, 120, true);
  drag(30, 100, 0);
  drag(30, 100, 62);
  assert.equal(el['forge-2'].textContent, '1');
  drag(20, 120, 100);
  assert.equal(el['forge-2'].textContent, '2');
  for (const dir of ['Up', 'Left', 'Right']) {
    assert.match(
      compile(src.replace('Down', dir), undefined, 'test.tsx').code,
      /forge_swipe_action/,
    );
  }
  for (const bad of [
    src.replace('{64}', '{1}'),
    src.replace('{72}', '{-1}'),
    src.replace('()=>setN(n+1)', 'n'),
    src.replace('size={480}', 'onSwipeUp={()=>setN(0)}'),
  ])
    assert.throws(() => compile(bad, undefined, 'bad.tsx'));
});

test('swipe opens a conditional top sheet in C and preview', () => {
  const r = compile(
    `export default function App(){
    const [open,setOpen]=useState(false);
    return <screen><div size={480} onSwipeDown={()=>setOpen(true)}/>
      {open && <div size={480} slideFrom="top" onSwipeUp={()=>setOpen(false)}/>}</screen>
  }`,
    undefined,
    'drawer.tsx',
  );
  assert.match(r.code, /forge_slide\(state->branch2, state->s0, 480\)/);
  assert.match(preview(r.root), /id="forge-2" hidden/);
  assert.match(preview(r.root), /translateY\(-100%\)/);
});

test('slide hints restart on reveal and require a trailing label', () => {
  const page = (ms, child) =>
    compile(
      `export default function App() {
    const [open,setOpen]=useState(false);
    return <screen><div size={480} onSwipeDown={()=>setOpen(true)} />
      {open && <div size={480} slideFrom="top" hintMs={${ms}}>${child}</div>}
    </screen>}`,
      undefined,
      'hint.tsx',
    );
  const r = page(3000, '<label>Close</label>');
  assert.match(r.code, /forge_hint\(state->branch2, 3000\)/);
  assert.match(preview(r.root), /label.hidden = true/);
  assert.throws(() => page(0, '<label>Close</label>'), /hintMs/);
  assert.throws(() => page(3000, '<div/>'), /hintMs/);
});
test('32px icons share alpha and tint between LVGL and preview', () => {
  const icon = (bitmap, w = 32) =>
    compile(
      `<screen><lv-icon style="width:${w}px;height:32px" bitmap="${bitmap}" tint="#123456"/></screen>`,
    );
  const data = '80' + '00'.repeat(1023);
  const r = icon(data);
  assert.match(r.code, /lv_image_create/);
  assert.match(r.code, /LV_COLOR_FORMAT_A8/);
  assert.match(preview(r.root), /fill="#123456" opacity="0.50196/);
  assert.throws(() => icon('zz'.repeat(1024)), /A8/);
  assert.throws(() => icon(data, 31), /square/);
});
test('a shared swipe surface gates only downward travel and supports bottom sheets', () => {
  const src = `export default function App(){
    const [open,setOpen]=useState(false);
    return <screen><div size={480} onSwipeUp={()=>setOpen(true)} onSwipeDown={()=>setOpen(false)} swipeDownEdge={40}/>
    {open && <div size={480} slideFrom="bottom"/>}</screen>}`;
  const r = compile(src, undefined, 'pair.tsx');
  assert.match(r.code, /point.y - bounds.y1 <= 40/);
  assert.match(r.code, /forge_slide\(state->branch2, state->s0, -480\)/);
  assert.match(preview(r.root), /translateY\(100%\)/);
  assert.throws(
    () => compile(src.replace('swipeDownEdge', 'swipeEdge'), undefined, 'pair.tsx'),
    /swipeDownEdge/,
  );
  assert.throws(() => compile(src.replace('bottom', 'side'), undefined, 'pair.tsx'));
});
test('horizontal pairs handle encoder keys, draggable buttons and down dismissal', () => {
  const src = `export default function App(){
 const [active,setActive]=useState(false);
 return <screen><div size={480} onSwipeLeft={()=>setActive(true)} onSwipeRight={()=>setActive(false)} onSwipeDown={()=>setActive(false)}>
 <button onClick={()=>setActive(true)}>Open</button></div></screen>}`;
  const r = compile(src, undefined, 'pair.tsx');
  assert.match(r.code, /LV_KEY_RIGHT/);
  assert.match(r.code, /LV_OBJ_FLAG_EVENT_BUBBLE/);
  assert.match(preview(r.root), /ArrowLeft/);
  const up = compile(src.replace('onSwipeDown', 'onSwipeUp'), undefined, 'pair.tsx');
  assert.match(up.code, /-cross >= 56/);
  assert.match(preview(up.root), /verticalSign.*-1/);
  assert.throws(() =>
    compile(
      src.replace('onSwipeDown', 'onSwipeUp={()=>setActive(false)} onSwipeDown'),
      undefined,
      'pair.tsx',
    ),
  );
});
test('large icons retain matching row stride', () => {
  const src = `<screen><lv-icon tint="#123456" style="width:112px;height:112px" bitmap="${'00'.repeat(112 * 112 - 1)}ff"/></screen>`;
  const r = compile(src);
  assert.match(r.code, /\.stride=112/);
  assert.match(preview(r.root), /x="111" y="111"/);
  assert.throws(() => compile(src.replace('height:112', 'height:32')), /square/);
});

test('nested JSX imports resolve sibling folders inside the entry directory', () => {
  const entry =
    'import Panel from "./ui/panels/Panel.tsx"; export default function App(){return <screen><Panel/></screen>}';
  const panel =
    'import Mark from "../icons/Mark.tsx"; export default function Panel({}){return <Mark/>}';
  const files = {
    'ui/panels/Panel.tsx': panel,
    'ui/icons/Mark.tsx': 'export default function Mark({}){return <label>Ready</label>}',
  };
  const result = compile(entry, (name) => files[name], 'index.tsx');
  assert.match(result.code, /lv_label_set_text\(obj_1, "Ready"\)/);
  assert.match(preview(result.root), />Ready</);
  const loaded = [];
  assert.throws(
    () =>
      compile(
        entry,
        (name) => {
          loaded.push(name);
          return panel.replace('../icons/', '../../../icons/');
        },
        'index.tsx',
      ),
    /leaves the project/,
  );
  assert.deepEqual(loaded, ['ui/panels/Panel.tsx']);
});

test('carousel interpolates matching icon pairs from both input paths', () => {
  const icon = (size, x) =>
    `<lv-icon style="left:${x}px;top:${40 - size / 2}px;width:${size}px;height:${size}px" tint="#112233" bitmap="${'ff'.repeat(size * size)}"/>`;
  const card = (x) => `<div size={200}>
    <rect box="68 8 64 64" radius="pill" fill="#334455"/>${icon(32, 84)}
    <rect box="${x} 24 32 32" radius="pill" fill="#225566"/>${icon(16, x + 8)}
  </div>`;
  const src = `export default function App(){
    const [page,setPage]=useState(false);
    return <screen><div size={200} carouselMs={240} onSwipeLeft={()=>setPage(true)} onSwipeRight={()=>setPage(false)}>
      {page ? ${card(8)} : ${card(160)}}
    </div></screen>
  }`;
  const build = (s) => compile(s, undefined, 'motion.tsx');
  const r = build(src);
  assert.match(r.code, /forge_carousel_move\(&state->carousel1, state->s0, 240\)/);
  assert.match(r.code, /lv_image_set_scale/);
  assert.match(r.code, /lv_anim_delete\(&state->carousel1/);
  assert.match(preview(r.root), /installCarousel/);
  assert.throws(() => build(src.replace('{240}', '{0}')), /carouselMs/);
  assert.throws(() => build(src.replace('68 8', '69 8')), /centered/);
  assert.throws(() => build(src.replace('setPage\(false\)', 'setPage(true)')), /carouselMs/);
});

test('CSS variables, percentages and nested arithmetic resolve at compile time', () => {
  const ui = compile(`<style>:root{--accent:#12abcd;--pad:8px;--alias:var(--pad)}
 .card{width:calc(100% - var(--pad) * 2);height:50%;padding:var(--pad)}
 button:active{background-color:var(--accent)}
 </style><screen width="320" height="240"><div class="card" style="--pad:10px">
 <button style="border-radius:50%;width:calc((100% - 20px) / 2);height:40%;left:var(--alias);top:calc(50% - var(--missing, 20px))">OK</button></div></screen>`);
  const child = ui.root.children[0].children[0];
  assert.equal(child.style.width, 130);
  assert.equal(child.style.height, 40);
  assert.equal(child.style['border-radius'], 20);
  assert.equal(child.style.top, 30);
  assert.equal(child.style.left, 8);
  assert.match(ui.code, /lv_obj_set_width\(obj_2, 130\)/);
  assert.match(ui.code, /0x12ABCD\), LV_STATE_PRESSED/);
  assert.match(preview(ui.root), /width:130px/);
  assert.match(preview(ui.root), /left:18px;top:40px/);
  assert.doesNotMatch(preview(ui.root), /var\(|calc\(/);
});
test('CSS errors reject missing axes, recursion and unsafe arithmetic', () => {
  for (const bad of [
    '--a:var(--a);width:var(--a)',
    'width:var(--missing)',
    'height:calc(3px / 0)',
    'width:calc(2px * 3px)',
    'left:calc(2px + alert(1))',
    'width:calc(100% - 100%)',
    'color:var(--n, url(x))',
  ])
    assert.throws(() => compile('<screen><div style="' + bad + '"/></screen>'), Error, bad);
  assert.throws(
    () => compile('<screen><div><div style="width:100%"/></div></screen>'),
    /known parent width/,
  );
});
test('decorations preserve button child order, bindings and hit target', () => {
  const icon =
    '<lv-icon style="width:16px;height:16px" tint="#112233" bitmap="' + 'ff'.repeat(256) + '"/>';
  const r = compile(
    'export default function App(){ const [n,setN]=useState(0);return <screen><button onClick={()=>setN(n+1)}>' +
      icon +
      '{n}<div><label>End</label></div></button></screen>}',
    undefined,
    'index.tsx',
  );
  const button = r.root.children[0];
  assert.deepEqual(
    button.children.map((c) => c.tag),
    ['lv-icon', 'label', 'div'],
  );
  assert.match(
    r.code,
    /lv_image_create\(obj_1\)[\s\S]*lv_label_create\(obj_1\)[\s\S]*lv_obj_create\(obj_1\)/,
  );
  assert.match(r.code, /state->target3 = obj_3/);
  assert.match(r.code, /lv_obj_remove_flag\(obj_5, LV_OBJ_FLAG_CLICKABLE\)/);
  assert.match(preview(r.root), /<button[^>]*>.*pointer-events:none.*id="forge-3".*End/s);
  assert.equal(
    compile('<screen><button>Start' + icon + '</button></screen>').root.children[0].children[0]
      .text,
    'Start',
  );
  for (const bad of [
    '<div><button/></div>',
    '<lv-switch checked="false" style="width:30px;height:16px"/>',
  ])
    assert.throws(() => compile('<screen><button>' + bad + '</button></screen>'), /decorative/);
});
test('only declared physical inputs appear in the editor', () => {
  const root = compile('<screen><button id="test">Tap</button></screen>').root;
  assert.doesNotMatch(preview(root, { controls: true, peripherals: [] }), /forge-controls|<script/);
  const board = compile(
    fs.readFileSync('examples/inputs/index.tsx', 'utf8'),
    undefined,
    'index.tsx',
  );
  const { peripherals } = require('../src/board.cjs').readProject('examples/inputs/index.tsx');
  const html = preview(board.root, { peripherals, controls: true });
  assert.match(html, /forge-controls/);
  assert.match(html, /script-src 'sha256-/);
  assert.match(html, /Side key/);
  assert.doesNotMatch(html, /Press target|Encoder target|Button 1/);
  assert.doesNotMatch(preview(board.root, { peripherals }), /Side key|<details|function controls/);
  assert.match(board.code, /input.key/);
  const invalid = [
    null,
    {},
    [...peripherals, peripherals[0]],
    [{ type: 'button', id: 'key', channel: 'missing' }],
    ...[
      { step: 0 },
      { min: 100 },
      { shortcuts: 'yes' },
      { target: 'test' },
      { type: 'relay' },
      { pin: 3 },
    ].map((o) => [{ ...peripherals[0], ...o }]),
  ];
  for (const inputs of invalid)
    assert.throws(
      () => preview(board.root, { peripherals: inputs }),
      /device-forge.json peripherals/,
    );
});
test('hardware button publishes configured levels on hold, cancellation and focus loss', () => {
  const { controls } = require('../src/peripherals.cjs');
  const events = {},
    published = [];
  const el = () => ({
    append() {},
    setPointerCapture() {},
    setAttribute() {},
    addEventListener(k, f) {
      events[k] = f;
    },
  });
  const vm = require('node:vm');
  const make = vm.runInNewContext('(' + controls.toString() + ')', {
    document: { body: el(), createElement: el },
    window: { ...el(), forgePublishInt: (k, v) => published.push([k, v]) },
  });
  make(
    [{ type: 'button', label: 'Key', channel: 'input.key', pressed: 0, released: 1 }],
    [],
    () => {},
  );
  events.pointerdown({ button: 0 });
  events.pointercancel();
  events.pointerup();
  events.keydown({ key: ' ', preventDefault() {} });
  events.blur();
  assert.deepEqual(
    published,
    [0, 1, 0, 1].map((v) => ['input.key', v]),
  );
});
test('icon paint follows the alpha mask and rejects inconsistent attributes', () => {
  const draw = (options) =>
    compile(
      `<screen><lv-icon style="width:16px;height:16px" bitmap="${'00'.repeat(136) + 'ff' + '00'.repeat(119)}" tint="#123456" ${options}/></screen>`,
    );
  const gradient = 'gradient="vertical" gradient-end="#ffeedd"';
  const outline = 'stroke="#334455" stroke-width="3"';
  const art = draw(gradient + ' ' + outline + ' shading="cel"');
  assert.match(
    art.code,
    /forge_icon_init\(obj_1, data_obj_1_mask, 16, 1, 1, 1, 0x123456, 0xffeedd, 0x334455\)/,
  );
  assert.match(art.code, /LV_EVENT_DELETE/);
  assert.match(preview(art.root), /--forge-icon-1-stroke,#334455/);
  assert.match(preview(art.root), /--forge-icon-1-end,#ffeedd/);
  assert.match(preview(draw(outline).root), /M5 8h3/);
  assert.match(draw(gradient).code, /LV_COLOR_FORMAT_ARGB8888/);
  assert.doesNotMatch(draw('').code, /forge_icon_init/);
  for (const bad of [
    'gradient="horizontal"',
    'gradient-end="#123456"',
    'stroke-width="1"',
    'stroke="#000000"',
    outline.replace('"3"', '"9"'),
    outline.replace('#334455', 'red'),
    'shading="cel"',
  ])
    assert.throws(() => draw(bad));
});
test('nested route links use local state in preview and C and reject unknown paths', () => {
  const source = `import Router from "./Router.tsx";
 export default function App(){
 const [open,setOpen]=useState(false);
 const [second,setSecond]=useState(false);
 return <screen>{open && <Router second={second}/>}</screen>}`;
  const component = `export default function Router({second}){return second?<div route="/pages/second"/>:<div route="/pages/first"/>;}`;
  const build = (body) => compile(source, () => body, 'index.tsx');
  const r = build(component);
  assert.match(r.header, /bool forge_navigate/);
  assert.match(r.code, /strcmp\(path, paths\[i\]\)/);
  const window = {
    location: { hash: '#/pages/second' },
    addEventListener(k, f) {
      this[k] = f;
    },
  };
  const el = simulate(r, { window });
  assert.equal(el['forge-1'].hidden, false);
  assert.equal(el['forge-2'].hidden, true);
  assert.equal(window.forgeNavigate('/missing'), false);
  assert.equal(el['forge-1'].hidden, false);
  window.location.hash = '#/pages/first';
  window.hashchange();
  assert.equal(el['forge-1'].hidden, true);
  assert.equal(el['forge-2'].hidden, false);
  assert.equal(window.forgeNavigate('/'), true);
  assert.equal(el['forge-2'].hidden, true);
  for (const bad of ['/pages/first', '/', '/../home', 'http://example.org', '/a?x=3'])
    assert.throws(() => build(component.replace('/pages/second', bad)), /route/);
  assert.throws(() => compile('<screen><div route="/unreachable"/></screen>'), /conditional/);
});
test('nav groups resolve scoped paths without extra widgets and share gesture targets', () => {
  const source = `export default function App(){
 const [selected,setSelected]=useState(false);
 return <screen>
 <button onClick={()=>navigate('/settings/second')}>Open</button>
 <nav><route path="/notifications"><label>News</label></route>
 <route path="/settings"><div>
 <nav rootPath="/settings">
 <route path="/"><label>{selected?'Second':'First'}</label></route>
 <route path="/second" onEnter={()=>setSelected(true)}><button onClick={()=>navigate('/settings')}>Back</button></route>
 </nav>
 </div></route></nav>
 </screen>}`;
  const build = (s) => compile(s, undefined, 'index.tsx');
  const r = build(source);
  assert.deepEqual(
    r.root.children.map((n) => n.tag),
    ['button', 'label', 'div'],
  );
  assert.deepEqual(
    r.root.routes.entries.map((e) => e.path),
    ['/', '/notifications', '/settings', '/settings/second'],
  );
  assert.match(r.code, /forge_navigate\(lv_obj_get_screen/);
  const window = { location: { hash: '' }, addEventListener() {} };
  const el = simulate(r, { window });
  el['forge-1'].click();
  assert.equal(el['forge-3'].hidden, false);
  assert.equal(el['forge-5'].hidden, false);
  el['forge-5'].click();
  assert.equal(el['forge-5'].hidden, true);
  assert.equal(el['forge-4'].hidden, false);
  assert.equal(el['forge-4'].textContent, 'Second');
  assert.equal(window.forgeNavigate('/notifications'), true);
  assert.equal(el['forge-2'].hidden, false);
  assert.equal(el['forge-3'].hidden, true);
  assert.equal(window.forgeNavigate('/'), true);
  assert.equal(el['forge-2'].hidden, true);
  for (const bad of [
    source.replace('path="/second"', 'path="/../bad"'),
    source.replace('path="/second"', 'path="/"'),
    source.replace('/settings/second', '/missing'),
    source.replace('rootPath="/settings"', 'rootPath="relative"'),
    source.replace('<label>News</label>', '<label/><label/>'),
    source.replace('setSelected(true)', 'setSelected(!selected)'),
  ])
    assert.throws(() => build(bad), /route|nav/i);
});
test('independent nav groups support scoped links and an optional home screen', () => {
  const r = compile(
    '<screen><nav><route path="/"><label>Home</label></route></nav><nav root-path="/settings"><route path="/wifi"><label>Network</label></route></nav></screen>',
  );
  const window = { location: { hash: '#/settings/wifi' }, addEventListener() {} };
  const el = simulate(r, { window });
  assert.equal(el['forge-1'].hidden, true);
  assert.equal(el['forge-2'].hidden, false);
  window.forgeNavigate('/');
  assert.equal(el['forge-1'].hidden, false);
  assert.equal(el['forge-2'].hidden, true);
});

test('typed channels, bounded rows and masked forms share the same command model', () => {
  const source = `export default function App(){
 const status=useChannel('status',{type:'string',initial:'Ready'});
 const busy=useChannel('busy',{type:'boolean'});
 const items=useChannel('entries',{type:'list',capacity:8});
 const form=useForm(items,{pageSize:2,minLength:4,maxLength:12});
 return <screen>
 <label>{form.editing?form.mask:status}</label>
 <list form={form} left={10} top={100} width={200} rowHeight={42} visible={!busy}/>
 <keyboard form={form} visible={form.editing}/>
 <button disabled={busy} onClick={()=>form.submit('send')}>OK</button>
 <button onClick={()=>dispatch('load')}>Reload</button>
 </screen>}`;
  const build = (s) => compile(s, undefined, 'index.tsx');
  const r = build(source);
  assert.deepEqual(r.actions, ['send', 'load']);
  assert.equal(r.root.data.nodes.filter((n) => n.row !== undefined).length, 2);
  assert.match(r.code, /lv_buttonmatrix_create/);
  assert.doesNotMatch(r.code, /CTRL_POPOVER|char last=/);
  const enhanced = build(
    source.replace('pageSize:2', 'pageSize:2,revealLast:true,keyPopovers:true'),
  );
  assert.match(enhanced.code, /LV_BUTTONMATRIX_CTRL_POPOVER/);
  assert.match(enhanced.code, /char last=/);
  assert.match(preview(enhanced.root), /content:attr\(data-key\)/);
  for (const key of ['revealLast', 'keyPopovers'])
    assert.throws(
      () => build(source.replace('pageSize:2', 'pageSize:2,' + key + ':1')),
      /Expected boolean/,
    );
  assert.match(r.code, /forge_wipe\(input/);
  assert.match(r.code, /forge_bind_dispatch/);
  const mock = (publish) =>
    preview(r.root, { simulation: { load: [{ ms: 30, when: { busy: false }, publish }] } });
  assert.match(mock({ entries: [{ label: 'Example', flag: true, level: 4 }] }), /Example/);
  assert.throws(
    () => mock({ entries: [{ label: 'Example', flag: false, level: 256 }] }),
    /simulation/,
  );
  assert.throws(() => mock({ entries: [{ label: 'Example', flag: 1 }] }), /simulation/);
  assert.match(mock({ entries: { selected: 'prepend' } }), /items.unshift/);
  assert.throws(() => mock({ entries: { selected: 'drop' } }), /simulation/);
  assert.throws(() => mock({ status: { selected: 'remove' } }), /simulation/);
  assert.doesNotThrow(() =>
    preview(r.root, {
      simulation: {
        send: [
          {
            ms: 0,
            when: { status: { selected: true } },
            publish: { entries: { selected: 'remove' } },
          },
        ],
      },
    }),
  );
  assert.throws(() => mock({ busy: 'true' }), /simulation/);
  assert.throws(() => mock({ other: true }), /simulation/);
  for (const [a, b] of [
    ['capacity:8', 'capacity:200'],
    ['minLength:4', 'minLength:14'],
    ['form.mask', 'form.password'],
    ['!busy', 'status'],
    ["dispatch('load')", 'dispatch(status)'],
    ["'busy'", "'status'"],
  ]) {
    assert.throws(() => build(source.replace(a, b)), Error, a);
  }
});

test('raw encoder events dispatch signed deltas independently of output channels', () => {
  const source = `export default function App(){
 const mode=useChannel('mode',{type:'string',initial:'first'});
 useEncoder('wheel',{onRotate:steps=>dispatch(mode==='first'?'one.move':'two.move',steps)});
 return <screen><label>{mode}</label></screen>}`;
  const build = (s) => compile(s, undefined, 'index.tsx');
  const r = build(source);
  assert.deepEqual(r.actions, ['one.move', 'two.move']);
  assert.match(r.code, /s->delta\(s->delta_context,.*one.move.*two.move.*delta\)/);
  const device = { type: 'encoder', id: 'wheel', shortcuts: true };
  const html = preview(r.root, { peripherals: [device] });
  assert.match(html, /forgeRotate/);
  assert.throws(() => preview(r.root, { peripherals: [{ ...device, step: 5 }] }), /raw encoder/);
  assert.throws(() => build(source.replace(',steps)', ',1)')), /delta/);
  assert.throws(
    () => build(source.replace('onRotate:', "route:'/missing',onRotate:")),
    /Unknown encoder route/,
  );
  assert.throws(
    () => build(source.replace("mode==='first'?'one.move':'two.move'", 'mode')),
    /literal encoder command/,
  );
  assert.throws(
    () =>
      build(
        source.replace('return <screen>', "useEncoder('wheel',{target:'bad'});return <screen>"),
      ),
    /Duplicate encoder/,
  );
  assert.throws(
    () => build(source.replace('onRotate:', "blockedBy:'missing',onRotate:")),
    /blocker/,
  );
});

test('optional inputs gate controls, navigation, and raw turns', () => {
  const source = `export default function App(){
const present=usePeripheral('wheel');
useEncoder('wheel',{onRotate:d=>dispatch('adjust',d)});
return <screen><button visible={present} onClick={()=>navigate('/options')}>Options</button>
<nav><route path="/options" requires="wheel"><label>Mode</label></route></nav></screen>}`;
  const build = (s) => compile(s, undefined, 'index.tsx');
  const r = build(source);
  assert.deepEqual(r.root.routes.entries[1].checks, [0]);
  assert.match(r.code, /if\(page==1 && !\(state->d0\)\)return false/);
  assert.match(r.code, /s->d0 && s->route_index==0/);
  assert.match(r.code, /"peripheral.wheel"/);
  const render = (peripherals) => preview(r.root, { peripherals });
  assert.match(render([{ id: 'wheel', type: 'encoder' }]), /available&quot;:\[&quot;wheel&quot;\]/);
  assert.match(render([]), /available&quot;:\[\]/);
  assert.throws(
    () => build(source.replace("usePeripheral('wheel')", "usePeripheral('')")),
    /peripheral/i,
  );
  assert.throws(() => build(source.replace('requires="wheel"', 'requires="?"')), /peripheral/i);
});

test('indexed carousel supports adjacent pairs and an optional final card', () => {
  const pair = (x, r) =>
    `<rect box="${x - r} ${40 - r} ${2 * r} ${2 * r}" radius="pill" fill="#334455"/><lv-icon style="left:${x - r / 2}px;top:${40 - r / 2}px;width:${r}px;height:${r}px" tint="#112233" bitmap="${'ff'.repeat(r * r)}"/>`;
  const src = `export default function App(){
 const [page,setPage]=useState(0);
 return <screen><div size={200} carouselMs={240} carouselItems="a b c" carouselLastRequires="knob" onSwipeLeft={()=>setPage(page+1)} onSwipeRight={()=>setPage(page-1)}>
 <div id="a" size={200}>${pair(100, 32)}${pair(176, 16)}</div>
 <div id="b" size={200}>${pair(100, 32)}${pair(24, 16)}${pair(176, 16)}</div>
 <div id="c" size={200}>${pair(100, 32)}${pair(24, 16)}</div>
 </div></screen>}`;
  const build = (s) => compile(s, undefined, 'motion.tsx');
  const r = build(src);
  assert.equal(r.root.children[0].carousel.cards.length, 3);
  assert.match(r.code, /carousel1.count=3/);
  assert.match(r.code, /2 - !state->d0/);
  assert.match(preview(r.root), /id="forge-2"/);
  assert.throws(() => build(src.replace('a b c', 'a b b')), /unique carouselItems/);
  assert.throws(() => build(src.replace('a b c', 'a b x')), /unconditional carousel/);
  assert.throws(() => build(src.replace('page+1', 'page+2')), /carouselMs/);
});

test('useButton binds raw inputs and validates route-scoped actions', () => {
  const src = `export default function App() {
    useButton('key',{onClick:()=>dispatch('ok'),onDoubleClick:()=>dispatch('back'),
      onPress:()=>dispatch('down'),onRelease:()=>dispatch('up'),
      onLongPress:()=>dispatch('hold'),longPressMs:600});
    return <screen/>
  }`;
  const build = (s) => compile(s, undefined, 'index.tsx');
  const r = build(src);
  assert.match(r.code, /bool forge_button\(/);
  assert.match(r.code, /elapsed>=600/);
  assert.deepEqual(new Set(r.actions), new Set(['ok', 'back', 'down', 'up', 'hold']));
  const key = { type: 'button', id: 'key' };
  const html = preview(r.root, { peripherals: [key], controls: true });
  assert.match(html, /window.forgeButton/);
  assert.throws(
    () => preview(r.root, { peripherals: [{ ...key, channel: 'input' }] }),
    /raw button/,
  );
  assert.throws(() => build(src.replace('600', '-1')), /duration/);
  assert.throws(() => build(src.replace("dispatch('ok')", "navigate('/bad')")), /destination/);
  assert.throws(() => build(src.replace("dispatch('ok')", "activate('bad')")), /indexed carousel/);
  assert.throws(() => build(src.replace("dispatch('ok')", "eval('bad')")), /Expected/);
  assert.throws(
    () =>
      build(
        src.replace(
          'return <screen',
          "useButton('key',{onClick:()=>dispatch('dup')});return <screen",
        ),
      ),
    /Duplicate button/,
  );
});

test('guarded forms reuse the submit button from physical inputs', () => {
  const src = `export default function App(){
    const items=useChannel('items',{type:'list'});
    const form=useForm(items,{minLength:8,confirmDiscard:true,pillKeys:true});
    useButton('key',{onClick:()=>activate('submit')});
    return <screen>
      <keyboard form={form} visible={form.editing}/>
      <button id="submit" disabled={!form.canSubmit} onClick={()=>form.submit('send')}>Send</button>
      <button onClick={()=>form.cancel()}>Cancel</button>
      <button visible={form.discarding} onClick={()=>form.resume()}>Resume</button>
      <button visible={form.discarding} onClick={()=>form.discard()}>Discard</button>
    </screen>}`;
  const build = (s) => compile(s, undefined, 'index.tsx');
  const r = build(src);
  assert.match(r.code, /LV_RADIUS_CIRCLE,LV_PART_ITEMS/);
  assert.match(r.code, /length>=8/);
  assert.match(r.code, /lv_obj_send_event\(target,LV_EVENT_CLICKED/);
  assert.match(preview(r.root), /target.click\(\)/);
  assert.throws(() => build(src.replace('form.resume()', 'form.cancel()')), /requires resume/);
  assert.throws(() => build(src.replace('pillKeys:true', 'pillKeys:1')), /boolean/);
  assert.throws(() => build(src.replace('confirmDiscard:true', 'confirmDiscard:1')), /boolean/);
});

test('list forms open a matching destination item by label', () => {
  const src = `export default function App(){
    const items=useChannel('items',{type:'list'});
    const favorites=useChannel('favorites',{type:'list'});
    const first=useForm(items,{matchChannel:'favorites',matchRoute:'/saved'});
    const saved=useForm(favorites,{pageSize:2});
    return <screen><nav>
      <route path="/"><div><list form={first} left={10} top={100} width={200} rowHeight={42}/></div></route>
      <route path="/saved"><div><label>{saved.label}</label></div></route>
    </nav></screen>}`;
  const build = (s) => compile(s, undefined, 'index.tsx');
  const template = src.replace(
    'rowHeight={42}/>',
    'rowHeight={42}><label>{first.rowLabel}</label><div visible={first.rowFlag}/><div visible={first.rowMatched}/><div visible={first.rowLevel >= 3}/></list>',
  );
  const rows = build(template);
  assert.match(rows.code, /forge_list_contains/);
  assert.match(rows.code, /offset\+2\].level/);
  assert.match(preview(rows.root), /rowMatched/);
  assert.throws(
    () => build(template.replace('first.rowLabel', 'saved.rowLabel')),
    /own list template/,
  );
  assert.throws(() => build(template.replace('>= 3', '>= 300')), /Unsupported data expression/);
  assert.throws(() => build(src.replace('saved.label', 'saved.rowLabel')), /own list template/);
  const r = build(src);
  assert.match(r.code, /strcmp\(s->d1.items\[match\].label,s->d0.items\[row\].label\)/);
  assert.match(r.code, /s->d1.selected=match/);
  assert.match(preview(r.root), /window.forgeNavigate\(a.form.matchRoute\)/);
  assert.throws(
    () => build(src.replace("matchChannel:'favorites'", "matchChannel:'items'")),
    /another list form/,
  );
  assert.throws(
    () => build(src.replace("matchRoute:'/saved'", "matchRoute:'/missing'")),
    /Unknown matchRoute/,
  );
  assert.throws(() => build(src.replace(",matchRoute:'/saved'", '')), /Expected matchChannel/);
});

test('lv-bar binds numeric channels to the indicator in both renderers', () => {
  const src = `export default function App(){
    const [progress, active] = useChannel('task.progress', { initial: 7 });
    return <screen><lv-bar style="width:160px;height:8px" value={progress}/></screen>
  }`;
  const r = compile(src, undefined, 'meter.tsx');
  assert.match(r.code, /lv_bar_set_value\(state->target.*100.*LV_ANIM_OFF/);
  assert.match(preview(r.root), /data-meter-fill/);
  assert.throws(() =>
    compile(src.replace('value={progress}', 'value={active}'), undefined, 'bad.tsx'),
  );
});

test('vertical scroll hosts non-interactive two-line list rows', () => {
  const src = `export default function App() {
    const data=useChannel('entries',{type:'list',capacity:32});
    const rows=useForm(data,{readOnly:true,pageSize:32});
    return <screen><div scroll="vertical" style="width:300px;height:180px">
      <list form={rows} left={0} top={0} width={300} rowHeight={80} gap={4}>
        <label>{rows.rowLabel}</label><label>{rows.rowDetail}</label>
      </list>
    </div></screen>}`;
  const build = (s) => compile(s, undefined, 'app.tsx');
  const result = build(src);
  assert.match(result.code, /lv_obj_set_scroll_dir\(obj_1, LV_DIR_VER/);
  assert.match(result.code, /forge_row_t items\[32\]/);
  assert.match(result.code, /lv_obj_readjust_scroll/);
  assert.match(preview(result.root), /overflow-y:auto/);
  assert.throws(() => build(src.replace('vertical', 'both')), /vertical/);
  assert.throws(() => build(src.replace('pageSize:32', 'pageSize:33')), /pageSize/);
  assert.throws(() => build(src.replace('readOnly:true,pageSize:32', 'pageSize:2')), /rowDetail/);
});

test('application IR runs the encoder, timer, service and storage example in preview', () => {
  const dir = require('node:path').join(__dirname, '../examples/application');
  const read = (f) => fs.readFileSync(dir + '/' + f, 'utf8');
  const result = compile(read('index.tsx'), read, 'index.tsx');
  assert.match(result.code, /forge_bound/);
  // Keep the encoder guard unambiguous under GCC -Werror=misleading-indentation.
  assert.match(result.code, /if\(!s->delta\)\{return false;\}\s*forge_app\(/);
  assert.match(result.header, /forge_resolve/);
  let timer;
  const events = [],
    window = {
      addEventListener() {},
      dispatchEvent(e) {
        events.push(e);
      },
    };
  const storage = new Map();
  const els = simulate(result, {
    window,
    CustomEvent: class {
      constructor(type, { detail }) {
        Object.assign(this, { type, detail });
      }
    },
    setTimeout(fn) {
      timer = fn;
      return 1;
    },
    clearTimeout() {},
    location: { pathname: 'app' },
    localStorage: {
      getItem() {
        return '60';
      },
      setItem(k, v) {
        storage.set(k, v);
      },
    },
  });
  assert.equal(window.forgeRotate('dial', 2), true);
  assert.equal(els['forge-2'].textContent, '140');
  assert.equal(storage.get('forge:app:level'), '70');
  assert.equal(events.at(-1).detail.delta, 70);
  assert.equal(els['forge-7'].hidden, false);
  timer();
  assert.equal(els['forge-7'].hidden, true);
  els['forge-4'].click();
  assert.equal(els['forge-6'].textContent, 'Pending');
  const first = events.at(-1).detail.token;
  els['forge-4'].click();
  assert.equal(events.at(-2).type, 'forge-cancel');
  assert.equal(window.forgeResolve(first, true, 20), false);
  assert.equal(window.forgeResolve(events.at(-1).detail.token, true, 70), true);
  assert.equal(els['forge-3'].textContent, '70');
  assert.equal(els['forge-6'].textContent, 'Applied');
  els['forge-4'].click();
  window.forgeResolve(events.at(-1).detail.token, false);
  assert.equal(els['forge-6'].textContent, 'Failed');
});
test('application rejects type errors, recursion, arbitrary code and escaping modules', () => {
  for (const snippet of ['setN(true)', 'setN(fetch("url"))', 'go()', 'while(true){}']) {
    assert.throws(
      () =>
        compile(
          'export default function App(){const [n,setN]=useState(1); function go(){' +
            snippet +
            '} return <screen><button onClick={go}>{n}</button></screen>}',
          null,
          'index.tsx',
        ),
      /Expected|Unknown|Unsupported/,
    );
  }
  assert.throws(
    () => compile("import {x} from '../outside.ts'; export default <screen/>", null, 'index.tsx'),
    /leaves/,
  );
});

test('store updates reach both components and each instance retains its own counter', () => {
  const modules = {
    'state.ts': 'export const store=createStore({ shared:0 });',
    'Tile.tsx': `import {store} from './state.ts';
 export default function Tile(){
 const s=useStore(store);
 const [n,setN]=useState(0);
 function bump(){setN(n+1);s.set({shared:s.shared+1});}
 return <div><button onClick={bump}>{n}</button><label>{s.shared}</label></div>}`,
  };
  const result = compile(
    "import Tile from './Tile.tsx';export default <screen><Tile/><Tile/></screen>",
    (n) => modules[n],
    'index.tsx',
  );
  const elements = simulate(result, { window: { addEventListener() {} } });
  elements['forge-2'].click();
  elements['forge-5'].click();
  assert.equal(elements['forge-2'].textContent, '1');
  assert.equal(elements['forge-5'].textContent, '1');
  assert.equal(elements['forge-3'].textContent, '2');
  assert.equal(elements['forge-6'].textContent, '2');
});
test('mapped read-only list uses a bounded row pool and rejects undersized pools', () => {
  const source = `export default function App(){
 const rows=useChannel('rows',{type:'list',capacity:32});
 const form=useForm(rows,{readOnly:true,pageSize:4});
 return <screen><div scroll="vertical" style="width:160px;height:120px">
 <list form={form} left={0} top={0} width={160} rowHeight={40}>
 {rows.map(item=><div><label>{item.label}</label></div>)}
 </list></div></screen>}`;
  const result = compile(source, null, 'index.tsx');
  assert.equal(result.root.children[0].children.length, 4);
  assert.match(result.code, /LV_EVENT_SCROLL/);
  assert.match(preview(result.root), /scrollTop/);
  assert.throws(
    () => compile(source.replace('pageSize:4', 'pageSize:2'), null, 'index.tsx'),
    /viewport/,
  );
});
test('focus, physical button, memo, ref, debounce and animation emit native cleanup', () => {
  const result = compile(
    fs.readFileSync(require('node:path').join(__dirname, 'application-hooks.tsx'), 'utf8'),
    null,
    'index.tsx',
  );
  assert.match(result.code, /lv_anim_delete\(state,forge_animate_/);
  assert.match(result.code, /forge_bind_text_storage/);
  assert.match(preview(result.root), /cancelAnimationFrame/);
});

test('application changes update disabled bindings and restart string effects', () => {
  const result = compile(
    `export default function App(){
 const [choice, setChoice]=useStorage('choice','first');
 const locked=choice==='second';
 useEffect(()=>dispatch('choice.changed'),[choice]);
 return <screen><button disabled={locked} onClick={()=>setChoice('second')}>{choice}</button></screen>}`,
    null,
    'index.tsx',
  );
  const events = [],
    timers = new Map();
  let seq = 0;
  const els = simulate(result, {
    window: {
      addEventListener() {},
      dispatchEvent(e) {
        events.push(e);
      },
    },
    CustomEvent: class {
      constructor(type, { detail }) {
        this.detail = detail;
      }
    },
    setTimeout(fn) {
      timers.set(++seq, fn);
      return seq;
    },
    clearTimeout(i) {
      timers.delete(i);
    },
  });
  assert.equal(els['forge-1'].disabled, false);
  els['forge-1'].click();
  assert.equal(els['forge-1'].disabled, true);
  assert.equal(timers.size, 1);
  timers.get(seq)();
  assert.equal(events.at(-1).detail.name, 'choice.changed');
  assert.match(result.code, /strcmp\(state->watch/);
});

test('typed services isolate in-flight operations and validate results before consuming tokens', () => {
  const moduleSource = `export const api = defineService('devices', {
    scan: command<void, number>(), load: command<number, boolean>()
  });`;
  const source = `import { api } from './device.ts';
    export default function App() {
      const [n,setN]=useState(0);
      const [ready,setReady]=useState(false);
      async function scan() {
        try { const count=await api.scan(); setN(count); }
        catch { setN(-1); }
      }
      async function load() {
        try { const ok=await api.load(n); setReady(ok); }
        catch { setReady(false); }
      }
      function cancel() { cancelRequest(api.scan); }
      return <screen>
        <button onClick={scan}>Start</button>
        <button onClick={load}>Load</button>
        <button onClick={cancel}>Cancel</button>
        <label>{n}</label>
        <label>{ready?'Yes':'No'}</label>
      </screen>;
    }`;
  const build = (text) => compile(text, () => moduleSource, 'index.tsx');
  assert.throws(() => build(source.replace('api.scan()', 'api.scan(1)')), /contract/);
  assert.throws(() => build(source.replace('api.load(n)', 'api.load(true)')), /Expected/);
  const events = [];
  const window = {
    addEventListener() {},
    dispatchEvent(e) {
      events.push(e);
    },
  };
  const els = simulate(build(source), {
    window,
    clearTimeout() {},
    CustomEvent: class {
      constructor(type, { detail }) {
        Object.assign(this, { type, detail });
      }
    },
  });
  const click = (i) => {
    els['forge-' + i].click();
    return events.at(-1).detail.token;
  };
  const scan = click(1),
    old = click(2);
  assert.equal(events.length, 2);
  const current = click(2);
  assert.equal(events.at(-2).detail.token, old);
  assert.equal(window.forgeResolve(old, true, 1), false);
  assert.equal(window.forgeResolve(current, true, 2), false);
  assert.equal(window.forgeResolve(scan, true, 7), true);
  assert.equal(els['forge-4'].textContent, '7');
  const second = click(1);
  click(3);
  assert.equal(events.at(-1).type, 'forge-cancel');
  assert.equal(window.forgeResolve(second, true, 1), false);
  assert.equal(window.forgeResolve(current, true, true), true);
  assert.equal(els['forge-5'].textContent, 'Yes');
});
test('list length is a reactive integer independent of the visible row pool', () => {
  const result = compile(
    `export default function App(){
    const items = useChannel('items',{type:'list',capacity:8});
    const total = items.length;
    return <screen><label>{total}</label></screen>;
  }`,
    null,
    'index.tsx',
  );
  const window = { addEventListener() {} };
  const els = simulate(result, { window, TextEncoder });
  assert(
    window.forgePublish('items', [
      { label: 'A', flag: false },
      { label: 'B', flag: false },
    ]),
  );
  assert.equal(els['forge-1'].textContent, '2');
  assert(window.forgePublish('items', []));
  assert.equal(els['forge-1'].textContent, '0');
});

test('multi-module source allowance remains bounded per file and across imports', () => {
  const entry = `import First from './First.tsx';
    import Second from './Second.tsx';
    export default function App(){return <screen><First/><Second/></screen>}`;
  function build(a, b) {
    return compile(
      entry,
      (path) => {
        const id = path.split('.')[0];
        return (
          ' '.repeat(id === 'First' ? a : b) +
          'export default function ' +
          id +
          '(){return <label>X</label>}'
        );
      },
      'index.tsx',
    );
  }
  assert.ok(build(110000, 110000).code);
  assert.throws(() => build(200001, 1), /too large/);
  assert.throws(() => build(199940, 199940), /too large/);
});

test('div and label click targets work in C and preview without nested actions', () => {
  const build = (inner) =>
    compile(
      'export default function App(){const [count,setCount]=useState(1);return <screen>' +
        inner +
        '</screen>}',
      undefined,
      'index.tsx',
    );
  const handler = 'onClick={()=>setCount(count+1)}';
  const result = build(
    '<div ' + handler + '><label>Tap</label></div><label ' + handler + '>{count}</label>',
  );
  const el = simulate(result);
  el['forge-1'].click();
  assert.equal(el['forge-3'].textContent, '2');
  el['forge-3'].click();
  assert.equal(el['forge-3'].textContent, '3');
  assert.match(result.code, /lv_obj_add_flag\(obj_3, LV_OBJ_FLAG_CLICKABLE/);
  assert.match(result.code, /lv_obj_remove_flag\(obj_2, LV_OBJ_FLAG_CLICKABLE/);
  assert.match(result.code, /forge_click_1, LV_EVENT_CLICKED/);
  assert.throws(
    () => build('<div ' + handler + '><label ' + handler + '>Nested</label></div>'),
    /decorative/,
  );
});
test('grid and flex lower nested layouts to identical pixel positions', () => {
  const html =
    '<screen width="200" height="100" style="display:grid;grid-template-columns:40px 1fr;gap:10px"><div/><div style="display:flex;justify-content:space-between;align-items:center"><div style="width:20px;height:20px"/><div style="width:40px;height:30px"/></div></screen>';
  const result = compile(html);
  assert.match(result.code, /lv_obj_set_pos\(obj_2, 50, 0\)/);
  assert.match(result.code, /lv_obj_set_pos\(obj_4, 110, 35\)/);
  assert.match(preview(result.root), /left:110px;top:35px/);
  assert.throws(() => compile(html.replace('1fr', 'auto')), /grid tracks/);
  assert.throws(() => compile(html.replace('width:20px', 'width:220px')), /exceed/);
  assert.throws(() => compile(html.replace('space-between', 'invalid')), /alignment/);
});
test('owner policies split typed state without rewriting user literals', () => {
  const source = `export default function App(){
 const [n,setN]=useState(3,{memory:'internal'});
 return <screen><button onClick={()=>setN(4)}>{n}</button><label>{'state->s0'}</label></screen>}`;
  const r = compile(source, null, 'index.tsx');
  assert.match(r.code, /forge_alloc\("component.App"/);
  assert.match(r.code, /state->mem\d+->s0 = 3/);
  assert.match(r.code, /forge_free\(state->mem/);
  assert.match(r.code, /state->s0"/);
  assert.throws(() => compile(source.replace('internal', 'custom'), null, 'index.tsx'), /memory/);
  assert.throws(
    () => compile(source, null, 'index.tsx', { memory: { owners: { 'component.App': 'auto' } } }),
    /Conflicting/,
  );
  assert.throws(
    () => compile(sample, null, 'index.html', { memory: { owners: { '../oops': 'internal' } } }),
    /owner/,
  );
  assert.doesNotMatch(compile(sample).code, /forge_alloc/);
});
test('screen buffers are lazy, size checked and released on screen deletion', () => {
  const spec = "useBuffer('art',{width:220,height:220,format:'RGB565',memory:'psram'});";
  const build = (s) =>
    compile('export default function App(){' + s + 'return <screen/>}', undefined, 'index.tsx');
  const r = build(spec);
  assert.match(r.code, /expected_bytes==96800/);
  assert.match(r.code, /if\(!s->buffer0\)/);
  assert.match(r.code, /forge_free\(state->buffer0\)/);
  assert.match(r.header, /forge_buffer\(/);
  assert.throws(() => build(spec + spec), /unique buffer/);
  assert.throws(() => build(spec.replace('220', '0')), /dimensions/);
  assert.throws(() => build(spec.replace('RGB565', 'bad')), /format/);
});

function compileLibrary(code) {
  const src =
    "import {useLevel} from './service.ts'; export default function App(){const {level,setLevel}=useLevel(); return <screen><button onClick={()=>setLevel(4)}>Set</button></screen>}";
  return compile(
    src,
    () =>
      code +
      "\nexport function useLevel(){const [level,setLevel]=useStorage('level',0);return {level,setLevel};}",
    require('node:path').resolve('index.tsx'),
    { modular: true },
  );
}
test('Forge libraries emit only requested headers and do not perform I/O in preview', () => {
  const r = compileLibrary(
    "import {defineHttp} from 'forge:http'; defineHttp('lookup',{url:'https://example.test/items/{id}?q={q}'});",
  );
  assert.match(r.modules['forge_http.h'], /forge_get_lookup/);
  assert.equal(r.modules['forge_io.h'], undefined);
  assert.doesNotMatch(preview(r.root), /example\.test/);
  const p = compileLibrary(
    "import {join} from 'forge:path'; export function filename(root:string){return join(root,'data');}",
  );
  assert.equal(p.modules['forge_http.h'], undefined);
  assert.doesNotMatch(p.modules['forge_io.h'], /forge_fs_t/);
  assert.equal(JSON.parse(p.modules['native.json']).workers[0].file, 'service.ts');
});
test('Forge imports reject unbounded or unsupported operations', () => {
  for (const bad of [
    "import {exec} from 'forge:fs';",
    "import {join} from 'forge:path'; export function path(root:string){return join(root,'..');}",
    "import {readFile} from 'forge:fs'; export function read(p:string,d:Uint8Array){return readFile('../bad',d);}",
    "defineHttp('bad',{url:'http://example.test/a'});",
    "defineHttp('bad',{url:'https://{host}/a'});",
    "defineHttp('bad',{url:'https://example.test/a',timeoutMs:0});",
    "defineHttp('bad',{url:'https://example.test/a',userAgent:'test\\nheader'});",
    "defineHttp('bad',{url:'https://example.test/',dependsOn:'missing'});",
    "defineHttp('bad',{origins:['https://example.test@evil.test']});",
  ])
    assert.throws(() => compileLibrary(bad), /Forge|HTTP|HTTPS|join|imported|string/);
});
test('generated worker libraries run with C99 callbacks and bounded storage', (t) => {
  const { execFileSync } = require('node:child_process'),
    path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'forge-lib-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const result = compileLibrary(`
 import {defineHttp} from 'forge:http';
 import {readFile,writeFile,rename,unlink} from 'forge:fs';
 import {join} from 'forge:path';
 defineHttp('lookup',{url:'https://example.test/{id}?q={q}&id={id}',timeoutMs:2100,dependsOn:'asset'});
 defineHttp('asset',{origins:['https://img.test'],suffix:'/small'});
 defineHttp('byId',{url:'https://img.test/{id}',uuidParams:['id']});
 defineHttp('picture',{origins:['https://img.test'],pathPrefix:'/photo/',pathExtensions:['.jpeg','.jpg']});
 export function save(root:string, leaf:string, data:Uint8Array):boolean {
   return writeFile(join(root,'temp'),data) && rename(join(root,'temp'),join(root,leaf));
 }
 export function read(root:string, leaf:string, data:Uint8Array){return readFile(join(root,leaf),data);}
 export function remove(root:string, leaf:string){return unlink(join(root,leaf));}
 `);
  for (const name of ['forge_http.h', 'forge_io.h'])
    fs.writeFileSync(path.join(dir, name), result.modules[name]);
  fs.writeFileSync(
    path.join(dir, 'check.c'),
    `#include "forge_http.h"
#include "forge_io.h"
#include <assert.h>
static int calls;
static bool get(void *ctx,const forge_http_request_t *r,char *url){
  ++calls;
  assert(r->timeout_ms==2100 && r->depends_on==1);
  assert(!strcmp(url,"https://example.test/a%2Fb?q=Caf%C3%A9%20%26%2B&id=a%2Fb"));
  return false;
}
static bool write_data(void *ctx,const char *path,const uint8_t *p,size_t n){
  ++calls;
  return !strcmp(path,"/mount/temp") && n==1 && *p==7;
}
static bool move_data(void *ctx,const char *src,const char *dst){
  ++calls;
  return !strcmp(src,"/mount/temp") && !strcmp(dst,"/mount/data");
}
int main(void){
  char buf[128],other[128];
  forge_http_client_t c={NULL,buf,sizeof buf,get};
  assert(!forge_get_lookup(c,"a/b","Café &+") && calls==1);
  c.capacity=7;
  assert(!forge_get_lookup(c,"a","b") && calls==1);
  assert(forge_url_byId(buf,sizeof buf,"48117b90-a16e-34ca-a514-19c702df1158"));
  assert(!forge_url_byId(buf,sizeof buf,"48117b90-a16e-34ca-a514-19c702df115z"));
  assert(forge_origin_picture("https://img.test/photo/test.jpg"));
  assert(!forge_origin_picture("https://img.test/photos/test.jpg"));
  assert(!forge_origin_picture("https://img.test/photo/../test.jpg"));
  assert(!forge_origin_picture("https://img.test/photo/a%2Fb.jpg"));
  assert(!forge_origin_picture("https://img.test/photo/test.png"));
  strcpy(buf,"https://img.test.evil.test/file");
  assert(!forge_url_asset(buf,sizeof buf));
  strcpy(buf,"https://img.test/file");
  assert(forge_url_asset(buf,sizeof buf) && !strcmp(buf,"https://img.test/file/small"));
  forge_fs_t f={NULL,NULL,write_data,move_data,NULL};
  uint8_t data=7;
  assert(forge_io_save(&f,buf,other,sizeof buf,"/mount/","data",&data,1) && calls==3);
  assert(!forge_io_save(&f,buf,other,4,"/mount","data",&data,1) && calls==3);
  data=8;
  assert(!forge_io_save(&f,buf,other,sizeof buf,"/mount","data",&data,1) && calls==4);
  data=7;
  assert(!forge_io_save(&f,buf,other,sizeof buf,"/mount","../escape",&data,1) && calls==5);
  assert(!forge_io_read(&f,buf,sizeof buf,"/mount","data",&data,1));
  assert(!forge_io_remove(&f,buf,sizeof buf,"/mount","data"));
}`,
  );
  execFileSync('cc', ['-std=c99', '-Wall', '-Werror', 'check.c', '-o', 'check'], { cwd: dir });
  execFileSync(path.join(dir, 'check'), [], { cwd: dir });
});

test('sequential awaits forward values, cancel stale continuations and isolate other handlers', () => {
  const mod =
    "export const api=defineService('worker',{lookup:command<void,number>(),read:command<number,boolean>()});";
  const app = `import {api} from './api.ts';
 export default function App(){
 const [n,setN]=useState(0);
 async function load(){
   try { const id=await api.lookup(); const ok=await api.read(id+1); setN(ok?1:2); }
   catch { setN(-1); }
   finally { setN(n+10); }
 }
 function stop(){cancelRequest(api.lookup);}
 async function other(){try{const ok=await api.read(5);setN(ok?7:4);}catch{setN(9);}}
 return <screen><button onClick={load}>Load</button><button onClick={stop}>Stop</button><button onClick={other}>Other</button><label>{n}</label></screen>}`;
  const result = compile(app, () => mod, 'index.tsx');
  assert.match(result.code, /\.success==/);
  const events = [],
    window = {
      addEventListener() {},
      dispatchEvent(e) {
        events.push(e);
      },
    };
  const els = simulate(result, {
    window,
    clearTimeout() {},
    CustomEvent: class {
      constructor(type, { detail }) {
        Object.assign(this, { type, detail });
      }
    },
  });
  const click = (i) => {
    els['forge-' + i].click();
    return events.at(-1).detail.token;
  };
  const start = click(1);
  assert.equal(window.forgeResolve(start, true, 6), true);
  assert.equal(events.at(-1).detail.value, 7);
  const stale = events.at(-1).detail.token;
  const next = click(1);
  assert.equal(window.forgeResolve(stale, true, true), false);
  assert.equal(window.forgeResolve(next, true, 3), true);
  const dropped = events.at(-1).detail.token;
  click(2);
  assert.equal(window.forgeResolve(dropped, true, false), false);
  const other = click(3);
  click(2);
  assert.equal(window.forgeResolve(other, true, 1), true);
  assert.equal(window.forgeResolve(click(1), true, 1), true);
  assert.equal(window.forgeResolve(events.at(-1).detail.token, false, 0), true);
  assert.equal(String(els['forge-4'].textContent), '9');
  assert.equal(window.forgeResolve(click(1), true, 1), true);
  assert.equal(window.forgeResolve(events.at(-1).detail.token, true, 1), true);
  assert.equal(String(els['forge-4'].textContent), '11');
});
test('worker compiler checks JSON selection, awaits and bounded binary operations', () => {
  const code = `
 import {get,defineHttp} from 'forge:http';
 import {selectJson,defineJson,selectedText} from 'forge:json';
 import {hasPrefix,byteLength} from 'forge:buffer';
 import {type ByteStream,appendChunk} from 'forge:stream';
 defineHttp('find',{url:'https://example.test/items'});
 defineHttp('download',{url:'https://example.test/{id}'});
 defineJson('item',{list:'items',fields:['id'],range:['score',1,9]});
 export async function fetchItem():Promise<boolean>{return (await get('find')) && selectJson('item') && (await get('download',selectedText()));}
 export function valid(b:Uint8Array){return byteLength(b,2,10)&&hasPrefix(b,[1,2]);}
 export function chunk(out:ByteStream,b:Uint8Array){return appendChunk(out,b);}
 `;
  const r = compileLibrary(code);
  assert.match(r.modules['forge_workers.h'], /forge_worker_fetchItem/);
  assert.equal(JSON.parse(r.modules['native.json']).flows.length, 3);
  for (const [a, b] of [
    ['1,9', '9,1'],
    ['await get', 'get'],
    ['[1,2]', '[256]'],
    ["'item')", "'missing')"],
    ['2,10', '11,10'],
    ['appendChunk(out,b)', 'appendChunk(b,out)'],
  ])
    assert.throws(() => compileLibrary(code.replace(a, b)), /JSON|worker|await|ByteStream/);
});

test('Request objects and fetch compile named URL parameters, methods, headers and bodies to C', (t) => {
  const { execFileSync } = require('node:child_process'),
    path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'forge-fetch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const result = compileLibrary(`
 import {Request, type RequestInit, fetch, defineHttp, get} from 'forge:http';
 const defaults: RequestInit={timeoutMs:2050,headers:{'Content-Type':'application/json'}};
 const update:Request={...defaults,method:'PATCH',url:'https://example.test/{id}?q={q}'};
 const upload=new Request('https://example.test/media',{method:'PUT'});
 const create=new Request('https://example.test/items',{...defaults,method:'POST',body:'{"msg":"Olá"}'});
 const remove:Request={url:'https://example.test/items',method:'DELETE'};
 const options=new Request('https://example.test/items',{method:'OPTIONS'});
 const head=new Request('https://example.test/items',{method:'HEAD'});
 const read=new Request('https://example.test/items');
 defineHttp('old',{url:'https://example.test/legacy'});
 export async function run(id:string,q:string,body:string,bytes:Uint8Array):Promise<boolean>{
   return (await fetch(update,{params:{q,id},body})) &&
      (await fetch(upload,{body:bytes})) &&
      (await fetch(create)) && (await fetch(remove)) && (await fetch(options)) &&
      (await fetch(head)) && (await fetch(read)) && (await get('old'));
 }
 `);
  assert.doesNotMatch(result.modules['native.json'], /Olá|application\/json/);
  assert.doesNotMatch(preview(result.root), /example\.test|Olá/);
  for (const name of ['forge_http.h', 'forge_workers.h'])
    fs.writeFileSync(path.join(dir, name), result.modules[name]);
  fs.writeFileSync(
    path.join(dir, 'check.c'),
    `#include "forge_workers.h"
#include <assert.h>
static int calls;
static bool send_request(void *ctx,const forge_http_request_t *r,char *url) {
  const forge_http_method_t order[]={FORGE_HTTP_PATCH,FORGE_HTTP_PUT,FORGE_HTTP_POST,FORGE_HTTP_DELETE,FORGE_HTTP_OPTIONS,FORGE_HTTP_HEAD,FORGE_HTTP_GET};
  assert(calls<7 && r->method==order[calls]);
  if(calls==0) {
   assert(!strcmp(url,"https://example.test/45?q=a%20%26%20b"));
   assert(r->timeout_ms==2050 && r->header_count==1);
   assert(!strcmp(r->headers[0].name,"Content-Type") && !strcmp(r->headers[0].value,"application/json"));
   assert(r->body_size==2 && !memcmp(r->body,"{}",2));
  } else if(calls==1)assert(r->body_size==3 && r->body[1]==0 && r->body[2]==255);
  else if(calls==2)assert(r->body_size==14 && !memcmp(r->body,"{\\"msg\\":\\"Olá\\"}",14));
  else assert(!r->body_size);
  ++calls;
  return true;
}
static bool old_get(void *ctx,const forge_http_request_t *r,char *url){
  assert(calls==7 && r->method==FORGE_HTTP_GET && !strcmp(url,"https://example.test/legacy"));
  ++calls;
  return true;
}
int main(void){
  char buf[128]; uint8_t bytes[]={1,0,255};
  forge_flow_t flow={{NULL,buf,sizeof buf,old_get,NULL},NULL};
  assert(!forge_worker_run(&flow,"45","a & b","{}",bytes,3) && calls==0);
  flow.client.fetch=send_request;
  assert(forge_worker_run(&flow,"45","a & b","{}",bytes,3) && calls==8);
}
`,
  );
  for (const [compiler, standard] of [
    ['cc', 'c99'],
    ['c++', 'c++17'],
  ]) {
    execFileSync(
      compiler,
      [
        '-x',
        compiler === 'cc' ? 'c' : 'c++',
        '-std=' + standard,
        '-Wall',
        '-Werror',
        'check.c',
        '-o',
        'check',
      ],
      { cwd: dir },
    );
    execFileSync(path.join(dir, 'check'), [], { cwd: dir });
  }
});
test('fetch rejects invalid targets, unsupported methods and inconsistent options', () => {
  const code = `import {Request,fetch} from 'forge:http';
 const req:Request={url:'https://example.test/{id}',method:'PUT',headers:{Accept:'text/plain'}};
 export async function send(id:string,body:string){return await fetch(req,{params:{id},body});}`;
  for (const [a, b] of [
    ["'PUT'", "'TRACE'"],
    ["'PUT'", "'GET'"],
    ["'PUT'", "'HEAD'"],
    ["'PUT'", "'POST',redirects:1"],
    ['Accept', "'Content-Length'"],
    ['Accept', 'Authorization'],
    ['text/plain', 'bad\\nheader'],
    ['params:{id}', 'params:{other:id}'],
    ['params:{id}', 'params:{}'],
    ['await fetch', 'fetch'],
    ['req,{', 'unknown,{'],
    ['method:', "body:'fixed',method:"],
  ])
    assert.throws(
      () => compileLibrary(code.replace(a, b)),
      /HTTP|fetch|request|Request|target|parameter|await|body|GET|header/i,
    );
});
test('fetch follows explicitly exported Request objects across service files', () => {
  const source =
    "import { useLevel } from './service.ts'; export default function App(){const {level,setLevel}=useLevel(); return <screen><button onClick={()=>setLevel(4)}>Set</button></screen>}";
  const defs =
    "import {type Request} from 'forge:http'; export const shared:Request={url:'https://example.test/{id}'};";
  const file =
    "import {fetch} from 'forge:http'; import {shared as item} from './endpoints.ts'; export async function lookup(id:string){return await fetch(item,{params:{id}});} export function useLevel(){const [level,setLevel]=useStorage('level',0);return {level,setLevel};}";
  const build = (text) =>
    compile(
      source,
      (name) => (name === 'service.ts' ? file : text),
      require('node:path').resolve('index.tsx'),
      { modular: true },
    );
  const result = build(defs);
  assert.match(result.modules['forge_workers.h'], /forge_fetch_shared/);
  assert.equal(JSON.parse(result.modules['native.json']).flows[0].steps[0].source, 'endpoints.ts');
  assert.throws(() => build(defs.replace('export const', 'const')), /Unknown export/);
});
const responseLibrary = `
import { Request, type Response, fetch } from 'forge:http';
const request = new Request('https://example.test/items');
export async function raw():Promise<Response>{return await fetch(request);}
export async function ok(){const r:Response=await fetch(request);return r.ok;}
export async function missing(){const r=await fetch(request);return r.statusCode===404;}
export async function status():Promise<number>{return (await fetch(request)).status;}
export async function bytes():Promise<Uint8Array>{const r=await fetch(request);return await r.body();}
export async function text():Promise<string>{const r=await fetch(request);return await r.text();}
`;
const onlyFile = `import {readFile} from 'forge:fs';
export function read(file:string,data:Uint8Array){return readFile(file,data);}`;

test('Response and file workers only emit required libraries and execute in C and C++', (t) => {
  const { execFileSync } = require('node:child_process'),
    path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'forge-response-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const result = compileLibrary(responseLibrary);
  const file = compileLibrary(onlyFile + "import { fetch } from 'forge:http';");
  assert.deepEqual(
    Object.keys(file.modules).filter((n) => /^(forge_.*|native.*)\.h$/.test(n)),
    ['forge_io.h'],
  );
  assert.doesNotMatch(file.modules['forge_io.h'], /forge_join|http|jsmn/);
  assert.doesNotMatch(result.modules['forge_workers.h'], /jsmn|forge_json|forge_stream/);
  assert.doesNotMatch(preview(result.root), /example\.test/);
  const json = compileLibrary(
    responseLibrary +
      'export async function doc(){const r=await fetch(request);return await r.json();}',
  );
  assert.match(json.modules['forge_workers.h'], /forge_json_parse/);
  const js = process.env.JSMN_INCLUDE;
  for (const [name, text] of Object.entries((js ? json : result).modules))
    if (name.endsWith('.h')) fs.writeFileSync(path.join(dir, name), text);
  fs.writeFileSync(path.join(dir, 'forge_io.h'), file.modules['forge_io.h']);
  fs.writeFileSync(
    path.join(dir, 'probe.c'),
    `#include "forge_workers.h"
#include "forge_io.h"
#include <assert.h>
static int code;
static const uint8_t *payload;
static size_t length;
static bool send_request(void *ctx,const forge_http_request_t *r,char *url) {
 (void)ctx; (void)url;
 assert(r->response);
 if(code==-1)return false;
 r->response->status_code=code; r->response->data=payload; r->response->size=length;
 return true;
}
static bool read_file(void *ctx,const char *name,uint8_t *p,size_t n){
 (void)ctx;(void)p;(void)n;return !strcmp(name,"data");
}
int main(void){
 char url[128],str[8]; uint8_t data[]={1,0,2};
 forge_fs_t io={NULL,read_file,NULL,NULL,NULL};
 assert(forge_io_read(&io,"data",data,3));
 assert(!forge_io_read(&io,"../data",data,3));
 forge_flow_t f={{NULL,url,sizeof url,NULL,send_request},NULL};
 code=404;int status=0;forge_http_response_t raw;
 assert(forge_worker_raw(&f,&raw)&&raw.status_code==404);
 assert(!forge_worker_ok(&f)&&forge_worker_missing(&f));
 assert(forge_worker_status(&f,&status)&&status==404);
 code=-1;assert(!forge_worker_status(&f,&status));
 code=204;assert(forge_worker_ok(&f)&&forge_worker_text(&f,str,1)&&!*str);
 code=200;payload=data;length=3;
 const uint8_t *ptr=NULL;size_t n=0;
 assert(forge_worker_bytes(&f,&ptr,&n)&&ptr==data&&n==3);
 assert(!forge_worker_text(&f,str,sizeof str));
 payload=(const uint8_t *)"olá";length=4;
 assert(!forge_worker_text(&f,str,4));
 assert(forge_worker_text(&f,str,5)&&!strcmp(str,"olá"));
#ifdef TEST_JSON
 forge_json_doc_t doc;jsmntok_t tokens[8];
 assert(!forge_worker_doc(&f,&doc,tokens,8));
 payload=(const uint8_t *)"{\\"x\\":1}";length=7;
 assert(forge_worker_doc(&f,&doc,tokens,8)&&forge_json_field(&doc,0,"x")==2);
 assert(!forge_worker_doc(&f,&doc,tokens,1));
#endif
}`,
  );
  for (const [cc, lang, std] of [
    ['cc', 'c', 'c99'],
    ['c++', 'c++', 'c++17'],
  ]) {
    execFileSync(
      cc,
      [
        '-x',
        lang,
        '-std=' + std,
        '-Wall',
        '-Werror',
        ...(js ? ['-DTEST_JSON', '-I' + js] : []),
        'probe.c',
        '-o',
        'probe',
      ],
      { cwd: dir },
    );
    execFileSync(path.join(dir, 'probe'));
  }
});
test('Response binding rejects stale data and unsupported reads', () => {
  for (const bad of [
    'r.blob()',
    'r.statusCode===800',
    'r.text(4)',
    'r.statusCode=404',
    'r.json("unknown")',
    '(await fetch(request)).ok && r.ok',
  ]) {
    assert.throws(
      () => compileLibrary(responseLibrary.replace('return r.ok;', 'return ' + bad + ';')),
      /Response|worker|status/,
    );
  }
});
test('rebuilding prunes only unchanged optional headers', (t) => {
  const path = require('node:path'),
    dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'forge-prune-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const first = compileLibrary(responseLibrary).modules;
  for (const n of ['forge_http.h', 'forge_workers.h'])
    fs.writeFileSync(path.join(dir, n), first[n]);
  fs.appendFileSync(path.join(dir, 'forge_workers.h'), '// hand edit');
  require('../src/library-output.cjs').prune(dir, compileLibrary(onlyFile).modules);
  assert.deepEqual(fs.readdirSync(dir), ['forge_workers.h']);
});

const typedService = `
import { Request, fetch } from 'forge:http';
const request = new Request('https://example.test/items');
interface Track { title: string; stats: {score:number; active:boolean} }
type Search = { page: { 'top-hits': ReadonlyArray<Track> } };
export async function first() {
 const response = await fetch(request);
 if (!response.ok) return undefined;
 const data = await response.json<Search>();
 const best=data.page['top-hits'][0];
 return best.stats.score >= 95 ? best.title : undefined;
}
export async function find(name:string) {
 const response = await fetch(request);
 const data:Search = await response.json();
 const hit=data.page['top-hits'].find(t=>t.title.toLowerCase()===name.toLowerCase() && t.stats.active===true);
 return {score:hit?.stats.score, active:hit?.stats.active, title:hit?.title};
}
export async function count() {
 const response = await fetch(request);
 const data=await response.json<Search>();
 return data.page['top-hits'].length;
}
export async function root() {
 const response = await fetch(request);
 const data=await response.json<Track[]>();
 return data[0].title;
}`;
test('typed JSON emits nested accessors and rejects invalid types, paths and predicates', () => {
  const r = compileLibrary(typedService);
  assert.match(r.modules['forge_workers.h'], /forge_json_at\(/);
  assert.doesNotMatch(preview(r.root), /example\.test/);
  for (const [a, b] of [
    ['best.title', 'best.typo'],
    ['best.title', 'best.stats'],
    ['stats.score >= 95', "stats.score >= 'high'"],
    ['[0]', '[-1]'],
    ['[0]', '[name]'],
    ['<Search>', '<Missing>'],
    ['active===true', 'active===1'],
    ['t.title.toLowerCase()', 't.unknown.toLowerCase()'],
    ['.find(', '.filter('],
    ['title: string', 'title: Track'],
  ])
    assert.throws(() => compileLibrary(typedService.replace(a, b)), /JSON/);
});
test(
  'typed JSON worker projects borrowed arrays in C99 and C++17',
  { skip: !process.env.JSMN_INCLUDE },
  (t) => {
    const { execFileSync } = require('node:child_process'),
      path = require('node:path');
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'forge-typed-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const result = compileLibrary(typedService);
    for (const name of ['forge_http.h', 'forge_workers.h'])
      fs.writeFileSync(path.join(dir, name), result.modules[name]);
    fs.writeFileSync(
      path.join(dir, 'probe.c'),
      String.raw`#include "forge_workers.h"
#include <assert.h>
static const char *body;
static int code=200;
static bool send_request(void *ctx,const forge_http_request_t *r,char *url){
 (void)ctx; (void)url;
 r->response->status_code=code; r->response->data=(const uint8_t *)body; r->response->size=strlen(body);
 return true;
}
int main(void){
 char url[128],str[32]; jsmntok_t scratch[64]; double n=0; bool active=false;
 forge_flow_t f={{NULL,url,sizeof(url),NULL,send_request},NULL};
 body="{\"page\":{\"top-hits\":[{\"title\":\"other\",\"stats\":{\"active\":false,\"score\":81}},{\"title\":\"Caf\\u00e9\",\"stats\":{\"active\":true,\"score\":98.5}}]}}";
 assert(forge_worker_count(&f,scratch,64,&n)&&n==2);
 assert(!forge_worker_first(&f,scratch,64,str,sizeof(str)));
 assert(forge_worker_find(&f,"café",scratch,64,&n,&active,str,sizeof(str)) && n==98.5&&active&&!strcmp(str,"Café"));
 assert(!forge_worker_find(&f,"other",scratch,64,&n,&active,str,sizeof(str)));
 body="{\"page\":{\"top-hits\":[{\"title\":\"test\",\"stats\":{\"score\":95}}]}}";
 assert(forge_worker_first(&f,scratch,64,str,sizeof(str))&&!strcmp(str,"test"));
 assert(!forge_worker_first(&f,scratch,64,str,4));
 assert(!forge_worker_first(&f,scratch,2,str,sizeof(str)));
 code=404;assert(!forge_worker_first(&f,scratch,64,str,sizeof(str)));code=200;
 body="{\"page\":{\"top-hits\":[{\"title\":\"bad\",\"stats\":{\"score\":\"100\"}}]}}";
 assert(!forge_worker_first(&f,scratch,64,str,sizeof(str)));
 body="{\"page\":{\"top-hits\":[]}}";
 assert(!forge_worker_first(&f,scratch,64,str,sizeof(str)));
 body="{\"page\":{\"top-hits\":null}}";
 assert(!forge_worker_count(&f,scratch,64,&n));
 body="[{\"title\":\"abc\"}]";
 assert(forge_worker_root(&f,scratch,64,str,sizeof(str))&&!strcmp(str,"abc"));
 body="[{}]";assert(!forge_worker_root(&f,scratch,64,str,sizeof(str)));
}
`,
    );
    for (const [cc, lang, std] of [
      ['cc', 'c', 'c99'],
      ['c++', 'c++', 'c++17'],
    ]) {
      execFileSync(
        cc,
        [
          '-x',
          lang,
          '-std=' + std,
          '-Wall',
          '-Werror',
          '-I' + process.env.JSMN_INCLUDE,
          'probe.c',
          '-o',
          'probe',
        ],
        { cwd: dir },
      );
      execFileSync(path.join(dir, 'probe'));
    }
  },
);

const serviceSource = `
import { ForgeService, definePolicies } from 'forge:service';
import { type Task } from 'forge:tasks';
interface Counter { total:number; }
export function twice(n:number):number { return n*2; }
definePolicies({ twice:twice });
export class Meter extends ForgeService {
  static readonly bindings={delta:{'meter.add':'add'}};
  static add(port:Task<Counter>,step:number):void { port.total=port.total+twice(step); }
}
`;
function compileMeter(service) {
  return compile("import {} from './meter.ts';export default function App(){const [count,setCount]=useStorage('count',0);return <screen><button onClick={()=>setCount(4)}>Meter</button></screen>}",
    key=>key==='meter.ts'?service:undefined,require('node:path').resolve('index.tsx'),{modular:true});
}
test('ForgeService links a typed method to a C++ port without an importNative header', t=>{
  const {root,modules}=compileMeter(serviceSource);
  assert.match(preview(root),/Meter/);
  assert.match(modules['native.h'],/forge_service_Meter/);
  assert.doesNotMatch(modules['native.h'],/include.*meter\.ts/);
  assert.equal(JSON.parse(modules['native.json']).bindings[0].service,'Meter');
  const path=require('node:path');
  const cwd=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'forge-meter-'));
  t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
  for(const name of ['native.h','native_policy.h','forge_tasks.h'])fs.writeFileSync(path.join(cwd,name),modules[name]);
  fs.writeFileSync(path.join(cwd,'ui.h'),'#include <stdint.h>\n');
  fs.writeFileSync(path.join(cwd,'meter.cpp'),`#include "forge_tasks.h"
struct MeterPort { int total; };
MeterPort &forge_service_Meter(void *ctx){return *static_cast<MeterPort*>(ctx);}
#include "native.h"
int main(){MeterPort p{5}; forge_native_delta(&p,"meter.add",4);
forge_native_delta(&p,"unknown",7); return p.total!=13;}`);
  const exec=require('node:child_process').execFileSync;
  exec('c++',['-std=c++17','-Wall','-Werror','meter.cpp','-o','meter'],{cwd});
  exec(path.join(cwd,'meter'),[],{cwd});
});
test('ForgeService rejects incorrect handlers and arbitrary class bodies',()=>{
  for(const [a,b,re] of [
    ["'add'","'missing'",/Missing service method/],
    ['step:number','step:boolean',/signature/],
    ['static add','add',/static service/],
    ['extends ForgeService','extends Anything',/extending ForgeService/],
    ['static add','static { throw 1; } static add',/static service/],
    ['port.total+twice(step)','process.exit()',/task|port/]
  ])assert.throws(()=>compileMeter(serviceSource.replace(a,b)),re);
});

const storageSource = `
import { ForgeService } from 'forge:service';
import { type Task } from 'forge:tasks';
interface Port { save():boolean; read():boolean; }
export class Settings extends ForgeService {
  static readonly bindings={storage:{count:'numberPref'},textStorage:{label:'textPref'}};
  static numberPref(ctx:Task<Port>, write:boolean):boolean {return write ? ctx.save() : ctx.read();}
  static textPref(ctx:Task<Port>, write:boolean):boolean {return write ? ctx.save() : ctx.read();}
}
`;
test('ForgeService storage passes borrowed buffers, write flags and failure results',t=>{
  const {root,modules}=compileMeter(storageSource);
  assert.match(preview(root),/Meter/);
  const path=require('node:path');
  const cwd=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'forge-settings-'));
  t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
  for(const name of ['native.h','native_policy.h','forge_tasks.h'])fs.writeFileSync(path.join(cwd,name),modules[name]);
  fs.writeFileSync(path.join(cwd,'ui.h'),'#include <stdint.h>\n');
  fs.writeFileSync(path.join(cwd,'storage.cpp'),`#include <cstring>
#include <cassert>
#include <stdint.h>
struct Numeric {
  int32_t *stored,*value;
  bool save(){*stored=*value;return true;}
  bool read(){*value=*stored;return true;}
};
struct Text {
  char *value; size_t size;
  bool save(){return false;}
  bool read(){if(size<3)return false; strcpy(value,"ok");return true;}
};
Numeric forge_service_Settings(void *ctx,int32_t *value){return {static_cast<int32_t*>(ctx),value};}
Text forge_service_Settings(void *,char *value,size_t capacity){return {value,capacity};}
#include "native.h"
int main(){
 int32_t stored=0,v=42;
 assert(forge_native_storage(&stored,"count",true,&v) && stored==42);
 v=0;
 assert(forge_native_storage(&stored,"count",false,&v) && v==42);
 assert(!forge_native_storage(&stored,"unknown",false,&v));
 char s[3]={};
 assert(!forge_native_textStorage(nullptr,"label",false,s,2) && !s[0]);
 assert(forge_native_textStorage(nullptr,"label",false,s,3) && !strcmp(s,"ok"));
 assert(!forge_native_textStorage(nullptr,"label",true,s,3));
}`);
  const exec=require('node:child_process').execFileSync;
  exec('c++',['-std=c++17','-Wall','-Werror','storage.cpp','-o','storage'],{cwd});
  exec(path.join(cwd,'storage'),[],{cwd});
});
test('ForgeService storage requires a boolean write flag and result',()=>{
  for(const [a,b] of [['write:boolean','write:number'],['):boolean {return','):void {return']])
    assert.throws(()=>compileMeter(storageSource.replace(a,b)),/Invalid storage service signature/);
});

const groupedMeter = `
import { ForgeRules, ForgeWorkflow, ForgeWorker } from 'forge:service';
import { type Task } from 'forge:tasks';
import { byteLength, hasPrefix } from 'forge:buffer';
interface Counter { total:number; }
export class MeterRules extends ForgeRules {
  static twice(n:number):number { return n*2; }
}
export class MeterWorkflow extends ForgeWorkflow {
  static bump(ctx:Task<Counter>,value:number):void { ctx.total=MeterRules.twice(value); }
  static advance(ctx:Task<Counter>,value:number):void { MeterWorkflow.bump(ctx,value); }
}
export class MeterWorker extends ForgeWorker {
  static validPacket(data:Uint8Array):boolean { return byteLength(data,4,32) && hasPrefix(data,[1,2]); }
}
`;
test('service groups expose their methods in the manifest and preserve native symbols', () => {
  const {modules}=compileMeter(groupedMeter);
  assert.deepEqual(JSON.parse(modules['native.json']).groups.map(g=>[g.name,...g.methods]), [
    ['MeterRules','twice'], ['MeterWorkflow','bump','advance'], ['MeterWorker','validPacket'],
  ]);
  assert.match(modules['forge_tasks.h'], /forge_task_bump/);
  assert.match(modules['forge_tasks.h'], /forge_rule_twice/);
  assert.match(modules['forge_workers.h'], /validPacket/);
});
test('service groups reject instance state, invalid calls and recursion', () => {
  for (const [from,to,re] of [
    ['static twice','twice',/static Forge group/],
    ['static twice','static count=0; static twice',/static Forge group/],
    ['MeterRules.twice','MeterRules.unknown',/Unknown or inaccessible/],
    ['MeterWorkflow.bump','MeterWorkflow.advance',/earlier workflow/],
    ['static bump(ctx:Task<Counter>', 'static bump(ctx:number',/Task port/],
  ]) assert.throws(()=>compileMeter(groupedMeter.replace(from,to)),re);
});
const levelService = fs.readFileSync(require('node:path').join(__dirname, '../examples/level.tsx'),'utf8');
test('an injected service in a single TSX drives preview state and persists through remount',()=>{
 const result=compile(levelService,null,'index.tsx');
 assert.match(result.code,/forge_min\(100,forge_max/);
 assert.doesNotMatch(result.code,/forge_service_Level|forge_device\(/);
 const prefs=new Map(),tasks=[];
 function mount(){
  const controls=simulate(result,{
   window:{addEventListener(){}},location:{pathname:'/'},
   localStorage:{getItem:k=>prefs.get(k),setItem:(k,v)=>prefs.set(k,v)},
   setTimeout(fn){tasks.push(fn);return tasks.length;},clearTimeout(){}
  });
  assert.equal(tasks.length,1);
  tasks.pop()();
  return controls;
 }
 const a=mount();
 a['forge-2'].click();
 assert.equal([...prefs.values()][0],'55');
 const b=mount();
 b['forge-2'].click();
 assert.equal([...prefs.values()][0],'60');
 b['forge-3'].click();
 assert.equal([...prefs.values()][0],'55');
 b['forge-4'].click();
 assert.equal([...prefs.values()][0],'50');
});
test('service state rejects cyclic dependencies, unknown and private fields, and recursive calls',()=>{
 for(const [a,b,re] of [
  ['steps: Steps','steps: Level',/circular/],
  ['this.steps.size','this.steps.missing',/Unknown or private/],
  ['size = 5','private size = 5',/Unknown or private/],
  ['this.value = 50;', 'this.reset();',/Recursive/],
  ['super();','super(); process.exit();',/constructor/],
  ['this.ready = true','this.ready = 2',/boolean/],
 ])assert.throws(()=>compile(levelService.replace(a,b),null,'index.tsx'),re);
});
test('a typed device and a useService reference share one native board adapter',()=>{
 const code=`import {ForgeService} from 'forge:service';
 import type {Light} from './devices.ts';
 export class Lamp extends ForgeService {
  constructor(private readonly light:Light){super();}
  static readonly bindings={dispatch:{'light.on':'enable'}};
  enable():void {this.light.set(true);}
 }`;
 const build=source=>compile(`import {useService} from 'forge:service';
 import {Lamp} from './lamp.ts';
 export default function App(){const lamp=useService(Lamp);return <screen><button onClick={lamp.enable}>On</button></screen>}`,
 k=>k==='lamp.ts'?source:'export interface Light {set(value:boolean):void;}', 'index.tsx',{modular:true});
 const r=build(code);
 assert.match(r.modules['native.h'],/forge_device\(ctx, item, input\)/);
 assert.match(r.modules['forge_tasks.h'],/ctx.set\(true\)/);
 assert.match(preview(r.root),/light.on/);
 assert.throws(()=>build(code.replace('light.set','light.missing')),/Unknown port member/);
});


test('a separate TSX service retains its receiver in async continuations',()=>{
  const files={
    'reader.tsx':`import {ForgeService} from 'forge:service';
      import {device} from './commands.ts';
      export class Reader extends ForgeService {
        busy=false;
        result=0;
        async read(){
          this.busy=true;
          try { const n=await device.read(); this.result=n; }
          catch { this.result=0; }
          finally { this.busy=false; }
        }
      }`,
    'commands.ts':"export const device=defineService('device',{read:command<void,number>()});",
  };
  const result=compile(`import {Reader} from './reader.tsx';
    import {useService} from 'forge:service';
    export default function App(){
      const reader=useService(Reader);
      return <screen><button onClick={reader.read} disabled={reader.busy}>{reader.result}</button></screen>
    }`,k=>files[k],'index.tsx');
  assert.match(result.code,/device.read/);
  assert.match(preview(result.root),/device.read/);
});
