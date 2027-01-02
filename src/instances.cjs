'use strict';
const ts = require('typescript');
const K = ts.SyntaxKind;
const receiver = Symbol('service receiver');
const modifier = (node, kind) => node.modifiers?.some((t) => t.kind === kind);

// A service instance is a compile-time scope. Only its scalar slots live on the device.
function instances({ app, check, slot, state, functions, globals, handler, initialized }) {
  const classes = new Map(),
    instances = new Map(),
    aliases = new Map(),
    owners = new Map(),
    building = new Set();
  function register(node, id) {
    const base = node.heritageClauses?.[0];
    check(
      node.name &&
        !classes.has(id) &&
        !node.typeParameters &&
        node.modifiers?.every((m) => m.kind === K.ExportKeyword) !== false &&
        node.heritageClauses?.length === 1 &&
        base.token === K.ExtendsKeyword &&
        base.types.length === 1 &&
        base.types[0].getText() === 'ForgeService',
      node,
      'Expected a named ForgeService class',
    );
    const members = new Map(),
      deps = new Map();
    let constructor;
    for (const m of node.members) {
      if (ts.isConstructorDeclaration(m)) {
        const b = m.body?.statements;
        check(
          !constructor &&
            !m.modifiers &&
            b?.length === 1 &&
            ts.isExpressionStatement(b[0]) &&
            ts.isCallExpression(b[0].expression) &&
            b[0].expression.expression.kind === K.SuperKeyword &&
            !b[0].expression.arguments.length,
          m,
          'Use a constructor with only super()',
        );
        constructor = m;
        for (const p of m.parameters) {
          check(
            ts.isIdentifier(p.name) &&
              !p.initializer &&
              !p.dotDotDotToken &&
              !p.questionToken &&
              p.modifiers?.length === 2 &&
              modifier(p, K.PrivateKeyword) &&
              modifier(p, K.ReadonlyKeyword) &&
              p.type &&
              ts.isTypeReferenceNode(p.type) &&
              !p.type.typeArguments &&
              !deps.has(p.name.text),
            p,
            'Expected private readonly service dependency',
          );
          deps.set(p.name.text, p.type.getText());
        }
        continue;
      }
      check(
        m.name &&
          ts.isIdentifier(m.name) &&
          !m.questionToken &&
          !members.has(m.name.text) &&
          !m.modifiers?.some(
            (t) =>
              ![K.PrivateKeyword, K.PublicKeyword, K.ReadonlyKeyword, K.AsyncKeyword].includes(
                t.kind,
              ),
          ) &&
          ((ts.isPropertyDeclaration(m) && m.initializer && !m.exclamationToken) ||
            (ts.isMethodDeclaration(m) && m.body && !m.asteriskToken && !m.typeParameters)),
        m,
        'Expected distinct initialized fields or instance methods',
      );
      members.set(m.name.text, m);
    }
    for (const k of deps.keys()) check(!members.has(k), node, 'Duplicate service dependency');
    classes.set(id, { node, members, deps });
  }
  // Bind public device actions to the same command IR used by dispatch().
  function registerDriver(id, rows, node) {
    check(!classes.has(id), node, 'Duplicate service');
    const members = new Map();
    for (const row of rows) {
      if (!['dispatch', 'delta'].includes(row.kind)) continue;
      const name = row.symbol.slice(('forge_task_' + row.service + '_').length);
      check(!members.has(name), node, 'Ambiguous device command ' + name);
      const delta = row.kind === 'delta';
      const code =
        'function invoke(' +
        (delta ? 'value:number' : '') +
        '){dispatch(' +
        JSON.stringify(row.key) +
        (delta ? ',value' : '') +
        ');}';
      members.set(
        name,
        ts.createSourceFile(row.file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
          .statements[0],
      );
    }
    classes.set(id, { node, members, deps: new Map(), driver: true });
  }
  function build(id, at) {
    const type = classes.get(id);
    check(type && !building.has(type), at, 'Missing or circular service dependency: ' + id);
    if (instances.has(type)) return instances.get(type);
    check(building.size < 32, at, 'Service dependency chain is too deep');
    building.add(type);
    const object = { fields: new Map(), methods: new Map(), deps: new Map(), type };
    for (const [k, v] of type.deps) object.deps.set(k, build(v, type.node));
    const key = 'service:' + type.node.getSourceFile().fileName + '#' + type.node.name.text;
    for (const [k, m] of type.members) {
      if (type.driver || ts.isMethodDeclaration(m)) {
        object.methods.set(k, m);
        owners.set(m, object);
        continue;
      }
      const x = m.initializer,
        stored = ts.isCallExpression(x) && x.expression.getText() === 'persist';
      if (stored)
        check(
          x.arguments.length === 2 &&
            ts.isStringLiteralLike(x.arguments[0]) &&
            /^[A-Za-z_][\w.-]{0,62}$/.test(x.arguments[0].text),
          x,
          'Expected persist(key, defaultValue)',
        );
      const value = state.literal(stored ? x.arguments[1] : x);
      check(!m.type || m.type.getText() === typeof value, m, 'Service field type mismatch');
      const ref = slot(id + '.' + k, value, m, true);
      object.fields.set(k, ref);
      app.shared.push(
        stored
          ? { ...ref, key: 'storage:' + x.arguments[0].text, storage: x.arguments[0].text }
          : { ...ref, key: key + '.' + k },
      );
    }
    instances.set(type, object);
    building.delete(type);
    const init = object.methods.get('onInit');
    if (init && !initialized.has(key)) {
      initialized.add(key);
      app.timers.push({ id: handler(init).arg, ms: 1, repeat: false, watch: [] });
    }
    return object;
  }
  function mount(d, x) {
    check(
      ts.isIdentifier(d.name) &&
        x.arguments.length === 1 &&
        ts.isIdentifier(x.arguments[0]) &&
        !x.questionDotToken &&
        !x.typeArguments &&
        !aliases.has(d.name.text),
      d,
      'Expected const service = useService(ServiceClass)',
    );
    const obj = build(x.arguments[0].text, x);
    aliases.set(d.name.text, obj);
    for (const [k, m] of obj.type.members) {
      if (modifier(m, K.PrivateKeyword) || k === 'onInit') continue;
      const name = d.name.text + '.' + k;
      if (obj.methods.has(k)) functions.set(name, m);
      else globals.set(name, obj.fields.get(k));
    }
  }
  function lookup(x, env) {
    if (!ts.isPropertyAccessExpression(x)) return;
    let owner = x.expression,
      obj;
    const local = env.get(receiver);
    if (owner.kind === K.ThisKeyword) obj = local;
    else if (ts.isIdentifier(owner)) obj = aliases.get(owner.text);
    else if (
      ts.isPropertyAccessExpression(owner) &&
      owner.expression.kind === K.ThisKeyword &&
      !owner.questionDotToken
    )
      obj = local?.deps.get(owner.name.text);
    if (!obj) return;
    const k = x.name.text,
      m = obj.type.members.get(k);
    check(
      m &&
        !x.questionDotToken &&
        k !== 'onInit' &&
        (obj === local || !modifier(m, K.PrivateKeyword)),
      x,
      'Unknown or private service member ' + k,
    );
    return {
      field: obj.fields.get(k),
      method: obj.methods.get(k),
      write: obj === local && !modifier(m, K.ReadonlyKeyword),
    };
  }
  return { registerDriver, register, mount, lookup, owners, receiver };
}
module.exports = { instances };
