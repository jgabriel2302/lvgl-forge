'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { compile } = require('../src/compiler.cjs');

// Expectations come from the written forge:tasks contract, not from src/tasks.cjs.
// "contract-ambiguous" marks behavior the contract does not state.
const MAX = 2147483647;
const MIN = -2147483648;
const SERVICE = 'services/level.ts';
const source =
  "import { useLevel } from './services/level.ts'; export default function App(){const {level,setLevel}=useLevel(); return <screen><button onClick={()=>setLevel(4)}>Set</button></screen>}";
const IMPORT = "import { type Task } from 'forge:tasks';";
const HOOK =
  "export function useLevel(){const [level,setLevel]=useStorage('level',0);return {level,setLevel};}";
const MEMBERS = [
  'ready:boolean;',
  'level:number;',
  'start(index:number):void;',
  'read(index:number):number;',
  'check(index:number):boolean;',
  'mix(index:number,on:boolean):number;',
].join('\n  ');
const PROBE = `
#include <cstdio>
#include <string>
struct Ctx {
  bool ready = false;
  int32_t level = 0;
  std::string log;
  void note(const char *name, int32_t n) { log += name + std::to_string(n) + " "; }
  void start(int32_t n) { note("s", n); }
  int32_t read(int32_t n) { note("r", n); return n * 10; }
  bool check(int32_t n) { note("c", n); return n > 0; }
  int32_t mix(int32_t n, bool on) { note(on ? "m+" : "m-", n); return on ? n : -n; }
};
`;

function contract(members = MEMBERS) {
  return 'interface Ops {\n  ' + members + '\n}';
}
function task(body, params = 'event:number', result = 'number', name = 'run') {
  return (
    'export function ' +
    name +
    '(ctx: Task<Ops>' +
    (params && ', ' + params) +
    ')' +
    (result && ': ' + result) +
    ' {\n' +
    body +
    '\n}'
  );
}
function service(declarations, members) {
  return [IMPORT, HOOK, contract(members), declarations].join('\n');
}
function buildText(text) {
  return compile(source, (key) => (key === SERVICE ? text : undefined), path.resolve('index.tsx'), {
    modular: true,
  }).modules;
}
function build(declarations, members) {
  return buildText(service(declarations, members));
}
function header(declarations, members) {
  const text = build(declarations, members)['forge_tasks.h'];
  assert.equal(typeof text, 'string', 'forge_tasks.h was not emitted');
  return text;
}
// Whitespace is the only tolerated difference.
function compact(text) {
  return text.replace(/\s+/g, ' ').replace(/ ?([<>(){},&*;]) ?/g, '$1');
}
function signature(text, expected) {
  assert.ok(compact(text).includes(compact(expected)), 'expected ' + expected + ' in:\n' + text);
}

