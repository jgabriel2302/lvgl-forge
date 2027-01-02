'use strict';
const { createHash } = require('node:crypto');

function collect(root, simulator) {
  const clicks = [],
    carousels = [],
    viewports = [],
    swipes = [],
    branches = [],
    bindings = [];
  function visit(n) {
    if (n.when)
      branches.push({
        index: n.index,
        when: n.when,
        radial: n.radial,
        slide: n.slide,
        hint: n.hint,
      });
    if (n.carousel) carousels.push(n.carousel);
    if (n.scroll) viewports.push(n.index);
    if (n.swipe) swipes.push({ index: n.index, ...n.swipe });
    if (n.click) clicks.push({ index: n.index, ...n.click });
    if (n.binding)
      bindings.push({
        index: n.index,
        arc: !!n.arc,
        bar: n.native?.kind === 'bar',
        progressMs: n.arc?.progressMs,
        ...n.binding,
      });
    n.children.forEach(visit);
  }
  visit(root);
  return {
    simulator,
    scene: root.scene,
    data: root.data ? { ...root.data, layouts: require('./data-c.cjs').layouts } : undefined,
    routes: root.routes,
    channels: root.channels ?? [],
    initial: root.initial,
    branches,
    clicks,
    viewports,
    swipes,
    carousels,
    bindings,
    effects: root.effects ?? [],
  };
}

