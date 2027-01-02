'use strict';

function extractSwipe(tag, attrs) {
  const keys = Object.keys(attrs).filter((k) => /^on-swipe-(up|down|left|right)$/.test(k));
  if (!keys.length) return;
  const horizontal = keys.includes('on-swipe-left') && keys.includes('on-swipe-right');
  if (horizontal) {
    if (tag !== 'div' || keys.length > 3 || 'swipe-edge' in attrs)
      throw Error('Use left/right on a div with one optional vertical swipe');
    const left = attrs['on-swipe-left'],
      right = attrs['on-swipe-right'];
    const up = keys.includes('on-swipe-up');
    const down = attrs[up ? 'on-swipe-up' : 'on-swipe-down'];
    if (!left?.op || !right?.op || (keys.length === 3 && !down?.op))
      throw Error('Expected swipe state setter');
    for (const key of keys) delete attrs[key];
    return {
      direction: 'left',
      right,
      down,
      verticalSign: up ? -1 : 1,
      edge: 0,
      distance: pixels('swipe-distance', 56, 12),
      ...left,
    };
  }
  const paired =
    keys.length === 2 && keys.includes('on-swipe-up') && keys.includes('on-swipe-down');
  if (tag !== 'div' || (keys.length !== 1 && !paired))
    throw Error('Use one swipe or an up/down pair per div');
  let down;
  if (paired) {
    if ('swipe-edge' in attrs) throw Error('Use swipeDownEdge with paired swipes');
    down = attrs['on-swipe-down'];
    if (!down?.op) throw Error('Expected swipe state setter');
    delete attrs['on-swipe-down'];
  }
  const key = paired ? 'on-swipe-up' : keys[0],
    update = attrs[key];
  delete attrs[key];
  if (!update?.op) throw Error('Expected swipe state setter');
  function pixels(name, fallback, min) {
    const value = attrs[name] ?? String(fallback);
    delete attrs[name];
    if (typeof value !== 'string' || !/^\d+$/.test(value) || +value < min || +value > 4096)
      throw Error('Invalid ' + name);
    return +value;
  }
  return {
    direction: key.slice(9),
    ...(paired ? { down, downEdge: pixels('swipe-down-edge', 0, 0) } : {}),
    edge: pixels('swipe-edge', 0, 0),
    distance: pixels('swipe-distance', 56, 12),
    ...update,
  };
}

