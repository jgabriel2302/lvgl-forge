'use strict';
const ts = require('typescript');
const K = ts.SyntaxKind;

// A service is a namespace for statically bound handlers. No JS objects are instantiated.
function register(node, mod, native, fail, pending, defs, logic, groups) {
  const name = node.name.text;
  const base = node.heritageClauses?.[0];
  const valid = /^[A-Za-z][A-Za-z0-9_]{0,47}$/;
  if (
    !valid.test(name) ||
    node.typeParameters ||
    node.modifiers.length !== 1 ||
    node.heritageClauses?.length !== 1 ||
    base.token !== K.ExtendsKeyword ||
    base.types.length !== 1 ||
    base.types[0].getText() !== 'ForgeService' ||
    defs.has(name) ||
    native.serviceNames?.has(name)
  )
    fail(node, 'Expected a unique exported class extending ForgeService');
  (native.serviceNames ??= new Set()).add(name);
  const methods = new Map();
  const ctor = node.members.find(ts.isConstructorDeclaration);
  let device;
  if (ctor) {
    const p = ctor.parameters[0],
      body = ctor.body?.statements;
    if (
      ctor.parameters.length !== 1 ||
      ctor.modifiers ||
      !ts.isIdentifier(p.name) ||
      !valid.test(p.name.text) ||
      !p.type ||
      !valid.test(p.type.getText()) ||
      p.initializer ||
      p.questionToken ||
      p.dotDotDotToken ||
      p.modifiers?.length !== 2 ||
      !p.modifiers.some((t) => t.kind === K.PrivateKeyword) ||
      !p.modifiers.some((t) => t.kind === K.ReadonlyKeyword) ||
      body?.length !== 1 ||
      !ts.isExpressionStatement(body[0]) ||
      !ts.isCallExpression(body[0].expression) ||
      body[0].expression.expression.kind !== K.SuperKeyword ||
      body[0].expression.arguments.length
    )
      fail(ctor, 'Expected one private readonly device and super()');
    device = { name: p.name.text, type: p.type.getText() };
  }
  let bindings;
  for (const m of node.members) {
    if (m === ctor) continue;
    if (
      !m.name ||
      !ts.isIdentifier(m.name) ||
      !valid.test(m.name.text) ||
      (device && ts.isMethodDeclaration(m)
        ? !!m.modifiers?.length
        : !m.modifiers?.some((x) => x.kind === K.StaticKeyword)) ||
      m.questionToken
    )
      fail(m, 'Expected a static service method or bindings');
    if (
      ts.isPropertyDeclaration(m) &&
      m.name.text === 'bindings' &&
      !bindings &&
      m.modifiers.length === 2 &&
      m.modifiers.some((x) => x.kind === K.ReadonlyKeyword) &&
      m.initializer
    ) {
      bindings = m.initializer;
      continue;
    }
    if (!ts.isMethodDeclaration(m) || methods.has(m.name.text))
      fail(m, 'Invalid or duplicate service method');
    methods.set(m.name.text, device ? Object.create(m, { device: { value: device } }) : m);
  }
  if (!bindings) fail(node, 'Expected static readonly bindings');
  const used = new Set();
  native.parse(bindings, mod.fileName, defs, logic, fail, {
    name,
    device,
    bind(key, kind, at) {
      const m = methods.get(key);
      if (!m) fail(at, 'Missing service method ' + key);
      const storage = kind === 'storage' || kind === 'textStorage';
      const count = storage || kind === 'delta' || kind === 'request' ? 2 : 1;
      const port = m.parameters[0]?.type;
      if (
        (!device &&
          (!port || !ts.isTypeReferenceNode(port) || port.typeName.getText() !== 'Task')) ||
        m.parameters.length !== count - (device ? 1 : 0) ||
        (count === 2 &&
          m.parameters[device ? 0 : 1].type?.getText() !== (storage ? 'boolean' : 'number')) ||
        m.type?.getText() !== (storage ? 'boolean' : 'void')
      )
        fail(m, 'Invalid ' + kind + ' service signature');
      used.add(key);
    },
  });
  for (const [key, m] of methods) {
    if (!used.has(key)) fail(m, 'Unbound service method ' + key);
    pending.push(() =>
      require('./tasks.cjs').parse(m, mod, native.tasks, fail, native.policies, name, groups),
    );
  }
}
module.exports = { register };
