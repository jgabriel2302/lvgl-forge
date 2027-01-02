'use strict';
// Lower const declarations and early returns. logic.policy still checks every expression.
const ts = require('typescript');
const K = ts.SyntaxKind;
const limits = { params: 12, statements: 32, locals: 16, references: 12 };
const scalar = ['number', 'boolean'];
// Views inherit source positions from real nodes and leave the parsed tree untouched.
const view = (node, own) =>
  Object.create(
    node,
    Object.fromEntries(Object.entries(own).map(([key, value]) => [key, { value }])),
  );

function parse(fn, logic, fail) {
  const statements = fn.body?.statements;
  if (!statements?.length || (statements.length === 1 && ts.isReturnStatement(statements[0])))
    return logic.policy(fn);
  const check = (test, at, message) => {
    if (!test) fail(at, message);
  };
  const last = statements[statements.length - 1];
  check(
    !fn.asteriskToken && !fn.modifiers?.some((m) => m.kind === K.AsyncKeyword),
    fn,
    'Expected a synchronous policy',
  );
  check(fn.parameters.length <= limits.params, fn, 'Policy exceeds 12 parameters');
  check(statements.length <= limits.statements, fn, 'Policy exceeds 32 statements');

  function evaluate(parameters, expression, at) {
    const statement = view(at, { kind: K.ReturnStatement, expression });
    return logic.policy(
      view(fn, { parameters, type: undefined, body: { statements: [statement] } }),
    );
  }
  // Check every parameter, including unused ones.
  const { params } = evaluate(fn.parameters, { kind: K.TrueKeyword }, fn);
  const scope = new Map(
      fn.parameters.map((node, param) => [node.name.text, { node, ref: { param } }]),
    ),
    pending = new Set();

  // Collect names first, so an early reference never resolves to a module binding.
  for (const s of statements) {
    if (!ts.isVariableStatement(s)) continue;
    check(
      (s.declarationList.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const,
      s,
      'Policy locals must use const',
    );
    check(!s.modifiers?.length, s, 'Policy locals cannot have modifiers');
    for (const d of s.declarationList.declarations) {
      check(ts.isIdentifier(d.name), d, 'Policy locals cannot use destructuring');
      check(d.initializer && !d.exclamationToken, d, 'Policy const requires an initializer');
      const id = d.name.text;
      check(!scope.has(id) && !pending.has(id), d, 'Duplicate policy binding ' + id);
      pending.add(id);
      check(pending.size <= limits.locals, d, 'Policy exceeds 16 locals');
    }
  }

  function references(node, names) {
    if (ts.isIdentifier(node)) {
      const id = node.text;
      check(!pending.has(id), node, 'Policy local ' + id + ' used before declaration');
      if (scope.has(id)) names.add(id);
      return;
    }
    if (ts.isCallExpression(node) || ts.isPropertyAccessExpression(node)) {
      let root = node.expression;
      while (ts.isPropertyAccessExpression(root) || ts.isParenthesizedExpression(root))
        root = root.expression;
      check(
        !ts.isIdentifier(root) || !(scope.has(root.text) || pending.has(root.text)),
        node,
        'Policy binding ' + root.text + ' is a scalar and has no calls or properties',
      );
    }
    if (ts.isPropertyAccessExpression(node)) references(node.expression, names);
    else ts.forEachChild(node, (child) => references(child, names));
  }

  // An int32_t local would change any other numeric value. The shared lowering reads the
  // operand of a minus first, so INT32_MIN is passed as one literal.
  function integers(node) {
    const negative =
      ts.isPrefixUnaryExpression(node) &&
      node.operator === K.MinusToken &&
      ts.isNumericLiteral(node.operand);
    if (negative && Number(node.operand.text) === 2147483648)
      return view(node, { kind: K.NumericLiteral, text: '-2147483648' });
    if (ts.isNumericLiteral(node)) {
      const value = Number(node.text);
      check(
        Number.isInteger(value) && value <= 2147483647,
        node,
        'Policy numbers must be 32-bit integers',
      );
      return node;
    }
    const own = {};
    for (const key of ['expression', 'operand', 'left', 'right', 'condition', 'whenTrue', 'whenFalse'])
      if (node[key]) own[key] = integers(node[key]);
    if (node.arguments) own.arguments = node.arguments.map(integers);
    return Object.keys(own).length ? view(node, own) : node;
  }

  function lower(node, at) {
    const names = new Set();
    references(node, names);
    check(names.size <= limits.references, node, 'Policy expression uses more than 12 bindings');
    const used = [...names].map((id) => scope.get(id));
    const { body } = evaluate(
      used.map((binding) => binding.node),
      integers(node),
      at,
    );
    // Inlined helpers share nodes. Copy each once and keep the originals unchanged.
    const copies = new Map();
    function remap(e) {
      if (copies.has(e)) return copies.get(e);
      const copy =
        e.param === undefined ? { ...e } : { type: e.type, ...used[e.param].ref };
      copies.set(e, copy);
      for (const key of ['a', 'b', 'c'])
        if (e[key]) copy[key] = remap(e[key]);
      return copy;
    }
    return remap(body);
  }
  let output = fn.type?.getText();
  function result(s) {
    check(s.expression, s, 'Policy return requires a value');
    const value = lower(s.expression, s);
    output ??= value.type;
    check(value.type === output, s, 'Policy result type mismatch');
    return value;
  }
  function exit(node) {
    const s = ts.isBlock(node) && node.statements.length === 1 ? node.statements[0] : node;
    check(ts.isReturnStatement(s), node, 'Expected exactly one return in a policy if statement');
    return s;
  }

  const steps = [];
  let locals = 0;
  for (const s of statements) {
    if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) {
        const value = lower(d.initializer, d),
          type = value.type;
        check(
          !d.type || (scalar.includes(d.type.getText()) && d.type.getText() === type),
          d,
          'Policy const type mismatch',
        );
        steps.push({ kind: 'const', type, value });
        pending.delete(d.name.text);
        scope.set(d.name.text, {
          node: view(d, { type: { getText: () => type }, initializer: undefined }),
          ref: { local: locals++ },
        });
      }
    } else if (ts.isIfStatement(s)) {
      check(!s.elseStatement, s.elseStatement || s, 'Policy if statements cannot use else');
      const early = exit(s.thenStatement),
        cond = lower(s.expression, s);
      check(cond.type === 'boolean', s.expression, 'Expected a boolean policy condition');
      steps.push({ kind: 'if', cond, value: result(early) });
    } else if (ts.isReturnStatement(s)) {
      check(s === last, s, 'Unreachable code after policy return');
      return { params, body: result(s), steps };
    } else fail(s, 'Policies support only const, if return and a final return');
  }
  fail(last, 'Policy requires a final return');
}
module.exports = { parse };
