'use strict';
const ts = require('typescript');
const K = ts.SyntaxKind;

const id = (node, name) => !!node && ts.isIdentifier(node) && node.text === name;
const call = (node, name, count) =>
  !!node &&
  ts.isCallExpression(node) &&
  id(node.expression, name) &&
  !node.typeArguments &&
  !node.questionDotToken &&
  node.arguments.length === count;
const arrow = (node, count) =>
  !!node &&
  ts.isArrowFunction(node) &&
  !node.modifiers?.length &&
  !node.typeParameters &&
  node.parameters.length === count;

function expression(fn) {
  if (!arrow(fn, 0)) return;
  if (!ts.isBlock(fn.body)) return fn.body;
  const [stmt] = fn.body.statements;
  if (fn.body.statements.length === 1 && ts.isExpressionStatement(stmt)) return stmt.expression;
}

// Recognize the complete lifetime of a single interval, including its cleanup.
// No project functions or expressions are executed.
function parseEffect(stmt, { values, setters, initial, literal, fail, props }) {
  const expr = stmt.expression;
  if (!call(expr, 'useEffect', 2)) fail(stmt, 'Expected useEffect(callback, dependencies)');
  const [fn, deps] = expr.arguments;
  if (
    !arrow(fn, 0) ||
    !ts.isBlock(fn.body) ||
    !ts.isArrayLiteralExpression(deps) ||
    deps.elements.length > 1
  )
    fail(expr, 'Use an effect block with [] or [booleanState]');
  const body = [...fn.body.statements];
  let gate = null;
  if (deps.elements.length) {
    const dep = deps.elements[0];
    gate = ts.isIdentifier(dep) ? values.get(dep.text) : undefined;
    const guard = body.shift();
    if (
      typeof initial[gate] !== 'boolean' ||
      !guard ||
      !ts.isIfStatement(guard) ||
      guard.elseStatement ||
      !ts.isPrefixUnaryExpression(guard.expression) ||
      guard.expression.operator !== K.ExclamationToken ||
      !id(guard.expression.operand, dep.text) ||
      !ts.isReturnStatement(guard.thenStatement) ||
      guard.thenStatement.expression
    )
      fail(fn, 'Expected if (!running) return; matching a boolean dependency [running]');
  }
  const [start, cleanup] = body;
  const list = start && ts.isVariableStatement(start) && start.declarationList;
  const decl = list && list.declarations[0];
  if (
    body.length !== 2 ||
    !decl ||
    list.declarations.length !== 1 ||
    !(list.flags & ts.NodeFlags.Const) ||
    !ts.isIdentifier(decl.name) ||
    !call(decl.initializer, 'setInterval', 2)
  )
    fail(fn, 'Expected const timer = setInterval(callback, milliseconds) and cleanup');
  const name = decl.name.text;
  if (
    values.has(name) ||
    setters.has(name) ||
    props.has(name) ||
    ['setInterval', 'clearInterval', 'useEffect', 'useState'].includes(name)
  )
    fail(decl, 'Use a distinct interval name');
  const clear = ts.isReturnStatement(cleanup) && expression(cleanup.expression);
  if (!call(clear, 'clearInterval', 1) || !id(clear.arguments[0], name))
    fail(cleanup, 'Return () => clearInterval(' + name + ') from the effect');
  const [handler, delay] = decl.initializer.arguments;
  const ms = literal(delay);
  if (typeof ms !== 'number' || ms < 10) fail(delay, 'Interval must be at least 10 ms');
  const update = expression(handler);
  const setter = update && ts.isCallExpression(update) && update.expression;
  const slot = setter && ts.isIdentifier(setter) ? setters.get(setter.text) : undefined;
  if (typeof initial[slot] !== 'number' || !call(update, setter.text, 1))
    fail(handler, 'Interval must call one numeric state setter');
  const updater = update.arguments[0];
  const param = arrow(updater, 1) && updater.parameters[0];
  if (
    !param ||
    !ts.isIdentifier(param.name) ||
    param.dotDotDotToken ||
    param.initializer ||
    param.questionToken
  )
    fail(updater, 'Use a functional update such as prev => prev + 1');
  const prev = param.name.text;
  let step = updater.body;
  while (ts.isParenthesizedExpression(step)) step = step.expression;
  const effect = { gate, slot, ms, op: 'add' };
  function integer(node) {
    const n = literal(node);
    if (typeof n !== 'number') fail(node, 'Expected an integer literal');
    return n;
  }
  if (ts.isConditionalExpression(step)) {
    const cond = step.condition;
    if (
      !ts.isBinaryExpression(cond) ||
      !id(cond.left, prev) ||
      cond.operatorToken.kind !== K.GreaterThanEqualsToken
    )
      fail(cond, 'Use prev >= limit ? reset : prev + step');
    effect.limit = integer(cond.right);
    effect.reset = integer(step.whenTrue);
    step = step.whenFalse;
  }
  if (
    !ts.isBinaryExpression(step) ||
    !id(step.left, prev) ||
    ![K.PlusToken, K.MinusToken].includes(step.operatorToken.kind)
  )
    fail(step, 'Expected prev + step or prev - step');
  effect.arg = integer(step.right) * (step.operatorToken.kind === K.MinusToken ? -1 : 1);
  return effect;
}
module.exports = { parseEffect };
