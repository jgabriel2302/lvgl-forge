'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { compile, preview } = require('../src/compiler.cjs');
const { localModules } = require('../src/local-modules.cjs');
const { handle } = require('../src/mcp.cjs');
const screen = (content) => '<screen>' + content + '</screen>';
const example = (name) => path.join(__dirname, '../examples', name);
const read = (name) => fs.readFileSync(example(name), 'utf8');

test('legacy markup, headings and transparent backgrounds share the same compiler', () => {
  const r = compile(
    '<screen><h1>A</h1><h2>B</h2><button style="background:transparent">OK</button></screen>',
  );
  assert.doesNotMatch(r.code, /2563EB/);
  assert.doesNotMatch(preview(r.root), /2563EB/);
  assert.throws(() => compile(screen('<h1>x</h2>')), /Mismatched/);
  assert.match(
    compile(screen('<button style="background:transparent;background-color:#FFFFFF" />')).code,
    /lv_obj_set_style_bg_color\(obj_1, lv_color_hex\(0xFFFFFF/,
  );
});

test('native arc and preview agree at endpoints and intermediate values', () => {
  for (const value of [0, 57, 100]) {
    const r = compile(screen('<arc size="80" thickness="8" value="' + value + '" />'));
    assert.ok(r.code.includes('lv_arc_set_value(obj_1, ' + value + ');'));
    assert.match(r.code, /LV_OBJ_FLAG_CLICKABLE/);
    const html = preview(r.root);
    assert.ok(html.includes('aria-valuenow="' + value + '"'));
    assert.equal(html.includes('stroke-dasharray'), value !== 0);
  }
});

test('project templates own variants, scaling, slot defaults and overrides', () => {
  const defs = `
    <component name="Tile" props="size color" default-size="80" default-color="#ABCDEF">
      <div size="{{size}}" viewbox="160">
        <slot pass="color"><Dot /></slot>
      </div>
    </component>
    <component name="Dot" props="color mode" default-mode="on">
      <switch value="{{mode}}">
        <case value="on"><rect box="2 4 20 24" fill="{{color}}" radius="pill"/></case>
        <case value="off"><rect box="2 4 20 4" fill="{{color}}"/></case>
      </switch>
    </component>`;
  const [a, b] = compile(
    defs + screen('<Tile/><Tile size="160"><Dot mode="off" color="#FFCC00"/></Tile>'),
  ).root.children;
  assert.deepEqual(a.children[0].style, {
    left: 1,
    top: 2,
    width: 10,
    height: 12,
    'background-color': '#ABCDEF',
    'border-radius': 5,
  });
  assert.equal(b.children[0].style.height, 4);
  assert.equal(b.children[0].style['background-color'], '#FFCC00');
  assert.throws(() => compile(defs + screen('<Tile><Dot mode="bad"/></Tile>')), /Expected one/);
  assert.throws(() => compile(screen('<Tile/>')), /Unsupported tag/);
});

test('slots preserve caller scope, props remain data, and instances are isolated', () => {
  const defs =
    '<component name="Box"><div><slot /></div></component>' +
    '<component name="Item" props="caption"><Box><label>{{caption}}</label></Box></component>';
  const source = defs + screen('<Item caption="&lt;script&gt;"/><Item caption="Second"/>');
  const r = compile(source);
  assert.match(preview(r.root), /&lt;script&gt;/);
  assert.doesNotMatch(preview(r.root), /<script>/);
  assert.match(r.code, /lv_label_set_text\(obj_4, "Second"\)/);
  assert.equal(compile(source).code, r.code);
});

test('invalid widget props and nesting fail before rendering', () => {
  for (const body of [
    '<rect box="1 2 3" fill="#FFFFFF"/>',
    '<rect box="1 2 3 4" fill="blue"/>',
    '<div size="0"/>',
    '<arc value="101"/>',
    '<arc value="-1"/>',
    '<arc size="10" thickness="6"/>',
    '<arc style="width:42px"/>',
    '<button data-action="bad name"/>',
    '<button><button/></button>',
    '<screen/>',
    '<slot/>',
    '<Unknown/>',
  ]) {
    assert.throws(() => compile(screen(body)), Error, body);
  }
});

test('component contracts and expansion bounds are enforced', () => {
  const def = '<component name="X" props="v"><label>{{v}}</label></component>';
  assert.throws(() => compile(def + screen('<X/>')), /Missing prop/);
  assert.throws(() => compile(def + screen('<X v="ok" extra="x"/>')), /Unsupported attribute/);
  assert.throws(() => compile(def + screen('<X v="ok"><label/></X>')), /no slot/);
  assert.throws(() => compile(def + def + screen('')), /duplicate component/);
  assert.throws(
    () =>
      compile(
        '<component name="A"><B/></component><component name="B"><A/></component>' + screen('<A/>'),
      ),
    /Recursive/,
  );
  assert.throws(
    () => compile('<component name="X"><div id="shared"/></component>' + screen('<X/><X/>')),
    /duplicate ID/,
  );
  assert.throws(() => compile(screen('<div/>'.repeat(384))), /node\/depth/);
});

test('module names are checked before loading and imports cannot chain', () => {
  for (const name of [
    'components/../foo.forge.html',
    'components//x.forge.html',
    '../foo.forge.html',
    '/foo.forge.html',
    'foo.js',
  ]) {
    let called = false;
    assert.throws(
      () =>
        compile('<import src="' + name + '"/><screen/>', () => {
          called = true;
        }),
      /project-relative/,
    );
    assert.equal(called, false);
  }
  assert.throws(
    () => compile('<import src="a.forge.html"/><screen/>', () => '<import src="b.forge.html"/>'),
    /only component/,
  );
});

test('local and in-memory MCP modules produce identical dual-panel output', () => {
  const source = read('dual-panel.html');
  const template = source.match(/<component [^]*?<\/component>/)[0];
  const html = source.replace(template, '<import src="components/gauge.forge.html"/>');
  const r = compile(html, (name) => (name === 'components/gauge.forge.html' ? template : undefined));
  assert.deepEqual(r.actions, ['a.start', 'b.start']);
  assert.deepEqual(r.fonts, [20]);
  assert.match(r.code, /lv_arc_set_value\(obj_\d+, 95\)/);
  assert.match(r.code, /lv_arc_set_value\(obj_\d+, 25\)/);
  const call = (name, modules) =>
    handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: { html, modules } },
    }).result;
  assert.equal(call('lvgl_compile').isError, true);
  const modules = { 'components/gauge.forge.html': template };
  const get = (name) => JSON.parse(call(name, modules).content[0].text);
  assert.equal(get('lvgl_compile').code, r.code);
  assert.equal(get('lvgl_preview').html, preview(r.root));
  assert.deepEqual(get('lvgl_validate').actions, r.actions);
});

test('editor buffers override saved modules and validate styles after binding', () => {
  const entry = example('dual-panel.html');
  const load = localModules(entry, (file) => {
    assert.equal(file, example('widget.forge.html'));
    return '<component name="Widget" props="placement"><div style="{{placement}}"/></component>';
  });
  const html =
    '<import src="widget.forge.html"/>' +
    screen('<Widget placement="left:20px;background-color:#123456"/>');
  assert.match(compile(html, load).code, /0x123456/);
  assert.throws(() => compile(html.replace('left:20px', 'display:table'), load), /Unsupported CSS/);
});
