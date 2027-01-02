'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { compile } = require('../src/compiler.cjs');

const opts = 'everyMs:25; stackBytes:4096; priority:2';
function task(name = 'sample', settings = opts) {
  return `export function ${name}(ctx: Task<Port,{${settings}}>):void {ctx.sample();}`;
}
function header(code) {
  const src =
    "import {useLevel} from './service.ts'; export default function App(){const {level,setLevel}=useLevel(); return <screen><button onClick={()=>setLevel(4)}>Set</button></screen>}";
  const service = `import {type Task} from 'forge:tasks';
  export function useLevel(){const [level,setLevel]=useStorage('level',0);return {level,setLevel};}
  interface Port {sample():void;}
  ${code}`;
  return compile(
    src,
    (key) => (key === 'service.ts' ? service : undefined),
    path.resolve('index.tsx'),
    { modular: true },
  ).modules['forge_tasks.h'];
}
test('scheduler validates literal budgets and leaves direct tasks lightweight', () => {
  assert.doesNotMatch(header(task().replace(',{' + opts + '}', '')), /atomic|FreeRTOS/);
  for (const s of [
    'everyMs:5',
    opts + ';priority:1',
    opts + ';other:1',
    opts.replace('25', '0'),
    opts.replace('4096', '4097'),
    opts.replace('25', 'number'),
  ])
    assert.throws(() => header(task('bad', s)), /Expected|Missing/);
  assert.throws(() => header(task().replace('):void', ', x:number):void')), /standalone/);
  const batch = (n, bytes) =>
    Array.from({ length: n }, (_, i) => task('task' + i, opts.replace('4096', bytes))).join('\n');
  assert.throws(() => header(batch(3, 32768)), /stack budget/);
  assert.throws(() => header(batch(17, 1024)), /16 periodic/);
});

function probe(t, body, platform = 'host') {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-schedule-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  fs.writeFileSync(path.join(cwd, 'forge_tasks.h'), header(task()));
  const esp = platform === 'esp';
  const base = esp ? path.join(cwd, 'freertos') : cwd;
  if (esp) fs.mkdirSync(base);
  fs.writeFileSync(
    path.join(base, 'FreeRTOS.h'),
    `
  #define configMINIMAL_STACK_SIZE 128
  #define configMAX_PRIORITIES 8
  #define configTICK_RATE_HZ 100
  #define pdPASS 1
  using StackType_t=uint32_t;
  using TickType_t=uint32_t;`,
  );
  fs.writeFileSync(
    path.join(base, 'task.h'),
    `
  int ticks=0, deleted=0;
  bool fail=true;
  void (*entryPoint)(void*);
  void *arg;
  int xTaskCreate(void (*entry)(void*), const char*, unsigned depth,void* p,unsigned priority,void*) {
    assert(priority==2 && depth==${esp ? 4096 : 1024});
    if (fail) return 0;
    entryPoint=entry;arg=p;return pdPASS;
  }
  void vTaskDelay(unsigned count){ ticks+=count; }
  void vTaskDelete(void*){++deleted;}`,
  );
  fs.writeFileSync(
    path.join(cwd, 'main.cpp'),
    `
    #include <cassert>
    #include "forge_tasks.h"
    using Job=forge_schedule_sample;
    struct Port {
      int calls=0, releases=0;
      void sample(){ if (++calls==2) assert(Job::stop()); }
    };
    void cleanup(void *p){++static_cast<Port*>(p)->releases;}
    int main(){Port port; ${body} }
  `,
  );
  const flags = esp ? ['-DESP_PLATFORM'] : platform === 'host' ? [] : ['-DFORGE_USE_FREERTOS=1'];
  execFileSync(
    'c++',
    ['-std=c++17', '-Wall', '-Wextra', '-Werror', '-I.', ...flags, 'main.cpp', '-o', 'probe'],
    { cwd },
  );
  execFileSync(path.join(cwd, 'probe'), [], { cwd, timeout: 5000 });
}
test('host pump wraps, rejects duplicate starts, drains on stop and restarts', (t) =>
  probe(
    t,
    `
  assert(Job::start(port,cleanup) && Job::active());
  assert(!Job::start(port,cleanup));
  assert(Job::poll(UINT32_MAX-10));
  assert(!Job::poll(13));
  assert(Job::poll(14));
  assert(!Job::active() && !Job::stop());
  assert(Job::start(port,cleanup) && Job::stop());
  assert(!Job::poll(100) && !Job::active());
  assert(port.calls==2 && port.releases==2);
`,
  ));
for (const platform of ['esp', 'freertos'])
  test(
    'simulated ' + platform + ' handles stack units, tick rounding and allocation failure',
    (t) =>
      probe(
        t,
        `
  assert(!Job::start(port,cleanup));
  assert(!Job::active() && port.releases==1);
  fail=false;
  assert(Job::start(port,cleanup));
  entryPoint(arg);
  assert(port.calls==2 && port.releases==2 && ticks==3 && deleted==1 && !Job::active());
  assert(Job::start(port,cleanup) && Job::stop());
  entryPoint(arg);
  assert(port.calls==2 && port.releases==3 && deleted==2);
`,
        platform,
      ),
  );