function workspace(t) {
  const cwd = fs.mkdtempSync(path.join(__dirname, '.tasks-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}
// Compiler temporaries stay inside the workspace as well.
function command(cwd, file, args = []) {
  return execFileSync(file, args, {
    cwd,
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, TMPDIR: cwd },
  });
}
function writeHeaders(cwd, modules, name = 'forge_tasks.h') {
  const text = modules[name] ?? '#include <stdint.h>\n#include <stdbool.h>\n';
  fs.writeFileSync(path.join(cwd, name), text);
  for (const [, next] of text.matchAll(/#include "([^"]+)"/g))
    if (!fs.existsSync(path.join(cwd, next))) writeHeaders(cwd, modules, next);
}
const STRICT = ['-std=c++17', '-Wall', '-Wextra', '-Werror', '-pedantic'];
const SANITIZE = ['-fsanitize=undefined', '-fno-sanitize-recover=all'];
let sanitizer;
function hasSanitizer(cwd) {
  if (sanitizer === undefined) {
    fs.writeFileSync(path.join(cwd, 'empty.cpp'), 'int main(){return 0;}\n');
    try {
      command(cwd, 'c++', ['-std=c++17', ...SANITIZE, 'empty.cpp', '-o', 'empty']);
      command(cwd, path.join(cwd, 'empty'));
      sanitizer = true;
    } catch {
      sanitizer = false;
    }
  }
  return sanitizer;
}
// A case is [call, expected result or 'void', expected call log, setup, final level].
// Unused parameter warnings have a dedicated strict test, so they cannot hide semantic results here.
async function execute(t, declarations, cases, { strictUnused = false } = {}) {
  const modules = build(declarations);
  assert.ok(modules['forge_tasks.h'], 'forge_tasks.h was not emitted');
  const cwd = workspace(t);
  writeHeaders(cwd, modules);
  const blocks = cases.map(([call, expected, , setup = '']) => {
    const invoke = 'forge_task_' + call;
    return (
      '  { Ctx c; ' +
      setup +
      (expected === 'void'
        ? ' ' + invoke + '; std::printf("void'
        : ' auto value = ' + invoke + '; std::printf("%ld') +
      '|%s|%ld\\n", ' +
      (expected === 'void' ? '' : 'static_cast<long>(value), ') +
      'c.log.c_str(), static_cast<long>(c.level)); }'
    );
  });
  // forge_tasks.h comes first to prove that it is self-contained.
  fs.writeFileSync(
    path.join(cwd, 'probe.cpp'),
    '#include "forge_tasks.h"\n' + PROBE + 'int main() {\n' + blocks.join('\n') + '\n}\n',
  );
  function verify(flags, output) {
    command(cwd, 'c++', [...STRICT, ...(strictUnused ? [] : ['-Wno-unused-parameter']), ...flags, 'probe.cpp', '-o', output]);
    const lines = command(cwd, path.join(cwd, output)).trimEnd().split('\n');
    assert.equal(lines.length, cases.length);
    cases.forEach(([call, expected, log = '', setup = '', level], i) => {
      const [value, actualLog, actualLevel] = lines[i].split('|');
      const label = setup + call;
      if (expected !== undefined) assert.equal(value, String(Number(expected) || expected), label);
      if (log !== null) assert.equal(actualLog.trim(), log, label + ' calls');
      if (level !== undefined) assert.equal(actualLevel, String(level), label + ' level');
    });
  }
  verify([], 'plain');
  await t.test(
    'undefined behavior sanitizer',
    { skip: !hasSanitizer(cwd) && 'not available locally' },
    () => verify(SANITIZE, 'sanitized'),
  );
}

const VALID = task(
  'if (ctx.ready) {\nctx.start(event);\nreturn event > 0;\n}\nreturn false;',
  'event:number',
  'boolean',
  'readWork',
);

test('the contract signature is emitted exactly', () => {
  signature(
    header(VALID),
    'template<class T> static inline bool forge_task_readWork(T &ctx,int32_t event)',
  );
});

test('return and parameter types map to C++ scalars', async (t) => {
  for (const [label, declaration, pattern] of [
    ['void', task('ctx.start(event);', 'event:number', 'void'), /static inline void forge_task_run\(T&ctx,int32_t \w+\)/],
    ['number', task('return event;'), /static inline int32_t forge_task_run\(T&ctx,int32_t \w+\)/],
    ['boolean', task('return on;', 'on:boolean', 'boolean'), /static inline bool forge_task_run\(T&ctx,bool \w+\)/],
    ['mixed', task('return on?a:b;', 'a:number,on:boolean,b:number'), /static inline int32_t forge_task_run\(T&ctx,int32_t \w+,bool \w+,int32_t \w+\)/],
    ['context only', task('return ctx.level;', ''), /static inline int32_t forge_task_run\(T&ctx\)/],
  ])
    await t.test(label, () => assert.match(compact(header(declaration)), pattern));
});

test('the module exists only when tasks are used', () => {
  assert.ok('forge_tasks.h' in build(VALID));
  assert.ok(!('forge_tasks.h' in buildText(HOOK)));
  const two = compact(header(VALID + '\n' + task('return 1;', '', 'number', 'other')));
  assert.equal(two.match(/template<class T>/g).length, 2);
});

test('fields, method arguments and method results reach the context', async (t) => {
  await execute(
    t,
    [
      VALID,
      task('ctx.start(event+1);\nconst got=ctx.mix(event,ctx.ready);\nreturn got+ctx.level;'),
      task('return ctx.check(event);', 'event:number', 'boolean', 'probe'),
    ].join('\n'),
    [
      ['readWork(c, 4)', 0, ''],
      ['readWork(c, 4)', 1, 's4', 'c.ready = true;'],
      ['readWork(c, -4)', 0, 's-4', 'c.ready = true;'],
      ['run(c, 3)', 97, 's4 m-3', 'c.level = 100;'],
      ['run(c, 3)', 103, 's4 m+3', 'c.level = 100; c.ready = true;'],
      ['probe(c, 1)', 1, 'c1'],
      ['probe(c, 0)', 0, 'c0'],
    ],
  );
});

test('contract-ambiguous: ctx fields can be assigned', async (t) => {
  // The contract lists "assignment =" without saying whether ctx fields are targets.
  await execute(t, task('ctx.level=event*2;\nreturn ctx.level+1;'), [
    ['run(c, 5)', 11, '', 'c.level = 9;', 10],
    ['run(c, -1)', -1, '', '', -2],
  ]);
});

test('if and else chains select one branch', async (t) => {
  await execute(
    t,
    task(
      'let out=0;\nif (event<0) { out=1; }\nelse if (event===0) out=2;\nelse if (event<10) { if (event%2===0) { out=3; } else { out=4; } }\nelse { out=5; }\nreturn out;',
    ),
    [-7, 0, 4, 5, 9, 10].map((n, i) => ['run(c, ' + n + ')', [1, 2, 3, 4, 4, 5][i]]),
  );
});

test('let reassignment and inner scopes keep their values', async (t) => {
  await execute(
    t,
    task(
      'let total:number=event;\nlet seen:boolean=false;\nconst twice=event*2;\nif (twice>4) { const extra=twice+1; total=total+extra; seen=true; }\ntotal=total-1;\nreturn seen?total:-total;',
    ),
    [
      ['run(c, 2)', -1],
      ['run(c, 3)', 9],
      ['run(c, 0)', 1],
    ],
  );
});

test('constant and parameter bounds run sequential loops', async (t) => {
  await execute(
    t,
    [
      task('let sum=0;\nfor(let i=0;i<32;i++) { sum=sum+i; }\nfor(let i=0;i<count;i++) { sum=sum+1000; }\nreturn sum;', 'count:number'),
      task('let n=0;\nfor(let i=0;i<65535;i++) { n=n+1; }\nreturn n;', '', 'number', 'widest'),
      task('for(let i=0;i<count;i++) ctx.start(i);', 'count:number', 'void', 'visit'),
    ].join('\n'),
    [
      ['run(c, 0)', 496],
      ['run(c, -5)', 496],
      ['run(c, 3)', 3496],
      ['widest(c)', 65535],
      ['visit(c, 3)', 'void', 's0 s1 s2'],
      ['visit(c, 0)', 'void', ''],
    ],
  );
});

test('break and continue affect the loop', async (t) => {
  await execute(
    t,
    task(
      'let sum=0;\nfor(let i=0;i<10;i++) { if (i===event) break; if (i%2===1) { continue; } ctx.start(i); sum=sum+i; }\nreturn sum;',
    ),
    [
      ['run(c, 5)', 6, 's0 s2 s4'],
      ['run(c, 0)', 0, ''],
      ['run(c, 50)', 20, 's0 s2 s4 s6 s8'],
    ],
  );
});

test('a return inside a loop leaves the task', async (t) => {
  await execute(
    t,
    task('for(let i=0;i<8;i++) { if (ctx.read(i)>=event) return i; }\nreturn -1;'),
    [
      ['run(c, 15)', 2, 'r0 r1 r2'],
      ['run(c, 100)', -1, 'r0 r1 r2 r3 r4 r5 r6 r7'],
    ],
  );
});

test('contract-ambiguous: loops can be nested', async (t) => {
  // The contract neither allows nor forbids nesting. Each loop is bounded, so acceptance is expected.
  await execute(
    t,
    task(
      'let n=0;\nfor(let i=0;i<4;i++) { for(let j=0;j<count;j++) { if (j>i) break; n=n+i*10+j; } }\nreturn n;',
      'count:number',
    ),
    [0, 2, 9].map((count) => {
      let n = 0;
      for (let i = 0; i < 4; i++) for (let j = 0; j < count && j <= i; j++) n += i * 10 + j;
      return ['run(c, ' + count + ')', n];
    }),
  );
});

test('logical operators skip the right side when decided', async (t) => {
  await execute(
    t,
    [
      task('return ctx.check(a)&&ctx.check(b);', 'a:number,b:number', 'boolean', 'both'),
      task('return ctx.check(a)||ctx.check(b);', 'a:number,b:number', 'boolean', 'any'),
      task('return !ctx.check(a)&&(a===b||ctx.check(b));', 'a:number,b:number', 'boolean', 'blend'),
    ].join('\n'),
    [
      ['both(c, 0, 5)', 0, 'c0'],
      ['both(c, 1, 5)', 1, 'c1 c5'],
      ['both(c, 1, 0)', 0, 'c1 c0'],
      ['any(c, 1, 5)', 1, 'c1'],
      ['any(c, 0, 5)', 1, 'c0 c5'],
      ['any(c, 0, -1)', 0, 'c0 c-1'],
      ['blend(c, 2, 2)', 0, 'c2'],
      ['blend(c, 0, 0)', 1, 'c0'],
      ['blend(c, 0, 3)', 1, 'c0 c3'],
    ],
  );
});

test('ternaries evaluate one branch', async (t) => {
  await execute(
    t,
    task('return event>0?ctx.read(event):event===0?ctx.read(7):ctx.mix(event,false);'),
    [
      ['run(c, 2)', 20, 'r2'],
      ['run(c, 0)', 70, 'r7'],
      ['run(c, -3)', 3, 'm--3'],
    ],
  );
});

// C++ leaves operand and argument order unspecified. A pass covers the local compiler only.
test('operands and arguments are evaluated from left to right', async (t) => {
  await execute(
    t,
    [
      task('return ctx.read(event)-ctx.read(2)*ctx.read(3);', 'event:number', 'number', 'operands'),
      task('return ctx.mix(ctx.read(event),ctx.check(2));', 'event:number', 'number', 'inputs'),
      task('return ctx.read(event)/ctx.read(2);', 'event:number', 'number', 'divide'),
    ].join('\n'),
    [
      ['operands(c, 1)', -590, 'r1 r2 r3'],
      ['inputs(c, 4)', 40, 'r4 c2 m+40'],
      ['divide(c, 6)', 3, 'r6 r2'],
    ],
  );
});

test('arithmetic, remainder, precedence and comparisons match TypeScript integers', async (t) => {
  // Names avoid the forge_task_div and forge_task_bound helpers, which the compiler reserves.
  const operators = { add: '+', sub: '-', mul: '*', quotient: '/', rem: '%' };
  const compare = { same: '===', differs: '!==', gt: '>', ge: '>=', lt: '<', le: '<=' };
  const params = 'a:number,b:number';
  const expected = {
    add: (a, b) => a + b,
    sub: (a, b) => a - b,
    mul: (a, b) => a * b,
    quotient: (a, b) => Math.trunc(a / b),
    rem: (a, b) => a % b,
    same: (a, b) => a === b,
    differs: (a, b) => a !== b,
    gt: (a, b) => a > b,
    ge: (a, b) => a >= b,
    lt: (a, b) => a < b,
    le: (a, b) => a <= b,
  };
  const declarations = [
    ...Object.entries(operators).map(([name, op]) => task('return a' + op + 'b;', params, 'number', name)),
    ...Object.entries(compare).map(([name, op]) => task('return a' + op + 'b;', params, 'boolean', name)),
    task('return (a+b)*2-a*b+-a;', params, 'number', 'order'),
  ];
  const pairs = [[7, 3], [-7, 3], [7, -3], [-7, -3], [3, 3], [0, 5], [2, 9]];
  const cases = pairs.flatMap(([a, b]) => [
    ...Object.entries(expected).map(([name, rule]) => [name + '(c, ' + a + ', ' + b + ')', Number(rule(a, b))]),
    ['order(c, ' + a + ', ' + b + ')', (a + b) * 2 - a * b + -a],
  ]);
  await execute(t, declarations.join('\n'), cases.map(([call, value]) => [call, value || 0]));
});

test('void tasks return early', async (t) => {
  await execute(
    t,
    task('ctx.start(1);\nif (event<0) return;\nctx.start(2);', 'event:number', 'void'),
    [
      ['run(c, -1)', 'void', 's1'],
      ['run(c, 1)', 'void', 's1 s2'],
    ],
  );
});

// Assumed from docs/policy-body.md. The tasks contract does not define overflow.
test('contract-ambiguous: arithmetic saturates like policies', async (t) => {
  await execute(
    t,
    [
      task('return a+b;', 'a:number,b:number', 'number', 'add'),
      task('return a-b;', 'a:number,b:number', 'number', 'sub'),
      task('return a*b;', 'a:number,b:number', 'number', 'mul'),
      task('return a/b;', 'a:number,b:number', 'number', 'quotient'),
      task('return a%b;', 'a:number,b:number', 'number', 'rem'),
      task('return -a;', 'a:number', 'number', 'negate'),
    ].join('\n'),
    [
      ['add(c, INT32_MAX, 1)', MAX],
      ['add(c, INT32_MIN, -1)', MIN],
      ['sub(c, INT32_MIN, 1)', MIN],
      ['mul(c, INT32_MAX, INT32_MAX)', MAX],
      ['mul(c, INT32_MIN, 2)', MIN],
      ['quotient(c, INT32_MIN, -1)', MAX],
      ['rem(c, INT32_MIN, -1)', 0],
      ['negate(c, INT32_MIN)', MAX],
    ],
  );
});

// Assumed from docs/policy-body.md. The tasks contract does not define division by zero.
test('contract-ambiguous: division and remainder by zero return zero like policies', async (t) => {
  await execute(
    t,
    [
      task('return a/b;', 'a:number,b:number', 'number', 'quotient'),
      task('return a%b;', 'a:number,b:number', 'number', 'rem'),
    ].join('\n'),
    [
      ['quotient(c, 9, 0)', 0],
      ['quotient(c, INT32_MIN, 0)', 0],
      ['rem(c, 9, 0)', 0],
    ],
  );
});

// Assumption: 65535 also limits runtime counts. Only termination is asserted, since the
// contract does not say whether excess counts are clamped, rejected or skipped.
test('contract-ambiguous: runtime bounds above the limit terminate', async (t) => {
  await execute(t, task('let n=0;\nfor(let i=0;i<count;i++) { n=n+1; }\nreturn n;', 'count:number'), [
    ['run(c, 100000)', undefined, null],
    ['run(c, INT32_MAX)', undefined, null],
  ]);
});
// Assumption: a bound that grows with the index is either rejected or still terminates.
test('contract-ambiguous: a bound changed by the body terminates or is rejected', async (t) => {
  await safeOrRejected(
    t,
    task('let count=event;\nlet n=0;\nfor(let i=0;i<count;i++) { count=count+1; n=n+1; }\nreturn n;'),
    [['run(c, 10)', undefined, null]],
  );
});

test('contract-ambiguous: unused parameters and locals compile without warnings', async (t) => {
  // Strict warnings are a project test choice, not part of the contract.
  for (const [label, declaration, call] of [
    ['context', task('return event;'), 'run(c, 1)'],
    ['parameter', task('return ctx.level+1;'), 'run(c, 1)'],
    ['local', task('const spare=event;\nreturn ctx.level+1;'), 'run(c, 1)'],
  ])
    await t.test(label, (t) => execute(t, declaration, [[call, 1]], { strictUnused: true }));
});

test('contract-ambiguous: if and else that both return need no final return', async (t) => {
  await execute(t, task('if (event>0) { return ctx.level+1; } else { return 2; }'), [
    ['run(c, 1)', 1],
    ['run(c, 0)', 2],
  ]);
});

test('the context parameter can have another name', async (t) => {
  await execute(
    t,
    'export function run(port: Task<Ops>, event:number): number {\nport.start(event);\nreturn port.level;\n}',
    [['run(c, 2)', 8, 's2', 'c.level = 8;']],
  );
});

function diagnostic(text) {
  let error;
  try {
    buildText(text);
  } catch (caught) {
    error = caught;
  }
  return error;
}
function assertDiagnostic(error, text, first) {
  assert.ok(error instanceof Error, 'expected a diagnostic for:\n' + text);
  assert.ok(
    !['TypeError', 'ReferenceError', 'RangeError'].includes(error.name),
    'internal error for:\n' + text + '\n' + error.stack,
  );
  const match = /services\/level\.ts:(\d+)/.exec(error.message);
  assert.ok(match, 'expected file and line in: ' + error.message);
  const line = Number(match[1]);
  const last = text.split('\n').length;
  assert.ok(line >= first && line <= last, 'line outside the fixture: ' + error.message);
}
// For names the compiler can either escape or refuse. Broken C++ is always a failure.
async function safeOrRejected(t, declarations, cases) {
  assert.ok(header(VALID));
  const text = service(declarations);
  const error = diagnostic(text);
  if (error) assertDiagnostic(error, text, 3);
  else await execute(t, declarations, cases);
}
// Each row is [label, task declarations, extra interface members].
function rejects(title, rows) {
  test('rejects ' + title, async (t) => {
    assert.ok(header(VALID), 'the unmodified fixture must compile');
    for (const [label, declarations, members = ''] of rows)
      await t.test(label, () => {
        const extended = MEMBERS + (members && '\n  ' + members);
        // Extra members alone must not hide the reason, unless the member itself is the subject.
        const text = service(declarations, extended);
        assertDiagnostic(diagnostic(text), text, 3);
      });
  });
}
const loop = (head, body = 'ctx.start(event);') => task(head + ' { ' + body + ' }\nreturn 0;');
const line = (statement) => task(statement + '\nreturn event;');

rejects('unbounded and unsupported loops', [
  ['while', loop('while(event>0)')],
  ['do while', task('do { ctx.start(1); } while(event>0);\nreturn 0;')],
  ['for without clauses', loop('for(;;)')],
  ['for without condition', loop('for(let i=0;;i++)')],
  ['for without increment', loop('for(let i=0;i<4;)')],
  ['for of', loop('for(const i of [1,2])')],
  ['for in', loop('for(const i in ctx)')],
  ['constant bound 65536', loop('for(let i=0;i<65536;i++)')],
  ['boolean bound', loop('for(let i=0;i<ctx.ready;i++)')],
  ['unknown bound', loop('for(let i=0;i<missing;i++)')],
  ['condition on another variable', loop('for(let i=0;event<4;i++)')],
  ['increment of another variable', task('let j=0;\nfor(let i=0;i<4;j++) { ctx.start(j); }\nreturn event;')],
  ['var index', loop('for(var i=0;i<4;i++)')],
  ['const index', loop('for(const i=0;i<4;i++)')],
  ['assigned loop variable', loop('for(let i=0;i<4;i++)', 'i=0;')],
  ['incremented loop variable', loop('for(let i=0;i<4;i++)', 'i++;')],
  ['index used after the loop', task('for(let i=0;i<4;i++) { ctx.start(i); }\nreturn i;')],
]);
// The contract shows one loop form. Other bounded forms are treated as outside it.
rejects('contract-ambiguous loop forms', [
  ['contract-ambiguous: inclusive condition', loop('for(let i=0;i<=4;i++)')],
  ['contract-ambiguous: non-zero start', loop('for(let i=1;i<4;i++)')],
  ['contract-ambiguous: step of two', loop('for(let i=0;i<4;i+=2)')],
  ['contract-ambiguous: descending', loop('for(let i=4;i>0;i--)')],
  ['contract-ambiguous: two indexes', loop('for(let i=0,j=0;i<4;i++)')],
]);
rejects('unsupported statements', [
  ['break outside a loop', line('break;')],
  ['continue outside a loop', line('if (event>0) { continue; }')],
  ['labelled break', task('outer: for(let i=0;i<4;i++) { break outer; }\nreturn event;')],
  ['switch', line('switch(event) { case 1: return 1; }')],
  ['throw', line('throw event;')],
  ['try', line('try { ctx.start(1); } catch { ctx.start(2); }')],
  ['nested function', line('function inner() { return 1; }')],
  ['compound assignment', line('let a=1;\na+=event;')],
  ['increment statement', line('let a=event;\na++;')],
  ['bare expression', line('event;')],
]);
rejects('invalid declarations and scopes', [
  ['var', line('var a=event;')],
  ['uninitialized let', line('let a:number;\na=event;')],
  ['array destructuring', line('const [a]=[event];')],
  ['object destructuring', line('const {level}=ctx;')],
  ['const reassignment', line('const a=event;\na=2;')],
  ['annotation mismatch', line('const a:boolean=event;')],
  ['assignment type mismatch', line('let a=event;\na=true;')],
  ['duplicate local', line('const a=event;\nconst a=2;')],
  ['local repeats a parameter', line('const event=2;')],
  ['duplicate parameter', task('return event;', 'event:number,event:number')],
  ['contract-ambiguous: shadowed local in a block', line('const a=event;\nif (a>0) { const a=2; ctx.start(a); }')],
  ['block local used outside', task('if (event>0) { const a=2; ctx.start(a); }\nreturn a;')],
  ['self reference', line('const a=a+1;')],
  ['use before declaration', line('ctx.start(a);\nconst a=event;')],
  ['unknown identifier', task('return missing;')],
  ['unknown assignment target', line('missing=event;')],
]);
rejects('invalid signatures and returns', [
  ['string parameter', task('return 1;', 'name:string')],
  ['untyped parameter', task('return event;', 'event')],
  ['optional parameter', task('return 1;', 'event?:number')],
  ['default parameter', task('return event;', 'event:number=1')],
  ['rest parameter', task('return 1;', '...event:number[]')],
  ['missing return type', task('return event;', 'event:number', '')],
  ['string return type', task('return "a";', 'event:number', 'string')],
  ['missing return', task('ctx.start(event);')],
  ['missing return on a path', task('if (event>0) { return 1; }')],
  ['loop is the only return path', task('for(let i=0;i<event;i++) { return i; }')],
  ['wrong return type', task('return event>0;')],
  ['number returned as boolean', task('return event;', 'event:number', 'boolean')],
  ['value returned from void', task('return event;', 'event:number', 'void')],
  ['empty return from number', task('if (event>0) return;\nreturn 1;')],
  ['async', task('return event;').replace('export function', 'export async function')],
  ['generator', task('return event;').replace('function run', 'function* run')],
  ['missing interface', task('return event;').replace('Task<Ops>', 'Task<Missing>')],
  ['missing type argument', task('return event;').replace('Task<Ops>', 'Task')],
]);
test('rejects duplicate task exports by module', () => {
  assert.ok(header(VALID), 'the unmodified fixture must compile');
  // The module linker finds duplicates first, so it names the module without a service line.
  assert.throws(
    () => header(task('return event;') + '\n' + task('return 1;')),
    /Expected distinct named exports in services\/level\.ts/,
  );
});
rejects('invalid context access', [
  ['unknown field', task('return ctx.missing;')],
  ['unknown method', line('ctx.missing();')],
  ['missing argument', line('ctx.start();')],
  ['extra argument', line('ctx.start(1,2);')],
  ['wrong argument type', line('ctx.start(ctx.ready);')],
  ['wrong second argument type', line('ctx.mix(1,2);')],
  ['field called as a method', line('ctx.level();')],
  ['method used as a value', task('return ctx.read;')],
  ['void method used as a value', line('const a=ctx.start(1);')],
  ['two levels', task('return ctx.inner.level;'), 'inner:Ops;'],
  ['element access', task("return ctx['level'];")],
  ['optional access', task('return ctx?.level;')],
  ['context alias', task('const c=ctx;\nreturn c.level;')],
  ['context returned', task('return ctx;')],
  ['context reassigned', line('ctx=event;')],
  ['field assigned the wrong type', line('ctx.level=true;')],
  ['method assigned', line('ctx.read=event;')],
  ['string field copied to a local', line('const text=ctx.label;'), 'label:string;'],
]);
rejects('unsupported expressions and types', [
  ['string literal', line("const a='x';")],
  ['template literal', line('const a=`x`;')],
  ['number as if condition', line('if (event) { ctx.start(1); }')],
  ['number as ternary condition', task('return event?1:2;')],
  ['number as logical operand', task('return event&&true;', 'event:number', 'boolean')],
  ['negated number', task('return !event;', 'event:number', 'boolean')],
  ['boolean arithmetic', task('return ctx.ready+1;')],
  ['mixed comparison', task('return ctx.ready===event;', 'event:number', 'boolean')],
  ['mixed ternary branches', task('return event>0?1:false;')],
  ['loose equality', task('return event==1;', 'event:number', 'boolean')],
  ['loose inequality', task('return event!=1;', 'event:number', 'boolean')],
  ['exponent', task('return event**2;')],
  ['nullish', task('return event??1;')],
  ['comma', task('return (event,1);')],
  ['assignment as a value', line('let a=1;\nconst b=(a=event);')],
  ['recursion', task('return run(ctx,event);')],
  ['unknown function', task('return missing(event);')],
  ['global call', task('return Date.now();')],
  ['arrow function', line('const f=()=>1;')],
  ['null', line('const a=null;')],
  ['array', line('const a=[1];')],
  ['object', line('const a={b:1};')],
  ['fractional literal', task('return 1.5;')],
  ['literal above int32', task('return 2147483648;')],
  ['bigint literal', task('return 1n;')],
]);
// `c.delete` can never name a C++ member, so this must stop before generation.
rejects('members named as C++ keywords', [
  ['method delete', line('ctx.delete(event);'), 'delete(index:number):void;'],
  ['field template', task('return ctx.template;'), 'template:number;'],
]);

test('C++ keywords as task, parameter and local names are escaped or rejected', async (t) => {
  for (const [label, declaration, call, value] of [
    ['task register', task('return event+ctx.level;', 'event:number', 'number', 'register'), 'register(c, 1)', 1],
    ['task template', task('return event+ctx.level;', 'event:number', 'number', 'template'), 'template(c, 1)', 1],
    ['parameter register', task('return register+ctx.level;', 'register:number'), 'run(c, 1)', 1],
    ['local int', task('const int=event+ctx.level;\nreturn int;'), 'run(c, 1)', 1],
    ['local T', task('const T=event+ctx.level;\nreturn T;'), 'run(c, 1)', 1],
    ['local int32_t', task('const int32_t=event+ctx.level;\nconst b:number=int32_t;\nreturn b;'), 'run(c, 1)', 1],
  ])
    await t.test(label, (t) => safeOrRejected(t, declaration, [[call, value]]));
});
