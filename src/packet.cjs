'use strict';
const ts = require('typescript');
const builtins = new Set(['u8', 'u16le', 'u32le', 'matchBytes', 'textEquals', 'latinText']);
const numeric = 'number';
const binary = new Map([
  ['===', '=='],
  ['!==', '!='],
  ['>', '>'],
  ['>=', '>='],
  ['<', '<'],
  ['<=', '<='],
  ['&&', '&&'],
  ['||', '||'],
  ['+', '+'],
  ['&', '&'],
]);

// Lower only the explicit packet library. No JavaScript runs on the input.
function parse(fn, names, items, fail) {
  if (!ts.isFunctionDeclaration(fn) || !fn.body || ![...names].some((n) => builtins.has(n)))
    return false;
  function usesPacket(n) {
    return (
      (ts.isCallExpression(n) &&
        ts.isIdentifier(n.expression) &&
        builtins.has(n.expression.text) &&
        names.has(n.expression.text)) ||
      ts.forEachChild(n, usesPacket)
    );
  }
  if (!usesPacket(fn.body)) return false;
  const name = fn.name?.text;
  if (
    !name ||
    name === 'latin_text' ||
    !/^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(name) ||
    items.some((f) => f.name === name) ||
    items.length >= 64 ||
    fn.modifiers?.some((m) => m.kind !== ts.SyntaxKind.ExportKeyword) ||
    fn.typeParameters ||
    fn.asteriskToken ||
    fn.parameters.length > 8 ||
    fn.body.statements.length > 24
  )
    fail(fn, 'Expected unique synchronous packet worker');
  const env = new Map();
  function reserve(d, kind, ref) {
    if (
      !ts.isIdentifier(d.name) ||
      env.has(d.name.text) ||
      names.has(d.name.text) ||
      d.questionToken ||
      d.dotDotDotToken ||
      d.exclamationToken ||
      d.modifiers ||
      (d.type && d.type.getText() !== kind)
    )
      fail(d, 'Invalid packet binding');
    env.set(d.name.text, { kind, ref });
  }
  const params = fn.parameters.map((p, i) => {
    const type = p.type?.getText();
    if (p.initializer || !['Uint8Array', 'number'].includes(type))
      fail(p, 'Expected Uint8Array or number packet parameter');
    reserve(p, type, 'p' + i);
    return { type, name: p.name.text };
  });
  const steps = [];
  let budget = 160;
  // Conditional reads must not run when their branch is not selected.
  let guard;
  function branch(n, condition, invert) {
    const parent = guard;
    const ref = 'gate' + steps.length;
    steps.push({ ref, condition, invert, parent });
    guard = ref;
    const value = expr(n);
    guard = parent;
    return value;
  }
  function expr(n) {
    if (--budget < 0) fail(n, 'Packet expression is too complex');
    if (ts.isParenthesizedExpression(n)) return expr(n.expression);
    if (ts.isIdentifier(n) && env.has(n.text)) return env.get(n.text);
    if (
      ts.isNumericLiteral(n) &&
      Number.isSafeInteger(+n.text) &&
      +n.text >= 0 &&
      +n.text <= 4294967295
    )
      return { kind: numeric, value: +n.text };
    if (ts.isPropertyAccessExpression(n) && !n.questionDotToken && n.name.text === 'length')
      return { kind: numeric, length: bytes(n.expression) };
    if (ts.isBinaryExpression(n)) {
      const op = binary.get(n.operatorToken.getText());
      const logical = op === '&&' || op === '||';
      const a = expr(n.left),
        b = logical ? branch(n.right, a, op === '||') : expr(n.right);
      if (!op || a.kind !== b.kind || a.kind !== (logical ? 'boolean' : numeric))
        fail(n, 'Unsupported packet comparison or operation');
      if (op === '+') {
        const ref = 'sum' + steps.length;
        steps.push({ ref, guard, a, b });
        return { kind: numeric, ref };
      }
      return { kind: op === '&' ? numeric : 'boolean', op, a, b };
    }
    if (ts.isConditionalExpression(n)) {
      const test = expr(n.condition),
        a = branch(n.whenTrue, test, false),
        b = branch(n.whenFalse, test, true);
      if (test.kind !== 'boolean' || a.kind !== b.kind || !['number', 'boolean'].includes(a.kind))
        fail(n, 'Invalid packet selection');
      return { kind: a.kind, test, a, b };
    }
    if (
      !ts.isCallExpression(n) ||
      n.questionDotToken ||
      n.typeArguments ||
      !ts.isIdentifier(n.expression) ||
      !builtins.has(n.expression.text) ||
      !names.has(n.expression.text)
    )
      fail(n, 'Expected imported packet operation');
    const op = n.expression.text,
      args = n.arguments;
    if (args.length !== (op === 'latinText' ? 1 : op === 'matchBytes' ? 3 : 2))
      fail(n, 'Incorrect packet operation arity');
    const input = bytes(args[0]);
    if (op === 'latinText') return { kind: 'string', input };
    if (op === 'textEquals') {
      if (
        !ts.isStringLiteral(args[1]) ||
        !args[1].text.length ||
        Buffer.byteLength(args[1].text) > 128 ||
        args[1].text.includes('\0')
      )
        fail(n, 'Expected nonempty literal packet text');
      return { kind: 'boolean', input, literal: args[1].text };
    }
    const offset = expr(args[1]);
    if (offset.kind !== numeric) fail(n, 'Expected numeric packet offset');
    if (op === 'matchBytes') return { kind: 'boolean', input, offset, other: bytes(args[2]) };
    const ref = 'read' + steps.length;
    steps.push({ ref, guard, input, offset, width: { u8: 1, u16le: 2, u32le: 4 }[op] });
    return { kind: numeric, ref };
  }
  function bytes(n) {
    if (!ts.isIdentifier(n) || env.get(n.text)?.kind !== 'Uint8Array')
      fail(n, 'Expected Uint8Array packet argument');
    return env.get(n.text).ref;
  }
  for (const s of fn.body.statements.slice(0, -1)) {
    if (
      !ts.isVariableStatement(s) ||
      s.modifiers ||
      !(s.declarationList.flags & ts.NodeFlags.Const) ||
      s.declarationList.declarations.length !== 1
    )
      fail(s, 'Expected a packet const');
    const d = s.declarationList.declarations[0];
    if (!d.initializer) fail(d, 'Missing packet initializer');
    const value = expr(d.initializer);
    if (!['number', 'boolean'].includes(value.kind)) fail(d, 'Expected packet scalar');
    const ref = 'local' + steps.length;
    reserve(d, value.kind, ref);
    steps.push({ ref, value });
  }
  const last = fn.body.statements.at(-1);
  if (!last || !ts.isReturnStatement(last) || !last.expression)
    fail(fn, 'Expected a packet return');
  const result = expr(last.expression);
  if (
    result.kind === 'Uint8Array' ||
    !params.some((p) => p.type === 'Uint8Array') ||
    (fn.type && fn.type.getText() !== result.kind)
  )
    fail(last, 'Invalid packet result type');
  items.push({
    name,
    file: fn.getSourceFile().fileName,
    line: fn.getSourceFile().getLineAndCharacterOfPosition(fn.getStart()).line + 1,
    params,
    async: false,
    steps: [],
    result: result.kind,
    packet: { steps, result },
  });
  return true;
}
function generate(flows, quote) {
  const entries = flows.filter((f) => f.packet);
  if (!entries.length) return [];
  const lines = [
    '#ifndef FORGE_PACKET_H',
    '#define FORGE_PACKET_H',
    '#include <stdbool.h>',
    '#include <stdint.h>',
    '#include <stddef.h>',
    '#include <string.h>',
  ];
  if (entries.some((f) => f.result === 'string'))
    lines.push(`static inline bool forge_packet_latin_text(const uint8_t *src,size_t n,char *out,size_t cap){
  if(!out || !cap || (!src && n)) return false;
  size_t used=0;
  for(size_t i=0;i<n;){
    unsigned c=src[i];
    unsigned width=c<128 ? 1 : c<194 ? 0 : c<224 ? 2 : c<240 ? 3 : c<245 ? 4 : 0;
    if(!width || width>n-i) break;
    for(unsigned k=1;k<width;k++){
      if((src[i+k]&192)!=128){out[used]=0;return true;}
    }
    if(width>=cap-used) break;
    if(width==1) out[used++]=(char)(c<32?' ':c);
    else if(c==194 || c==195){
      out[used++]=(char)c;
      out[used++]=(char)src[i+1];
    } else if(used && out[used-1]!=' ') out[used++]=' ';
    i+=width;
  }
  while(used && out[used-1]==' ') --used;
  out[used]=0;
  return true;
}`);
  function emit(v) {
    if (v.ref) return v.ref;
    if (v.length) return 'n' + v.length;
    if (v.value !== undefined) return 'UINT32_C(' + v.value + ')';
    if (v.test) return '(' + emit(v.test) + ' ? ' + emit(v.a) + ' : ' + emit(v.b) + ')';
    if (v.op) return '(' + emit(v.a) + ' ' + v.op + ' ' + emit(v.b) + ')';
    const n = 'n' + v.input;
    if (v.literal)
      return (
        '(' +
        n +
        ' == ' +
        Buffer.byteLength(v.literal) +
        ' && !memcmp(' +
        v.input +
        ',' +
        quote(v.literal) +
        ',' +
        n +
        '))'
      );
    const offset = emit(v.offset);
    return (
      '(' +
      offset +
      ' <= ' +
      n +
      ' && n' +
      v.other +
      ' <= ' +
      n +
      ' - ' +
      offset +
      ' && (!n' +
      v.other +
      ' || !memcmp(' +
      v.input +
      '+' +
      offset +
      ', ' +
      v.other +
      ', n' +
      v.other +
      ')))'
    );
  }
  for (const f of entries) {
    const { steps, result } = f.packet;
    const args = f.params.map((p, i) =>
      p.type === 'number' ? 'uint32_t p' + i : 'const uint8_t *p' + i + ', size_t np' + i,
    );
    if (result.kind === 'string') args.push('char *out', 'size_t capacity');
    lines.push(
      'static inline ' +
        (result.kind === numeric ? 'uint32_t' : 'bool') +
        ' forge_packet_' +
        f.name +
        '(' +
        args.join(', ') +
        ') {',
    );
    f.params.forEach((p, i) => {
      if (p.type === 'Uint8Array') lines.push('  if (!p' + i + ' && np' + i + ') return 0;');
      else lines.push('  (void)p' + i + ';');
    });
    for (const s of steps) {
      if (s.condition) {
        lines.push(
          '  const bool ' +
            s.ref +
            ' = ' +
            (s.parent ? s.parent + ' && ' : '') +
            (s.invert ? '!' : '') +
            '(' +
            emit(s.condition) +
            ');',
          '  (void)' + s.ref + ';',
        );
        continue;
      }
      if (s.a) {
        lines.push(
          '  const uint64_t ' + s.ref + ' = (uint64_t)' + emit(s.a) + ' + ' + emit(s.b) + ';',
          '  if (' + (s.guard ? s.guard + ' && ' : '') + s.ref + ' > UINT32_MAX) return 0;',
        );
        continue;
      }
      if (s.value) {
        const value = emit(s.value);
        lines.push(
          '  const ' +
            (s.value.kind === numeric ? 'uint32_t' : 'bool') +
            ' ' +
            s.ref +
            ' = ' +
            value +
            ';',
          '  (void)' + s.ref + ';',
        );
        continue;
      }
      const at = 'at' + s.ref;
      lines.push(
        '  const uint32_t ' + at + ' = ' + emit(s.offset) + ';',
        '  if (' +
          (s.guard ? s.guard + ' && (' : '') +
          at +
          ' > n' +
          s.input +
          ' || n' +
          s.input +
          ' - ' +
          at +
          ' < ' +
          s.width +
          (s.guard ? ')' : '') +
          ') return 0;',
        '  const uint32_t ' +
          s.ref +
          ' = ' +
          (s.guard ? s.guard + ' ? ' : '') +
          Array.from(
            { length: s.width },
            (_, i) => '((uint32_t)' + s.input + '[(size_t)' + at + '+' + i + '] << ' + 8 * i + ')',
          ).join(' | ') +
          (s.guard ? ' : 0' : '') +
          ';',
      );
    }
    const value =
      result.kind === 'string'
        ? 'forge_packet_latin_text(' + result.input + ',n' + result.input + ',out,capacity)'
        : emit(result);
    lines.push('  return ' + value + ';', '}');
  }
  return lines.concat('#endif', '');
}
module.exports = { parse, generate };
