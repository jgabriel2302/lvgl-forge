'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { compile } = require('../src/compiler.cjs');

const MAX = 2147483647;
const MIN = -2147483648;
const source =
  "import { useLevel } from './services/level.ts'; export default function App(){const {level,setLevel}=useLevel(); return <screen><button onClick={()=>setLevel(4)}>Set</button></screen>}";
const files = {
  'services/driver.c': '#include <stdint.h>\nvoid move(void *ctx,int32_t d){*(int32_t*)ctx+=d;}',
};

function service(declarations, rules = ['step']) {
  return [
    "importNative('./driver.c',{delta:{'motor.move':'move'},policy:{" +
      rules.map((name) => name + ':' + name).join(',') +
      '}});',
    "export function useLevel(){const [level,setLevel]=useStorage('level',0);return {level,setLevel};}",
    declarations,
  ].join('\n');
}
function build(declarations, rules) {
  const ts = service(declarations, rules);
  return compile(
    source,
    (key) => (key === 'services/level.ts' ? ts : files[key]),
    path.resolve('index.tsx'),
    { modular: true },
  ).modules;
}
function step(body, params = 'n:number', result = ':number') {
  return 'export function step(' + params + ')' + result + '{' + body + '}';
}
function emitted(declarations, name = 'step') {
  const header = build(declarations, [name])['native_policy.h'];
  const start = header.search(new RegExp('static inline \\w+ forge_rule_' + name + '\\('));
  assert.notEqual(start, -1, 'missing rule ' + name);
  return header.slice(start, header.indexOf('\n#endif', start));
}
function inOrder(text, parts) {
  let at = -1;
  for (const part of parts) {
    const next = text.indexOf(part, at + 1);
    assert.ok(next > at, 'expected ' + part + ' in order in:\n' + text);
    at = next;
  }
}
function rejects(declarations, pattern = /\S/) {
  let error;
  try {
    build(declarations);
  } catch (caught) {
    error = caught;
  }
  assert.ok(error, 'expected a diagnostic for: ' + declarations);
  assert.ok(
    !['TypeError', 'ReferenceError', 'RangeError'].includes(error.name),
    'internal error for: ' + declarations + '\n' + error.stack,
  );
  assert.match(error.message, pattern, declarations);
  return error;
}
function locals(count) {
  return Array.from({ length: count }, (_, i) => 'const v' + i + '=n+' + i + ';').join('');
}
function guards(count) {
  return Array.from({ length: count }, (_, i) => 'if(n===' + i + ')return ' + i + ';').join('');
}
function parameters(count) {
  return Array.from({ length: count }, (_, i) => 'a' + i + ':number').join(',');
}

test('single return policies keep their exact one line output', () => {
  assert.equal(
    emitted(step('return Math.min(n*2,100);')),
    'static inline int32_t forge_rule_step(int32_t p0) { return forge_policy_min(forge_policy_bound((int64_t)(p0) * (2)), 100); }',
  );
  assert.equal(
    emitted(step('return n>0;', 'n:number', ':boolean')),
    'static inline bool forge_rule_step(int32_t p0) { return (p0 > 0); }',
  );
});

