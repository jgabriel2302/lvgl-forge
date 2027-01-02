'use strict';
const ts = require('typescript');
const K = ts.SyntaxKind;

// Reuse the checked function lowerers. A view keeps the original filename,
// method locations and AST, with no evaluation or JavaScript transpilation.
function register(node, mod, libraries, native, logic, fail, pending, groups) {
  const base = node.heritageClauses?.[0];
  const parent = base?.types[0];
  const kind = parent?.expression.getText();
  const injected = kind === 'ForgeWorkflow' && parent.typeArguments?.length === 1;
  if (
    parent?.typeArguments &&
    !injected &&
    ['ForgeRules', 'ForgeWorker', 'ForgeWorkflow'].includes(kind)
  )
    fail(node, 'Invalid group type');
  if (!['ForgeRules', 'ForgeWorkflow', 'ForgeWorker'].includes(kind)) return false;
  const name = node.name.text;
  const valid = /^[a-zA-Z][a-zA-Z0-9_]{0,62}$/;
  if (
    !libraries.has(kind) ||
    !valid.test(name) ||
    node.modifiers.length !== 1 ||
    node.typeParameters ||
    node.heritageClauses.length !== 1 ||
    base.token !== K.ExtendsKeyword ||
    base.types.length !== 1 ||
    !node.members.length
  )
    fail(node, 'Invalid Forge group declaration');
  const device = injected ? { name: 'device', type: parent.typeArguments[0].getText() } : undefined;
  const group = { device, file: mod.fileName, name, kind, methods: [] };
  groups.set(name, group);
  native.groups.push(group);
  for (const m of node.members) {
    if (
      !ts.isMethodDeclaration(m) ||
      !ts.isIdentifier(m.name) ||
      !valid.test(m.name.text) ||
      group.methods.includes(m.name.text) ||
      !m.body ||
      m.typeParameters ||
      m.questionToken ||
      m.asteriskToken ||
      (injected
        ? !!m.modifiers?.length
        : m.modifiers?.filter((t) => t.kind === K.StaticKeyword).length !== 1) ||
      m.modifiers?.filter((t) => t.kind === K.AsyncKeyword).length > 1 ||
      m.modifiers?.some(
        (t) => t.kind !== K.StaticKeyword && !(kind === 'ForgeWorker' && t.kind === K.AsyncKeyword),
      )
    )
      fail(m, 'Expected distinct static Forge group methods');
    const key = m.name.text;
    group.methods.push(key);
    const fn = Object.create(m, {
      device: { value: device },
      forgeGroup: { value: group },
      kind: { value: K.FunctionDeclaration },
      modifiers: {
        value: (m.modifiers || []).map((t) =>
          t.kind === K.StaticKeyword ? { kind: K.ExportKeyword } : t,
        ),
      },
    });
    if (kind === 'ForgeRules') {
      native.addPolicy(key, fn, mod.fileName, mod.fileName, logic, fail, m);
    } else if (kind === 'ForgeWorkflow') {
      if (
        !injected &&
        (!libraries.has('Task') || m.parameters[0]?.type?.typeName?.getText() !== 'Task')
      )
        fail(m, 'Expected a Task port on the workflow method');
      pending.push(() =>
        require('./tasks.cjs').parse(
          fn,
          mod,
          native.tasks,
          fail,
          native.policies,
          undefined,
          groups,
          group,
        ),
      );
    } else {
      const before = native.workers.length + native.flows.length;
      require('./stdlib.cjs').worker(fn, libraries, native.workers, fail);
      require('./worker.cjs').parse(fn, libraries, native.flows, fail);
      if (before === native.workers.length + native.flows.length)
        fail(m, 'Unsupported ForgeWorker method');
    }
  }
  return true;
}
module.exports = { register };