// Only this fixed function runs in the webview. Project literals are escaped data.
function runPreview(
  installTools,
  workspace,
  installApp,
  installData,
  installRoutes,
  peripherals,
  controls,
  renderScene,
  makeSampler,
  installSwipe,
  installCarousel,
) {
  const {
    channels,
    data,
    scene,
    initial: values = [],
    simulator,
    routes,
    branches,
    clicks,
    viewports,
    swipes,
    carousels,
    bindings,
    effects,
  } = JSON.parse(document.currentScript.dataset.forge);
  const element = (index) => document.getElementById('forge-' + index);
  if (scene) {
    renderScene(
      element(scene.index),
      scene.model,
      scene.overlay && element(scene.overlay),
      makeSampler,
      data?.channels,
    );
  }
  const moves = carousels.map((c) => installCarousel(c, element, values[c.slot]));
  const timers = new Map();
  function sync(effect) {
    const active = effect.gate === null || values[effect.gate];
    if (active && !timers.has(effect))
      timers.set(
        effect,
        setInterval(() => update(effect), effect.ms),
      );
    if (!active && timers.has(effect)) {
      clearInterval(timers.get(effect));
      timers.delete(effect);
    }
  }
  const motion = new Map();
  function radialVisibility(el, show, { inside, outside, ms, stroke, peers }) {
    if (show && peers)
      for (const id of peers) {
        const other = element(id),
          anim = motion.get(other);
        if (anim) cancelAnimationFrame(anim.frame);
        motion.delete(other);
        other.hidden = true;
      }
    const active = motion.get(el);
    if (active ? active.show === show : el.hidden === !show) return;
    if (active) cancelAnimationFrame(active.frame);
    const from = active?.radius ?? (el.hidden ? outside : inside);
    const to = show ? inside : outside;
    const circles = el.firstElementChild.querySelectorAll('svg circle');
    const start = performance.now();
    const anim = { show, radius: from };
    motion.set(el, anim);
    el.hidden = false;
    function draw(now) {
      const t = from === to ? 1 : Math.max(0, Math.min(1, (now - start) / ms));
      const eased = show ? 1 - (1 - t) ** 3 : t ** 3;
      anim.radius = from + (to - from) * eased;
      for (const circle of circles) circle.setAttribute('r', anim.radius - stroke / 2);
      if (t < 1) anim.frame = requestAnimationFrame(draw);
      else {
        el.hidden = !show;
        motion.delete(el);
      }
    }
    draw(start);
  }
  // The target stays available to assistive technology while the SVG catches up.
  const sweeps = new Map();
  function setProgress(el, target, ms) {
    const svg = el.querySelector('svg');
    const indicator = el.querySelector('circle:last-child');
    if (!ms) {
      svg.setAttribute('aria-valuenow', target);
      indicator.setAttribute('stroke-dasharray', target + ' 100');
      return;
    }
    const previous = Number(svg.getAttribute('aria-valuenow'));
    if (target === previous) return;
    svg.setAttribute('aria-valuenow', target);
    const active = sweeps.get(el);
    if (active) {
      active.from = active.value;
      active.target = target;
      // Preserve the last frame timestamp while retargeting the existing loop.
      active.start = active.last;
      return;
    }
    const start = performance.now();
    const sweep = { value: previous, from: previous, target, start, last: start };
    sweeps.set(el, sweep);
    function draw(now) {
      const { from, target, start } = sweep;
      sweep.last = now;
      const t = from === target ? 1 : Math.max(0, Math.min(1, (now - start) / ms));
      sweep.value = target + (from - target) * (1 - t) ** 2;
      indicator.setAttribute('stroke-dasharray', sweep.value + ' 100');
      if (t < 1) sweep.frame = requestAnimationFrame(draw);
      else sweeps.delete(el);
    }
    draw(start);
  }
  function showHint(el, hint) {
    const label = el.lastElementChild;
    clearTimeout(timers.get(label));
    label.hidden = false;
    timers.set(
      label,
      setTimeout(() => {
        label.hidden = true;
      }, hint),
    );
  }
  for (const { index, hint } of branches) {
    if (hint && !element(index).hidden) showHint(element(index), hint);
  }
  function slideVisibility(el, show, hint, slide) {
    const offscreen = slide < 0 ? 'translateY(100%)' : 'translateY(-100%)';
    const active = motion.get(el);
    if (active ? active.show === show : el.hidden === !show) return;
    const from = el.hidden ? offscreen : getComputedStyle(el).transform;
    active?.animation.cancel();
    if (hint && show) showHint(el, hint);
    el.hidden = false;
    const animation = el.animate(
      [{ transform: from }, { transform: show ? 'translateY(0)' : offscreen }],
      { duration: 240, easing: 'ease-out' },
    );
    motion.set(el, { animation, show });
    animation.onfinish = () => {
      if (motion.get(el)?.animation !== animation) return;
      el.hidden = !show;
      motion.delete(el);
    };
  }
  let refreshData;
  const tools = installTools?.(
    simulator.tools,
    values,
    data,
    channels,
    routes,
    update,
    simulator.available,
    workspace,
  );
  function update({ slot, op, arg, limit, reset, application }) {
    if (op === 'app') return refreshData.run(arg);
    if (op === 'navigate') return window.forgeNavigate(arg);
    const start = tools?.start();
    const current = values[slot];
    let next =
      limit !== undefined && current >= limit
        ? reset
        : op === 'toggle'
          ? !current
          : op === 'add'
            ? Math.min(2147483647, Math.max(-2147483648, current + arg))
            : arg;
    const carousel = carousels.find((c) => c.indexed && c.slot === slot);
    if (carousel) {
      const max =
        carousel.cards.length -
        1 -
        (carousel.requires && !simulator?.available?.includes(carousel.requires) ? 1 : 0);
      next = Math.max(0, Math.min(max, next));
    }
    values[slot] = next;
    tools?.changed?.(slot);
    for (const { index, when, radial, slide, hint } of branches) {
      if (!when.some((test) => test.slot === slot)) continue;
      const show = when.every((test) => values[test.slot] === test.expected);
      if (radial) radialVisibility(element(index), show, radial);
      else if (slide) slideVisibility(element(index), show, hint, slide);
      else element(index).hidden = !show;
    }
    carousels.forEach((c, i) => {
      if (c.slot === slot) moves[i](next);
    });
    for (const b of bindings) {
      if (b.slot !== slot) continue;
      const el = element(b.index);
      const value = b.yes === undefined ? next : next ? b.yes : b.no;
      if (b.bar) {
        el.querySelector('[data-meter-fill]').style.width = Math.min(100, Math.max(0, value)) + '%';
      } else if (b.arc) {
        const progress = Math.min(100, Math.max(0, value));
        setProgress(el, progress, b.progressMs);
      } else el.textContent = String(value) + (b.suffix ?? '');
    }
    for (const effect of effects) if (effect.gate === slot) sync(effect);
    if (!application && (data?.app || typeof next === 'boolean')) refreshData?.();
    tools?.sample('Update', start);
  }
  let notify;
  if (channels.length) {
    const idle = new Map();
    function publish(name, value) {
      if (!Number.isInteger(value) || value < -2147483648 || value > 2147483647) return false;
      let delivered = false;
      for (const c of channels) {
        if (c.name !== name) continue;
        delivered = true;
        update({ slot: c.slot, arg: value });
        update({ slot: c.slot + 1, arg: true });
        clearTimeout(idle.get(c));
        idle.set(
          c,
          setTimeout(() => update({ slot: c.slot + 1, arg: false }), c.timeout),
        );
      }
      if (delivered) {
        notify?.(name, value);
        tools?.event('Channel', name);
      }
      return delivered;
    }
    window.forgePublishInt = publish;
    window.addEventListener('pagehide', () => {
      for (const [c, timer] of idle) {
        clearTimeout(timer);
        update({ slot: c.slot + 1, arg: false });
      }
      idle.clear();
    });
    const knob = !simulator && channels.find((c) => c.previewStep);
    if (knob) {
      function turn(direction) {
        const next = values[knob.slot] + direction * knob.previewStep;
        publish(knob.name, Math.max(knob.previewMin, Math.min(knob.previewMax, next)));
      }
      window.addEventListener(
        'wheel',
        (event) => {
          if (
            event.target?.closest?.('.forge-controls') ||
            event.ctrlKey ||
            event.metaKey ||
            !event.deltaY
          )
            return;
          event.preventDefault();
          turn(-Math.sign(event.deltaY));
        },
        { passive: false },
      );
      window.addEventListener('keydown', (event) => {
        if (
          event.target?.closest?.('.forge-controls') ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          !['ArrowUp', 'ArrowDown'].includes(event.key)
        )
          return;
        event.preventDefault();
        turn(event.key === 'ArrowUp' ? 1 : -1);
      });
    }
  }
  for (const index of viewports) {
    const viewport = element(index);
    let drag;
    viewport.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !e.isPrimary) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, top: viewport.scrollTop };
      e.target.setPointerCapture(e.pointerId);
    });
    viewport.addEventListener('pointermove', (e) => {
      if (drag?.id !== e.pointerId) return;
      if (Math.abs(e.clientX - drag.x) > Math.abs(e.clientY - drag.y)) return;
      viewport.scrollTop =
        drag.top +
        ((drag.y - e.clientY) * viewport.offsetHeight) / viewport.getBoundingClientRect().height;
    });
    viewport.addEventListener('lostpointercapture', () => {
      drag = null;
    });
  }
  document.addEventListener?.('keydown', (e) => {
    if (!e.target?.matches?.('[data-forge-click]') || !['Enter', ' '].includes(e.key)) return;
    e.preventDefault();
    if (!e.repeat) e.target.click();
  });
  for (const swipe of swipes) installSwipe(element(swipe.index), swipe, update, !simulator);
  for (const click of clicks) element(click.index).addEventListener('click', () => update(click));
  if (peripherals)
    notify = peripherals(simulator, swipes, values, element, update, controls, tools?.peripherals);
  if (data)
    refreshData = installData(
      data,
      values,
      element,
      simulator?.simulation,
      swipes,
      update,
      simulator?.available,
      installApp,
      tools,
    );
  if (routes)
    installRoutes(
      routes,
      values,
      update,
      tools || simulator?.editor,
      simulator?.available,
      refreshData?.beforeNavigate,
    );
  tools?.mount(refreshData);
  for (const effect of effects) sync(effect);
  if (effects.length) {
    window.addEventListener('pageshow', () => effects.forEach(sync));
    window.addEventListener('pagehide', () => {
      for (const timer of timers.values()) clearInterval(timer);
      timers.clear();
    });
  }
}

