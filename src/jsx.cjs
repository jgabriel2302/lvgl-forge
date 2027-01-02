'use strict';
// Read a deliberately small JSX grammar. Never transpile or evaluate project code.
const ts = require('typescript');
const path = require('node:path').posix;
const K = ts.SyntaxKind;
function propName(name) {
  return name === 'className' ? 'class' : name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
}

function readJSX(source, loadModule, fileName) {
  const encoders = [],
    buttons = [];
  const roots = [],
    loaded = new Map(),
    pending = new Set();
  const initialized = new Set();
  const modules = new Map();
  const pendingTasks = [];
  const native = require('./native-bridge.cjs').registry(loadModule);
  let total = source.length,
    css = '',
    count = 0;
  function read(code, file, entry) {
    const tsx = file.endsWith('.tsx');
    const sf = ts.createSourceFile(
      file,
      code,
      ts.ScriptTarget.Latest,
      true,
      tsx ? ts.ScriptKind.TSX : ts.ScriptKind.JSX,
    );
    function fail(at, message) {
      if (typeof at !== 'number' && at.getSourceFile() !== sf) {
        const src = at.getSourceFile(),
          { line, character } = src.getLineAndCharacterOfPosition(at.getStart());
        throw Object.assign(
          Error(src.fileName + ':' + (line + 1) + ':' + (character + 1) + ' ' + message),
          { sourceFile: src.fileName, line, character },
        );
      }
      const offset = typeof at === 'number' ? at : at.getStart(sf);
      const { line, character } = sf.getLineAndCharacterOfPosition(offset);
      throw Object.assign(Error(file + ':' + (line + 1) + ':' + (character + 1) + ' ' + message), {
        sourceFile: file,
        line,
        character,
      });
    }
    const error = sf.parseDiagnostics[0];
    if (error) fail(error.start, ts.flattenDiagnosticMessageText(error.messageText, ' '));
    if (
      !tsx &&
      sf.statements.some((s) => ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s))
    )
      fail(0, 'Use .tsx for type annotations');
    const imports = new Set(),
      props = new Set();
    const state = require('./hooks.cjs').hooks(props, fail);
    const buffers = [];
    const bindings = require('./data.cjs').parser(fail, props);
    const logic = require('./application.cjs').application(
      state,
      bindings,
      fail,
      file,
      initialized,
    );
    function value(expr) {
      const dynamic = logic.binding(expr) || state.binding(expr);
      if (dynamic) return dynamic;
      if (ts.isStringLiteralLike(expr)) return expr.text;
      if (ts.isNumericLiteral(expr)) return String(Number(expr.text));
      if (expr.kind === K.TrueKeyword || expr.kind === K.FalseKeyword) return expr.getText(sf);
      if (ts.isIdentifier(expr) && props.has(expr.text) && expr.text !== 'children')
        return '{{' + propName(expr.text) + '}}';
      fail(expr, 'Expected a literal or component prop');
    }
    function unwrap(expr) {
      while (ts.isParenthesizedExpression(expr)) expr = expr.expression;
      return expr;
    }
    // Normalize JSX branches to the same switch used by project variants.
    function branch(expr, depth) {
      expr = unwrap(expr);
      const and =
        ts.isBinaryExpression(expr) && expr.operatorToken.kind === K.AmpersandAmpersandToken;
      if (!and && !ts.isConditionalExpression(expr)) return;
      const yes = unwrap(and ? expr.right : expr.whenTrue);
      const no = and ? undefined : unwrap(expr.whenFalse);
      const isTree = (n) =>
        n && (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || n.kind === K.NullKeyword);
      if (!and && !isTree(yes) && !isTree(no)) return;
      let condition = unwrap(and ? expr.left : expr.condition);
      const invert =
        ts.isPrefixUnaryExpression(condition) && condition.operator === K.ExclamationToken;
      if (invert) condition = unwrap(condition.operand);
      if (!ts.isIdentifier(condition) && !logic.app.labels.length)
        fail(condition, 'Expected a boolean state or prop');
      function option(key, node) {
        const children = !node || node.kind === K.NullKeyword ? [] : [element(node, depth + 1)];
        return { tag: 'case', attrs: { value: String(key) }, text: '', children };
      }
      return {
        tag: 'switch',
        attrs: { value: value(condition) },
        text: '',
        children: [option(!invert, yes), option(invert, no)],
      };
    }
    function element(node, depth = 0) {
      while (ts.isParenthesizedExpression(node)) node = node.expression;
      if (++count > 1000 || depth > 48) fail(node, 'JSX exceeds node/depth limit');
      const start = ts.isJsxElement(node) ? node.openingElement : node;
      if (!ts.isJsxOpeningElement(start) && !ts.isJsxSelfClosingElement(start))
        fail(node, 'Expected a JSX element');
      const tag = start.tagName.getText(sf);
      if (/^[A-Z]/.test(tag) && !imports.has(tag)) fail(start, 'Missing import for ' + tag);
      const attrs = Object.create(null),
        children = [];
      const data = {};
      for (const attr of start.attributes.properties) {
        if (!ts.isJsxAttribute(attr)) fail(attr, 'Spread attributes are unsupported');
        const key = propName(attr.name.getText(sf));
        if (Object.hasOwn(attrs, key) || Object.hasOwn(data, key))
          fail(attr, 'Duplicate prop ' + key);
        let expr = attr.initializer;
        if (!expr) {
          attrs[key] = 'true';
          continue;
        }
        if (ts.isJsxExpression(expr)) expr = expr.expression;
        if (!expr) fail(attr, 'Empty prop');
        if (key === 'on-click' && !imports.has(tag) && logic.has(expr)) {
          const simple = logic.simpleAction(expr);
          if (simple && bindings.attr(key, simple, data, tag)) continue;
        }
        if (['on-show', 'on-hide'].includes(key) && logic.has(expr)) {
          data[key] = { kind: 'app', action: logic.handler(expr) };
          continue;
        }
        if (
          key === 'on-click' &&
          (logic.has(expr) ||
            logic.isAction(expr) ||
            (ts.isArrowFunction(expr) && ts.isBlock(expr.body) && expr.body.statements.length > 1))
        ) {
          attrs[key] = logic.handler(expr);
          continue;
        }
        if (!imports.has(tag) && ['visible', 'disabled'].includes(key)) {
          const ref = logic.booleanBinding(expr);
          if (ref) {
            data[key] = ref;
            continue;
          }
        }
        if (!imports.has(tag) && bindings.attr(key, expr, data, tag)) continue;
        attrs[key] =
          ((/^[A-Z]/.test(tag) && key.startsWith('on-')) ||
            (tag === 'route' && key === 'on-enter') ||
            key === 'on-click' ||
            /^on-swipe-(up|down|left|right)$/.test(key)) &&
          ts.isArrowFunction(expr)
            ? state.click(expr)
            : value(expr);
      }
      let mapped = false;
      let text = '',
        textIndex;
      for (const child of node.children ?? []) {
        if (ts.isJsxText(child)) {
          if (!child.text.trim()) continue;
          if (text) fail(child, 'Use one text value');
          textIndex = children.length;
          text = child.text.trim();
        } else if (ts.isJsxExpression(child)) {
          const expr = child.expression;
          if (!expr) continue;
          if (
            tag === 'list' &&
            ts.isCallExpression(expr) &&
            ts.isPropertyAccessExpression(expr.expression) &&
            expr.expression.name.text === 'map'
          ) {
            const ref = bindings.vars.get(expr.expression.expression.getText()),
              fn = expr.arguments[0];
            if (
              mapped ||
              !data.form?.form?.readOnly ||
              ref?.source !== data.form.source ||
              expr.arguments.length !== 1 ||
              !ts.isArrowFunction(fn) ||
              fn.parameters.length !== 1 ||
              !ts.isIdentifier(fn.parameters[0].name)
            )
              fail(expr, 'Expected a read-only list channel map');
            const id = fn.parameters[0].name.text;
            if (bindings.vars.has(id)) fail(expr, 'Duplicate row name');
            bindings.vars.set(id, { ...data.form, mapped: true });
            const template = element(fn.body, depth + 1);
            bindings.vars.delete(id);
            if (
              template.tag !== 'div' ||
              Object.keys(template.attrs).length ||
              template.text ||
              template.data ||
              !template.children.length ||
              node.children.some((c) => c !== child && (!ts.isJsxText(c) || c.text.trim()))
            )
              fail(expr, 'Map must return one plain div with row children');
            children.push(...template.children);
            mapped = true;
            continue;
          }
          const conditional = branch(expr, depth);
          if (conditional) children.push(conditional);
          else if (ts.isIdentifier(expr) && expr.text === 'children' && props.has('children')) {
            children.push({ tag: 'slot', attrs: {}, text: '', children: [] });
          } else {
            if (text) fail(child, 'Use one text value');
            textIndex = children.length;
            const dynamic = bindings.text(expr);
            if (dynamic) {
              data.text = dynamic;
              text = ' ';
            } else text = value(expr);
          }
        } else children.push(element(child, depth + 1));
      }
      return {
        tag,
        attrs,
        text,
        children,
        textIndex,
        location: { file, line: sf.getLineAndCharacterOfPosition(start.getStart(sf)).line },
        mapped,
        data: Object.keys(data).length ? data : undefined,
      };
    }
    const pendingTS = new Set(),
      visited = new Set(),
      linked = new Map();
    function importModule(stmt, file) {
      const clause = stmt.importClause;
      const spec = stmt.moduleSpecifier.text;
      if (
        !clause ||
        clause.name ||
        !ts.isNamedImports(clause.namedBindings || stmt) ||
        !/^(?:\.\/|(?:\.\.\/)+)(?:[\w-]+\/)*[\w-]+\.tsx?$/.test(spec)
      )
        fail(stmt, 'Expected relative named .ts import');
      const key = path.join(path.dirname(file), spec);
      if (key.startsWith('../')) fail(stmt, 'Import leaves the project directory');
      if (pendingTS.has(key)) fail(stmt, 'Circular import ' + key);
      pendingTS.add(key);
      if (!modules.has(key)) {
        const text = loadModule?.(key);
        if (
          typeof text !== 'string' ||
          text.length > 200000 ||
          (total += text.length) > 400000 ||
          modules.size >= 64
        )
          fail(stmt, 'Missing or oversized module ' + key);
        const mod = ts.createSourceFile(
          key,
          text,
          ts.ScriptTarget.Latest,
          true,
          key.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
        );
        if (mod.parseDiagnostics.length) fail(stmt, 'Invalid TypeScript in ' + key);
        const libraries = require('./stdlib.cjs').collect(mod, native, fail);
        mod.forgeImports = libraries;
        const services = [],
          groups = new Map(),
          serviceClasses = new Set();
        const bridges = [],
          common = new Map(),
          requestNames = new Set(),
          exportedRequests = new Set();
        const defs = new Map(),
          imports = [];
        for (const item of mod.statements) {
          if (
            ts.isExpressionStatement(item) &&
            ts.isCallExpression(item.expression) &&
            ['importNative', 'defineHttp', 'defineJson', 'definePolicies'].includes(
              item.expression.expression.getText(),
            )
          ) {
            bridges.push(item.expression);
            continue;
          }
          if (ts.isInterfaceDeclaration(item) || ts.isTypeAliasDeclaration(item)) continue;
          if (ts.isImportDeclaration(item)) {
            if (item.importClause?.isTypeOnly && !item.moduleSpecifier.text.startsWith('forge:')) {
              const spec = item.moduleSpecifier.text;
              const source = path.join(path.dirname(key), spec);
              const c = item.importClause;
              if (
                !/^(?:\.\/|(?:\.\.\/)+)(?:[\w-]+\/)*[\w-]+\.ts$/.test(spec) ||
                source.startsWith('../') ||
                c.name ||
                !ts.isNamedImports(c.namedBindings || item) ||
                item.attributes
              )
                fail(item, 'Expected local device type import');
              const types = loadModule?.(source);
              if (
                typeof types !== 'string' ||
                types.length > 200000 ||
                (total += types.length) > 400000
              )
                fail(item, 'Missing or oversized device module');
              const sdk = ts.createSourceFile(
                source,
                types,
                ts.ScriptTarget.Latest,
                true,
                ts.ScriptKind.TS,
              );
              if (sdk.parseDiagnostics.length) fail(item, 'Invalid device declarations');
              mod.devices ??= new Map();
              for (const e of c.namedBindings.elements) {
                const d = sdk.statements.find(
                  (n) =>
                    ts.isInterfaceDeclaration(n) &&
                    n.name.text === e.name.text &&
                    n.modifiers?.some((t) => t.kind === K.ExportKeyword),
                );
                if (!d || e.propertyName || mod.devices.has(e.name.text))
                  fail(e, 'Expected exported device interface');
                mod.devices.set(e.name.text, d);
              }
            } else if (!item.moduleSpecifier.text.startsWith('forge:')) imports.push(item);
            continue;
          }
          const d =
            ts.isVariableStatement(item) &&
            item.declarationList.flags & ts.NodeFlags.Const &&
            item.declarationList.declarations.length === 1
              ? item.declarationList.declarations[0]
              : item;
          if (
            (!item.modifiers?.some((m) => m.kind === K.ExportKeyword) &&
              !(
                ts.isVariableDeclaration(d) &&
                (['Request', 'RequestInit'].includes(d.type?.getText()) ||
                  (d.initializer &&
                    ts.isNewExpression(d.initializer) &&
                    d.initializer.expression.getText() === 'Request'))
              )) ||
            !d.name ||
            defs.has(d.name.text)
          )
            fail(d, 'Expected distinct named exports in ' + key);
          if (d.name && (libraries.has(d.name.text) || requestNames.has(d.name.text)))
            fail(d, 'Conflicting Forge import or request');
          if (groups.has(d.name.text) || serviceClasses.has(d.name.text))
            fail(d, 'Duplicate group or export');
          if (
            ts.isClassDeclaration(d) &&
            require('./groups.cjs').register(
              d,
              mod,
              libraries,
              native,
              logic,
              fail,
              pendingTasks,
              groups,
            )
          )
            continue;
          if (ts.isClassDeclaration(d) && libraries.has('ForgeService')) {
            if (!d.members.some((m) => m.name?.getText() === 'bindings')) {
              defs.set(d.name.text, d);
              continue;
            }
            if (!libraries.has('Task') && !d.members.some(ts.isConstructorDeclaration))
              fail(d, 'Import Task from forge:tasks for service methods');
            serviceClasses.add(d.name.text);
            services.push(d);
            continue;
          }
          if (require('./http.cjs').declaration(d, libraries, common, native.http, fail)) {
            requestNames.add(d.name.text);
            if (!common.has(d.name.text) && item.modifiers?.some((m) => m.kind === K.ExportKeyword))
              exportedRequests.add(d.name.text);
            continue;
          }

          if (libraries.has('Task'))
            pendingTasks.push(() =>
              require('./tasks.cjs').parse(
                d,
                mod,
                native.tasks,
                fail,
                native.policies,
                undefined,
                groups,
              ),
            );
          require('./stdlib.cjs').worker(d, libraries, native.workers, fail);
          require('./worker.cjs').parse(d, libraries, native.flows, fail);
          defs.set(d.name.text, d);
        }
        for (const call of bridges) {
          if (call.expression.getText() === 'defineHttp')
            require('./http.cjs').parse(call, key, native.http, fail);
          else if (call.expression.getText() === 'defineJson')
            require('./worker.cjs').schema(call, libraries, native.json, fail);
          else if (call.expression.getText() === 'definePolicies') {
            if (!libraries.has('definePolicies'))
              fail(call, 'Import definePolicies from forge:service');
            native.parse(call, key, defs, logic, fail, null, true);
          } else native.parse(call, key, defs, logic, fail);
        }
        for (const service of services) {
          require('./service.cjs').register(
            service,
            mod,
            native,
            fail,
            pendingTasks,
            defs,
            logic,
            groups,
          );
        }
        modules.set(key, {
          groups,
          libraries,
          serviceClasses,
          defs,
          imports,
          requestNames,
          exportedRequests,
          requestImports: new Map(),
        });
      }
      if (!visited.has(key)) {
        for (const item of modules.get(key).imports) importModule(item, key);
        visited.add(key);
      }
      pendingTS.delete(key);
      for (const n of clause.namedBindings.elements) {
        const imported = (n.propertyName || n.name).text;
        if (modules.get(key).serviceClasses.has(imported)) {
          if (n.isTypeOnly || clause.isTypeOnly || linked.has(n.name.text))
            fail(n, 'Expected distinct service import');
          logic.registerDriver(
            n.name.text,
            native.rows.filter((row) => row.service === imported),
            n,
          );
          linked.set(n.name.text, n);
          continue;
        }
        const group = modules.get(key).groups.get(imported);
        if (group) {
          const owner = modules.get(file);
          if (
            !owner ||
            clause.isTypeOnly ||
            n.isTypeOnly ||
            (owner.groups.has(n.name.text) && owner.groups.get(n.name.text) !== group) ||
            owner.defs.has(n.name.text) ||
            owner.serviceClasses.has(n.name.text) ||
            owner.libraries.has(n.name.text) ||
            owner.requestNames.has(n.name.text) ||
            group.file !== key
          )
            fail(n, 'Expected distinct service group imports in a .ts file');
          owner.groups.set(n.name.text, group);
          continue;
        }
        if (modules.get(key).exportedRequests.has(imported)) {
          const owner = modules.get(file),
            local = n.name.text;
          if (
            !owner ||
            clause.isTypeOnly ||
            n.isTypeOnly ||
            owner.defs.has(local) ||
            owner.requestNames.has(local)
          )
            fail(n, 'Import HTTP requests as values in a .ts service');
          const prior = owner.requestImports.get(local);
          if (prior && (prior.key !== imported || prior.file !== key))
            fail(n, 'Conflicting imported request ' + local);
          owner.requestImports.set(local, { key: imported, file: key });
          for (const flow of native.flows)
            if (flow.file === file)
              for (const step of flow.steps) {
                if (step.op === 'fetch' && !step.source && step.key === local) {
                  step.source = key;
                  step.key = imported;
                }
              }
          continue;
        }
        const d = modules.get(key).defs.get(imported);
        if (!d) fail(n, 'Unknown export from ' + key);
        const local = n.name.text;
        if (linked.has(local) && linked.get(local) !== d)
          fail(n, 'Conflicting imported binding ' + local);
        if (!linked.has(local)) logic.moduleItem(d, local, key);
        linked.set(local, d);
      }
    }
    const api = new Set();
    for (const stmt of sf.statements)
      if (ts.isImportDeclaration(stmt) && stmt.moduleSpecifier.text === 'forge:service') {
        const clause = stmt.importClause;
        if (
          !tsx ||
          !clause ||
          clause.isTypeOnly ||
          clause.name ||
          stmt.attributes ||
          !ts.isNamedImports(clause.namedBindings || stmt)
        )
          fail(stmt, 'Expected named ForgeService imports in TSX');
        for (const e of clause.namedBindings.elements) {
          if (
            e.propertyName ||
            e.isTypeOnly ||
            !['ForgeService', 'useService', 'persist'].includes(e.name.text) ||
            api.has(e.name.text)
          )
            fail(e, 'Invalid service import');
          api.add(e.name.text);
        }
      }
    let exported,
      styles = '';
    for (const stmt of sf.statements) {
      if (ts.isTypeAliasDeclaration(stmt) || ts.isInterfaceDeclaration(stmt)) continue;
      if (ts.isImportDeclaration(stmt)) {
        const clause = stmt.importClause;
        if (stmt.moduleSpecifier.text === 'forge:service') continue;
        if (
          stmt.moduleSpecifier.text.endsWith('.ts') ||
          (stmt.moduleSpecifier.text.endsWith('.tsx') && clause?.namedBindings && !clause.name)
        ) {
          importModule(stmt, file);
          continue;
        }
        if (!clause?.name || clause.namedBindings || clause.isTypeOnly || stmt.attributes)
          fail(stmt, 'Use a default component import');
        const local = clause.name.text;
        const spec = stmt.moduleSpecifier.text;
        if (!/^(?:\.\/|(?:\.\.\/)+)(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.(?:jsx|tsx)$/.test(spec))
          fail(stmt, 'Import a relative .jsx or .tsx module inside the project');
        const name = path.join(path.dirname(file), spec);
        // The resolver only receives normalized paths below the entry directory.
        if (name.startsWith('../')) fail(stmt, 'Import leaves the project directory');
        if (pending.has(name)) fail(stmt, 'Circular import ' + name);
        if (!loaded.has(name)) {
          if (pending.size + loaded.size >= 64) fail(stmt, 'Too many imports');
          const body = loadModule?.(name);
          if (typeof body !== 'string') fail(stmt, 'Missing module ' + name);
          if (body.length > 200000 || (total += body.length) > 400000)
            fail(stmt, 'Combined source too large');
          pending.add(name);
          loaded.set(name, read(body, name, false));
          pending.delete(name);
        }
        if (loaded.get(name) !== local || imports.has(local))
          fail(stmt, 'Use the exported component name once: ' + loaded.get(name));
        imports.add(local);
        continue;
      }
      if (ts.isVariableStatement(stmt)) {
        const [decl] = stmt.declarationList.declarations;
        if (
          !(stmt.declarationList.flags & ts.NodeFlags.Const) ||
          stmt.declarationList.declarations.length !== 1 ||
          decl.name.getText(sf) !== 'styles' ||
          !decl.initializer ||
          !ts.isStringLiteralLike(decl.initializer)
        )
          fail(stmt, 'Only const styles with a static CSS string is supported');
        styles += decl.initializer.text + '\n';
        continue;
      }
      if (ts.isClassDeclaration(stmt) && api.has('ForgeService')) {
        logic.moduleItem(stmt, stmt.name?.text, file);
        continue;
      }
      if (exported) fail(stmt, 'Expected one default export');
      if (
        ts.isFunctionDeclaration(stmt) &&
        stmt.modifiers?.some((m) => m.kind === K.DefaultKeyword) &&
        !stmt.asteriskToken &&
        !stmt.modifiers.some((m) => m.kind === K.AsyncKeyword)
      )
        exported = stmt;
      else if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) exported = stmt.expression;
      else fail(stmt, 'Expected a default export, imports, types or const styles');
    }
    if (!exported) fail(0, 'Missing default export');
    css += styles;
    let body = exported;
    const attrs = Object.create(null);
    if (ts.isFunctionDeclaration(exported) || ts.isArrowFunction(exported)) {
      if (exported.modifiers?.some((m) => m.kind === K.AsyncKeyword))
        fail(exported, 'Async is unsupported');
      const param = exported.parameters[0];
      if (
        exported.parameters.length > (entry ? 0 : 1) ||
        (param && (!ts.isObjectBindingPattern(param.name) || param.initializer))
      )
        fail(exported, 'Use a parameterless screen or destructured component props');
      if (!tsx && (param?.type || exported.type)) fail(exported, 'Use .tsx for type annotations');
      for (const binding of param?.name.elements ?? []) {
        if (binding.dotDotDotToken || binding.propertyName || !ts.isIdentifier(binding.name))
          fail(binding, 'Use plain prop names');
        const key = binding.name.text;
        if (props.has(key)) fail(binding, 'Duplicate prop ' + key);
        if (key === 'onClick') attrs['default-on-click'] = '';
        if (binding.initializer) {
          if (ts.isIdentifier(binding.initializer) || key === 'children')
            fail(binding, 'Expected literal default');
          attrs['default-' + propName(key)] = value(binding.initializer);
        }
        props.add(key);
      }
      attrs.name = exported.name?.text ?? path.basename(file, path.extname(file));
      body = exported.body;
      if (!body) fail(exported, 'Missing component body');
      if (ts.isBlock(body)) {
        const ret = body.statements.at(-1);
        function process(stmt) {
          if (
            ts.isExpressionStatement(stmt) &&
            ts.isCallExpression(stmt.expression) &&
            stmt.expression.expression.getText() === 'useBuffer'
          ) {
            buffers.push(require('./memory.cjs').buffer(ts, stmt.expression, fail));
            return;
          }
          if (logic.declare(stmt, process)) return;
          if (
            !(
              entry &&
              (bindings.encoder(stmt, encoders, logic) ||
                require('./buttons.cjs').parse(stmt, buttons, fail, logic))
            ) &&
            !bindings.declare(stmt)
          )
            state.declare(stmt);
        }
        for (const stmt of body.statements.slice(0, -1)) process(stmt);
        if (!ret || !ts.isReturnStatement(ret) || !ret.expression)
          fail(body, 'Return a single JSX tree');
        body = ret.expression;
      }
    } else if (!entry) fail(exported, 'Modules must export a component function');
    const root = (!entry && branch(unwrap(body), 0)) || element(body);
    const program = logic.app.labels.length || logic.app.handlers.length ? logic.app : undefined;
    if (entry)
      roots.push({
        ...root,
        program,
        buffers,
        channels: state.channels,
        effects: state.effects,
        stateNames: [...state.values].map(([id, i]) => [id, i, state.memory.get(id)]),
        initial: state.initial,
      });
    else {
      attrs.props = [...props]
        .filter((k) => k !== 'children')
        .map(propName)
        .join(' ');
      roots.push({
        tag: 'component',
        stateNames: [...state.values].map(([id, i]) => [id, i, state.memory.get(id)]),
        program,
        buffers,
        channels: state.channels,
        effects: state.effects,
        initial: state.initial,
        attrs,
        text: '',
        children: [root],
      });
    }
    return attrs.name;
  }
  read(source, path.basename(fileName), true);
  for (const lower of pendingTasks) lower();
  return { roots, css, encoders, buttons, native };
}
module.exports = { readJSX };
