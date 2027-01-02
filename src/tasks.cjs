'use strict';
const ts = require('typescript');
const K = ts.SyntaxKind;
const types = { number: 'int32_t', boolean: 'bool', void: 'void' };
const valid = /^[a-zA-Z][A-Za-z0-9_]{0,62}$/;
const binary = new Map(
  Object.entries({
    '===': '==',
    '!==': '!=',
    '<': '<',
    '>': '>',
    '>=': '>=',
    '<=': '<=',
    '&&': '&&',
    '||': '||',
    '+': '+',
    '-': '-',
    '*': '*',
    '/': '/',
    '%': '%',
    '&': '&',
    '|': '|',
    '^': '^',
  }),
);
function parse(fn, mod, tasks, fail, policies, service, groups, owner) {
  if (!service && !ts.isFunctionDeclaration(fn)) return;
  const device = fn.device;
  const port = fn.parameters[0],
    ref = port?.type;
  if (!device && (!ref || !ts.isTypeReferenceNode(ref) || ref.typeName.getText() !== 'Task'))
    return;
  const check = (ok, x, msg = 'Unsupported task syntax') => {
    if (!ok) fail(x, msg);
  };
  function id(node) {
    check(
      node && ts.isIdentifier(node) && valid.test(node.text),
      node || fn,
      'Invalid task identifier',
    );
    return node.text;
  }
  const name = service ? service + '_' + id(fn.name) : id(fn.name);

  const ctx = device ? 'this.' + device.name : id(port.name);
  check(
    fn.body &&
      !fn.asteriskToken &&
      !fn.typeParameters &&
      !fn.modifiers?.some((m) => m.kind !== (service ? K.StaticKeyword : K.ExportKeyword)) &&
      (device ||
        (!port.initializer &&
          !port.questionToken &&
          !port.dotDotDotToken &&
          (ref.typeArguments?.length === 1 || ref.typeArguments?.length === 2))) &&
      tasks.length < 192 &&
      !tasks.some((t) => t.name === name),
    fn,
    'Invalid or duplicate task',
  );
  const contract = device?.type || ref.typeArguments[0].getText();
  const iface =
    mod.devices?.get(contract) ||
    mod.statements.find((x) => ts.isInterfaceDeclaration(x) && x.name.text === contract);
  check(
    iface && !iface.heritageClauses && !iface.typeParameters,
    device ? fn : ref,
    'Task requires a local port interface',
  );
  const members = new Map();
  function params(p) {
    return p.map((a) => {
      check(!a.initializer && !a.questionToken && !a.dotDotDotToken && a.type, a);
      return a.type.getText();
    });
  }
  for (const m of iface.members) {
    const key = id(m.name);
    check(
      !/^(?:alignas|alignof|and|and_eq|asm|auto|bitand|bitor|bool|break|case|catch|char|char16_t|char32_t|class|compl|const|constexpr|const_cast|continue|decltype|default|delete|do|double|dynamic_cast|else|enum|explicit|export|extern|false|float|for|friend|goto|if|inline|int|long|mutable|namespace|new|noexcept|not|not_eq|nullptr|operator|or|or_eq|private|protected|public|register|reinterpret_cast|return|short|signed|sizeof|static|static_assert|static_cast|struct|switch|template|this|thread_local|throw|true|try|typedef|typeid|typename|union|unsigned|using|virtual|void|volatile|wchar_t|while|xor|xor_eq)$/.test(
        key,
      ),
      m,
      'Reserved C++ port member',
    );
    check(
      m.type?.getText() !== 'string' && !m.parameters?.some((p) => p.type?.getText() === 'string'),
      m,
      'Unsupported port string',
    );
    check(
      !m.questionToken &&
        m.type &&
        (ts.isMethodSignature(m) || ts.isPropertySignature(m)) &&
        !members.has(key),
      m,
      'Expected distinct typed port members',
    );
    members.set(key, {
      type: m.type.getText(),
      args: m.parameters && params(m.parameters),
      readonly: m.modifiers?.some((x) => x.kind === K.ReadonlyKeyword),
    });
  }
  const args = params(fn.parameters.slice(device ? 0 : 1)),
    result = fn.type?.getText();
  check(
    Object.hasOwn(types, result) &&
      args.length <= 16 &&
      args.every((a) => a === 'number' || a === 'boolean'),
    fn,
    'Expected scalar task signature',
  );
  const schedule = !device && ref.typeArguments[1];
  const periodic = schedule
    ? require('./scheduler.cjs').parse(
        schedule,
        tasks,
        check,
        !service && !args.length && result === 'void',
      )
    : undefined;
  const imports = new Map();
  for (const x of mod.statements)
    if (ts.isImportDeclaration(x) && !x.moduleSpecifier.text.startsWith('forge:'))
      for (const entry of x.importClause?.namedBindings?.elements || [])
        imports.set(entry.name.text, (entry.propertyName || entry.name).text);
  const rules = [];
  const lines = [];
  let next = 0,
    count = 0,
    depth = 0,
    local = new Map([[ctx, { code: 'ctx', type: 'Task' }]]);
  const line = (s) => lines.push('  '.repeat(depth + 1) + s);
  function bind(node, type, mut = false) {
    const key = id(node);
    check(!local.has(key) && next < 160, node, 'Duplicate or excessive task locals');
    const obj = { code: key === 'event' ? 'event' : 'v' + next++, type, mut };
    local.set(key, obj);
    return obj.code;
  }
  const signature = fn.parameters
    .slice(device ? 0 : 1)
    .map((a, i) => types[args[i]] + ' ' + bind(a.name, args[i]));
  function member(x) {
    check(
      ts.isPropertyAccessExpression(x) &&
        !x.questionDotToken &&
        (device
          ? ts.isPropertyAccessExpression(x.expression) &&
            x.expression.expression.kind === K.ThisKeyword &&
            !x.expression.questionDotToken &&
            x.expression.name.text === device.name
          : ts.isIdentifier(x.expression) && x.expression.text === ctx),
      x,
      'Expected direct port access',
    );
    const k = id(x.name),
      m = members.get(k);
    check(m, x, 'Unknown port member ' + k);
    return { ...m, code: 'ctx.' + k, mut: !m.readonly };
  }
  function variable(x) {
    if (ts.isIdentifier(x)) {
      const v = local.get(x.text);
      check(v && v.type !== 'Task', x, 'Unknown task local');
      return v;
    }
    const v = member(x);
    check(!v.args, x, 'Expected a port field');
    return v;
  }
  const typed = (v, t, x) => {
    check(v.type === t, x, 'Expected ' + t + ' in task');
    return v.code;
  };
  const num = (x) => typed(expr(x), 'number', x);
  const bool = (x) => typed(expr(x), 'boolean', x);
  const val = (code, type = 'number') => ({ code, type });
  // C++ may reorder operands and arguments. Materialize effectful sequences in TS order.
  function ordered(values, render) {
    if (values.length < 2 || !values.some((v) => v.includes('(') && v.includes('ctx')))
      return render(values);
    const names = values.map((_, i) => 'arg' + i);
    return (
      '([&](){ ' +
      values.map((v, i) => 'const auto ' + names[i] + ' = ' + v + '; ').join('') +
      'return ' +
      render(names) +
      '; }())'
    );
  }
  const resources = [];
  function expr(x) {
    check(x && ++count <= 1500, x || fn, 'Missing or excessive task expression');
    if (ts.isParenthesizedExpression(x)) return expr(x.expression);
    if (ts.isIdentifier(x) || ts.isPropertyAccessExpression(x)) return variable(x);
    if (ts.isNumericLiteral(x)) {
      const n = Number(x.text);
      check(Number.isInteger(n) && n <= 2147483647, x);
      return val(String(n));
    }
    if (x.kind === K.TrueKeyword || x.kind === K.FalseKeyword)
      return val(x.kind === K.TrueKeyword ? 'true' : 'false', 'boolean');
    if (ts.isPrefixUnaryExpression(x)) {
      if (x.operator === K.ExclamationToken) return val('(!' + bool(x.operand) + ')', 'boolean');
      if (
        x.operator === K.MinusToken &&
        ts.isNumericLiteral(x.operand) &&
        Number(x.operand.text) === 2147483648
      )
        return val('INT32_MIN');
      if (x.operator === K.MinusToken)
        return val('forge_tasks_bound(-(int64_t)(' + num(x.operand) + '))');
    }
    if (ts.isConditionalExpression(x)) {
      const c = bool(x.condition),
        a = expr(x.whenTrue),
        b = expr(x.whenFalse);
      check(a.type === b.type && a.type !== 'void', x, 'Mismatched task branches');
      return val('(' + c + ' ? ' + a.code + ' : ' + b.code + ')', a.type);
    }
    if (ts.isCallExpression(x)) {
      check(!x.questionDotToken && !x.typeArguments, x);
      let target,
        inputs = [...x.arguments];
      const callee = x.expression;
      if (ts.isIdentifier(callee) && mod.forgeImports?.has(callee.text)) {
        check(!local.has(callee.text), callee, 'Shadowed Forge import');
        const key = callee.text;
        const spec = require('./hardware.cjs').api[key];
        if (spec) {
          const pin = inputs.shift();
          check(
            pin && ts.isStringLiteral(pin) && /^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(pin.text),
            x,
            'Expected literal hardware resource name',
          );
          check(inputs.length === spec.args.length, x, 'Invalid hardware arguments');
          resources.push({ key, name: pin.text });
          const args = inputs.map((a, i) => typed(expr(a), spec.args[i], a));
          return val(
            ordered(
              args,
              (a) =>
                'forge_hw_' + key + '_' + pin.text + '(ctx' + a.map((v) => ', ' + v).join('') + ')',
            ),
            spec.result,
          );
        }
        if (['clamp', 'min', 'max', 'abs'].includes(key)) {
          check(
            inputs.length === { clamp: 3, min: 2, max: 2, abs: 1 }[key],
            x,
            'Invalid math arguments',
          );
          return val(
            ordered(inputs.map(num), (a) => 'forge_math_' + key + '(' + a.join(', ') + ')'),
          );
        }
      }
      const self =
        device && ts.isPropertyAccessExpression(callee) && callee.expression.kind === K.ThisKeyword;
      const group = self
        ? owner
        : ts.isPropertyAccessExpression(callee) &&
          ts.isIdentifier(callee.expression) &&
          !local.has(callee.expression.text) &&
          groups?.get(callee.expression.text);
      if (ts.isIdentifier(callee) || group) {
        const key = id(group ? callee.name : callee);
        if (group)
          check(
            !callee.questionDotToken &&
              group.methods.includes(key) &&
              (group.kind === 'ForgeRules' || group === owner),
            callee,
            'Unknown or inaccessible group method',
          );
        const task =
          (!group || group === owner) &&
          tasks.find((t) => t.file === mod.fileName && t.name === key && t.owner === owner?.name);
        if (group && group === owner) check(task, x, 'Expected earlier workflow method');
        if (task) {
          check(
            (device ? self : inputs.shift()?.getText() === ctx) && task.contract === contract,
            x,
            'Expected same task port',
          );
          target = { code: 'forge_task_' + key, args: task.args, type: task.result, port: true };
        } else {
          const rule =
            (group && group.kind === 'ForgeRules' ? key : !group && imports.get(key)) ||
            (service && policies.find((p) => p.file === mod.fileName && p.symbol === key)?.key);
          check(rule && valid.test(rule), x, 'Expected imported policy or earlier task');
          const policy = policies.find((p) => p.key === rule);
          check(
            policy && policy.params.length === inputs.length,
            x,
            'Missing or incompatible task policy ' + rule,
          );
          const values = inputs.map((a, i) => typed(expr(a), policy.params[i], a));
          rules.push({ name: rule, args: policy.params });
          return val(
            ordered(values, (v) => 'forge_rule_' + rule + '(' + v.join(', ') + ')'),
            policy.body.type,
          );
        }
      } else target = member(x.expression);
      check(target.args && target.args.length === inputs.length, x, 'Wrong task argument count');
      const values = inputs.map((a, i) => typed(expr(a), target.args[i], a));
      return val(
        ordered(
          values,
          (v) => target.code + '(' + (target.port ? ['ctx', ...v] : v).join(', ') + ')',
        ),
        target.type,
      );
    }
    if (ts.isBinaryExpression(x)) {
      const op = binary.get(x.operatorToken.getText());
      check(op, x, 'Unsupported task operator');
      const a = expr(x.left),
        b = expr(x.right);
      if (op === '==' || op === '!=') {
        check(a.type !== 'void' && a.type === b.type, x, 'Mismatched task operands');
        return val(
          ordered([a.code, b.code], ([l, r]) => '(' + l + ' ' + op + ' ' + r + ')'),
          'boolean',
        );
      }
      const logical = op === '&&' || op === '||',
        t = logical ? 'boolean' : 'number';
      const l = typed(a, t, x.left),
        r = typed(b, t, x.right);
      if (['+', '-', '*'].includes(op))
        return val(
          ordered(
            [l, r],
            ([l, r]) => 'forge_tasks_bound((int64_t)(' + l + ') ' + op + ' (int64_t)(' + r + '))',
          ),
        );
      if (op === '/' || op === '%')
        return val(
          ordered(
            [l, r],
            ([l, r]) => 'forge_tasks_div(' + l + ', ' + r + ', ' + (op === '%') + ')',
          ),
        );
      if (logical) return val('(' + l + ' ' + op + ' ' + r + ')', 'boolean');
      return val(
        ordered([l, r], ([l, r]) => '(' + l + ' ' + op + ' ' + r + ')'),
        logical || ['<', '>', '<=', '>='].includes(op) ? 'boolean' : 'number',
      );
    }
    fail(x, 'Unsupported task expression');
  }

  let loops = 0,
    loopProduct = 1;
  function block(s) {
    const old = local;
    local = new Map(local);
    depth++;
    check(depth <= 12, s, 'Task nesting limit');
    for (const item of ts.isBlock(s) ? s.statements : [s]) statement(item);
    depth--;
    local = old;
  }
  function statement(s) {
    if (ts.isVariableStatement(s)) {
      const dl = s.declarationList;
      check(dl.flags & ts.NodeFlags.BlockScoped, s, 'Use let or const in tasks');
      const mutable = !!(dl.flags & ts.NodeFlags.Let);
      for (const d of dl.declarations) {
        check(d.initializer, d, 'Initialize task locals');
        const v = expr(d.initializer),
          type = d.type?.getText() || v.type;
        check(type !== 'void', d);
        line(
          '[[maybe_unused]] ' +
            (mutable ? '' : 'const ') +
            (Object.hasOwn(types, type) ? types[type] : 'auto') +
            ' ' +
            bind(d.name, type, mutable) +
            ' = ' +
            typed(v, type, d) +
            ';',
        );
      }
      return;
    }
    if (ts.isIfStatement(s)) {
      line('if (static_cast<bool>(' + bool(s.expression) + ')) {');
      block(s.thenStatement);
      if (s.elseStatement) {
        line('} else {');
        block(s.elseStatement);
      }
      line('}');
      return;
    }
    if (ts.isForStatement(s)) {
      const dl = s.initializer,
        c = s.condition,
        inc = s.incrementor;
      check(
        dl &&
          ts.isVariableDeclarationList(dl) &&
          dl.flags & ts.NodeFlags.Let &&
          dl.declarations.length === 1 &&
          c &&
          ts.isBinaryExpression(c) &&
          inc &&
          ts.isPostfixUnaryExpression(inc) &&
          inc.operator === K.PlusPlusToken,
        s,
        'Expected bounded for loop',
      );
      const d = dl.declarations[0],
        key = id(d.name);
      check(
        d.initializer?.getText() === '0' &&
          c.left.getText() === key &&
          c.operatorToken.kind === K.LessThanToken &&
          inc.operand.getText() === key &&
          loops < 2,
        s,
        'Expected bounded loop from zero to exclusive bound',
      );
      check(
        ts.isNumericLiteral(c.right) ||
          ts.isIdentifier(c.right) ||
          ts.isPropertyAccessExpression(c.right),
        c.right,
      );
      if (ts.isNumericLiteral(c.right))
        check(Number(c.right.text) <= 65535, c.right, 'Loop bound too large');
      const limit = num(c.right),
        i = bind(d.name, 'number');
      line(
        'for (int32_t ' +
          i +
          '=0; ' +
          i +
          '<65535 && ' +
          i +
          '<(int32_t)(' +
          limit +
          '); ++' +
          i +
          ') {',
      );
      const before = loopProduct;
      loopProduct *= ts.isNumericLiteral(c.right) ? Number(c.right.text) : 65535;
      check(loopProduct <= 1048576, s, 'Excessive nested task loop');
      loops++;
      block(s.statement);
      loops--;
      loopProduct = before;
      local.delete(key);
      line('}');
      return;
    }
    if (loops && (ts.isBreakStatement(s) || ts.isContinueStatement(s)) && !s.label) {
      line(ts.isBreakStatement(s) ? 'break;' : 'continue;');
      return;
    }
    if (ts.isReturnStatement(s)) {
      if (!s.expression) {
        check(result === 'void', s);
        line('return;');
      } else line('return ' + typed(expr(s.expression), result, s) + ';');
      return;
    }
    if (ts.isExpressionStatement(s)) {
      const e = s.expression;
      if (ts.isCallExpression(e)) {
        line(expr(e).code + ';');
        return;
      }
      if (ts.isBinaryExpression(e) && e.operatorToken.kind === K.EqualsToken) {
        const a = variable(e.left);
        check(a.mut, e.left, 'Immutable task binding');
        line(a.code + ' = ' + typed(expr(e.right), a.type, e.right) + ';');
        return;
      }
    }
    fail(s, 'Unsupported task statement');
  }
  function guaranteed(s) {
    return (
      !!s &&
      (ts.isReturnStatement(s) ||
        (ts.isBlock(s) && guaranteed(s.statements.at(-1))) ||
        (ts.isIfStatement(s) && guaranteed(s.thenStatement) && guaranteed(s.elseStatement)))
    );
  }
  for (const s of fn.body.statements) statement(s);
  check(result === 'void' || guaranteed(fn.body), fn, 'Task requires final return');
  tasks.push({
    name,
    resources,
    ...(periodic ? { periodic } : {}),
    file: mod.fileName,
    owner: owner?.name,
    contract,
    args,
    result,
    rules,
    code: [
      'template<class T> static inline ' +
        types[result] +
        ' forge_task_' +
        name +
        '(T &ctx' +
        signature.map((p) => ', ' + p).join('') +
        ') {',
      '  (void)ctx;',
      ...signature.map((s) => '  (void)' + s.split(' ')[1] + ';'),
      ...lines,
      '}',
    ].join('\n'),
  });
}
function generate(tasks, policies) {
  const rules = tasks.flatMap((t) => t.rules);
  for (const rule of rules) {
    const p = policies.find((p) => p.key === rule.name);
    if (!p || p.params.length !== rule.args.length || p.params.some((t, i) => rule.args[i] !== t))
      throw Error('Missing or incompatible task policy ' + rule.name);
  }
  return [
    '#ifndef DEVICE_FORGE_TASKS_H',
    '#define DEVICE_FORGE_TASKS_H',
    '#include <stdint.h>',
    ...(tasks.some((t) => t.resources.length) ? ['#include "forge_hardware.h"'] : []),
    ...(tasks.some((t) => t.code.includes('forge_math_'))
      ? [
          'static inline int32_t forge_math_min(int32_t x,int32_t y){return x<y?x:y;}',
          'static inline int32_t forge_math_max(int32_t x,int32_t y){return x>y?x:y;}',
          'static inline int32_t forge_math_abs(int32_t x){return x==INT32_MIN?INT32_MAX:x<0?-x:x;}',
          'static inline int32_t forge_math_clamp(int32_t x,int32_t lo,int32_t hi){return forge_math_max(lo,forge_math_min(hi,x));}',
        ]
      : []),
    ...(rules.length ? ['#include "native_policy.h"'] : []),
    'static inline int32_t forge_tasks_bound(int64_t v) { return v>INT32_MAX?INT32_MAX:v<INT32_MIN?INT32_MIN:(int32_t)v; }',
    'static inline int32_t forge_tasks_div(int32_t x,int32_t y,bool rem) { return y?forge_tasks_bound(rem?(int64_t)x%y:(int64_t)x/y):0; }',
    ...tasks.map((t) => t.code),
    ...require('./scheduler.cjs').generate(tasks),
    '#endif',
    '',
  ].join('\n');
}
module.exports = { parse, generate };