test('locals and guards are emitted in source order with their types', () => {
  const text = emitted(
    step(
      'const twice=n*2;if(twice>10)return 10;const low:boolean=n<0;const spare=7;if(low){return 0;}return twice;',
    ),
  );
  inOrder(text, [
    'const int32_t l0 = ',
    'if (',
    'return 10;',
    'const bool l1 = ',
    'const int32_t l2 = 7;',
    'if (',
    'return 0;',
    'return l0;',
  ]);
  inOrder(text, ['const int32_t l2 = 7;', '(void)l2;']);
  assert.doesNotMatch(text, /\(void\)l[01];/);
  assert.equal(text.match(/\bif \(/g).length, 2);
});

test('the manifest keeps the public policy entry shape', () => {
  const modules = build(step('const a=n+1;if(a>3)return 3;return a;'));
  const [policy, ...rest] = JSON.parse(modules['native.json']).policies;
  assert.equal(rest.length, 0);
  assert.deepEqual(Object.keys(policy).sort(), [
    'file',
    'key',
    'line',
    'native',
    'output',
    'params',
    'symbol',
  ]);
  assert.deepEqual(policy.params, ['number']);
  assert.equal(policy.output, 'number');
  assert.equal(policy.line, 3);
});

test('accepted bodies cover declaration lists, annotations, math and limits', () => {
  inOrder(emitted(step('const a=1,b=2;return n+a+b;')), ['l0 = 1;', 'l1 = 2;']);
  emitted(step('const a:number=n;const b:boolean=a>1;if(b){return a;}return 0;'));
  inOrder(emitted(step('const a=n/2;return Math.max(a,Math.min(n,3));')), [
    'forge_policy_div(',
    'forge_policy_max(l0, forge_policy_min(',
  ]);
  const wide = emitted(
    step(
      Array.from({ length: 16 }, (_, i) => 'const v' + i + '=a' + (i % 12) + ';').join('') +
        'return v0+v15;',
      parameters(12),
    ),
  );
  assert.match(wide, /int32_t p11\)/);
  assert.match(wide, /const int32_t l15 = p3;/);
  const long = emitted(step(locals(16) + guards(15) + 'return n;'));
  assert.equal(long.match(/\bif \(/g).length, 15);
});

test('helper calls stay unsupported in single return and multi statement policies', () => {
  const helper = 'export function half(v:number):number{return v/2;}\n';
  for (const body of ['return half(n);', 'const a=half(n);return a;'])
    rejects(helper + step(body), /Expected a nonrecursive single-return helper/);
});

test('policy bodies accept the smallest int32 literal', () => {
  emitted(step('const low=-2147483648;if(n===low)return -2147483648;return n;'));
});

test('unsupported statements and declarations are rejected', () => {
  for (const body of [
    'let a=1;return a;',
    'var a=1;return a;',
    'const a:number;return n;',
    'const {a}=n;return a;',
    'const [a]=n;return a;',
    'if(n>1)return 1;else return 2;',
    'if(n>1){return 1;}else{return 2;}',
    'if(n>1){const a=1;return a;}return n;',
    'if(n>1){if(n>2)return 2;}return n;',
    'if(n>1){}return n;',
    '{return n;}',
    'for(;;){}return n;',
    'for(const a of [1]){}return n;',
    'while(n>1){}return n;',
    'do{}while(n>1);return n;',
    'n=2;return n;',
    'const a=1;a=2;return a;',
    'n++;return n;',
    'if(n>1)return;return n;',
    'const a=1;return;',
    'const a=1;',
    'if(n>1)return 1;',
    '',
    'return n;return 1;',
    'return n;const a=1;',
    'const a=1;const a=2;return a;',
    'const n=1;return n;',
  ])
    rejects(step(body));
  rejects('export async function step(n:number){const a=n;return a;}');
});

test('locals are visible only after their declaration', () => {
  const before = /used before declaration/;
  rejects(step('const a=b;const b=1;return a;'), before);
  rejects(step('const a=a+1;return a;'), before);
  rejects(step('if(a>1)return 1;const a=n;return a;'), before);
  const later = 'export function later(v:number):number{return v;}\n';
  rejects(later + step('const a=later;const later=1;return a;'), before);
  rejects(later + step('const later=later;return later;'), before);
  rejects(step('const a=level;const level=1;return a;'), before);
});

test('calls through local names and outside state are rejected', () => {
  const scalarCall = /scalar|local|binding|call/i;
  rejects(step('const Math=1;return Math.min(n,1);'), scalarCall);
  rejects(
    'export function half(v:number):number{return v/2;}\n' + step('const half=1;return half(n);'),
    scalarCall,
  );
  rejects(step('const a=level;return a;'));
  rejects(step('const a=missing;return a;'));
  rejects(step('const a=missing(n);return a;'));
  rejects(step('if(missing)return 1;return n;'));
});

test('limits reject the first value past the boundary', () => {
  rejects(step(locals(17) + 'return n;'));
  rejects(step(locals(16) + guards(16) + 'return n;'));
  rejects(step('const a=a0;return a;', parameters(13)));
});

test('types are checked for parameters, locals, conditions and results', () => {
  rejects(step('const a=n;return a;', 'n:number,unused:string'));
  rejects(step('const a=n;return a;', 'n:number,unused'));
  const annotation = /Policy const type mismatch/;
  rejects(step('const a:boolean=n;return n;'), annotation);
  rejects(step('const a:number=n>1;return n;'), annotation);
  rejects(step('const a:string=n;return n;'), annotation);
  rejects(step('if(n)return 1;return n;'), /Expected a boolean policy condition/);
  const result = /Policy result type mismatch/;
  rejects(step('if(n>1)return true;return n;'), result);
  rejects(step('if(n>1)return true;return n;', 'n:number', ''), result);
  rejects(step('const a=n>1;return a;'), result);
  rejects(step('const a=n;return a;', 'n:number', ':boolean'), result);
});

test('numbers in multi statement bodies must fit int32', () => {
  const numbers = /Policy numbers must be 32-bit integers/;
  for (const body of [
    'const a=1.5;return a;',
    'const a=2147483648;return a;',
    'const a=-2147483649;return a;',
    'if(n>0.5)return 1;return n;',
    'if(n>1)return 4294967296;return n;',
    'const a=n;return a+2147483648;',
  ])
    rejects(step(body), numbers);
});

test('diagnostics name the service file and the offending line', () => {
  const error = rejects(
    'export function step(n:number):number{\n  const a=n;\n  const b:boolean=a;\n  return a;\n}',
    /Policy const type mismatch/,
  );
  assert.match(error.message, /services\/level\.ts:5\b/);
});

test('generated bodies agree with independent results in C99 and C++17', (t) => {
  const clamp = (v) => Math.max(MIN, Math.min(MAX, v));
  const inputs = [MIN, MIN + 1, -101, -100, -7, -1, 0, 1, 2, 3, 7, 10, 11, 99, 100, 101, MAX - 1, MAX];
  const rules = {
    order: [
      'number',
      'if(n>10)return 1;if(n>2)return 2;if(n>100)return 3;return 4;',
      (n) => (n > 10 ? 1 : n > 2 ? 2 : 4),
    ],
    chain: [
      'number',
      'const a=n+3;const b=a*2;if(b<0)return b;const c=b-a;return c;',
      (n) => {
        const a = clamp(n + 3);
        const b = clamp(a * 2);
        return b < 0 ? b : clamp(b - a);
      },
    ],
    truth: [
      'boolean',
      'const high=n>7;const low:boolean=n<-7;if(high||low)return !low;const zero=n===0;return zero;',
      (n) => (n > 7 ? true : n < -7 ? false : n === 0),
    ],
    saturate: [
      'number',
      'const up=n+2147483647;const down=n-2147483647;if(n>0)return up;if(n<0)return down;return -2147483647-1;',
      (n) => (n > 0 ? MAX : n < 0 ? MIN : MIN),
    ],
    divide: [
      'number',
      'if(n===0)return -1;const q=100/n;const r=100%n;return q*1000+r;',
      (n) => (n === 0 ? -1 : Math.trunc(100 / n) * 1000 + (100 % n)),
    ],
    unused: ['number', 'const spare=n*3;const flag=n>1;return 5;', () => 5],
  };
  const names = Object.keys(rules);
  const header = build(
    names
      .map((name) => 'export function ' + name + '(n:number):' + rules[name][0] + '{' + rules[name][1] + '}')
      .join('\n'),
    names,
  )['native_policy.h'];
  const cwd = fs.mkdtempSync(path.join(__dirname, '.policy-body-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  fs.writeFileSync(path.join(cwd, 'native_policy.h'), header);
  fs.writeFileSync(
    path.join(cwd, 'probe.c'),
    [
      '#include <stdio.h>',
      '#include "native_policy.h"',
      'int main(void) {',
      '  const int32_t in[] = {' + inputs.map((n) => (n === MIN ? 'INT32_MIN' : n)).join(', ') + '};',
      '  unsigned i;',
      '  for (i = 0; i < sizeof in / sizeof in[0]; i++) {',
      ...names.map((name) => '    printf("%ld\\n", (long)forge_rule_' + name + '(in[i]));'),
      '  }',
      '  return 0;',
      '}',
      '',
    ].join('\n'),
  );
  const expected = inputs.flatMap((n) =>
    names.map((name) => name + '(' + n + ')=' + (Number(rules[name][2](n)) + 0)),
  );
  const strict = ['-Wall', '-Wextra', '-Werror', '-pedantic'];
  for (const [compiler, flags] of [
    ['cc', ['-std=c99']],
    ['c++', ['-std=c++17', '-x', 'c++']],
  ]) {
    const binary = path.join(cwd, compiler === 'cc' ? 'probe-c' : 'probe-cpp');
    execFileSync(compiler, [...strict, ...flags, 'probe.c', '-o', binary], { cwd, stdio: 'pipe' });
    const lines = execFileSync(binary, [], { cwd, encoding: 'utf8' }).trim().split('\n');
    const actual = lines.map(
      (value, i) =>
        names[i % names.length] + '(' + inputs[Math.floor(i / names.length)] + ')=' + value,
    );
    assert.deepEqual(actual, expected, compiler);
  }
});
