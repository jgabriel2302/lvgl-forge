'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { compile } = require('../src/compiler.cjs');
const { definition } = require('../src/native-bridge.cjs');
const source =
  "import { useLevel } from './services/level.ts'; export default function App(){const {level,setLevel}=useLevel(); return <screen><button onClick={()=>setLevel(4)}>Set</button></screen>}";
const service = `
importNative('./driver.c',{delta:{'motor.move':'move'},policy:{step:step}});
importNative('./prefs.h',{storage:{level:'saveLevel'}});
export function step(value:number):number {return Math.min(value*2,100);}
export function useLevel(){const [level,setLevel]=useStorage('level',0);return {level,setLevel};}
`;
const files = {
  'services/driver.c': '#include <stdint.h>\nvoid move(void *ctx,int32_t d){*(int32_t*)ctx+=d;}',
  'services/prefs.h':
    'static inline bool saveLevel(void *ctx,bool write,int32_t *v){if(write)*(int32_t*)ctx=*v;else *v=*(int32_t*)ctx;return true;}',
};
test('large policy tables keep the 256 function limit', () => {
  function definitions(count) {
    const rules = Array.from({ length: count }, (_, i) => 'decision' + i);
    return (
      service.replace('step:step', rules.map((name) => name + ':' + name).join(',')) +
      rules.map((name) => 'export function ' + name + '(n:number):boolean{return n>0;}').join('\n')
    );
  }
  assert.match(build(definitions(256))['native_policy.h'], /forge_rule_decision255/);
  assert.throws(() => build(definitions(257)), /policy|binding/i);
});
function build(ts = service) {
  return compile(
    source,
    (key) => (key === 'services/level.ts' ? ts : files[key]),
    path.resolve('index.tsx'),
    { modular: true },
  ).modules;
}
test('native imports link separate C drivers and header adapters from C++', (t) => {
  const modules = build();
  const map = JSON.parse(modules['native.json']);
  assert.equal(map.bindings[0].line, 2);
  assert.equal(map.policies[0].symbol, 'step');
  const cwd = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'bridge-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  for (const dir of ['services', 'generated']) fs.mkdirSync(path.join(cwd, dir));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(cwd, name), text);
  for (const name of ['native.h', 'native_policy.h'])
    fs.writeFileSync(path.join(cwd, 'generated', name), modules[name]);
  fs.writeFileSync(path.join(cwd, 'generated/ui.h'), '#include <stdint.h>\n#include <stdbool.h>\n');
  fs.writeFileSync(
    path.join(cwd, 'main.cpp'),
    `#include "generated/native.h"
int main(){ int32_t n=1,v=0;
 forge_native_delta(&n,"motor.move",forge_rule_step(8));
 forge_native_delta(&n,"other",9);
 return !(n==17 && forge_native_storage(&n,"level",false,&v) && v==17 &&
 !forge_native_storage(&n,"missing",true,&v) && forge_rule_step(INT32_MAX)==100);
}`,
  );
  execFileSync('cc', ['-std=c99', '-c', 'services/driver.c', '-o', 'driver.o'], { cwd });
  execFileSync('c++', ['-std=c++17', 'main.cpp', 'driver.o', '-o', 'run'], { cwd });
  execFileSync(path.join(cwd, 'run'), [], { cwd });
});
test('native bridge refuses escapes, missing files, duplicate keys and unsafe symbols', () => {
  for (const [from, to, pattern] of [
    ['./driver.c', '../../driver.c', /leaves/],
    ['./driver.c', './absent.h', /Missing/],
    ["'move'", "'move','motor.move':'again'", /Duplicate/],
    ["'move'", "'f();'", /Invalid/],
    ['step:step', 'step:unknown', /policy/],
  ])
    assert.throws(() => build(service.replace(from, to)), pattern);
});
test('F12 follows .c and .h targets before generation and confines paths', () => {
  const find = (text, token) =>
    definition(text, text.indexOf(token), 'services/level.ts', (key) => files[key]);
  assert.deepEqual(find(service, "'move'"), { target: 'services/driver.c', line: 1 });
  assert.deepEqual(find(service, "'saveLevel'"), { target: 'services/prefs.h', line: 0 });
  assert.equal(find(service.replace('./driver.c', '../../driver.c'), "'move'"), undefined);
});
