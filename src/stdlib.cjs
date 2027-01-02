'use strict';
// Compile worker-only helpers into plain functions. No module loader in firmware.
const ts = require('typescript');
const api = {
  'forge:hardware': Object.keys(require('./hardware.cjs').api),
  'forge:math': ['clamp', 'min', 'max', 'abs'],
  'forge:tasks': ['Task'],
  'forge:service': [
    'useService',
    'persist',
    'ForgeService',
    'definePolicies',
    'ForgeRules',
    'ForgeWorkflow',
    'ForgeWorker',
  ],
  'forge:text': ['normalizeText'],
  'forge:packet': ['u8', 'u16le', 'u32le', 'matchBytes', 'latinText', 'textEquals'],
  'forge:fs': ['readFile', 'writeFile', 'rename', 'unlink'],
  'forge:path': ['join'],
  'forge:http': ['defineHttp', 'get', 'Request', 'RequestInit', 'Response', 'fetch'],
  'forge:json': ['defineJson', 'selectJson', 'selectedText'],
  'forge:buffer': ['byteLength', 'hasPrefix', 'hasSuffix'],
  'forge:stream': ['appendChunk', 'ByteStream'],
  'forge:events': ['dispatch', 'useChannel'],
};
function collect(mod, native, fail) {
  const names = new Set();
  for (const stmt of mod.statements) {
    if (!ts.isImportDeclaration(stmt) || !stmt.moduleSpecifier.text.startsWith('forge:')) continue;
    const allowed = api[stmt.moduleSpecifier.text],
      c = stmt.importClause;
    if (
      !allowed ||
      !c ||
      c.isTypeOnly ||
      c.name ||
      stmt.attributes ||
      !ts.isNamedImports(c.namedBindings || stmt) ||
      !c.namedBindings.elements.length
    )
      fail(stmt, 'Expected named Forge library imports');
    for (const entry of c.namedBindings.elements) {
      const name = entry.name.text;
      if (
        entry.propertyName ||
        (entry.isTypeOnly &&
          !['Task', 'ByteStream', 'RequestInit', 'Request', 'Response'].includes(name)) ||
        !allowed.includes(name) ||
        names.has(name)
      )
        fail(entry, 'Unknown or duplicate Forge import');
      names.add(name);
    }
    native.libraries.push({
      file: mod.fileName,
      module: stmt.moduleSpecifier.text,
      names: c.namedBindings.elements.map((e) => e.name.text),
    });
  }
  return names;
}
function worker(fn, names, items, fail) {
  if (
    !ts.isFunctionDeclaration(fn) ||
    !fn.body ||
    ![...names].some((n) => api['forge:fs'].includes(n) || n === 'join')
  )
    return;
  const intrinsic = (x) =>
    ts.isCallExpression(x) &&
    ts.isIdentifier(x.expression) &&
    names.has(x.expression.text) &&
    (api['forge:fs'].includes(x.expression.text) || x.expression.text === 'join');
  let found = false;
  function visit(x) {
    if (intrinsic(x)) found = true;
    else ts.forEachChild(x, visit);
  }
  visit(fn.body);
  if (!found) return;
  const name = fn.name.text,
    stmt = fn.body.statements[0];
  if (
    !/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(name) ||
    items.some((i) => i.name === name) ||
    items.length >= 64 ||
    fn.parameters.length > 12 ||
    fn.typeParameters ||
    fn.asteriskToken ||
    fn.modifiers.some((m) => m.kind !== ts.SyntaxKind.ExportKeyword) ||
    fn.body.statements.length !== 1 ||
    !ts.isReturnStatement(stmt) ||
    !stmt.expression
  )
    fail(fn, 'Expected unique synchronous file helper with one return');
  const params = fn.parameters.map((p) => {
    const type = p.type?.getText();
    if (
      !ts.isIdentifier(p.name) ||
      p.questionToken ||
      p.dotDotDotToken ||
      p.initializer ||
      !['string', 'Uint8Array'].includes(type)
    )
      fail(p, 'Expected string or Uint8Array');
    return { name: p.name.text, type };
  });
  if (new Set(params.map((p) => p.name)).size !== params.length)
    fail(fn, 'Duplicate worker parameter');
  function scalar(x, type) {
    if (
      type === 'string' &&
      ts.isStringLiteral(x) &&
      /^[a-zA-Z0-9_.-]{1,63}$/.test(x.text) &&
      !['.', '..'].includes(x.text)
    )
      return { literal: x.text };
    const index = params.findIndex(
      (p) => ts.isIdentifier(x) && p.name === x.text && p.type === type,
    );
    if (index < 0) fail(x, 'Expected ' + type + ' argument');
    return { index };
  }
  let count = 0;
  function lower(x) {
    if (++count > 40) fail(x, 'Too many file operations');
    if (ts.isParenthesizedExpression(x)) return lower(x.expression);
    if (ts.isBinaryExpression(x) && ['&&', '||'].includes(x.operatorToken.getText())) {
      const left = lower(x.left),
        right = lower(x.right);
      if (left.op === 'join' || right.op === 'join') fail(x, 'Expected boolean file operations');
      return { op: x.operatorToken.getText(), left, right };
    }
    if (!intrinsic(x) || x.questionDotToken || x.typeArguments)
      fail(x, 'Expected imported file or path operation');
    const op = x.expression.text,
      args = x.arguments;
    if (op === 'join') {
      if (args.length < 2 || args.length > 8) fail(x, 'join needs a root and 1-7 segments');
      return { op, parts: args.map((a) => scalar(a, 'string')) };
    }
    const n = op === 'unlink' ? 1 : 2;
    if (args.length !== n) fail(x, 'Invalid file operation arity');
    const paths = args.slice(0, op === 'rename' ? 2 : 1).map((a, slot) => {
      if (ts.isStringLiteral(a) || ts.isIdentifier(a))
        return { op: 'file', part: scalar(a, 'string') };
      const path = lower(a);
      if (path.op !== 'join') fail(a, 'File paths must use join');
      return { ...path, slot };
    });
    return { op, paths, ...(op.endsWith('File') ? { data: scalar(args[1], 'Uint8Array') } : {}) };
  }
  const body = lower(stmt.expression);
  if (fn.type && fn.type.getText() !== (body.op === 'join' ? 'string' : 'boolean'))
    fail(fn, 'Unexpected worker result');
  items.push({
    name,
    file: fn.getSourceFile().fileName,
    line: fn.getSourceFile().getLineAndCharacterOfPosition(fn.getStart()).line + 1,
    params,
    body,
  });
}
function generate(items, quote) {
  const paths = (node) =>
    node.left ? [...paths(node.left), ...paths(node.right)] : node.paths || [node];
  const usesJoin = items.some((i) => paths(i.body).some((p) => p.op === 'join'));
  const lines = [
    `#ifndef FORGE_IO_H
#define FORGE_IO_H
#include <stdint.h>
#include <stdbool.h>
#include <stddef.h>
#include <string.h>`,
  ];
  if (usesJoin)
    lines.push(`static inline bool forge_join_part(char *out, size_t cap, const char *part, bool root) {
  if (!out || !cap || !part || !*part) return false;
  size_t used = root ? 0 : strlen(out), n = strlen(part);
  if (!root && (strpbrk(part, "/\\\\:") || !strcmp(part, ".") || !strcmp(part, ".."))) return false;
  if (root) { while (n > 1 && part[n-1] == '/') --n; }
  bool slash = used && out[used-1] != '/';
  if (used >= cap || n >= cap - used - slash) return false;
  if (slash) out[used++] = '/';
  memcpy(out + used, part, n);
  out[used+n] = 0;
  return true;
}`);
  const usesFs = items.some((i) => i.body.op !== 'join');
  if (usesFs)
    lines.push(`typedef struct {
  void *ctx;
  bool (*readFile)(void *, const char *, uint8_t *, size_t);
  bool (*writeFile)(void *, const char *, const uint8_t *, size_t);
  bool (*rename)(void *, const char *, const char *);
  bool (*unlink)(void *, const char *);
} forge_fs_t;`);
  const ref = (a) => (a.literal ? quote(a.literal) : 'p' + a.index);
  function join(node, buf, size) {
    return node.parts
      .map(
        (a, i) => 'forge_join_part(' + buf + ', ' + size + ', ' + ref(a) + ', ' + (i === 0) + ')',
      )
      .join(' &&\n      ');
  }
  for (const i of items) {
    const pathOnly = i.body.op === 'join';
    const params = i.params.map((p, n) =>
      p.type === 'string' ? 'const char *p' + n : 'uint8_t *p' + n + ', size_t len' + n,
    );
    const scratch = [0, 1].filter((n) =>
      paths(i.body).some((p) => p.op === 'join' && p.slot === n),
    );
    function emit(node) {
      if (node.left) return '(' + emit(node.left) + ' ' + node.op + ' ' + emit(node.right) + ')';
      const checks = ['fs->' + node.op];
      const args = [
        'fs->ctx',
        ...node.paths.map((p, n) => {
          if (p.op === 'join') {
            checks.push(join(p, 'buf' + n, 'cap'));
            return 'buf' + n;
          }
          const file = ref(p.part);
          if (!p.part.literal)
            checks.push(
              file +
                ' && *' +
                file +
                ' && !strpbrk(' +
                file +
                ', "/\\\\:") && strcmp(' +
                file +
                ', ".") && strcmp(' +
                file +
                ', "..")',
            );
          return file;
        }),
      ];
      if (node.data) {
        checks.push('(' + ref(node.data) + ' || !len' + node.data.index + ')');
        args.push(ref(node.data), 'len' + node.data.index);
      }
      return (
        '(' +
        checks.join(' &&\n      ') +
        ' &&\n      fs->' +
        node.op +
        '(' +
        args.join(', ') +
        '))'
      );
    }
    const start = pathOnly
      ? ['char *out', 'size_t cap']
      : [
          'const forge_fs_t *fs',
          ...(scratch.length ? [...scratch.map((n) => 'char *buf' + n), 'size_t cap'] : []),
        ];
    lines.push(
      '// ' +
        i.file +
        ':' +
        i.line +
        ' ' +
        i.name +
        '(' +
        i.params.map((p) => p.name).join(', ') +
        ')',
      'static inline bool forge_io_' + i.name + '(' + start.concat(params).join(', ') + ') {',
      '  return ' + (pathOnly ? join(i.body, 'out', 'cap') : 'fs && ' + emit(i.body)) + ';',
      '}',
    );
  }
  return lines.concat('#endif', '').join('\n');
}
module.exports = { collect, worker, generate };
