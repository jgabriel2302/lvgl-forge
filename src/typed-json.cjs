'use strict';
const ts = require('typescript');
const ident = /^[a-zA-Z][a-zA-Z0-9_]{0,47}$/;
const calls = (v, name) =>
  ts.isCallExpression(v) &&
  ts.isPropertyAccessExpression(v.expression) &&
  v.expression.name.text === name &&
  !v.questionDotToken;
function normalizer(fn, fail) {
  const x = fn.body.statements[0]?.expression;
  if (!x || !ts.isCallExpression(x) || x.expression.getText() !== 'normalizeText') return;
  const [arg, options] = x.arguments;
  if (
    fn.parameters[0]?.initializer ||
    fn.parameters[0]?.dotDotDotToken ||
    fn.parameters[0]?.questionToken ||
    !ts.isReturnStatement(fn.body.statements[0]) ||
    fn.body.statements.length !== 1 ||
    !ident.test(fn.name.text) ||
    fn.parameters.length !== 1 ||
    fn.parameters[0].type?.getText() !== 'string' ||
    !arg ||
    !ts.isIdentifier(arg) ||
    arg.text !== fn.parameters[0].name.getText() ||
    x.arguments.length !== 2 ||
    !ts.isObjectLiteralExpression(options) ||
    x.typeArguments ||
    x.questionDotToken ||
    fn.modifiers?.some((m) => m.kind !== ts.SyntaxKind.ExportKeyword)
  )
    fail(fn, 'Expected a string normalization function');
  const rules = {};
  for (const p of options.properties) {
    if (
      !ts.isPropertyAssignment(p) ||
      !ts.isIdentifier(p.name) ||
      Object.hasOwn(rules, p.name.text)
    )
      fail(p, 'Invalid normalization rule');
    const k = p.name.text,
      a = p.initializer;
    if (k === 'trim' && a.kind === ts.SyntaxKind.TrueKeyword) rules.trim = true;
    else if (
      ['cutAt', 'removeSuffixes'].includes(k) &&
      ts.isArrayLiteralExpression(a) &&
      a.elements.length <= 24 &&
      a.elements.every((e) => ts.isStringLiteral(e) && /^[ -~]{1,63}$/.test(e.text))
    )
      rules[k] = a.elements.map((e) => e.text);
    else fail(p, 'Invalid normalization rule');
  }
  return rules;
}
function parse(fn, decl, response, rest, params, fail) {
  const init = decl.initializer;
  if (!ts.isAwaitExpression(init) || !calls(init.expression, 'json')) return;
  const call = init.expression;
  if (
    call.expression.expression.getText() !== response ||
    call.arguments.length ||
    call.expression.questionDotToken ||
    (call.typeArguments?.length || 0) + (decl.type ? 1 : 0) !== 1
  )
    fail(call, 'Use await response.json<Type>() or a typed const');
  const types = new Map();
  for (const x of fn.getSourceFile().statements)
    if (ts.isInterfaceDeclaration(x) || ts.isTypeAliasDeclaration(x)) {
      if (types.has(x.name.text)) fail(x, 'Duplicate JSON type');
      types.set(x.name.text, x);
    }
  let budget = 256;
  function shape(x, depth = 0) {
    if (!x || depth > 20 || --budget < 0) fail(decl, 'JSON type too large or recursive');
    const sub = (y) => shape(y, depth + 1);
    if (
      ts.isParenthesizedTypeNode(x) ||
      ts.isTypeAliasDeclaration(x) ||
      (ts.isTypeOperatorNode(x) && x.operator === ts.SyntaxKind.ReadonlyKeyword)
    )
      return sub(x.type);
    if (ts.isUnionTypeNode(x)) {
      const list = x.types.filter((t) => !['null', 'undefined'].includes(t.getText()));
      if (list.length === 1) return sub(list[0]);
    }
    if (ts.isTypeReferenceNode(x)) {
      const key = x.typeName.getText();
      if (['Array', 'ReadonlyArray'].includes(key) && x.typeArguments?.length === 1)
        return { element: sub(x.typeArguments[0]) };
      if (!x.typeArguments && types.has(key)) return sub(types.get(key));
    }
    if (ts.isArrayTypeNode(x)) return { element: sub(x.elementType) };
    if (
      (ts.isTypeLiteralNode(x) || ts.isInterfaceDeclaration(x)) &&
      !x.heritageClauses &&
      !x.typeParameters
    ) {
      const fields = new Map();
      for (const p of x.members) {
        if (
          !ts.isPropertySignature(p) ||
          !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ||
          !p.type ||
          !/^[-\w.]{1,80}$/.test(p.name.text) ||
          fields.has(p.name.text)
        )
          fail(p, 'Expected distinct typed JSON properties');
        fields.set(p.name.text, sub(p.type));
      }
      return { fields };
    }
    if (['string', 'boolean', 'number'].includes(x.getText())) return x.getText();
    fail(x, 'Unsupported JSON type. Use local interfaces, object types and arrays');
  }
  const root = shape(decl.type || call.typeArguments[0]);
  if (typeof root === 'string') fail(decl, 'JSON root must be an object or array');
  const vars = new Map([[decl.name.text, { type: root, path: [] }]]);
  const plan = { outputs: [] };
  function path(x) {
    if (ts.isIdentifier(x) && vars.has(x.text)) return vars.get(x.text);
    if (!ts.isElementAccessExpression(x) && !ts.isPropertyAccessExpression(x))
      fail(x, 'Expected a JSON property path');
    const a = path(x.expression);
    const k = x.name || x.argumentExpression;
    if (a.type.element) {
      if (x.name?.text === 'length') return { type: 'number', path: [...a.path, { length: true }] };
      if (!ts.isNumericLiteral(k) || !/^\d+$/.test(k.getText()) || +k.text > 65535)
        fail(k, 'Expected a constant JSON array index');
      return { type: a.type.element, path: [...a.path, +k.text] };
    }
    if ((!x.name && !ts.isStringLiteral(k)) || !a.type.fields?.has(k.text))
      fail(k, 'Unknown JSON property ' + k.getText());
    return { type: a.type.fields.get(k.text), path: [...a.path, k.text] };
  }
  let count = 0;
  function predicate(x) {
    if (++count > 16) fail(x, 'Too many JSON comparisons');
    if (ts.isParenthesizedExpression(x)) return predicate(x.expression);
    if (!ts.isBinaryExpression(x)) fail(x, 'Expected a JSON comparison');
    const op = x.operatorToken.getText();
    if (op === '&&') return [...predicate(x.left), ...predicate(x.right)];
    const cmp = new Map([
      ['===', '=='],
      ['!==', '!='],
      ['>=', '>='],
      ['<=', '<='],
      ['<', '<'],
      ['>', '>'],
    ]).get(op);
    if (!cmp) fail(x, 'Unsupported JSON comparison');
    let left = x.left,
      right = x.right,
      fold = false,
      transform;
    const lower = (v) => calls(v, 'toLowerCase') && !v.arguments.length && !v.typeArguments;
    if (lower(left) && lower(right)) {
      fold = true;
      left = left.expression.expression;
      right = right.expression.expression;
    }
    const helper = ts.isCallExpression(left) && left.expression;
    const transformName =
      helper && ts.isIdentifier(helper)
        ? helper.text
        : helper &&
            ts.isPropertyAccessExpression(helper) &&
            !helper.questionDotToken &&
            ts.isIdentifier(helper.expression) &&
            fn.forgeGroup?.name === helper.expression.text &&
            fn.forgeGroup.methods.includes(helper.name.text)
          ? helper.name.text
          : undefined;
    if (
      transformName &&
      ident.test(transformName) &&
      !left.typeArguments &&
      !left.questionDotToken &&
      left.arguments.length === 1
    ) {
      transform = transformName;
      left = left.arguments[0];
    }
    const p = path(left);
    let value;
    if (p.type === 'string' && ['==', '!='].includes(cmp)) {
      const index = params.findIndex(
        (a) => ts.isIdentifier(right) && a.name === right.text && a.type === 'string',
      );
      if (index >= 0) value = { index };
      else if (ts.isStringLiteral(right) && !right.text.includes('\0'))
        value = { literal: right.text };
    } else if (!fold && !transform) {
      if (p.type === 'number' && ts.isNumericLiteral(right) && Number.isFinite(+right.text))
        value = +right.text;
      if (p.type === 'boolean' && ['true', 'false'].includes(right.getText()))
        value = right.getText() === 'true';
    }
    if (value === undefined) fail(x, 'JSON comparison type mismatch');
    return [{ ...p, cmp, value, fold, transform }];
  }
  for (const s of rest.slice(0, -1)) {
    const d = s.declarationList?.declarations[0];
    if (
      !ts.isVariableStatement(s) ||
      s.modifiers ||
      !(s.declarationList.flags & ts.NodeFlags.Const) ||
      s.declarationList.declarations.length !== 1 ||
      !ts.isIdentifier(d.name) ||
      !d.initializer ||
      d.type ||
      vars.has(d.name.text) ||
      params.some((p) => p.name === d.name.text) ||
      vars.size >= 16
    )
      fail(s, 'Expected a distinct const JSON path');
    const a = d.initializer;
    if (calls(a, 'find')) {
      const list = path(a.expression.expression),
        cb = a.arguments[0];
      if (
        plan.list ||
        !list.type.element ||
        a.typeArguments ||
        a.arguments.length !== 1 ||
        !ts.isArrowFunction(cb) ||
        cb.modifiers ||
        cb.parameters.length !== 1 ||
        !ts.isIdentifier(cb.parameters[0].name) ||
        cb.parameters[0].initializer ||
        cb.parameters[0].dotDotDotToken
      )
        fail(a, 'Expected one array.find(row => comparison)');
      const name = cb.parameters[0].name.text;
      if (vars.has(name) || params.some((p) => p.name === name))
        fail(cb, 'JSON row shadows a binding');
      const row = { type: list.type.element, path: [null] };
      vars.set(name, row);
      plan.list = list.path;
      plan.filters = predicate(cb.body);
      vars.delete(name);
      vars.set(d.name.text, row);
    } else vars.set(d.name.text, path(a));
  }
  let ret = rest.at(-1).expression;
  if (ts.isConditionalExpression(ret) && ret.whenFalse.getText() === 'undefined') {
    plan.guard = predicate(ret.condition);
    ret = ret.whenTrue;
  }
  function output(x, name) {
    const optional =
      ts.isBinaryExpression(x) &&
      x.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken &&
      ts.isStringLiteral(x.right) &&
      x.right.text === '';
    if (optional) x = x.left;
    const p = path(x);
    if (typeof p.type !== 'string') fail(x, 'Return JSON scalar fields');
    if (optional && p.type !== 'string') fail(x, 'Expected string for empty fallback');
    plan.outputs.push({ ...p, name, optional });
  }
  if (ts.isObjectLiteralExpression(ret)) {
    if (!ret.properties.length || ret.properties.length > 8)
      fail(ret, 'Expected 1-8 JSON result fields');
    for (const p of ret.properties) {
      if (
        !ts.isPropertyAssignment(p) ||
        !ts.isIdentifier(p.name) ||
        !ident.test(p.name.text) ||
        plan.outputs.some((o) => o.name === p.name.text)
      )
        fail(p, 'Expected distinct JSON result fields');
      output(p.initializer, p.name.text);
    }
  } else output(ret, 'value');
  return plan;
}
function emitText(f, q) {
  const r = f.normalizer;
  const lines = ['static inline void forge_text_' + f.name + '(char *s) {'];
  if (r.trim)
    lines.push(
      "  char *start=s; while (*start==' ') ++start; memmove(s,start,strlen(start)+1);",
      "  size_t len=strlen(s); while(len && s[len-1]==' ') s[--len]=0;",
    );
  for (const suffix of r.removeSuffixes || [])
    lines.push(
      '  { size_t n=strlen(s); if(n>' +
        suffix.length +
        ' && !forge_ascii_cmp(s+n-' +
        suffix.length +
        ',' +
        q(suffix) +
        ',' +
        suffix.length +
        ')) s[n-' +
        suffix.length +
        ']=0; }',
    );
  if (r.cutAt?.length)
    lines.push(
      '  if (*s) for(char *p=s+1;*p;++p) if (' +
        r.cutAt.map((v) => '!forge_ascii_cmp(p,' + q(v) + ',' + v.length + ')').join(' || ') +
        ') { *p=0; break; }',
    );
  return [...lines, '}'];
}
function generate(f, flows, q) {
  const t = f.typed,
    lines = [],
    params = ['jsmntok_t *tokens', 'unsigned token_capacity'];
  function idx(path) {
    let i = '0';
    for (const k of path) {
      if (k === null) i = 'row';
      else if (typeof k === 'string') i = 'forge_json_field(&doc,' + i + ',' + q(k) + ')';
      else if (typeof k === 'number') i = 'forge_json_at(&doc,' + i + ',' + k + ')';
    }
    return i;
  }
  function read(p, out, cap) {
    const i = idx(p.path);
    if (p.path.at(-1)?.length === true) return 'forge_array_length(&doc,' + i + ',' + out + ')';
    if (p.type === 'string') return 'forge_read_string(&doc,' + i + ',' + out + ',' + cap + ')';
    return 'forge_json_' + p.type + '(&doc,' + i + ',' + out + ')';
  }
  function compare(test, action) {
    const { type, transform, cmp, value, fold } = test;
    lines.push('  {');
    if (type === 'string') {
      const v = value.index != null ? 'p' + value.index : q(value.literal);
      lines.push(
        '    char temp[256];',
        '    if (!' + read(test, 'temp', 'sizeof(temp)') + ') ' + action,
      );
      if (transform) {
        if (!flows.some((x) => x.normalizer && x.file === f.file && x.name === transform))
          throw Error(f.file + ':' + f.line + ' Unknown text normalizer ' + transform);
        lines.push('    forge_text_' + transform + '(temp);');
      }
      const expr = fold ? 'forge_ascii_cmp(temp,' + v + ',sizeof(temp))' : 'strcmp(temp,' + v + ')';
      lines.push(
        '    if (' +
          (value.index != null ? '!' + v + ' || ' : '') +
          '!(' +
          expr +
          ' ' +
          cmp +
          ' 0)) ' +
          action,
      );
    } else {
      lines.push(
        '    ' + (type === 'number' ? 'double' : 'bool') + ' temp;',
        '    if (!' + read(test, '&temp') + ' || !(temp ' + cmp + ' ' + value + ')) ' + action,
      );
    }
    lines.push('  }');
  }
  lines.push(
    '  forge_json_doc_t doc;',
    '  if (!forge_json_parse(&doc,(const char *)response.data,response.size,tokens,token_capacity)) return false;',
  );
  if (t.list) {
    lines.push(
      '  int list=' + idx(t.list) + ';',
      '  if (!forge_is_array(&doc,list)) return false;',
      '  for(int row=list+1; row<doc.count && doc.tokens[row].start<doc.tokens[list].end; row=forge_json_skip(&doc,row)) {',
      '    if (flow->cancelled && flow->cancelled(flow->client.ctx)) return false;',
    );
    for (const test of t.filters) compare(test, 'continue;');
  }
  for (const test of t.guard || []) compare(test, 'return false;');
  const reads = t.outputs.map((o, n) => {
    const out = 'dest' + n,
      cap = 'cap' + n;
    if (o.type === 'string') params.push('char *' + out, 'size_t ' + cap);
    else params.push((o.type === 'number' ? 'double' : 'bool') + ' *' + out);
    return o.optional
      ? 'forge_optional_string(&doc,' + idx(o.path) + ',' + out + ',' + cap + ')'
      : read(o, out, cap);
  });
  lines.push('  return ' + reads.join(' && ') + ';');
  if (t.list) lines.push('  }', '  return false;');
  return { params, lines };
}
module.exports = { generate, parse, normalizer, emitText };
