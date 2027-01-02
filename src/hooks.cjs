'use strict';
const ts = require('typescript');
const { parseEffect } = require('./effects.cjs');
const { parseChannel } = require('./channels.cjs');
const K = ts.SyntaxKind;

// Local slot numbers are relocated when a component is instantiated.
function hooks(props, fail) {
  const memory = new Map(),
    values = new Map(),
    setters = new Map(),
    initial = [],
    channels = [],
    effects = [];
  function literal(expr) {
    if (ts.isStringLiteralLike(expr) && !expr.text.includes('\0')) return expr.text;
    if (expr.kind === K.TrueKeyword || expr.kind === K.FalseKeyword)
      return expr.kind === K.TrueKeyword;
    const neg = ts.isPrefixUnaryExpression(expr) && expr.operator === K.MinusToken;
    const token = neg ? expr.operand : expr;
    if (ts.isNumericLiteral(token)) {
      const n = Number(token.text) * (neg ? -1 : 1);
      if (Number.isInteger(n) && n >= -2147483648 && n <= 2147483647) return n;
    }
    fail(expr, 'Expected a string, boolean or signed 32-bit integer literal');
  }
  function declare(stmt) {
    if (ts.isExpressionStatement(stmt)) {
      effects.push(parseEffect(stmt, { values, setters, initial, literal, fail, props }));
      return;
    }
    const list = ts.isVariableStatement(stmt) && stmt.declarationList;
    const decl = list && list.declarations[0];
    const call = decl?.initializer;
    const channel = call && ts.isCallExpression(call) && call.expression.getText() === 'useChannel';
    const pair = decl && ts.isArrayBindingPattern(decl.name) && decl.name.elements;
    if (
      !pair ||
      pair.length !== 2 ||
      pair.some(
        (e) =>
          !ts.isBindingElement(e) || !ts.isIdentifier(e.name) || e.initializer || e.dotDotDotToken,
      ) ||
      !(list.flags & ts.NodeFlags.Const) ||
      list.declarations.length !== 1 ||
      !call ||
      !ts.isCallExpression(call) ||
      (!channel && call.expression.getText() !== 'useState') ||
      call.questionDotToken ||
      (channel ? call.arguments.length !== 2 : ![1, 2].includes(call.arguments.length)) ||
      call.typeArguments
    )
      fail(
        stmt,
        channel
          ? 'Expected const [value, active] = useChannel(name, options)'
          : 'Expected const [value, setValue] = useState(literal) before return',
      );
    const [name, setter] = pair.map((e) => e.name.text);
    if (
      name === setter ||
      [name, setter].some(
        (k) =>
          props.has(k) ||
          values.has(k) ||
          setters.has(k) ||
          ['useState', 'useChannel', 'setInterval', 'useEffect', 'clearInterval'].includes(k),
      )
    )
      fail(stmt, 'Duplicate state, setter or prop name');
    values.set(name, initial.length);
    if (channel) {
      const config = parseChannel(call, initial.length, literal, fail);
      channels.push(config);
      values.set(setter, initial.length + 1);
      initial.push(config.initial, false);
      return;
    }
    if (call.arguments.length === 2)
      memory.set(name, require('./memory.cjs').options(ts, call, 1, fail));
    setters.set(setter, initial.length);
    initial.push(literal(call.arguments[0]));
  }
  function binding(expr) {
    if (ts.isIdentifier(expr) && values.has(expr.text)) return { slot: values.get(expr.text) };
    if (!ts.isConditionalExpression(expr)) return;
    const slot = values.get(expr.condition.getText());
    if (typeof initial[slot] !== 'boolean') fail(expr, 'Condition must be boolean state');
    return { slot, yes: literal(expr.whenTrue), no: literal(expr.whenFalse) };
  }
  function click(fn) {
    let call = fn.body;
    if (
      ts.isBlock(call) &&
      call.statements.length === 1 &&
      ts.isExpressionStatement(call.statements[0])
    )
      call = call.statements[0].expression;
    if (
      fn.parameters.length ||
      fn.modifiers?.length ||
      !ts.isCallExpression(call) ||
      call.questionDotToken ||
      call.typeArguments ||
      call.arguments.length !== 1 ||
      (!setters.has(call.expression.getText()) && call.expression.getText() !== 'navigate')
    )
      fail(fn, 'onClick expects () => setValue(expression)');
    if (call.expression.getText() === 'navigate' && !setters.has('navigate')) {
      if (!ts.isStringLiteralLike(call.arguments[0]))
        fail(fn, 'Expected a literal navigation path');
      return { op: 'navigate', arg: call.arguments[0].text };
    }
    const slot = setters.get(call.expression.getText()),
      arg = call.arguments[0];
    const type = typeof initial[slot];
    const own = (e) => ts.isIdentifier(e) && values.get(e.text) === slot;
    if (
      type === 'boolean' &&
      ts.isPrefixUnaryExpression(arg) &&
      arg.operator === K.ExclamationToken &&
      own(arg.operand)
    )
      return { slot, op: 'toggle' };
    if (
      type === 'number' &&
      ts.isBinaryExpression(arg) &&
      own(arg.left) &&
      [K.PlusToken, K.MinusToken].includes(arg.operatorToken.kind)
    ) {
      const delta = literal(arg.right);
      if (typeof delta !== 'number') fail(arg, 'Expected integer step');
      return { slot, op: 'add', arg: arg.operatorToken.kind === K.PlusToken ? delta : -delta };
    }
    const next = literal(arg);
    if (typeof next !== type) fail(arg, 'Setter must preserve state type');
    return { slot, op: 'set', arg: next };
  }
  return { memory, setters, values, literal, initial, channels, effects, declare, binding, click };
}
module.exports = { hooks };