function scriptFor(root, escape, simulator) {
  const data = collect(root, simulator);
  if (
    !simulator?.tools &&
    !root.data &&
    !root.routes &&
    !root.scene &&
    !data.channels.length &&
    !data.clicks.length &&
    !data.viewports.length &&
    !data.swipes.length &&
    !data.effects.length
  )
    return {};
  const code =
    '(' +
    runPreview.toString() +
    ')(' +
    (simulator?.tools ? require('./devtools.cjs').install.toString() : 'null') +
    ',' +
    (simulator?.tools ? require('./workspace.cjs').workspace.toString() : 'null') +
    ',' +
    (root.application ? require('./application-preview.cjs').install.toString() : 'null') +
    ',' +
    (root.data ? require('./data-preview.cjs').install.toString() : 'null') +
    ',' +
    (root.routes ? require('./routes.cjs').install.toString() : 'null') +
    ',' +
    (simulator?.devices.length ? require('./peripherals.cjs').peripherals.toString() : 'null') +
    ',' +
    (simulator?.panel ? require('./peripherals.cjs').controls.toString() : 'null') +
    ',' +
    (root.scene
      ? require('./scene.cjs').render.toString() +
        ',' +
        require('./material.cjs').makeSampler.toString()
      : 'null,null') +
    (data.swipes.length ? ',' + require('./swipe.cjs').installSwipe.toString() : '') +
    (data.carousels.length ? ',' + require('./carousel.cjs').installCarousel.toString() : '') +
    ');';
  const hash = createHash('sha256').update(code).digest('base64');
  return {
    policy: "; script-src 'sha256-" + hash + "'",
    script: '<script data-forge="' + escape(JSON.stringify(data)) + '">' + code + '</script>',
  };
}

