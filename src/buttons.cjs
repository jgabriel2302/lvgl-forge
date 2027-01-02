'use strict';
const ts = require('typescript');
const events = ['onPress', 'onRelease', 'onClick', 'onDoubleClick', 'onLongPress'];
function parse(stmt, out, fail, logic) {
  if (
    !ts.isExpressionStatement(stmt) ||
    !ts.isCallExpression(stmt.expression) ||
    stmt.expression.expression.getText() !== 'useButton'
  )
    return false;
  const call = stmt.expression,
    [id, opts] = call.arguments;
  if (
    call.arguments.length !== 2 ||
    call.questionDotToken ||
    call.typeArguments ||
    !ts.isStringLiteralLike(id) ||
    !/^[a-zA-Z_][\w.-]{0,63}$/.test(id.text) ||
    !ts.isObjectLiteralExpression(opts)
  )
    fail(stmt, 'Expected useButton(id, options)');
  const item = { id: id.text };
  for (const p of opts.properties) {
    if (!ts.isPropertyAssignment(p) || !ts.isIdentifier(p.name) || Object.hasOwn(item, p.name.text))
      fail(p, 'Invalid button option');
    const k = p.name.text,
      x = p.initializer;
    if (k === 'route' && ts.isStringLiteralLike(x)) item.route = x.text;
    else if (['doubleClickMs', 'longPressMs'].includes(k)) {
      if (!ts.isNumericLiteral(x) || !Number.isInteger(+x.text) || +x.text < 50 || +x.text > 10000)
        fail(x, 'Button duration must be 50–10000 ms');
      item[k] = +x.text;
    } else if (events.includes(k) && logic?.has(x)) {
      item[k] = logic.handler(x);
    } else if (events.includes(k)) {
      if (
        !ts.isArrowFunction(x) ||
        x.modifiers?.length ||
        x.parameters.length ||
        !ts.isCallExpression(x.body) ||
        x.body.questionDotToken ||
        x.body.typeArguments ||
        x.body.arguments.length !== 1 ||
        !ts.isStringLiteralLike(x.body.arguments[0]) ||
        !['navigate', 'dispatch', 'activate'].includes(x.body.expression.getText())
      )
        fail(x, 'Expected () => navigate(path), dispatch(command) or activate(carouselId)');
      item[k] = { op: x.body.expression.getText(), arg: x.body.arguments[0].text };
    } else fail(p, 'Invalid button option ' + k);
  }
  if (!events.some((k) => item[k])) fail(stmt, 'Expected a button handler');
  item.route ??= '/';
  item.doubleClickMs = item.onDoubleClick ? (item.doubleClickMs ?? 300) : 0;
  item.longPressMs = item.onLongPress ? (item.longPressMs ?? 800) : 0;
  out.push(item);
  return true;
}
function collect(root, buttons, encoders, targets, commands) {
  const page = (path) =>
    root.routes ? root.routes.entries.findIndex((r) => r.path === path) : path === '/' ? 0 : -1;
  const seen = new Set();
  for (const b of buttons) {
    const key = b.id + ':' + b.route;
    if (seen.has(key)) throw Error('Duplicate button route ' + key);
    seen.add(key);
    if (encoders.some((e) => e.id === b.id)) throw Error('Button and encoder IDs must differ');
    b.page = page(b.route);
    if (b.page < 0) throw Error('Unknown button route ' + b.route);
    for (const k of events) {
      const a = b[k];
      if (!a || a.op === 'app') continue;
      if (a.op === 'activate') {
        const node = targets.get(a.arg),
          c = node?.carousel;
        if (node?.tag === 'button' && node.data?.['on-click']) {
          a.button = node.index;
          continue;
        }
        if (!c?.indexed) throw Error('Expected indexed carousel or data button for activate');
        if (b.selectionSlot !== undefined && b.selectionSlot !== c.slot)
          throw Error('Use one carousel per button route');
        b.selectionSlot = c.slot;
        a.paths = c.cards.map((card) => {
          const click = node.children.find((n) => n.index === card.index).children[0].click;
          if (click?.op !== 'navigate') throw Error('Expected navigation on main carousel buttons');
          return click.arg;
        });
      } else if (a.op === 'navigate') {
        if (!root.routes || page(a.arg) < 0) throw Error('Unknown button destination ' + a.arg);
      } else {
        if (!/^[a-zA-Z_][\w.-]{0,63}$/.test(a.arg)) throw Error('Invalid button command');
        commands.add(a.arg);
      }
    }
  }
}
module.exports = { parse, collect, events };
