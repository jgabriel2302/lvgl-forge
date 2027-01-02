'use strict';
const ts = require('typescript');
const namePattern = /^[A-Za-z_][\w.-]{0,63}$/;
const check = (ok, message) => {
  if (!ok) throw Error(message);
};
const fields = {
  rowLabel: 'string',
  rowDetail: 'string',
  rowFlag: 'boolean',
  rowMatched: 'boolean',
  rowLevel: 'number',
  editing: 'boolean',
  flag: 'boolean',
  invalid: 'boolean',
  canSubmit: 'boolean',
  discarding: 'boolean',
  previous: 'boolean',
  next: 'boolean',
  empty: 'boolean',
  label: 'string',
  mask: 'string',
};
function peripheral(id) {
  check(typeof id === 'string' && namePattern.test(id), 'Invalid peripheral ID');
  return { name: 'peripheral.' + id, type: 'boolean', initial: false, device: id };
}
function parser(fail, props) {
  const vars = new Map();
  function declare(stmt) {
    const decl = stmt.declarationList?.declarations[0],
      call = decl?.initializer;
    if (!call || !ts.isCallExpression(call) || !ts.isIdentifier(decl.name)) return false;
    const fn = call.expression.getText();
    if (fn === 'usePeripheral') {
      const [key] = call.arguments;
      if (
        !(stmt.declarationList.flags & ts.NodeFlags.Const) ||
        stmt.declarationList.declarations.length !== 1 ||
        call.arguments.length !== 1 ||
        call.questionDotToken ||
        call.typeArguments ||
        !ts.isStringLiteralLike(key) ||
        !namePattern.test(key.text) ||
        props.has(decl.name.text) ||
        vars.has(decl.name.text)
      )
        fail(stmt, 'Expected const binding to a peripheral ID');
      vars.set(decl.name.text, { type: 'boolean', source: peripheral(key.text) });
      return true;
    }
    if (!['useChannel', 'useForm'].includes(fn)) return false;
    const [key, opts] = call.arguments;
    if (
      !(stmt.declarationList.flags & ts.NodeFlags.Const) ||
      stmt.declarationList.declarations.length !== 1 ||
      call.arguments.length !== 2 ||
      !ts.isObjectLiteralExpression(opts) ||
      call.questionDotToken ||
      call.typeArguments
    )
      fail(stmt, 'Expected a const binding with literal options');
    const id = decl.name.text;
    if (vars.has(id) || props.has(id)) fail(decl, 'Duplicate data binding');
    const config = Object.create(null);
    for (const p of opts.properties) {
      if (
        !ts.isPropertyAssignment(p) ||
        !ts.isIdentifier(p.name) ||
        Object.hasOwn(config, p.name.text)
      )
        fail(p, 'Expected unique literal option');
      const x = p.initializer;
      if (ts.isStringLiteralLike(x)) config[p.name.text] = x.text;
      else if (ts.isNumericLiteral(x)) config[p.name.text] = Number(x.text);
      else if ([ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword].includes(x.kind))
        config[p.name.text] = x.kind === ts.SyntaxKind.TrueKeyword;
      else fail(p, 'Expected literal data option');
    }
    function allowed(keys) {
      for (const k of Object.keys(config)) if (!keys.includes(k)) fail(opts, 'Unknown option ' + k);
    }
    function size(k, def, max, min = 1) {
      const n = config[k] ?? def;
      if (!Number.isInteger(n) || n < min || n > max) fail(opts, 'Invalid ' + k);
      return n;
    }
    if (fn === 'useChannel') {
      if (!ts.isStringLiteralLike(key) || !namePattern.test(key.text))
        fail(key, 'Invalid channel name');
      const type = config.type;
      if (!['list', 'string', 'boolean'].includes(type))
        fail(opts, 'Expected list, string or boolean');
      allowed(type === 'list' ? ['type', 'capacity'] : ['type', 'initial']);
      const source = { name: key.text, type };
      if (type === 'list') source.capacity = size('capacity', 16, 64);
      else {
        source.initial = config.initial ?? (type === 'boolean' ? false : '');
        if (
          typeof source.initial !== type ||
          (type === 'string' &&
            (Buffer.byteLength(source.initial) > 95 || source.initial.includes('\0')))
        )
          fail(opts, 'Invalid channel initial value');
      }
      vars.set(id, { source, type });
    } else {
      allowed([
        'matchChannel',
        'matchRoute',
        'pageSize',
        'readOnly',
        'minLength',
        'maxLength',
        'revealLast',
        'keyPopovers',
        'pillKeys',
        'confirmDiscard',
      ]);
      for (const k of ['readOnly', 'revealLast', 'keyPopovers', 'pillKeys', 'confirmDiscard'])
        if (config[k] !== undefined && typeof config[k] !== 'boolean')
          fail(opts, 'Expected boolean ' + k);
      const source = vars.get(key.getText())?.source;
      if (source?.type !== 'list') fail(key, 'useForm requires a list channel');
      if (config.readOnly) allowed(['readOnly', 'pageSize']);
      const maxLength = size('maxLength', 63, 95);
      const form = {};
      if (config.matchChannel !== undefined || config.matchRoute !== undefined) {
        if (
          typeof config.matchChannel !== 'string' ||
          !namePattern.test(config.matchChannel) ||
          typeof config.matchRoute !== 'string' ||
          !config.matchRoute.startsWith('/')
        )
          fail(opts, 'Expected matchChannel and matchRoute');
        form.matchChannel = config.matchChannel;
        form.matchRoute = config.matchRoute;
      }
      Object.assign(form, {
        ...(config.readOnly ? { readOnly: true } : {}),
        pageSize: size('pageSize', 3, config.readOnly ? source.capacity : 12),
        minLength: size('minLength', 0, maxLength, 0),
        maxLength,
        revealLast: config.revealLast ?? false,
        keyPopovers: config.keyPopovers ?? false,
        pillKeys: config.pillKeys ?? false,
        confirmDiscard: config.confirmDiscard ?? false,
      });
      vars.set(id, { source, form, type: 'form' });
    }
    return true;
  }
  function expression(x, depth = 0) {
    if (depth > 24) fail(x, 'Expression too deep');
    const sub = (y) => expression(y, depth + 1);
    if (ts.isParenthesizedExpression(x)) return sub(x.expression);
    if (ts.isIdentifier(x) && vars.has(x.text)) return vars.get(x.text);
    if (ts.isStringLiteralLike(x) && !x.text.includes('\0'))
      return { type: 'string', value: x.text };
    if ([ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword].includes(x.kind))
      return { type: 'boolean', value: x.kind === ts.SyntaxKind.TrueKeyword };
    if (ts.isPropertyAccessExpression(x) && !x.questionDotToken) {
      const ref = vars.get(x.expression.getText()),
        field = x.name.text;
      if (ref?.mapped) {
        const alias = {
          label: 'rowLabel',
          detail: 'rowDetail',
          flag: 'rowFlag',
          level: 'rowLevel',
        }[field];
        if (!Object.hasOwn(fields, alias)) fail(x, 'Unknown mapped field');
        return { ...ref, field: alias, type: fields[alias] };
      }
      if (ref?.form && Object.hasOwn(fields, field)) return { ...ref, field, type: fields[field] };
    }
    if (ts.isPrefixUnaryExpression(x) && x.operator === ts.SyntaxKind.ExclamationToken) {
      const a = sub(x.operand);
      if (a.type === 'boolean') return { op: '!', a, type: 'boolean' };
    }
    if (
      ts.isBinaryExpression(x) &&
      x.operatorToken.getText() === '>=' &&
      ts.isNumericLiteral(x.right)
    ) {
      const a = sub(x.left),
        value = Number(x.right.text);
      if (a.field === 'rowLevel' && Number.isInteger(value) && value >= 0 && value <= 255)
        return { op: '>=', a, b: { value, type: 'number' }, type: 'boolean' };
    }
    if (ts.isBinaryExpression(x)) {
      const a = sub(x.left),
        b = sub(x.right),
        op = x.operatorToken.getText();
      if (
        a.type === b.type &&
        ((['===', '!=='].includes(op) && ['string', 'boolean'].includes(a.type)) ||
          (['&&', '||'].includes(op) && a.type === 'boolean'))
      )
        return { op, a, b, type: 'boolean' };
    }
    if (ts.isConditionalExpression(x)) {
      const a = sub(x.condition),
        b = sub(x.whenTrue),
        c = sub(x.whenFalse);
      if (a.type === 'boolean' && b.type === c.type && ['string', 'boolean'].includes(b.type))
        return { op: '?', a, b, c, type: b.type };
    }
    fail(x, 'Unsupported data expression');
  }
  function action(x) {
    if (
      !ts.isArrowFunction(x) ||
      x.parameters.length ||
      x.modifiers?.length ||
      !ts.isCallExpression(x.body)
    )
      return;
    const call = x.body,
      fn = call.expression;
    if (call.questionDotToken || call.typeArguments) return;
    const args = call.arguments;
    function command() {
      if (args.length !== 1 || !ts.isStringLiteralLike(args[0]) || !namePattern.test(args[0].text))
        fail(call, 'Expected a literal command name');
      return args[0].text;
    }
    if (fn.getText() === 'dispatch') return { kind: 'dispatch', command: command() };
    if (!ts.isPropertyAccessExpression(fn) || fn.questionDotToken) return;
    const ref = vars.get(fn.expression.getText()),
      kind = fn.name.text;
    if (!ref?.form) return;
    if (ref.form.readOnly) fail(call, 'Read-only lists cannot perform form actions');
    if (['resume', 'discard'].includes(kind) && !args.length && ref.form.confirmDiscard)
      return { ...ref, kind };
    if (kind === 'submit') return { ...ref, kind, command: command() };
    if (!['prevPage', 'nextPage', 'cancel', 'clear'].includes(kind) || args.length)
      fail(call, 'Unsupported form action');
    return { ...ref, kind };
  }
  function attr(key, x, data, tag) {
    if (['visible', 'disabled', 'form'].includes(key)) {
      const val = expression(x);
      if (val.type !== (key === 'form' ? 'form' : 'boolean'))
        fail(x, 'Invalid ' + key + ' binding');
      data[key] = val;
      return true;
    }
    if (['on-show', 'on-hide', 'on-click'].includes(key)) {
      const a = action(x);
      if (a) {
        data[key] = a;
        return true;
      }
    }
    return false;
  }
  function text(x) {
    if (!vars.size) return;
    let bound = false;
    function scan(y) {
      if (ts.isIdentifier(y) && vars.has(y.text)) bound = true;
      else ts.forEachChild(y, scan);
    }
    scan(x);
    if (!bound) return;
    const e = expression(x);
    if (!['string', 'boolean'].includes(e.type)) fail(x, 'Expected scalar text');
    return e;
  }
  function encoder(stmt, out, logic) {
    if (
      !ts.isExpressionStatement(stmt) ||
      !ts.isCallExpression(stmt.expression) ||
      stmt.expression.expression.getText() !== 'useEncoder'
    )
      return false;
    const call = stmt.expression,
      [name, opts] = call.arguments;
    if (
      call.arguments.length !== 2 ||
      call.questionDotToken ||
      call.typeArguments ||
      !ts.isStringLiteralLike(name) ||
      !namePattern.test(name.text) ||
      !ts.isObjectLiteralExpression(opts)
    )
      fail(stmt, 'Expected useEncoder(id, options)');
    const item = { id: name.text };
    for (const p of opts.properties) {
      if (
        !ts.isPropertyAssignment(p) ||
        !ts.isIdentifier(p.name) ||
        !['route', 'target', 'onRotate', 'blockedBy'].includes(p.name.text) ||
        Object.hasOwn(item, p.name.text)
      )
        fail(p, 'Invalid encoder option');
      const x = p.initializer;
      if (p.name.text !== 'onRotate') {
        if (!ts.isStringLiteralLike(x) || !x.text) fail(x, 'Expected literal route or target');
        item[p.name.text] = x.text;
        continue;
      }
      if (logic?.has(x)) {
        item.handler = logic.handler(x, true).arg;
        item.onRotate = { type: 'string', value: 'internal.rotate' };
        continue;
      }
      if (
        !ts.isArrowFunction(x) ||
        x.modifiers?.length ||
        x.parameters.length !== 1 ||
        !ts.isIdentifier(x.parameters[0].name) ||
        x.parameters[0].initializer ||
        x.parameters[0].dotDotDotToken ||
        !ts.isCallExpression(x.body)
      )
        fail(x, 'Expected delta => dispatch(command, delta)');
      const fn = x.body,
        delta = x.parameters[0].name.text;
      if (
        delta === 'dispatch' ||
        vars.has(delta) ||
        fn.expression.getText() !== 'dispatch' ||
        fn.questionDotToken ||
        fn.arguments.length !== 2 ||
        fn.arguments[1].getText() !== delta
      )
        fail(x, 'Forward the encoder delta to dispatch');
      item.onRotate = expression(fn.arguments[0]);
    }
    if (!!item.onRotate === !!item.target) fail(stmt, 'Choose onRotate or target');
    out.push(item);
    return true;
  }
  return { vars, declare, attr, text, encoder };
}