function installSwipe(el, swipe, update, legacyShortcuts) {
  const vertical = ['up', 'down'].includes(swipe.direction);
  const sign = ['down', 'right'].includes(swipe.direction) ? 1 : -1;
  let start,
    dragged = false;
  if (swipe.right) {
    if (legacyShortcuts) {
      // Capture before the preview's default channel receives a rotary step.
      const active = () => el.getClientRects().length && !el.closest('[hidden]');
      window.addEventListener(
        'wheel',
        (e) => {
          if (
            e.target?.closest?.('.forge-controls,[data-forge-scroll]') ||
            !active() ||
            e.ctrlKey ||
            e.metaKey ||
            !(e.deltaX || e.deltaY)
          )
            return;
          e.stopImmediatePropagation();
          e.preventDefault();
          update((e.deltaX || -e.deltaY) > 0 ? swipe : swipe.right);
        },
        { capture: true, passive: false },
      );
      window.addEventListener(
        'keydown',
        (e) => {
          if (
            e.target?.closest?.('.forge-controls') ||
            !active() ||
            e.ctrlKey ||
            e.altKey ||
            e.metaKey ||
            !['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'].includes(e.key)
          )
            return;
          e.stopImmediatePropagation();
          e.preventDefault();
          update(['ArrowRight', 'ArrowUp'].includes(e.key) ? swipe : swipe.right);
        },
        true,
      );
    }
  }
  el.addEventListener(
    'click',
    (e) => {
      if (dragged && e.detail) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );
  el.style.touchAction = 'none';
  el.addEventListener('pointerdown', (e) => {
    if (
      start ||
      e.button !== 0 ||
      e.isPrimary === false ||
      (!swipe.right && e.target.closest('button'))
    )
      return;
    dragged = false;
    e.stopPropagation();
    const r = el.getBoundingClientRect();
    const scale = vertical ? el.offsetHeight / r.height : el.offsetWidth / r.width;
    const origin = vertical
      ? sign > 0
        ? e.clientY - r.top
        : r.bottom - e.clientY
      : sign > 0
        ? e.clientX - r.left
        : r.right - e.clientX;
    if (swipe.edge && origin * scale > swipe.edge) return;
    start = {
      scrolling: !!e.target.closest?.('[data-forge-scroll]'),
      fromTop: !swipe.downEdge || (e.clientY - r.top) * scale <= swipe.downEdge,
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      scale,
    };
    e.target.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (!start || start.id !== e.pointerId) return;
    const dx = e.clientX - start.x,
      dy = e.clientY - start.y;
    if (start.scrolling && Math.abs(dy) > Math.abs(dx) && Math.abs(dy) * start.scale >= 10) {
      start = null;
      return;
    }
    if (Math.max(Math.abs(dx), Math.abs(dy)) * start.scale >= 12) dragged = true;
    if (swipe.right && dx * start.scale >= swipe.distance && dx > Math.abs(dy)) {
      start = null;
      update(swipe.right);
      return;
    }
    const along = (vertical ? dy : dx) * sign;
    const travel = dy * (swipe.verticalSign || 1);
    if (
      swipe.down &&
      start.fromTop &&
      travel * start.scale >= swipe.distance &&
      travel > Math.abs(dx)
    ) {
      start = null;
      update(swipe.down);
      return;
    }
    if (along * start.scale >= swipe.distance && along > Math.abs(vertical ? dx : dy)) {
      start = null;
      update(swipe);
    }
  });
  const end = (e) => {
    if (start?.id === e.pointerId) start = null;
  };
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'])
    el.addEventListener(event, end);
}

function swipeC({ index: i, direction, edge, distance, down, downEdge, right, verticalSign }) {
  const vertical = ['up', 'down'].includes(direction);
  const positive = ['right', 'down'].includes(direction);
  const a = vertical ? 'y' : 'x',
    b = vertical ? 'x' : 'y';
  const p = 'state->swipe' + i;
  return `
static void forge_swipe_${i}(lv_event_t *event) {
    forge_state_t *state = lv_event_get_user_data(event);
    lv_event_code_t code = lv_event_get_code(event);
    ${
      right
        ? `if (code == LV_EVENT_KEY) {
        uint32_t key = lv_event_get_key(event);
        if (key == LV_KEY_RIGHT) forge_swipe_action_${i}(event);
        if (key == LV_KEY_LEFT) forge_swipe_right_${i}(event);
        return;
    }`
        : ''
    }
    if (code == LV_EVENT_PRESS_LOST || code == LV_EVENT_RELEASED) {
        if (code == LV_EVENT_PRESS_LOST) ${p}.moved = false;
        ${p}.tracking = false;
        return;
    }
    if (code == LV_EVENT_LONG_PRESSED || code == LV_EVENT_SHORT_CLICKED) {
        if (${p}.moved) lv_event_stop_processing(event);
        else ${p}.tracking = false;
        return;
    }
    if (code != LV_EVENT_PRESSED && code != LV_EVENT_PRESSING) return;
    lv_indev_t *input = lv_event_get_indev(event);
    if (!input || lv_indev_get_type(input) != LV_INDEV_TYPE_POINTER) return;
    if (code == LV_EVENT_PRESSING && lv_indev_get_scroll_obj(input)) {
        ${p}.tracking = false;
        return;
    }
    lv_point_t point;
    lv_indev_get_point(input, &point);
    if (code == LV_EVENT_PRESSED) {
        ${p}.point = point;
        ${p}.moved = false;
        ${p}.tracking = true;
        ${
          down && !right
            ? `lv_area_t bounds;
        lv_obj_get_coords(lv_event_get_current_target(event), &bounds);
        ${p}.fromTop = ${downEdge ? 'point.y - bounds.y1 <= ' + downEdge : 'true'};`
            : ''
        }
        ${
          edge
            ? `lv_area_t area;
        lv_obj_get_coords(lv_event_get_current_target(event), &area);
        ${p}.tracking = ${positive ? 'point.' + a + ' - area.' + a + '1' : 'area.' + a + '2 - point.' + a} <= ${edge};`
            : ''
        }
        return;
    }
    int32_t along = (point.${a} - ${p}.point.${a}) * ${positive ? 1 : -1};
    int32_t cross = point.${b} - ${p}.point.${b};
    // A vertical drag belongs to its viewport even at either end of the list.
    lv_obj_t *origin = lv_event_get_target(event);
    if (lv_obj_has_flag(origin, LV_OBJ_FLAG_SCROLLABLE) && lv_obj_get_scroll_dir(origin)==LV_DIR_VER &&
        LV_ABS(point.y - ${p}.point.y) >= 10 &&
        LV_ABS(point.y - ${p}.point.y) > LV_ABS(point.x - ${p}.point.x)) {
        ${p}.tracking = false;
        return;
    }
    if (LV_ABS(along) >= 12 || LV_ABS(cross) >= 12) ${p}.moved = true;
    ${
      right
        ? `if (${p}.tracking && -along >= ${distance} && -along > LV_ABS(cross)) {
        ${p}.tracking=false;
        lv_indev_wait_release(input);
        forge_swipe_right_${i}(event);
        return;
    }
    ${
      down
        ? `if (${p}.tracking && ${verticalSign === -1 ? '-' : ''}cross >= ${distance} && ${verticalSign === -1 ? '-' : ''}cross > LV_ABS(along)) {
        ${p}.tracking=false;
        lv_indev_wait_release(input);
        forge_swipe_down_${i}(event);
        return;
    }`
        : ''
    }`
        : down
          ? `if (${p}.tracking && ${p}.fromTop && -along >= ${distance} && -along > LV_ABS(cross)) {
        ${p}.tracking = false;
        lv_indev_wait_release(input);
        forge_swipe_down_${i}(event);
        return;
    }`
          : ''
    }
    if (!${p}.tracking || along < ${distance} || along <= LV_ABS(cross)) return;
    ${p}.tracking = false;
    lv_indev_wait_release(input);
    forge_swipe_action_${i}(event);
}`;
}
module.exports = { extractSwipe, installSwipe, swipeC };
