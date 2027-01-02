'use strict';
// Native imports describe the boundary. The compiler never evaluates native source.
const ts = require('typescript');
const path = require('node:path').posix;
const kinds = {
  request: ['void', 'void *ctx, int32_t value, uint32_t token', 'ctx, value, token'],
  dispatch: ['void', 'void *ctx, const forge_item_t *item, const char *input', 'ctx, item, input'],
  delta: ['void', 'void *ctx, int32_t delta', 'ctx, delta'],
  textStorage: [
    'bool',
    'void *ctx, bool write, char *value, size_t capacity',
    'ctx, write, value, capacity',
  ],
  storage: ['bool', 'void *ctx, bool write, int32_t *value', 'ctx, write, value'],
  cancel: ['void', 'void *ctx, uint32_t token', 'ctx, token'],
};
const nativePath = /^(?:\.\/|(?:\.\.\/)+)(?:[\w-]+\/)*[\w-]+\.(?:c|h)$/;
const ident = /^[a-zA-Z][A-Za-z0-9_]{0,62}$/;
function registry(load) {
  const sources = new Set(),
    rows = [],
    keys = new Set(),
    policies = [];
  let bytes = 0;
  function parse(call, file, defs, logic, fail, service, pure = false) {
    const [spec, config] = call.arguments || [];
    const map = service ? call : pure ? spec : config;
    if (pure && (call.arguments.length !== 1 || call.typeArguments || call.questionDotToken))
      fail(call, 'Expected definePolicies(map)');
    if (!map || !ts.isObjectLiteralExpression(map) || !map.properties.length)
      fail(call, 'Expected nonempty binding map');
    let native = file;
    if (!service && !pure) {
      if (
        call.arguments.length !== 2 ||
        call.typeArguments ||
        call.questionDotToken ||
        !ts.isStringLiteral(spec) ||
        !nativePath.test(spec.text) ||
        !ts.isObjectLiteralExpression(map) ||
        !map.properties.length
      )
        fail(call, 'Expected importNative(relative .c or .h path, bindings)');
      native = path.join(path.dirname(file), spec.text);
      if (native.startsWith('../')) fail(spec, 'Native import leaves the project directory');
      if (!sources.has(native)) {
        let text;
        try {
          text = load?.(native);
        } catch {
          fail(spec, 'Cannot read native module ' + native);
        }
        if (
          typeof text !== 'string' ||
          (bytes += Buffer.byteLength(text)) > 2000000 ||
          sources.size >= 64
        )
          fail(spec, 'Missing or oversized native module ' + native);
        sources.add(native);
      }
    }
    const seen = new Set();
    const groups = pure ? [{ name: { text: 'policy' }, initializer: map }] : map.properties;
    for (const prop of groups) {
      const kind = prop.name?.text;
      if (
        (!pure && !ts.isPropertyAssignment(prop)) ||
        (service && kind === 'policy') ||
        seen.has(kind) ||
        !(kind === 'policy' || Object.hasOwn(kinds, kind))
      )
        fail(prop, 'Invalid native binding group');
      seen.add(kind);
      function add(key, node) {
        const symbol = node.text;
        if (
          !/^[a-zA-Z_][\w.-]{0,63}$/.test(key) ||
          !ts.isStringLiteral(node) ||
          !ident.test(symbol) ||
          rows.length >= 128
        )
          fail(node, 'Invalid native key or function');
        if (keys.has(kind + ':' + key)) fail(node, 'Duplicate native binding ' + key);
        keys.add(kind + ':' + key);
        const line = node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1;
        if (service) {
          service.bind(symbol, kind, node);
          rows.push({
            file,
            line,
            kind,
            key,
            native,
            service: service.name,
            device: service.device,
            symbol: 'forge_task_' + service.name + '_' + symbol,
          });
        } else rows.push({ file, line, kind, key, native, symbol });
      }
      if (kind === 'cancel') {
        add(service ? service.name + 'Cancel' : prop.initializer.text || '', prop.initializer);
        continue;
      }
      if (!ts.isObjectLiteralExpression(prop.initializer) || !prop.initializer.properties.length)
        fail(prop, 'Expected nonempty binding map');
      for (const p of prop.initializer.properties) {
        if (!ts.isPropertyAssignment(p) || !(ts.isStringLiteral(p.name) || ts.isIdentifier(p.name)))
          fail(p, 'Expected literal native binding');
        const key = p.name.text;
        if (kind !== 'policy') {
          add(key, p.initializer);
          continue;
        }
        if (!ts.isIdentifier(p.initializer))
          fail(p, 'Expected unique policy and local exported function');
        addPolicy(key, defs.get(p.initializer.text), file, native, logic, fail, p);
      }
    }
  }
  function addPolicy(key, fn, file, native, logic, fail, node) {
    if (
      !ident.test(key) ||
      !fn ||
      !ts.isFunctionDeclaration(fn) ||
      keys.has('policy:' + key) ||
      policies.length >= 256
    )
      fail(node, 'Expected unique policy and local exported function');
    keys.add('policy:' + key);
    policies.push({
      file,
      native,
      key,
      symbol: fn.name.text,
      line: fn.getSourceFile().getLineAndCharacterOfPosition(fn.getStart()).line + 1,
      ...require('./policy-body.cjs').parse(fn, logic, fail),
    });
  }
  return {
    addPolicy,
    groups: [],
    parse,
    rows,
    policies,
    tasks: [],
    flows: [],
    json: [],
    http: [],
    libraries: [],
    workers: [],
  };
}