function stateC(root, cstr, modular, plan) {
  const model = root.scene?.model;
  if (!root.buffers && !root.data && !root.initial && !model?.paints) return null;
  const {
    channels,
    initial = [],
    branches,
    clicks,
    swipes,
    bindings,
    effects,
    carousels,
  } = collect(root);
  if (
    !root.buffers &&
    !(plan && initial.length) &&
    !root.routes &&
    !root.data &&
    !model?.paints &&
    !channels.length &&
    !clicks.length &&
    !swipes.length &&
    !effects.length
  )
    return null;
  const literal = (v) => (typeof v === 'string' ? cstr(v) : String(v));
  const text = (v) => cstr(String(v));
  const types = { boolean: 'bool', number: 'int32_t', string: 'const char *' };
  const lines = [];
  const carousel = require('./carousel.cjs');
  if (carousels.length) lines.push(modular ? carousel.carouselTypes : carousel.helpers);
  lines.push('typedef struct {');
  const init = ['forge_state_t *state = lv_malloc(sizeof(*state));', 'if (!state) return NULL;'];
  initial.forEach((v, i) => {
    lines.push('    ' + types[typeof v] + ' s' + i + ';');
    init.push('state->s' + i + ' = ' + literal(v) + ';');
  });
  for (const { index } of swipes) {
    lines.push(
      '    struct { lv_point_t point; bool tracking, moved, fromTop; } swipe' + index + ';',
    );
    init.push('state->swipe' + index + '.tracking = state->swipe' + index + '.moved = false;');
  }
  for (const b of bindings) lines.push('    lv_obj_t *target' + b.index + ';');
  for (const b of branches) lines.push('    lv_obj_t *branch' + b.index + ';');
  const mount = [];
  const release = [];
  if (carousels.length) require('./carousel.cjs').carouselC(carousels, { lines, mount, release });
  effects.forEach(({ gate, ms }, i) => {
    const timer = 'state->timer' + i;
    lines.push('    lv_timer_t *timer' + i + ';');
    init.push(timer + ' = NULL;');
    mount.push(
      timer + ' = lv_timer_create(forge_tick_' + i + ', ' + ms + ', state);',
      'if (!' + timer + ') { lv_obj_delete(obj_0); return NULL; }',
    );
    if (gate !== null) mount.push('if (!state->s' + gate + ') lv_timer_pause(' + timer + ');');
    release.push('    if (' + timer + ') lv_timer_delete(' + timer + ');');
  });
  function render(slot) {
    const lines = [],
      field = 'state->s' + slot;
    for (const b of bindings) {
      if (b.slot !== slot) continue;
      const target = 'state->target' + b.index;
      const format = b.arc || b.bar ? literal : text;
      let expr =
        b.yes === undefined
          ? field
          : '(' + field + ' ? ' + format(b.yes) + ' : ' + format(b.no) + ')';
      if (b.arc || b.bar) {
        if (b.yes === undefined) expr = field + ' < 0 ? 0 : ' + field + ' > 100 ? 100 : ' + field;
        if (b.bar) lines.push('    lv_bar_set_value(' + target + ', ' + expr + ', LV_ANIM_OFF);');
        else if (b.progressMs)
          lines.push('    forge_progress(' + target + ', ' + expr + ', ' + b.progressMs + ');');
        else lines.push('    lv_arc_set_value(' + target + ', ' + expr + ');');
      } else if (b.yes === undefined && typeof initial[slot] === 'number') {
        // Keep project text out of the format string, including literal percent signs.
        const fmt = b.suffix ? '"%d%s"' : '"%d"';
        const extra = b.suffix ? ', ' + cstr(b.suffix) : '';
        lines.push(
          '    lv_label_set_text_fmt(' + target + ', ' + fmt + ', (int)' + field + extra + ');',
        );
      } else {
        if (b.yes === undefined && typeof initial[slot] === 'boolean')
          expr += ' ? "true" : "false"';
        lines.push('    lv_label_set_text(' + target + ', ' + expr + ');');
      }
    }
    for (const { index, when, radial, slide, hint } of branches) {
      if (!when.some((test) => test.slot === slot)) continue;
      const visible = when
        .map((test) => (test.expected ? '' : '!') + 'state->s' + test.slot)
        .join(' && ');
      if (slide) {
        const slideCall = `forge_slide(state->branch${index}, ${visible}, ${slide})`;
        lines.push(
          hint
            ? `    if (${slideCall}) forge_hint(state->branch${index}, ${hint});`
            : `    ${slideCall};`,
        );
        continue;
      }
      if (radial) {
        for (const peer of radial.peers ?? [])
          lines.push(`    if (${visible}) forge_radial_clear(state->branch${peer});`);
        lines.push(
          '    forge_radial(state->branch' +
            index +
            ', ' +
            visible +
            ', ' +
            radial.inside +
            ', ' +
            radial.outside +
            ', ' +
            radial.ms +
            ');',
        );
        continue;
      }
      const args = '(state->branch' + index + ', LV_OBJ_FLAG_HIDDEN);';
      lines.push(
        '    if (' + visible + ') lv_obj_remove_flag' + args,
        '    else lv_obj_add_flag' + args,
      );
    }
    for (const c of carousels)
      if (c.slot === slot) {
        if (c.indexed)
          lines.push(
            `    ${field}=LV_CLAMP(0,${field},${c.cards.length - 1}${c.available === undefined ? '' : ' - !state->d' + c.available});`,
          );
        lines.push(`    forge_carousel_move(&state->carousel${c.index}, ${field}, ${c.ms});`);
      }
    effects.forEach(({ gate }, i) => {
      if (gate !== slot) return;
      const timer = 'state->timer' + i;
      lines.push(
        '    if (' + field + ') {',
        '        if (lv_timer_get_paused(' + timer + ')) {',
        '            lv_timer_reset(' + timer + ');',
        '            lv_timer_resume(' + timer + ');',
        '        }',
        '    } else lv_timer_pause(' + timer + ');',
      );
    });
    return lines;
  }
  const themeCode = model?.paints ? require('./paints.cjs').emit(model, lines, mount) : '';
  const channelCode = require('./channels.cjs').channelC(
    channels,
    { lines, init, mount, release },
    root.application ? (slot) => [...render(slot), '    forge_derive(state);'] : render,
  );
  const appMount = [];
  const logic =
    root.application &&
    require('./application-c.cjs').emit(
      root.application,
      { lines, init, release, mount: appMount },
      cstr,
      render,
      modular,
    );
  const dataCode = root.data
    ? require('./data-c.cjs').emit(
        root.data,
        { lines, init, release, mount },
        cstr,
        !!root.routes,
        modular,
      )
    : '';
  if (plan) plan.split(lines, init, release);
  else release.push('    lv_free(state);');
  lines.push('} forge_state_t;');
  let modules;
  if (modular) {
    modules = {
      'app.c': '#include "app.h"\n#include <string.h>\n' + logic.code + '\n',
      'app.h': [
        '#pragma once',
        '#include "ui.h"',
        ...lines,
        'void forge_refresh_data(forge_state_t *);',
        'forge_state_t *forge_data_state(lv_obj_t *);',
        logic.beforeRelease,
        logic.prototypes,
        ...logic.declarations,
        '',
      ].join('\n'),
    };
    lines.length = 0;
    lines.push('#include "app.h"');
    if (carousels.length) lines.push(carousel.helpers.slice(carousel.carouselTypes.length));
  }
  lines.push(
    modular ? '' : (logic?.beforeRelease ?? ''),
    ...(root.data?.channels.some((c) => c.type === 'list')
      ? ['static void forge_wipe(char *, size_t);']
      : []),
    'static void forge_release(lv_event_t *event) {',
    '    forge_state_t *state = lv_event_get_user_data(event);',
    ...release,
    '}',
    ...(branches.some((b) => b.slide) ? [require('./slide.cjs').slideC] : []),
    ...(branches.some((b) => b.hint) ? [require('./slide.cjs').hintC] : []),
    ...require('./radial.cjs').radialCode(branches),
    ...(bindings.some((b) => b.progressMs) ? [require('./arc.cjs').progressC] : []),
    modular ? '' : (logic?.prototypes ?? ''),
    dataCode,
    modular ? logic.painters.join('\n') : (logic?.code ?? ''),
    ...channelCode,
    ...(themeCode ? [themeCode] : []),
  );
  mount.push(...appMount);
  function emitUpdate({ slot, op, arg, limit, reset }) {
    if (op === 'app') {
      lines.push('    forge_app(state,' + arg + ',0);', '}');
      return;
    }
    if (op === 'navigate') {
      lines.push(
        '    (void)state;',
        '    forge_navigate(lv_obj_get_screen(lv_event_get_current_target(event)), ' +
          cstr(arg) +
          ');',
        '}',
      );
      return;
    }
    const field = 'state->s' + slot;
    if (op === 'add') {
      lines.push(
        '    int64_t next = ' +
          (limit === undefined ? '' : field + ' >= ' + limit + ' ? ' + reset + ' : ') +
          '(int64_t)' +
          field +
          ' + (' +
          arg +
          'LL);',
        '    ' +
          field +
          ' = next > INT32_MAX ? INT32_MAX : next < INT32_MIN ? INT32_MIN : (int32_t)next;',
      );
    } else
      lines.push('    ' + field + ' = ' + (op === 'toggle' ? '!' + field : literal(arg)) + ';');
    lines.push(...render(slot));
    if (root.application || (root.data && typeof initial[slot] === 'boolean'))
      lines.push('    forge_refresh_data(state);');
    lines.push('}');
  }
  effects.forEach((effect, i) => {
    lines.push(
      'static void forge_tick_' + i + '(lv_timer_t *timer) {',
      '    forge_state_t *state = lv_timer_get_user_data(timer);',
    );
    emitUpdate(effect);
  });
  for (const click of clicks) {
    lines.push(
      'static void forge_click_' + click.index + '(lv_event_t *event) {',
      '    forge_state_t *state = lv_event_get_user_data(event);',
    );
    emitUpdate(click);
  }
  for (const swipe of swipes) {
    lines.push(
      'static void forge_swipe_action_' + swipe.index + '(lv_event_t *event) {',
      '    forge_state_t *state = lv_event_get_user_data(event);',
    );
    emitUpdate(swipe);
    if (swipe.right) {
      lines.push(
        'static void forge_swipe_right_' + swipe.index + '(lv_event_t *event) {',
        '    forge_state_t *state = lv_event_get_user_data(event);',
      );
      emitUpdate(swipe.right);
    }
    if (swipe.down) {
      lines.push(
        'static void forge_swipe_down_' + swipe.index + '(lv_event_t *event) {',
        '    forge_state_t *state = lv_event_get_user_data(event);',
      );
      emitUpdate(swipe.down);
    }
    lines.push(require('./swipe.cjs').swipeC(swipe));
  }
  if (root.routes) lines.push(require('./routes.cjs').emit(root.routes, render, root.data));
  if (plan?.bufferCode) lines.push(plan.bufferCode);
  return { modules, mount, code: lines.join('\n') + '\n', init };
}
module.exports = { scriptFor, stateC };
