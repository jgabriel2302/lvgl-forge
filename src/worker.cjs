'use strict';
// Bounded worker expressions. The platform owns execution, cancellation and all storage.
const ts = require('typescript');
const typedJson = require('./typed-json.cjs');
const id = /^[a-zA-Z][a-zA-Z0-9_]{0,47}$/;
const at = (node) => ({
  file: node.getSourceFile().fileName,
  line: node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1,
});
function schema(call, names, items, fail) {
  const [key, opts] = call.arguments;
  if (
    !names.has('defineJson') ||
    call.typeArguments ||
    call.questionDotToken ||
    call.arguments.length !== 2 ||
    !ts.isStringLiteral(key) ||
    !id.test(key.text) ||
    !ts.isObjectLiteralExpression(opts) ||
    items.some((i) => i.name === key.text) ||
    items.length >= 32
  )
    fail(call, 'Expected unique defineJson(name, options)');
  const values = Object.create(null);
  const field = (n) => ts.isStringLiteral(n) && /^[\w.-]{1,63}$/.test(n.text);
  for (const p of opts.properties) {
    if (
      !ts.isPropertyAssignment(p) ||
      !ts.isIdentifier(p.name) ||
      Object.hasOwn(values, p.name.text)
    )
      fail(p, 'Expected distinct JSON options');
    const k = p.name.text,
      x = p.initializer;
    if (k === 'list' && field(x)) values.list = x.text;
    else if (
      k === 'fields' &&
      ts.isArrayLiteralExpression(x) &&
      x.elements.length >= 1 &&
      x.elements.length <= 8 &&
      x.elements.every(field)
    )
      values.fields = x.elements.map((e) => e.text);
    else if (
      k === 'first' &&
      [ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword].includes(x.kind)
    )
      values.first = x.kind === ts.SyntaxKind.TrueKeyword;
    else if (
      k === 'range' &&
      ts.isArrayLiteralExpression(x) &&
      x.elements.length === 3 &&
      field(x.elements[0]) &&
      x.elements
        .slice(1)
        .every((e) => ts.isNumericLiteral(e) && /^\d+$/.test(e.text) && +e.text <= 2147483647) &&
      +x.elements[1].text <= +x.elements[2].text
    )
      values.range = [x.elements[0].text, +x.elements[1].text, +x.elements[2].text];
    else fail(p, 'Invalid JSON option ' + k);
  }
  if (!values.list || !values.fields || new Set(values.fields).size !== values.fields.length)
    fail(opts, 'Expected JSON list and unique string fields');
  items.push({ ...at(call), name: key.text, ...values });
}
function parse(fn, names, items, fail) {
  if (!ts.isFunctionDeclaration(fn) || !fn.body) return;
  if (
    [...names].some((n) =>
      ['u8', 'u16le', 'u32le', 'matchBytes', 'latinText', 'textEquals'].includes(n),
    ) &&
    require('./packet.cjs').parse(fn, names, items, fail)
  )
    return;
  const ops = [
    'normalizeText',
    'get',
    'fetch',
    'selectJson',
    'selectedText',
    'appendChunk',
    'hasPrefix',
    'hasSuffix',
    'byteLength',
  ];
  let found = false;
  function visit(x) {
    if (
      ts.isCallExpression(x) &&
      ts.isIdentifier(x.expression) &&
      ops.includes(x.expression.text) &&
      names.has(x.expression.text)
    )
      found = true;
    else ts.forEachChild(x, visit);
  }
  visit(fn.body);
  if (!found) return;
  const name = fn.name.text,
    stmt = fn.body.statements.at(-1),
    async = fn.modifiers.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
  if (
    !id.test(name) ||
    items.some((i) => i.name === name) ||
    items.length >= 64 ||
    fn.parameters.length > 12 ||
    fn.typeParameters ||
    fn.asteriskToken ||
    fn.modifiers.some(
      (m) => ![ts.SyntaxKind.ExportKeyword, ts.SyntaxKind.AsyncKeyword].includes(m.kind),
    ) ||
    (!async && fn.body.statements.length !== 1) ||
    !stmt ||
    !ts.isReturnStatement(stmt) ||
    !stmt.expression
  )
    fail(fn, 'Expected unique worker with a single return');
  if (names.has('normalizeText')) {
    const normalizer = typedJson.normalizer(fn, fail);
    if (normalizer) {
      items.push({ ...at(fn), name, async, params: [], steps: [], normalizer });
      return;
    }
  }
  const params = fn.parameters.map((p) => {
    const type = p.type?.getText();
    if (
      !ts.isIdentifier(p.name) ||
      names.has(p.name.text) ||
      p.initializer ||
      p.questionToken ||
      p.dotDotDotToken ||
      !(async ? ['string', 'Uint8Array'] : ['Uint8Array', 'ByteStream']).includes(type)
    )
      fail(p, 'Invalid worker parameter');
    return { name: p.name.text, type };
  });
  if (new Set(params.map((p) => p.name)).size !== params.length)
    fail(fn, 'Duplicate worker parameter');
  function param(x, type) {
    const index = params.findIndex(
      (p) => ts.isIdentifier(x) && p.name === x.text && p.type === type,
    );
    if (index < 0) fail(x, 'Expected ' + type + ' worker argument');
    return index;
  }
  const steps = [];
  let response,
    result = 'boolean';
  const binding = (x) => ts.isIdentifier(x) && x.text === response;
  function capture(x) {
    if (
      !ts.isAwaitExpression(x) ||
      !ts.isCallExpression(x.expression) ||
      x.expression.expression.getText() !== 'fetch'
    )
      fail(x, 'Expected await fetch(request)');
    lower(x);
    steps.at(-1).capture = true;
  }
  function responseOp(x) {
    const value = ts.isAwaitExpression(x) ? x.expression : x;
    const call = ts.isCallExpression(value);
    const member = call ? value.expression : value;
    if (
      !ts.isPropertyAccessExpression(member) ||
      member.questionDotToken ||
      value.questionDotToken ||
      value.typeArguments
    )
      return false;
    const name = member.name.text;
    if (!binding(member.expression)) {
      if (!ts.isParenthesizedExpression(member.expression) || !async) return false;
      capture(member.expression.expression);
      response = undefined;
    }
    if (!call && x === value && name === 'ok') {
      steps.push({ op: 'ok' });
      return true;
    }
    if (!call && x === value && ['status', 'statusCode'].includes(name)) {
      result = 'number';
      return true;
    }
    if (call && ['text', 'body', 'json'].includes(name)) {
      const a = value.arguments;
      if (name === 'json' && a.length) {
        if (!ts.isStringLiteral(a[0]) || !id.test(a[0].text))
          fail(value, 'Expected JSON schema name');
        steps.push({
          op: 'selectJson',
          key: a[0].text,
          args: a.slice(1).map((v) => param(v, 'string')),
        });
      } else {
        if (a.length) fail(value, 'Response reader takes no arguments');
        result = { body: 'Uint8Array', text: 'string', json: 'unknown' }[name];
      }
      return true;
    }
    fail(x, 'Unsupported Response member');
  }
  function lower(x) {
    if (result !== 'boolean') fail(x, 'Response data must be returned last');
    if (steps.length >= 24) fail(x, 'Too many worker steps');
    if (ts.isParenthesizedExpression(x)) return lower(x.expression);
    if (
      ts.isBinaryExpression(x) &&
      x.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    ) {
      lower(x.left);
      lower(x.right);
      return;
    }
    if (
      ts.isBinaryExpression(x) &&
      ts.isPropertyAccessExpression(x.left) &&
      binding(x.left.expression) &&
      !x.left.questionDotToken &&
      ['status', 'statusCode'].includes(x.left.name.text) &&
      ts.isNumericLiteral(x.right) &&
      /^[1-5][0-9]{2}$/.test(x.right.getText())
    ) {
      const cmp = new Map([
        ['===', '=='],
        ['!==', '!='],
        ['<', '<'],
        ['>', '>'],
        ['<=', '<='],
        ['>=', '>='],
      ]).get(x.operatorToken.getText());
      if (!cmp) fail(x, 'Expected HTTP status comparison');
      steps.push({ op: 'status', cmp, code: +x.right.text });
      return;
    }
    if (binding(x)) {
      result = 'Response';
      return;
    }
    if (responseOp(x)) return;
    const awaited = ts.isAwaitExpression(x),
      c = awaited ? x.expression : x;
    if (
      !ts.isCallExpression(c) ||
      c.typeArguments ||
      c.questionDotToken ||
      !ts.isIdentifier(c.expression) ||
      !names.has(c.expression.text)
    )
      fail(x, 'Expected imported worker call');
    const op = c.expression.text,
      a = c.arguments;
    const request = op === 'get' || op === 'fetch';
    if (request !== awaited) fail(x, 'Use await for get() or fetch()');
    if (async && (request || op === 'selectJson')) {
      const previous = steps.at(-1)?.op;
      const value = (v) => {
        if (
          request &&
          ts.isCallExpression(v) &&
          v.expression.getText() === 'selectedText' &&
          names.has('selectedText') &&
          !v.arguments.length &&
          !v.questionDotToken &&
          !v.typeArguments &&
          previous === 'selectJson'
        )
          return -1;
        return param(v, 'string');
      };
      if (op === 'fetch') {
        if (
          !a.length ||
          a.length > 2 ||
          !ts.isIdentifier(a[0]) ||
          locals.has(a[0].text) ||
          params.some((p) => p.name === a[0].text)
        )
          fail(x, 'Expected fetch(request, {params, body})');
        function properties(node) {
          if (!ts.isObjectLiteralExpression(node)) fail(node, 'Expected literal fetch options');
          const result = new Map();
          for (const p of node.properties) {
            if (
              !(ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) ||
              p.objectAssignmentInitializer ||
              !ts.isIdentifier(p.name) ||
              result.has(p.name.text)
            )
              fail(p, 'Expected distinct named fetch options');
            result.set(p.name.text, p.initializer || p.name);
          }
          return result;
        }
        const options = a[1] ? properties(a[1]) : new Map();
        for (const k of options.keys())
          if (!['params', 'body'].includes(k)) fail(x, 'Unknown fetch option ' + k);
        const named = options.has('params') ? properties(options.get('params')) : new Map();
        const keys = Array.from(named.keys()),
          args = Array.from(named.values(), value);
        const payload = options.get('body');
        let body;
        if (payload) {
          body = params.findIndex((p) => ts.isIdentifier(payload) && p.name === payload.text);
          if (body < 0) fail(payload, 'Expected a string or Uint8Array body parameter');
        }
        response = undefined;
        steps.push({ op, key: a[0].text, keys, args, body });
        return;
      }
      if (
        !a.length ||
        !ts.isStringLiteral(a[0]) ||
        !id.test(a[0].text) ||
        (op === 'selectJson' && !['get', 'fetch'].includes(previous))
      )
        fail(x, 'Expected named GET or JSON selection after a request');
      if (op === 'get') response = undefined;
      steps.push({ op, key: a[0].text, args: a.slice(1).map(value) });
      return;
    }
    if (!async && op === 'appendChunk' && a.length === 2) {
      steps.push({ op, index: param(a[0], 'ByteStream'), data: param(a[1], 'Uint8Array') });
      return;
    }
    if (
      !async &&
      ['hasPrefix', 'hasSuffix'].includes(op) &&
      a.length === 2 &&
      ts.isArrayLiteralExpression(a[1]) &&
      a[1].elements.length > 0 &&
      a[1].elements.length <= 64 &&
      a[1].elements.every(
        (v) => ts.isNumericLiteral(v) && Number.isInteger(+v.text) && +v.text <= 255,
      )
    ) {
      steps.push({
        op,
        index: param(a[0], 'Uint8Array'),
        bytes: a[1].elements.map((v) => +v.text),
      });
      return;
    }
    if (
      !async &&
      op === 'byteLength' &&
      a.length === 3 &&
      a
        .slice(1)
        .every(
          (v) => ts.isNumericLiteral(v) && Number.isInteger(+v.text) && +v.text <= 2147483647,
        ) &&
      +a[1].text <= +a[2].text
    ) {
      steps.push({ op, index: param(a[0], 'Uint8Array'), min: +a[1].text, max: +a[2].text });
      return;
    }
    fail(x, 'Invalid worker expression');
  }
  const locals = new Set();
  let guarded = false;
  for (const [pos, statement] of fn.body.statements.slice(0, -1).entries()) {
    if (response && ts.isIfStatement(statement)) {
      const test = statement.expression;
      const branch = statement.thenStatement;
      if (
        guarded ||
        statement.elseStatement ||
        !ts.isReturnStatement(branch) ||
        branch.expression?.getText() !== 'undefined'
      )
        fail(statement, 'Expected HTTP guard returning undefined');
      if (
        ts.isBinaryExpression(test) &&
        test.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken &&
        ts.isPropertyAccessExpression(test.left) &&
        binding(test.left.expression) &&
        ['statusCode', 'status'].includes(test.left.name.text) &&
        ts.isNumericLiteral(test.right) &&
        /^[1-5][0-9]{2}$/.test(test.right.getText())
      )
        steps.push({ op: 'status', cmp: '==', code: +test.right.text });
      else if (
        ts.isPrefixUnaryExpression(test) &&
        test.operator === ts.SyntaxKind.ExclamationToken &&
        ts.isPropertyAccessExpression(test.operand) &&
        binding(test.operand.expression) &&
        test.operand.name.text === 'ok'
      )
        steps.push({ op: 'ok' });
      else fail(test, 'Expected !response.ok or response.statusCode !== code');
      guarded = true;
      continue;
    }
    if (
      !ts.isVariableStatement(statement) ||
      statement.modifiers ||
      !(statement.declarationList.flags & ts.NodeFlags.Const) ||
      statement.declarationList.declarations.length !== 1
    )
      fail(statement, 'Expected const response = await fetch(request)');
    const d = statement.declarationList.declarations[0];
    if (
      !ts.isIdentifier(d.name) ||
      !d.initializer ||
      names.has(d.name.text) ||
      locals.has(d.name.text) ||
      params.some((p) => p.name === d.name.text)
    )
      fail(d, 'Expected unique Response binding');
    if (response) {
      const typed = typedJson.parse(
        fn,
        d,
        response,
        fn.body.statements.slice(pos + 1),
        params,
        fail,
      );
      if (typed) {
        const type = typed.outputs.length === 1 ? typed.outputs[0].type : null;
        if (
          fn.type &&
          (!type ||
            !['Promise<' + type + '>', 'Promise<' + type + '|undefined>'].includes(
              fn.type.getText().replace(/\s/g, ''),
            ))
        )
          fail(fn, 'JSON worker result type mismatch');
        items.push({ ...at(fn), name, async, params, steps, result: 'typed', typed });
        return;
      }
    }
    if (guarded || (d.type && d.type.getText() !== 'Response'))
      fail(d, 'Expected typed JSON binding');
    capture(d.initializer);
    if (steps.at(-1).key === d.name.text || locals.has(steps.at(-1).key))
      fail(d, 'Response shadows request');
    response = d.name.text;
    locals.add(response);
  }
  if (guarded) fail(stmt, 'Expected JSON binding after HTTP guard');
  if (fn.type?.getText() === 'Promise<Response>' && ts.isAwaitExpression(stmt.expression)) {
    capture(stmt.expression);
    result = 'Response';
  } else lower(stmt.expression);
  if (result !== 'boolean' && steps.some((s) => ['status', 'ok', 'selectJson'].includes(s.op)))
    fail(stmt, 'Return response data without boolean guards');
  if (steps.length > 24) fail(stmt, 'Too many worker steps');
  if (fn.type && fn.type.getText() !== (async ? 'Promise<' + result + '>' : 'boolean'))
    fail(fn, 'Expected ' + result + ' worker result');
  items.push({ ...at(fn), name, async, params, steps, result });
}
function generate({ flows, json, http }, quote) {
  const extra = flows.some((f) => f.packet)
    ? { 'forge_packet.h': require('./packet.cjs').generate(flows, quote).join('\n') }
    : {};
  flows = flows.filter((f) => !f.packet);
  if (!flows.length && !json.length) return extra;
  const lines = [
    '#ifndef FORGE_WORKERS_H',
    '#define FORGE_WORKERS_H',
    '#include <stdbool.h>',
    '#include <stdint.h>',
    '#include <stddef.h>',
    '#include <string.h>',
  ];
  const typed = flows.some((f) => f.typed);
  if (typed || json.length || flows.some((f) => f.result === 'unknown')) {
    lines.push(
      require('node:fs').readFileSync(
        require('node:path').join(__dirname, 'json-reader.h'),
        'utf8',
      ),
    );
    for (const j of json)
      lines.push(
        'static const forge_json_spec_t forge_json_' +
          j.name +
          ' = {' +
          quote(j.list) +
          ', {' +
          j.fields.map(quote).join(', ') +
          '}, ' +
          j.fields.length +
          ', ' +
          !!j.first +
          ', ' +
          (j.range ? quote(j.range[0]) + ', ' + j.range[1] + ', ' + j.range[2] : 'NULL, 0, 0') +
          '};',
      );
  }
  if (typed)
    lines.push(
      require('node:fs').readFileSync(
        require('node:path').join(__dirname, 'json-access.h'),
        'utf8',
      ),
    );
  if (typed || flows.some((f) => f.normalizer))
    lines.push(`static inline int forge_ascii_cmp(const char *a,const char *b,size_t n) {
    while(n--){
      int x=(unsigned char)*a++, y=(unsigned char)*b++;
      if(x>='A'&&x<='Z') x+=32;
      if(y>='A'&&y<='Z') y+=32;
      if(x!=y||!x) return x-y;
    }
    return 0;
  }`);
  for (const f of flows) if (f.normalizer) lines.push(...typedJson.emitText(f, quote));
  if (flows.some((f) => f.async)) {
    lines.push(
      '#include "forge_http.h"',
      'typedef struct { forge_http_client_t client; bool (*cancelled)(void *);' +
        (json.length
          ? ' char *value; size_t capacity; bool (*select)(void *, const forge_json_spec_t *, const char *const *, char *, size_t);'
          : '') +
        ' } forge_flow_t;',
    );
  }
  if (flows.some((f) => f.params.some((p) => p.type === 'ByteStream')))
    lines.push(`typedef struct { uint8_t *data; size_t capacity, used; } forge_stream_t;
static inline bool forge_append(forge_stream_t *stream, const uint8_t *data, size_t count) {
  if (!stream || !stream->data || stream->used > stream->capacity ||
      count > stream->capacity - stream->used || (count && !data)) return false;
  if (count) memmove(stream->data + stream->used, data, count);
  stream->used += count;
  return true;
}`);
  for (const f of flows) {
    if (f.normalizer) continue;
    const projection = f.typed && typedJson.generate(f, flows, quote);
    const params = f.params.map((p, n) =>
      p.type === 'string'
        ? 'const char *p' + n
        : p.type === 'ByteStream'
          ? 'forge_stream_t *p' + n
          : 'const uint8_t *p' + n + ', size_t len' + n,
    );
    if (projection) params.push(...projection.params);
    if (f.async) params.unshift('forge_flow_t *flow');
    const capture = f.steps.some((s) => s.capture);
    if (f.result === 'string') params.push('char *out', 'size_t capacity');
    if (f.result === 'Uint8Array') params.push('const uint8_t **out', 'size_t *size');
    if (f.result === 'unknown')
      params.push('forge_json_doc_t *out', 'jsmntok_t *tokens', 'unsigned capacity');
    if (f.result === 'Response') params.push('forge_http_response_t *out');
    if (f.result === 'number') params.push('int *out');
    lines.push(
      '// ' + f.file + ':' + f.line,
      'static inline bool forge_worker_' + f.name + '(' + params.join(', ') + ') {',
    );
    if (f.async) lines.push('  if (!flow) return false;');
    if (capture) lines.push('  forge_http_response_t response = {0, NULL, 0};');
    for (const [n, s] of f.steps.entries()) {
      if (s.op === 'ok') {
        lines.push(
          '  if (response.status_code < 200 || response.status_code >= 300) return false;',
        );
        continue;
      }
      if (s.op === 'status') {
        lines.push('  if (!(response.status_code ' + s.cmp + ' ' + s.code + ')) return false;');
        continue;
      }
      const p = 'p' + s.index,
        l = 'len' + s.index;
      if (s.args) {
        const get = s.op === 'get' || s.op === 'fetch',
          spec = (get ? http : json).find((i) => i.name === s.key);
        if (!spec || s.args.length !== (get ? spec.params.length : spec.fields.length - 1))
          throw Error(f.file + ':' + f.line + ' Unknown worker target or wrong arity for ' + s.key);
        const modern = s.op === 'fetch';
        const problem = (message) => {
          throw Error(f.file + ':' + f.line + ' ' + s.key + ' ' + message);
        };
        if (get && (!!spec.modern !== modern || (modern && spec.file !== (s.source || f.file))))
          problem('requires a matching request declaration in this service');
        if (modern && spec.params.some((k) => !s.keys.includes(k)))
          problem('expected URL parameters ' + spec.params.join(', '));
        const indexes = modern ? spec.params.map((k) => s.args[s.keys.indexOf(k)]) : s.args;
        const args = indexes.map((i) => (i === -1 ? 'flow->value' : 'p' + i));
        if (modern) {
          const payload = !['GET', 'HEAD', 'OPTIONS'].includes(spec.method);
          if (!payload && s.body !== undefined) problem('does not accept an HTTP body');
          if (payload) {
            if (s.body !== undefined && spec.body !== undefined)
              problem('body specified in both Request and fetch');
            if (s.body === undefined) args.push('NULL', '0');
            else {
              const name = 'p' + s.body;
              if (f.params[s.body].type === 'string') {
                lines.push('  if (!' + name + ') return false;');
                args.push('(const uint8_t *)' + name, 'strlen(' + name + ')');
              } else args.push(name, 'len' + s.body);
            }
          }
        }
        lines.push('  if (flow->cancelled && flow->cancelled(flow->client.ctx)) return false;');
        if (get) {
          if (s.args.includes(-1))
            lines.push('  if (flow->value == flow->client.url) return false;');
          lines.push(
            '  if (!forge_' +
              (s.capture ? 'receive' : s.op) +
              '_' +
              s.key +
              '(' +
              ['flow->client', ...args, ...(s.capture ? ['&response'] : [])].join(', ') +
              ')) return false;',
          );
          if (s.capture)
            lines.push(
              '  if (response.status_code < 100 || response.status_code > 599 || (response.size && !response.data)) return false;',
            );
        } else {
          if (args.length)
            lines.push('  const char *filters' + n + '[] = {' + args.join(', ') + '};');
          lines.push(
            '  if (!flow->select || !flow->value || !flow->capacity || !flow->select(flow->client.ctx, &forge_json_' +
              s.key +
              ', ' +
              (args.length ? 'filters' + n : 'NULL') +
              ', flow->value, flow->capacity)) return false;',
          );
        }
      } else if (s.op === 'byteLength')
        lines.push(
          '  if (' +
            (s.min ? l + ' < ' + s.min + ' || ' : '') +
            l +
            ' > ' +
            s.max +
            ' || (' +
            l +
            ' && !' +
            p +
            ')) return false;',
        );
      else if (s.op === 'appendChunk')
        lines.push(
          '  if (!forge_append(' + p + ', p' + s.data + ', len' + s.data + ')) return false;',
        );
      else
        lines.push(
          '  static const uint8_t pattern' + n + '[] = {' + s.bytes.join(', ') + '};',
          '  if (!' +
            p +
            ' || ' +
            l +
            ' < sizeof(pattern' +
            n +
            ') || memcmp(' +
            p +
            (s.op === 'hasSuffix' ? ' + (' + l + ' - sizeof(pattern' + n + '))' : '') +
            ', pattern' +
            n +
            ', sizeof(pattern' +
            n +
            '))) return false;',
        );
    }
    if (f.async)
      lines.push('  if (flow->cancelled && flow->cancelled(flow->client.ctx)) return false;');
    if (projection) {
      lines.push(...projection.lines, '}');
      continue;
    }
    if (f.result === 'string')
      lines.push(
        '  if (!out || response.size >= capacity || (response.size && memchr(response.data, 0, response.size))) return false;',
        '  if (response.size) memmove(out, response.data, response.size);',
        '  out[response.size] = 0;',
      );
    if (f.result === 'Uint8Array')
      lines.push(
        '  if (!out || !size) return false;',
        '  *out = response.data;',
        '  *size = response.size;',
      );
    if (f.result === 'Response') lines.push('  if (!out) return false;', '  *out = response;');
    if (f.result === 'number')
      lines.push('  if (!out) return false;', '  *out = response.status_code;');
    lines.push(
      f.result === 'unknown'
        ? '  return forge_json_parse(out, (const char *)response.data, response.size, tokens, capacity);'
        : '  return true;',
      '}',
    );
  }
  return { ...extra, 'forge_workers.h': lines.concat('#endif', '').join('\n') };
}
module.exports = { parse, schema, generate };