// Lower a list into a bounded pool of ordinary buttons, reusing the style compiler.
function lower(raw) {
  const { attrs, tag, data } = raw;
  check(
    data?.form && (tag === 'list' || !raw.children.length) && !raw.text,
    'Expected a list template or an empty keyboard',
  );
  const passive = data.form.form.readOnly;
  check(!passive || (tag === 'list' && raw.children.length), 'Read-only lists need a row template');
  if (tag === 'keyboard') return [{ ...raw, tag: 'div', data: { ...data, keyboard: true } }];
  const { left, top, width, 'row-height': height, gap = '0', class: cls } = attrs;
  check(
    Object.keys(attrs).every((k) =>
      ['left', 'top', 'width', 'row-height', 'gap', 'class'].includes(k),
    ) &&
      [left, top, width, height, gap].every((v) => /^\d{1,4}$/.test(v)) &&
      +width &&
      +height,
    'Expected list geometry',
  );
  const virtual = raw.mapped ? { top: +top, stride: +height + +gap, height: +height } : undefined;
  return Array.from({ length: data.form.form.pageSize }, (_, row) => ({
    ...raw,
    tag: passive ? 'div' : 'button',
    attrs: {
      class: cls ?? '',
      style: `left:${left}px;top:${+top + row * (+height + +gap)}px;width:${width}px;height:${height}px`,
    },
    data: {
      ...data,
      virtual,
      customRow: !!raw.children.length,
      row,
      ...(passive ? {} : { 'on-click': { ...data.form, kind: 'select', row } }),
    },
  }));
}
function collect(root, encoders = [], buttons = []) {
  const targets = new Map();
  const channels = [],
    nodes = [],
    commands = new Set();
  function resolve(e) {
    if (!e) return;
    if (e.source) {
      let channel = channels.find((c) => c.name === e.source.name);
      if (!channel) {
        channel = { ...e.source };
        channels.push(channel);
      }
      check(
        channel.type === e.source.type &&
          channel.device === e.source.device &&
          channel.initial === e.source.initial &&
          channel.capacity === e.source.capacity &&
          !root.channels?.some((c) => c.name === channel.name),
        'Conflicting channel ' + channel.name,
      );
      if (e.form) {
        check(
          !channel.form || JSON.stringify(channel.form) === JSON.stringify(e.form),
          'Conflicting form configuration',
        );
        channel.form = e.form;
      }
      e.id = channels.indexOf(channel);
    }
    if (e.command) commands.add(e.command);
    for (const key of ['a', 'b', 'c']) resolve(e[key]);
  }
  function visit(n, parents, rowContext) {
    if (n.carousel?.requires !== undefined) {
      const ref = { source: peripheral(n.carousel.requires) };
      resolve(ref);
      n.carousel.available = ref.id;
      const cards = n.carousel.cards;
      const previous = cards[cards.length - 2];
      const card = n.children.find((c) => c.index === previous.index);
      const offset = previous.extra ? 4 : 2;
      for (const part of card.children.slice(offset, offset + 2)) {
        check(!part.data?.visible, 'Carousel controls optional neighbor visibility');
        part.data = { ...part.data, visible: { ...ref, type: 'boolean' } };
      }
    }
    if (n.attrs.id) targets.set(n.attrs.id, n);
    const guards = parents.concat(n.when ?? []);
    if (n.data) {
      // Expanded rows share the original TSX bindings. Scope a fresh copy to this row.
      if (rowContext) n.data = structuredClone(n.data);
      const d = n.data;
      function bindRow(e) {
        if (!e) return;
        if (e.field?.startsWith('row')) {
          check(
            rowContext && rowContext.form.id === e.id,
            'Row fields require their own list template',
          );
          if (e.field === 'rowDetail')
            check(e.form.readOnly, 'rowDetail requires a read-only list');
          e.rowIndex = rowContext.row;
          if (e.field === 'rowMatched')
            check(e.form.matchChannel, 'rowMatched requires matchChannel');
        }
        for (const key of ['a', 'b', 'c']) bindRow(e[key]);
      }
      check(!d.visible || !n.when, 'Do not combine visible with a conditional on the same node');
      check(!d.disabled || n.tag === 'button', 'disabled requires a button');
      check(!d.form || d.keyboard || d.row !== undefined, 'form requires a list or keyboard');
      check(
        !d['on-click'] ||
          (['button', 'div', 'label'].includes(n.tag) && !n.click && !n.attrs['data-action']),
        'Expected one click action on a button, div or label',
      );
      check(
        !d.text || (['button', 'label'].includes(n.tag) && !n.children.length && !n.binding),
        'Data text requires an empty button or label',
      );
      check(!n.decoration || (!d['on-click'] && !d.keyboard), 'Interactive decoration');
      check(
        (!d['on-show'] && !d['on-hide']) || guards.length,
        'Lifecycle handlers require a conditional page',
      );
      for (const e of Object.values(d))
        if (typeof e === 'object') {
          resolve(e);
          bindRow(e);
        }
      nodes.push({ ...d, index: n.index, tag: n.tag, guards });
    }
    for (const c of n.children) {
      if (c.data?.virtual) {
        const v = c.data.virtual;
        check(
          n.scroll &&
            n.children.length === c.data.form.form.pageSize &&
            n.children.length >= Math.ceil(n.style.height / v.stride) + 1,
          'Mapped rows require a dedicated vertical viewport and one extra row',
        );
      }
      visit(c, guards, n.data?.customRow ? n.data : rowContext);
    }
  }
  visit(root, []);
  for (const n of nodes) {
    const action = n['on-click'];
    if (action?.kind !== 'select' || !action.form.matchChannel) continue;
    const { matchChannel, matchRoute } = action.form;
    const target = channels.findIndex((c) => c.name === matchChannel);
    check(
      target !== action.id && channels[target]?.form && !channels[target].form.readOnly,
      'matchChannel requires another list form',
    );
    check(
      root.routes?.entries.some((r) => r.path === matchRoute),
      'Unknown matchRoute ' + matchRoute,
    );
    action.matchId = target;
  }
  for (const c of channels)
    if (c.form?.confirmDiscard) {
      for (const kind of ['resume', 'discard'])
        check(
          nodes.some((n) => n['on-click']?.kind === kind && channels[n['on-click'].id] === c),
          'confirmDiscard requires resume and discard buttons',
        );
    }
  for (const entry of root.routes?.entries ?? []) {
    if (!entry.requires) continue;
    entry.checks = entry.requires.map((id) => {
      const ref = { source: peripheral(id) };
      resolve(ref);
      return ref.id;
    });
  }
  require('./buttons.cjs').collect(root, buttons, encoders, targets, commands);
  require('./application.cjs').link(root, resolve, commands);
  if (!root.application && !buttons.length && !nodes.length && !encoders.length && !channels.length)
    return;
  const keys = new Set();
  function register(e) {
    if (e.op === '?') {
      register(e.b);
      register(e.c);
      return;
    }
    check(
      typeof e.value === 'string' && namePattern.test(e.value),
      'Expected literal encoder command names',
    );
    commands.add(e.value);
  }
  for (const e of encoders) {
    const index = channels.findIndex((c) => c.device === e.id);
    if (index >= 0) e.available = index;
    e.route ??= '/';
    e.page = root.routes
      ? root.routes.entries.findIndex((r) => r.path === e.route)
      : e.route === '/'
        ? 0
        : -1;
    check(e.page >= 0, 'Unknown encoder route ' + e.route);
    const key = e.id + ':' + e.route;
    check(!keys.has(key), 'Duplicate encoder route');
    keys.add(key);
    if (e.blockedBy) {
      const blocker = targets.get(e.blockedBy);
      check(blocker, 'Unknown encoder blocker');
      e.blocker = blocker.index;
    }
    if (e.target) {
      const n = targets.get(e.target);
      check(n?.swipe?.right, 'Expected horizontal swipe target');
      e.index = n.index;
    } else {
      if (e.handler === undefined) register(e.onRotate);
      resolve(e.onRotate);
    }
  }
  check(
    channels.length <= 32 && channels.reduce((n, c) => n + (c.capacity || 0), 0) <= 128,
    'Data channel capacity exceeded',
  );
  root.data = {
    app: root.application,
    channels,
    nodes,
    encoders,
    buttons,
    integers: root.channels ?? [],
    commands: [...commands],
  };
}
module.exports = { parser, lower, collect };
