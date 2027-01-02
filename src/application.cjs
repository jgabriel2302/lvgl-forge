'use strict';
const ts = require('typescript');
const K = ts.SyntaxKind;
const name = /^[A-Za-z_][\w.-]{0,63}$/;
const literal = (value) => ({ value, type: typeof value });
const callName = (x) => x && ts.isCallExpression(x) && x.expression.getText();

// Application IR contains only checked operations. Source names never become C identifiers.
function application(state, data, fail, file, initialized = new Set()) {
  const functions = new Map(),
    globals = new Map(),
    stores = new Map(),
    services = new Map();
  const app = {
    handlers: [],
    computed: [],
    timers: [],
    shared: [],
    labels: [],
    commands: [],
    services: [],
  };
  const refs = new Map();
  const setters = state.setters,
    active = new Set();
  let budget = 8192,
    locals = 0;
  const check = (test, at, message) => {
    if (!test) fail(at, message);
  };
  function symbol(id, ref, at) {
    check(
      !globals.has(id) && !state.values.has(id) && !data.vars.has(id),
      at,
      'Duplicate application binding ' + id,
    );
    globals.set(id, ref);
  }
  function slot(id, value, at, internal = false) {
    const ref = { slot: state.initial.length, type: typeof value };
    if (id && !internal) symbol(id, ref, at);
    app.labels.push({ slot: ref.slot, id: id || 'computed' });
    state.initial.push(value);
    return ref;
  }
  function record(id, node, key, setter, memory) {
    check(
      ts.isObjectLiteralExpression(node) && node.properties.length,
      node,
      'Expected a flat record',
    );
    for (const p of node.properties) {
      check(ts.isPropertyAssignment(p) && ts.isIdentifier(p.name), p, 'Expected a named field');
      const field = p.name.text,
        ref = slot(id + '.' + field, state.literal(p.initializer), p);
      if (key) app.shared.push({ ...ref, key: key + '.' + field, ...(memory ? { memory } : {}) });
      if (setter) setters.set(setter + '.' + field, ref.slot);
    }
  }
  const instances = require('./instances.cjs').instances({
    app,
    check,
    slot,
    state,
    functions,
    globals,
    handler,
    initialized,
  });
  function moduleItem(s, id, origin) {
    if (ts.isClassDeclaration(s)) return instances.register(s, id);
    if (ts.isFunctionDeclaration(s) && s.body && !s.asteriskToken) {
      check(!functions.has(id), s, 'Duplicate function');
      functions.set(id, s);
    } else if (ts.isVariableDeclaration(s) && callName(s.initializer) === 'createStore') {
      stores.set(id, {
        memory: require('./memory.cjs').options(ts, s.initializer, 1, fail),
        node: s.initializer.arguments[0],
        key: origin + '#' + s.name.text,
      });
    } else if (ts.isVariableDeclaration(s) && callName(s.initializer) === 'defineService') {
      const [prefix, methods] = s.initializer.arguments;
      const memory = require('./memory.cjs').options(ts, s.initializer, 2, fail);
      check(
        prefix &&
          ts.isStringLiteralLike(prefix) &&
          methods &&
          ts.isObjectLiteralExpression(methods),
        s,
        'Expected service name and command contract',
      );
      for (const p of methods.properties) {
        check(
          ts.isPropertyAssignment(p) &&
            ts.isIdentifier(p.name) &&
            callName(p.initializer) === 'command' &&
            p.initializer.arguments.length === 0 &&
            p.initializer.typeArguments?.length === 2 &&
            ['number', 'boolean', 'void'].includes(p.initializer.typeArguments[0].getText()) &&
            ['number', 'boolean'].includes(p.initializer.typeArguments[1].getText()),
          p,
          'Expected command<number | boolean | void, number | boolean>()',
        );
        const key = prefix.text + '.' + p.name.text;
        check(name.test(key), p, 'Invalid service name');
        const [input, output] = p.initializer.typeArguments.map((t) => t.getText());
        services.set(id + '.' + p.name.text, { key, input, output, ...(memory ? { memory } : {}) });
      }
    } else fail(s, 'Expected a function, createStore or defineService');
  }
  function typed(ref, t, x) {
    check(ref?.type === t, x, 'Expected ' + t);
    return ref;
  }
  function expr(x, env = new Map(), depth = 0) {
    check(x && --budget > 0 && depth < 32, x || 0, 'Application expression exceeds limit');
    const sub = (n) => expr(n, env, depth + 1);
    if (ts.isParenthesizedExpression(x)) return sub(x.expression);
    if (ts.isIdentifier(x) || ts.isPropertyAccessExpression(x)) {
      const id = x.getText();
      const member = instances.lookup(x, env);
      if (member) {
        check(member.field, x, 'Expected service field');
        return member.field;
      }
      if (env.has(id)) return env.get(id);
      if (globals.has(id)) return globals.get(id);
      if (state.values.has(id)) {
        const slot = state.values.get(id);
        return { slot, type: typeof state.initial[slot] };
      }
      if (ts.isPropertyAccessExpression(x) && x.name.text === 'length') {
        const rows = data.vars.get(x.expression.getText());
        if (rows?.type === 'list') return { source: rows.source, count: true, type: 'number' };
      }
      const d = data.vars.get(id);
      if (d && ['boolean', 'string'].includes(d.type)) return { source: d.source, type: d.type };
      fail(x, 'Unknown scalar ' + id);
    }
    if (ts.isConditionalExpression(x)) {
      const a = typed(sub(x.condition), 'boolean', x),
        b = sub(x.whenTrue),
        c = typed(sub(x.whenFalse), b.type, x);
      return { op: '?', a, b, c, type: b.type };
    }
    if (ts.isPrefixUnaryExpression(x) && [K.ExclamationToken, K.MinusToken].includes(x.operator)) {
      const type = x.operator === K.MinusToken ? 'number' : 'boolean';
      return { op: type === 'number' ? 'neg' : '!', a: typed(sub(x.operand), type, x), type };
    }
    if (ts.isBinaryExpression(x)) {
      const op = x.operatorToken.getText(),
        a = sub(x.left),
        b = typed(sub(x.right), a.type, x);
      const allowed =
        a.type === 'number'
          ? ['+', '-', '*', '/', '%', '<', '>', '<=', '>=']
          : a.type === 'boolean'
            ? ['&&', '||']
            : [];
      check(['===', '!==', ...allowed].includes(op), x, 'Unsupported operator ' + op);
      return { op, a, b, type: ['+', '-', '*', '/', '%'].includes(op) ? 'number' : 'boolean' };
    }
    if (ts.isCallExpression(x)) {
      const id = callName(x);
      if (['Math.max', 'Math.min', 'Math.round'].includes(id)) {
        check(x.arguments.length === (id === 'Math.round' ? 1 : 2), x, 'Invalid math arguments');
        const [a, b] = x.arguments.map((n) => typed(sub(n), 'number', n));
        return b ? { op: id.slice(5), a, b, type: 'number' } : a;
      }
      const f = instances.lookup(x.expression, env)?.method || functions.get(id);
      check(
        f &&
          !active.has(f) &&
          f.body.statements.length === 1 &&
          ts.isReturnStatement(f.body.statements[0]),
        x,
        'Expected a nonrecursive single-return helper',
      );
      active.add(f);
      const args = argumentsFor(f, x.arguments.map(sub), x);
      const result = expr(f.body.statements[0].expression, args, depth + 1);
      active.delete(f);
      return result;
    }
    return literal(state.literal(x));
  }
  function argumentsFor(f, args, x) {
    check(f.parameters.length === args.length, x, 'Wrong number of arguments');
    const env = new Map();
    if (instances.owners.has(f)) env.set(instances.receiver, instances.owners.get(f));
    f.parameters.forEach((p, i) => {
      check(
        ts.isIdentifier(p.name) && !p.initializer && !p.dotDotDotToken,
        p,
        'Expected simple parameter',
      );
      env.set(p.name.text, p.type ? typed(args[i], p.type.getText(), p) : args[i]);
    });
    return env;
  }
  function block(node, env) {
    const body = ts.isBlock(node) ? node.statements : [node];
    const out = [];
    for (const s of body) {
      check(--budget > 0, s, 'Application block exceeds limit');
      if (ts.isVariableStatement(s)) {
        const [v] = s.declarationList.declarations;
        check(
          s.declarationList.declarations.length === 1 &&
            ts.isIdentifier(v.name) &&
            v.initializer &&
            s.declarationList.flags & ts.NodeFlags.BlockScoped,
          s,
          'Expected const or let',
        );
        const a = expr(v.initializer, env);
        const ref = {
          local: locals++,
          type: a.type,
          writable: !(s.declarationList.flags & ts.NodeFlags.Const),
        };
        check(locals <= 64, s, 'Too many locals');
        env.set(v.name.text, ref);
        out.push({ kind: 'local', ref, a });
        continue;
      }
      if (ts.isIfStatement(s)) {
        out.push({
          kind: 'if',
          a: typed(expr(s.expression, env), 'boolean', s),
          yes: block(s.thenStatement, new Map(env)),
          no: s.elseStatement ? block(s.elseStatement, new Map(env)) : [],
        });
        continue;
      }
      if (ts.isSwitchStatement(s)) {
        const a = expr(s.expression, env);
        let tail = out;
        for (const clause of s.caseBlock.clauses) {
          const list = [...clause.statements];
          check(
            list.length && [K.BreakStatement, K.ReturnStatement].includes(list.at(-1).kind),
            clause,
            'End each case with break or return',
          );
          if (ts.isBreakStatement(list.at(-1))) list.pop();
          const yes = list.flatMap((n) => block(n, new Map(env)));
          if (ts.isDefaultClause(clause)) {
            check(clause === s.caseBlock.clauses.at(-1), clause, 'Default must be last');
            tail.push(...yes);
          } else {
            const no = [];
            tail.push({
              kind: 'if',
              a: {
                op: '===',
                type: 'boolean',
                a,
                b: typed(expr(clause.expression, env), a.type, clause),
              },
              yes,
              no,
            });
            tail = no;
          }
        }
        continue;
      }
      if (ts.isReturnStatement(s) && !s.expression) {
        out.push({ kind: 'return' });
        continue;
      }
      const x = ts.isExpressionStatement(s) ? s.expression : s;
      if (ts.isBinaryExpression(x) && x.operatorToken.kind === K.EqualsToken) {
        const member = instances.lookup(x.left, env);
        if (member) {
          check(member.write && member.field, x, 'Write service state inside its own method');
          out.push({
            kind: 'write',
            slot: member.field.slot,
            a: typed(expr(x.right, env), member.field.type, x),
          });
          continue;
        }
        const ref = env.get(x.left.getText());
        if (refs.has(x.left.getText())) {
          const r = refs.get(x.left.getText());
          out.push({ kind: 'write', slot: r.slot, a: typed(expr(x.right, env), r.type, x) });
          continue;
        }
        check(ref?.writable, x, 'Only let locals can be assigned');
        out.push({ kind: 'assign', ref, a: typed(expr(x.right, env), ref.type, x) });
        continue;
      }
      check(ts.isCallExpression(x) && !x.questionDotToken, s, 'Unsupported application statement');
      const id = callName(x),
        args = x.arguments;
      const method = instances.lookup(x.expression, env)?.method;
      if (method) {
        check(
          !active.has(method) && !method.modifiers?.some((t) => t.kind === K.AsyncKeyword),
          x,
          'Recursive service call or inline async method',
        );
        const values = args.map((n) => {
          const a = expr(n, env),
            ref = { local: locals++, type: a.type, writable: false };
          check(locals <= 64, n, 'Too many locals');
          out.push({ kind: 'local', a, ref });
          return ref;
        });
        active.add(method);
        const body = block(method.body, argumentsFor(method, values, x));
        active.delete(method);
        const returns = (ops) =>
          ops.some(
            (o) => o.kind === 'return' || (o.kind === 'if' && (returns(o.yes) || returns(o.no))),
          );
        check(!returns(body), x, 'Use an event method reference for early returns');
        out.push(...body);
        continue;
      }
      if (id === 'dispatch' || id === 'navigate') {
        check(
          args.length >= 1 &&
            args.length <= (id === 'navigate' ? 1 : 2) &&
            ts.isStringLiteralLike(args[0]),
          x,
          'Expected a literal command or route',
        );
        const key = args[0].text;
        if (id === 'dispatch') {
          check(name.test(key), x, 'Invalid command');
          app.commands.push(key);
        } else check(require('./routes.cjs').valid(key), x, 'Invalid path');
        out.push({
          kind: id,
          key,
          a: args[1] ? typed(expr(args[1], env), 'number', x) : undefined,
        });
        continue;
      }
      if (id === 'cancelRequest') {
        const method = args.length === 1 && services.get(args[0].getText());
        check(!args.length || method, x, 'Expected cancelRequest() or a declared service method');
        out.push({ kind: 'cancel', key: method?.key });
        continue;
      }
      if (id.endsWith('.set') || (args[0] && ts.isObjectLiteralExpression(args[0]))) {
        check(
          args.length === 1 && ts.isObjectLiteralExpression(args[0]),
          x,
          'Expected a record update',
        );
        for (const p of args[0].properties) {
          check(ts.isPropertyAssignment(p) && ts.isIdentifier(p.name), p, 'Expected a named field');
          const slot = setters.get(id + '.' + p.name.text);
          check(slot !== undefined, p, 'Unknown record field');
          out.push({
            kind: 'write',
            slot,
            a: typed(expr(p.initializer, env), typeof state.initial[slot], p),
          });
        }
        continue;
      }
      if (setters.has(id) && args.length === 1) {
        const slot = setters.get(id);
        out.push({
          kind: 'write',
          slot,
          a: typed(expr(args[0], env), typeof state.initial[slot], x),
        });
        continue;
      }
      fail(x, 'Unknown action ' + id);
    }
    return out;
  }
  function handler(x, delta = false) {
    const f = functions.get(x.getText()) || x;
    check(
      (instances.owners.has(f) || ts.isFunctionDeclaration(f) || ts.isArrowFunction(f)) && f.body,
      x,
      'Expected a function',
    );
    const env = argumentsFor(f, delta ? [{ delta: true, type: 'number' }] : [], x);
    if (!state.initial.length) slot('', false, x);
    for (const [id, index] of state.values)
      if ([...setters.values()].includes(index) && !app.labels.some((l) => l.slot === index))
        app.labels.push({ id, slot: index });
    const id = app.handlers.length;
    app.handlers.push([]);
    if (f.modifiers?.some((m) => m.kind === K.AsyncKeyword)) {
      const list = f.body.statements,
        t = list?.at(-1);
      check(
        t && ts.isTryStatement(t) && t.catchClause && !t.catchClause.variableDeclaration,
        t || f,
        'End async handler with try/catch',
      );
      // The reply register lives for one continuation. Emit a new handler for
      // each await and share the failure path, without allocating promises.
      const hasReturn = (body) =>
        body.some(
          (n) => n.kind === 'return' || (n.kind === 'if' && (hasReturn(n.yes) || hasReturn(n.no))),
        );
      const stages = [];
      for (const node of t.tryBlock.statements) {
        const v = node.declarationList?.declarations[0];
        if (v?.initializer && ts.isAwaitExpression(v.initializer)) {
          const call = v.initializer.expression,
            method = services.get(callName(call));
          check(
            method &&
              ts.isIdentifier(v.name) &&
              call.arguments.length === (method.input === 'void' ? 0 : 1) &&
              node.declarationList.declarations.length === 1 &&
              node.declarationList.flags & ts.NodeFlags.Const &&
              !stages.some((s) => s.name === v.name.text) &&
              stages.length < 8,
            node,
            'Expected const result = await service.command(...) matching the service contract (at most eight stages)',
          );
          stages.push({ name: v.name.text, method, call, rest: [] });
        } else {
          check(stages.length, node, 'Expected a typed await at the start of try');
          stages.at(-1).rest.push(node);
        }
      }
      check(stages.length, t, 'Expected const result = await service.command(...)');
      // A continuation retains its service instance, never the transient locals of a previous step.
      const resume = () =>
        instances.owners.has(f)
          ? new Map([[instances.receiver, instances.owners.get(f)]])
          : new Map();
      const end = () => (t.finallyBlock ? block(t.finallyBlock, resume()) : []);
      let body = list.slice(0, -1).flatMap((n) => block(n, env)),
        scope = env;
      app.handlers[id] = body;
      const requests = [];
      for (const { method, call, name, rest } of stages) {
        app.services.push(method);
        const request = {
          kind: 'request',
          key: method.key,
          ok: app.handlers.length,
          a:
            method.input === 'void'
              ? literal(0)
              : typed(expr(call.arguments[0], scope), method.input, call),
        };
        requests.push(request);
        body.push(request);
        scope = resume();
        scope.set(name, { delta: true, type: method.output });
        body = rest.flatMap((n) => block(n, scope));
        check(!hasReturn(body), t, 'Return inside an async continuation is unsupported');
        app.handlers.push(body);
      }
      body.push(...end());
      const failed = block(t.catchClause.block, resume());
      check(!hasReturn(failed), t, 'Return inside async catch is unsupported');
      const error = app.handlers.push([...failed, ...end()]) - 1;
      for (const request of requests) request.error = error;
      if (requests.length > 1)
        requests[0].later = requests.slice(1).map(({ key, ok }) => ({ key, ok }));
    } else app.handlers[id] = block(f.body, env);
    return { op: 'app', arg: id, slot: 0 };
  }

  function declare(s, process) {
    if (ts.isFunctionDeclaration(s)) {
      moduleItem(s, s.name?.text, file);
      return true;
    }
    if (ts.isExpressionStatement(s)) {
      const x = s.expression,
        id = callName(x);
      if (functions.has(id) && /^use[A-Z]/.test(id)) {
        const f = functions.get(id);
        check(
          !active.has(f) && !f.parameters.length && !x.arguments.length,
          x,
          'Expected nonrecursive parameterless hook',
        );
        active.add(f);
        for (const n of f.body.statements) process(n);
        active.delete(f);
        return true;
      }
      if (id === 'useFocusEffect') {
        const [path, cb] = x.arguments;
        check(
          path && ts.isStringLiteralLike(path) && cb,
          x,
          'Expected useFocusEffect(path, callback)',
        );
        const route = { path: path.text, type: 'boolean' };
        app.timers.push({
          id: handler(cb).arg,
          ms: 1,
          repeat: false,
          watch: [route],
          guard: route,
        });
        return true;
      }
      const hasCall = (key) => {
        const walk = (n) => callName(n) === key || ts.forEachChild(n, walk);
        return x.arguments[0] && walk(x.arguments[0]);
      };
      if (
        id === 'useEffect' &&
        x.arguments.length === 2 &&
        ts.isArrayLiteralExpression(x.arguments[1]) &&
        !hasCall('setInterval') &&
        !hasCall('setTimeout')
      ) {
        const watch = x.arguments[1].elements.map((n) => expr(n));
        check(watch.length <= 16, x, 'Too many effect dependencies');
        app.timers.push({ id: handler(x.arguments[0]).arg, ms: 1, repeat: false, watch });
        return true;
      }
      if (id === 'useEffect' && hasCall('setTimeout')) {
        const [fn, deps] = x.arguments,
          list = [...fn.body.statements];
        let guard;
        if (ts.isIfStatement(list[0])) {
          const g = list.shift();
          check(
            ts.isReturnStatement(g.thenStatement) &&
              !g.elseStatement &&
              !g.thenStatement.expression,
            g,
            'Expected early return',
          );
          guard = { op: '!', type: 'boolean', a: typed(expr(g.expression), 'boolean', g) };
        }
        const d = list[0]?.declarationList?.declarations[0],
          timer = d?.initializer,
          clean = list[1]?.expression?.body;
        check(
          list.length === 2 &&
            callName(timer) === 'setTimeout' &&
            callName(clean) === 'clearTimeout' &&
            clean.arguments[0]?.getText() === d.name.getText() &&
            deps &&
            ts.isArrayLiteralExpression(deps),
          x,
          'Expected setTimeout with matching cleanup',
        );
        schedule(timer, false, deps, guard);
        return true;
      }
      if (['useTimeout', 'useInterval'].includes(id)) {
        schedule(x, id === 'useInterval', x.arguments[2]);
        return true;
      }
      return false;
    }
    if (!ts.isVariableStatement(s)) return false;
    const d = s.declarationList.declarations[0],
      x = d.initializer,
      id = callName(x);
    if (!x || ['useChannel', 'useForm', 'usePeripheral'].includes(id)) return false;
    if (id === 'useState' && !ts.isObjectLiteralExpression(x.arguments[0] || x)) return false;
    check(
      s.declarationList.flags & ts.NodeFlags.Const && s.declarationList.declarations.length === 1,
      s,
      'Expected one const application binding',
    );
    if (id === 'useService') {
      instances.mount(d, x);
      return true;
    }
    if (id === 'useState' || id === 'useStorage') {
      check(
        ts.isArrayBindingPattern(d.name) && d.name.elements.length === 2,
        s,
        'Expected a state pair',
      );
      const [a, b] = d.name.elements.map((e) => e.getText());
      if (id === 'useState') {
        check(x.arguments.length === 1, x, 'Object state memory requires createStore');
        record(a, x.arguments[0], null, b);
      } else {
        const [key, v] = x.arguments;
        check(
          key && ts.isStringLiteralLike(key) && name.test(key.text) && v,
          s,
          'Expected storage key and default',
        );
        const ref = slot(a, state.literal(v), s);

        setters.set(b, ref.slot);
        app.shared.push({ ...ref, key: 'storage:' + key.text, storage: key.text });
      }
      return true;
    }
    if (functions.has(id) && /^use[A-Z]/.test(id) && ts.isObjectBindingPattern(d.name)) {
      const f = functions.get(id),
        ret = f.body.statements.at(-1);
      check(
        !active.has(f) &&
          !f.parameters.length &&
          !x.arguments.length &&
          ret &&
          ts.isReturnStatement(ret) &&
          ret.expression &&
          ts.isObjectLiteralExpression(ret.expression),
        s,
        'Expected a custom hook returning named bindings',
      );
      const keys = ret.expression.properties.map(
        (p) => ts.isShorthandPropertyAssignment(p) && p.name.text,
      );
      check(
        keys.length === d.name.elements.length &&
          d.name.elements.every((e) => keys.includes(e.getText())),
        s,
        'Destructure the hook return by name',
      );
      active.add(f);
      for (const n of f.body.statements.slice(0, -1)) process(n);
      active.delete(f);
      for (const k of keys)
        check(
          state.values.has(k) ||
            setters.has(k) ||
            globals.has(k) ||
            data.vars.has(k) ||
            functions.has(k),
          s,
          'Unknown hook binding ' + k,
        );
      return true;
    }
    check(ts.isIdentifier(d.name), s, 'Expected a named binding');
    if (id === 'useRef') {
      const key = d.name.text + '.current',
        ref = slot(key, state.literal(x.arguments[0]), s);
      refs.set(key, ref);
      return true;
    }
    if (id === 'useAnimation') {
      const [value, delay] = x.arguments,
        a = expr(value),
        ms = delay && state.literal(delay);
      check(
        a.slot !== undefined &&
          a.type === 'number' &&
          Number.isInteger(ms) &&
          ms >= 16 &&
          ms <= 60000,
        x,
        'Expected numeric state and a duration',
      );
      const ref = slot(d.name.text, state.initial[a.slot], s);
      app.computed.push({ ...ref, a, ms });
      return true;
    }
    if (id === 'useDebounce') {
      const [value, delay] = x.arguments,
        a = expr(value),
        ms = delay && state.literal(delay);
      check(
        a.slot !== undefined &&
          a.type !== 'string' &&
          Number.isInteger(ms) &&
          ms >= 10 &&
          ms <= 3600000,
        x,
        'Expected numeric or boolean state and a delay',
      );
      const ref = slot(d.name.text, state.initial[a.slot], s);
      const action = app.handlers.push([{ kind: 'write', slot: ref.slot, a }]) - 1;
      app.timers.push({ id: action, ms, repeat: false, watch: [a] });
      return true;
    }
    if (id === 'useStore') {
      const item = stores.get(x.arguments[0]?.getText());
      check(item?.node, s, 'Unknown store');
      record(d.name.text, item.node, item.key, d.name.text + '.set', item.memory);
      return true;
    }
    if (id === 'useMemo')
      check(
        ts.isArrowFunction(x.arguments[0]) &&
          !x.arguments[0].parameters.length &&
          ts.isArrayLiteralExpression(x.arguments[1]),
        x,
        'Expected useMemo(() => expression, deps)',
      );
    const a = expr(id === 'useMemo' ? x.arguments[0].body : x);
    const ref = slot(d.name.text, { number: 0, string: '', boolean: false }[a.type], s);
    app.computed.push({ ...ref, a });
    return true;
  }
  function schedule(x, repeat, deps, guard) {
    const [cb, delay] = x.arguments;
    const ms = delay && state.literal(delay);
    check(
      cb &&
        Number.isInteger(ms) &&
        ms >= 10 &&
        ms <= 3600000 &&
        (!deps || ts.isArrayLiteralExpression(deps)),
      x,
      'Expected 10–3600000 ms and optional dependencies',
    );
    const watch = (deps?.elements || []).map((d) => expr(d));
    check(
      watch.length <= 16 && watch.every((d) => d.slot !== undefined || d.source),
      x,
      'Expected up to 16 channel or state dependencies',
    );
    app.timers.push({ id: handler(cb).arg, ms, repeat, watch, guard });
  }
  function booleanBinding(x) {
    let local = false;
    const walk = (n) => {
      if (
        (ts.isIdentifier(n) || ts.isPropertyAccessExpression(n)) &&
        (globals.has(n.getText()) || state.values.has(n.getText()))
      )
        local = true;
      else ts.forEachChild(n, walk);
    };
    walk(x);
    if (!local) return;
    const a = typed(expr(x), 'boolean', x);
    if (a.slot !== undefined) return { appSlot: a.slot };
    const ref = slot('', false, x);
    app.computed.push({ ...ref, a });
    return { appSlot: ref.slot };
  }
  function binding(x) {
    if (globals.has(x.getText())) return globals.get(x.getText());
    if (!app.handlers.length && !app.labels.length && !functions.size) return;
    if (!(
      ts.isBinaryExpression(x) ||
      ts.isCallExpression(x) ||
      ts.isConditionalExpression(x) ||
      ts.isPropertyAccessExpression(x)
    ))
      return;
    const a = expr(x),
      ref = slot('', { number: 0, string: '', boolean: false }[a.type], x);
    app.computed.push({ ...ref, a });
    return ref;
  }
  function isAction(x) {
    if (
      ts.isArrowFunction(x) &&
      ts.isBlock(x.body) &&
      x.body.statements.some(
        (s) =>
          ts.isExpressionStatement(s) &&
          instances.owners.has(functions.get(callName(s.expression))),
      )
    )
      return true;
    if (!ts.isArrowFunction(x) || !ts.isCallExpression(x.body)) return false;
    if (instances.owners.has(functions.get(callName(x.body)))) return true;
    const call = x.body,
      id = callName(call);
    return (
      id.endsWith('.set') ||
      id === 'cancelRequest' ||
      (id === 'dispatch' && call.arguments.length === 2) ||
      (setters.has(id) && app.shared.some((s) => s.slot === setters.get(id))) ||
      (call.arguments.length === 1 &&
        ts.isObjectLiteralExpression(call.arguments[0]) &&
        [...setters.keys()].some((k) => k.startsWith(id + '.')))
    );
  }
  return {
    app,
    declare,
    moduleItem,
    registerDriver: instances.registerDriver,
    simpleAction(x) {
      if (instances.owners.has(functions.get(x.getText()))) return;
      const f = functions.get(x.getText());
      if (
        !f ||
        f.modifiers?.some((m) => m.kind === K.AsyncKeyword) ||
        f.parameters.length ||
        f.body.statements.length !== 1
      )
        return;
      const s = f.body.statements[0];
      if (!ts.isExpressionStatement(s) || !ts.isCallExpression(s.expression)) return;
      return ts.factory.createArrowFunction(
        undefined,
        undefined,
        [],
        undefined,
        undefined,
        s.expression,
      );
    },
    policy(f) {
      const s = f.body?.statements[0];
      check(
        s &&
          f.body.statements.length === 1 &&
          ts.isReturnStatement(s) &&
          s.expression &&
          !f.asteriskToken &&
          !f.modifiers?.some((m) => m.kind === K.AsyncKeyword) &&
          f.parameters.length <= 12,
        f,
        'Expected a synchronous policy with one return expression',
      );
      const params = f.parameters.map((p) => {
        const type = p.type?.getText();
        check(
          ['number', 'boolean'].includes(type) && !p.questionToken && !p.dotDotDotToken,
          p,
          'Expected a number or boolean policy parameter',
        );
        return type;
      });
      const env = argumentsFor(
        f,
        params.map((type, param) => ({ type, param })),
        f,
      );
      check(env.size === params.length, f, 'Duplicate policy parameter');
      const body = expr(s.expression, env);
      function pure(node) {
        check(
          ['number', 'boolean'].includes(node.type) &&
            (node.op || node.param !== undefined || node.value !== undefined),
          s,
          'Policy must depend only on parameters and scalar literals',
        );
        for (const child of [node.a, node.b, node.c]) if (child) pure(child);
      }
      pure(body);
      check(!f.type || body.type === f.type.getText(), s, 'Policy result type mismatch');
      return { params, body };
    },
    handler,
    binding,
    booleanBinding,
    isAction,
    has: (x) => functions.has(x.getText()),
  };
}
function link(root, resolve, commands) {
  const programs = root.programs;
  if (!programs) return;
  const app = {
    handlers: [],
    computed: [],
    timers: [],
    shared: [],
    labels: [],
    services: [],
    groups: [],
  };
  function move(e, base, first) {
    if (Array.isArray(e)) return e.map((v) => move(v, base, first));
    if (!e || typeof e !== 'object') return e;
    const copy = Object.fromEntries(Object.entries(e).map(([k, v]) => [k, move(v, base, first)]));
    if (e.slot !== undefined) copy.slot += base;
    if (e.source) resolve(copy);
    if (e.path !== undefined) {
      copy.page = root.routes?.entries.findIndex((r) => r.path === e.path);
      if (!(copy.page >= 0)) throw Error('Unknown focus route ' + e.path);
    }
    if (e.kind === 'request') {
      copy.ok += first;
      copy.error += first;
    }
    if (e.kind === 'navigate' && !root.routes?.entries.some((r) => r.path === e.key))
      throw Error('Unknown application route ' + e.key);
    return copy;
  }
  let size = 0;
  for (const { base, program: p } of programs) {
    const first = app.handlers.length;
    let nodes = 0;
    if (
      (size += JSON.stringify(p, (key, v) => {
        if (++nodes > 40000) throw Error('Expanded expression too large');
        return v;
      }).length) > 240000
    )
      throw Error('Application IR too large');
    for (const k of ['handlers', 'computed', 'shared', 'labels', 'services'])
      app[k].push(...move(p[k], base, first));
    for (const timer of p.timers)
      app.timers.push({ ...move(timer, base, first), id: first + timer.id });
    p.commands.forEach((k) => commands.add(k));
    app.groups.push({ base, first });
  }
  if (
    app.computed.filter((d) => d.ms).length > 16 ||
    app.timers.length > 32 ||
    app.handlers.length > 128
  )
    throw Error('Application capacity exceeded');
  const contracts = new Map();
  for (const method of app.services) {
    const old = contracts.get(method.key);
    if (
      old &&
      (old.input !== method.input || old.output !== method.output || old.memory !== method.memory)
    )
      throw Error('Conflicting service contract ' + method.key);
    contracts.set(method.key, method);
  }
  app.services = [...contracts.values()];
  if (app.services.length > 32) throw Error('At most 32 service methods per screen');
  function bounded(e) {
    if (!e) return;
    if (e.type === 'string' && typeof e.value === 'string' && Buffer.byteLength(e.value) > 95)
      throw Error('Application strings must fit in 95 UTF-8 bytes');
    for (const k of ['a', 'b', 'c']) bounded(e[k]);
  }
  const chains = app.handlers.flat().filter((s) => s.later);
  function validate(body) {
    for (const s of body) {
      if (s.kind === 'request' || (s.kind === 'cancel' && s.key)) {
        s.endpoint = app.services.findIndex((m) => m.key === s.key);
        if (s.endpoint < 0) throw Error('No request for ' + s.key);
        const stages =
          s.kind === 'cancel'
            ? chains.filter((r) => r.key === s.key).flatMap((r) => r.later)
            : s.later;
        if (stages?.length)
          s.supersede = stages
            .filter((r) => r.key !== s.key)
            .map((r) => ({ ok: r.ok, endpoint: app.services.findIndex((m) => m.key === r.key) }));
      }
      bounded(s.a);
      if (s.yes) {
        validate(s.yes);
        validate(s.no);
      }
    }
  }
  for (const body of app.handlers) validate(body);
  for (const d of app.computed) bounded(d.a);
  for (const s of root.initial || [])
    if (typeof s === 'string' && Buffer.byteLength(s) > 95)
      throw Error('Application strings must fit in 95 UTF-8 bytes');
  for (const t of app.timers) for (const d of t.watch) bounded(d);
  app.count = root.initial?.length || 0;
  app.payloadBytes =
    root.initial?.reduce((total, v) => total + (typeof v === 'boolean' ? 1 : 4), 0) || 0;
  app.payloadBytes +=
    new Set(
      [...app.computed, ...app.handlers.flat(Infinity)]
        .filter((v) => v.type === 'string' || (v.kind === 'write' && v.a.type === 'string'))
        .map((v) => v.slot),
    ).size * 96;
  for (const a of app.shared)
    for (const b of app.shared)
      if (a.key === b.key && root.initial[a.slot] !== root.initial[b.slot])
        throw Error('Conflicting store defaults');
  root.application = app;
}
module.exports = { application, link };
