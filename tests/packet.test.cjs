'use strict';
const test = require('node:test');
const { execFileSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { compile } = require('../src/compiler.cjs');
const src =
  "import { useLevel } from './service.ts'; export default function App(){const {level,setLevel}=useLevel(); return <screen><button onClick={()=>setLevel(4)}>Set</button></screen>}";
function build(code) {
  return compile(
    src,
    () =>
      code +
      "\nexport function useLevel(){const [level,setLevel]=useStorage('level',0);return {level,setLevel};}",
    path.resolve('index.tsx'),
    { modular: true },
  );
}
const a = `import { u8, u16le, u32le, matchBytes, textEquals, latinText } from 'forge:packet';
export function id(data:Uint8Array){return u32le(data,0);}
export function testCount(data:Uint8Array){return data.length === 0 ? 123 : u8(data,0);}
export function canIgnore(data:Uint8Array){return data.length === 0 || u8(data,0) === 1;}
export function checkOffset(data:Uint8Array, idx:number){return u16le(data,idx+1);}
export function checkMatch(data:Uint8Array, x:Uint8Array){return matchBytes(data,1,x);}
export function echo(data:Uint8Array){return latinText(data);}
export function checkLabel(data:Uint8Array){return textEquals(data,'Clear');}`;
test('packet helpers only emit the packet library', () => {
  const out = build(a);
  assert.ok(out.modules['forge_packet.h']);
  assert.ok(!out.modules['forge_workers.h']);
  assert.ok(!out.modules['forge_http.h']);
});
test('packet helpers reject invalid offsets, types and bindings', () => {
  for (const [x, y] of [
    ['u8(data,0)', 'u8(data,-1)'],
    ['u8(data,0)', 'u8(1,2)'],
    ["'Clear'", 'data'],
    ['idx+1', 'idx + 4294967296'],
    ['u8(data,0)', 'u8(data,missing)'],
    ['idx+1', '-1'],
  ]) {
    assert.throws(() => build(a.replace(x, y)), /packet/i);
  }
});
test('packet readers preserve bounds, short circuit and unsigned offsets in C99 and C++17', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-packet-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const out = build(a);
  fs.writeFileSync(path.join(dir, 'packet-check.h'), out.modules['forge_packet.h']);
  fs.writeFileSync(
    path.join(dir, 'check.c'),
    String.raw`#include "packet-check.h"
#include <assert.h>
int main(void){
 const uint8_t bytes[]={1,8,2};
 const uint8_t id[]={0x81,0x82,0x83,0x84};
 assert(forge_packet_id(id,4)==UINT32_C(0x84838281));
 assert(forge_packet_id(id,3)==0);
 assert(forge_packet_testCount(NULL,0)==123);
 assert(forge_packet_canIgnore(NULL,0));
 assert(forge_packet_testCount(bytes,3)==1);
 assert(forge_packet_checkOffset(bytes,3,UINT32_MAX)==0);
 assert(forge_packet_checkOffset(bytes,3,0)==520);
 assert(forge_packet_checkMatch(bytes,3,bytes+1,2));
 assert(!forge_packet_checkMatch(bytes,3,bytes,3));
 assert(forge_packet_checkLabel((const uint8_t *)"Clear",5));
 char out[8];
 assert(forge_packet_echo((const uint8_t *)"Café",5,out,8));
 assert(!strcmp(out,"Café"));
}
`,
  );
  for (const [cc, lang, std] of [
    ['cc', 'c', 'c99'],
    ['c++', 'c++', 'c++17'],
  ]) {
    execFileSync(cc, ['-x', lang, '-std=' + std, '-Wall', '-Werror', 'check.c', '-o', 'probe'], {
      cwd: dir,
    });
    execFileSync(path.join(dir, 'probe'));
  }
});