function policyHeader(policies) {
  const types = { number: 'int32_t', boolean: 'bool' };
  function emit(e) {
    if (e.param !== undefined) return 'p' + e.param;
    if (e.local !== undefined) return 'l' + e.local;
    if (!e.op) return String(e.value);
    const a = emit(e.a),
      b = e.b && emit(e.b);
    switch (e.op) {
      case '?':
        return '(' + a + ' ? ' + b + ' : ' + emit(e.c) + ')';
      case '!':
        return '(!' + a + ')';
      case 'neg':
        return 'forge_policy_bound(-(int64_t)(' + a + '))';
      case 'min':
      case 'max':
        return 'forge_policy_' + e.op + '(' + a + ', ' + b + ')';
      case '*':
      case '+':
      case '-':
        return 'forge_policy_bound((int64_t)(' + a + ') ' + e.op + ' (' + b + '))';
      case '/':
      case '%':
        return 'forge_policy_div(' + a + ', ' + b + ', ' + (e.op === '%') + ')';
      default:
        return '(' + a + ' ' + e.op.replace('===', '==').replace('!==', '!=') + ' ' + b + ')';
    }
  }
  function emitBody(p) {
    if (!p.steps) return ' return ' + emit(p.body) + '; ';
    const used = new Set(),
      lines = [];
    function mark(e) {
      if (e.param !== undefined) used.add('p' + e.param);
      if (e.local !== undefined) used.add('l' + e.local);
      for (const child of [e.a, e.b, e.c]) if (child) mark(child);
    }
    for (const s of p.steps) {
      mark(s.value);
      if (s.cond) mark(s.cond);
    }
    mark(p.body);
    p.params.forEach((_, i) => {
      if (!used.has('p' + i)) lines.push('(void)p' + i + ';');
    });
    let locals = 0;
    for (const s of p.steps) {
      if (s.kind === 'const') {
        const id = 'l' + locals++;
        lines.push('const ' + types[s.type] + ' ' + id + ' = ' + emit(s.value) + ';');
        if (!used.has(id)) lines.push('(void)' + id + ';');
      } else {
        // Operators already carry parentheses. A second pair triggers -Wparentheses-equality.
        const cond = s.cond.op ? emit(s.cond) : '(' + emit(s.cond) + ')';
        lines.push('if ' + cond + ' return ' + emit(s.value) + ';');
      }
    }
    lines.push('return ' + emit(p.body) + ';');
    return '\n  ' + lines.join('\n  ') + '\n';
  }
  return [
    '#ifndef FORGE_NATIVE_POLICY_H',
    '#define FORGE_NATIVE_POLICY_H',
    '#include <stdint.h>',
    '#include <stdbool.h>',
    'static inline int32_t forge_policy_bound(int64_t v) { return v>INT32_MAX ? INT32_MAX : v<INT32_MIN ? INT32_MIN : (int32_t)v; }',
    'static inline int32_t forge_policy_min(int32_t a,int32_t b) { return a<b?a:b; }',
    'static inline int32_t forge_policy_max(int32_t a,int32_t b) { return a>b?a:b; }',
    'static inline int32_t forge_policy_div(int32_t a,int32_t b,bool mod) { return !b?0:forge_policy_bound(mod?(int64_t)a%b:(int64_t)a/b); }',
    ...policies.map(
      (p) =>
        '// ' +
        p.file +
        ':' +
        p.line +
        ' ' +
        p.symbol +
        '\nstatic inline ' +
        types[p.body.type] +
        ' forge_rule_' +
        p.key +
        '(' +
        (p.params.map((t, i) => types[t] + ' p' + i).join(', ') || 'void') +
        ') {' +
        emitBody(p) +
        '}',
    ),
    '#endif',
    '',
  ].join('\n');
}
function generate(
  {
    rows,
    policies,
    groups = [],
    tasks = [],
    flows = [],
    json = [],
    workers = [],
    libraries = [],
    http = [],
  },
  root,
  quote,
) {
  const out = [
    '#pragma once',
    '#include "ui.h"',
    '#include "native_policy.h"',
    '#include <string.h>',
  ];
  if (rows.some((r) => r.service)) out.push('#include "forge_tasks.h"');
  const declared = new Map(),
    headers = new Set();
  for (const r of rows) {
    const [ret, args] = kinds[r.kind];
    if (declared.has(r.symbol) && declared.get(r.symbol) !== r.native + args)
      throw Error('Conflicting native symbol ' + r.symbol);
    if (declared.has(r.symbol)) continue;
    declared.set(r.symbol, r.native + args);
    if (r.service) continue;
    if (r.native.endsWith('.h')) headers.add(r.native);
    else
      out.push(
        '#ifdef __cplusplus',
        'extern "C"',
        '#endif',
        ret + ' ' + r.symbol + '(' + args + ');',
      );
  }
  for (const name of headers) out.push('#include "../' + name + '"');
  for (const [kind, [ret, args, pass]] of Object.entries(kinds)) {
    const bindings = rows.filter((r) => r.kind === kind);
    if (!bindings.length) continue;
    if (kind === 'dispatch' && !root.data) throw Error('Native dispatch requires data bindings');
    if (['request', 'cancel', 'storage', 'textStorage'].includes(kind) && !root.application)
      throw Error('Native ' + kind + ' requires application logic');
    out.push(
      'static inline ' +
        ret +
        ' forge_native_' +
        kind +
        '(' +
        (kind === 'cancel' ? args : args.replace('void *ctx,', 'void *ctx, const char *name,')) +
        ') {',
    );
    for (const r of bindings) {
      if (kind === 'request' && !root.application.services.some((m) => m.key === r.key))
        throw Error('No matching async service for ' + r.key);
      out.push('  // ' + r.file + ':' + r.line + ' -> ' + r.native);
      let call = r.symbol + '(' + pass + ');';
      if (r.service) {
        const input = {
          dispatch: ', item, input',
          delta: '',
          request: ', token',
          cancel: ', token',
          storage: ', value',
          textStorage: ', value, capacity',
        }[kind];
        const arg = {
          dispatch: '',
          delta: ', delta',
          request: ', value',
          cancel: '',
          storage: ', write',
          textStorage: ', write',
        }[kind];
        call =
          'auto &&port = ' +
          (r.device ? 'forge_device' : 'forge_service_' + r.service) +
          '(ctx' +
          input +
          '); ' +
          (ret === 'bool' ? 'return ' : '') +
          r.symbol +
          '(port' +
          arg +
          ');';
      }
      if (kind === 'cancel') out.push('  { ' + call + ' }');
      else
        out.push(
          '  if (!strcmp(name, "' +
            r.key +
            '")) { ' +
            (ret === 'bool' ? (r.service ? call : 'return ' + call) : call + ' return;') +
            ' }',
        );
    }
    if (ret === 'bool') out.push('  return false;');
    out.push('}');
  }
  if (rows.some((r) => r.kind === 'request'))
    for (const method of root.application.services)
      if (!rows.some((r) => r.kind === 'request' && r.key === method.key))
        throw Error('Missing native request for ' + method.key);
  return {
    ...(tasks.length ? { 'forge_tasks.h': require('./tasks.cjs').generate(tasks, policies) } : {}),
    ...require('./worker.cjs').generate({ flows, json, http }, quote),
    ...(workers.length ? { 'forge_io.h': require('./stdlib.cjs').generate(workers, quote) } : {}),
    ...(http.length ? { 'forge_http.h': require('./http.cjs').generate(http, quote, flows) } : {}),
    ...(rows.length || policies.length
      ? { 'native.h': out.join('\n') + '\n', 'native_policy.h': policyHeader(policies) }
      : {}),
    'native.json':
      JSON.stringify(
        {
          version: 1,
          bindings: rows,
          ...(groups.length ? { groups } : {}),
          libraries,
          flows,
          json,
          workers,
          ...(http.length
            ? {
                http: http.map(({ body, headers, ...spec }) => ({
                  ...spec,
                  headers: headers.map(([key]) => key),
                  ...(body === undefined ? {} : { bodyBytes: Buffer.byteLength(body) }),
                })),
              }
            : {}),
          policies: policies.map(({ body, steps, ...p }) => ({ ...p, output: body.type })),
        },
        null,
        2,
      ) + '\n',
  };
}
// Look up only literal bindings in the active statement. No build is required.
function definition(text, offset, file, load) {
  if (!text.includes('importNative') || file.startsWith('../')) return;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const statement = source.statements.find((s) => s.getStart() <= offset && offset < s.end);
  if (!statement || !ts.isExpressionStatement(statement)) return;
  const call = statement.expression;
  if (
    !ts.isCallExpression(call) ||
    !ts.isIdentifier(call.expression) ||
    call.expression.text !== 'importNative'
  )
    return;
  const [spec, map] = call.arguments;
  if (
    !spec ||
    !ts.isStringLiteral(spec) ||
    !nativePath.test(spec.text) ||
    !map ||
    !ts.isObjectLiteralExpression(map)
  )
    return;
  const target = path.join(path.dirname(file), spec.text);
  if (target.startsWith('../')) return;
  let symbol;
  if (offset < spec.getStart() || offset >= spec.end) {
    for (const group of map.properties) {
      if (!ts.isPropertyAssignment(group) || !Object.hasOwn(kinds, group.name.text)) continue;
      const entries = ts.isObjectLiteralExpression(group.initializer)
        ? group.initializer.properties
        : [group];
      const match = entries.find((e) => e.getStart() <= offset && offset < e.end);
      if (match && ts.isPropertyAssignment(match) && ts.isStringLiteral(match.initializer))
        symbol = match.initializer.text;
    }
    if (!symbol || !ident.test(symbol)) return;
  }
  const body = load(target);
  if (typeof body !== 'string') return;
  const line = symbol
    ? body.split('\n').findIndex((s) => new RegExp('\\b' + symbol + '\\s*\\(').test(s))
    : 0;
  if (line >= 0) return { target, line };
}
module.exports = { registry, generate, definition };
