'use strict';
function emitArc(emit, v, arc) {
  emit('lv_obj_clear_flag(' + v + ', LV_OBJ_FLAG_CLICKABLE);');
  emit('lv_obj_set_style_bg_opa(' + v + ', LV_OPA_TRANSP, LV_PART_KNOB);');
  for (const [part, c] of [
    ['LV_PART_MAIN', arc.track],
    ['LV_PART_INDICATOR', arc.color],
  ]) {
    emit(
      'lv_obj_set_style_arc_color(' + v + ', lv_color_hex(0x' + c.slice(1) + '), ' + part + ');',
    );
    emit('lv_obj_set_style_arc_width(' + v + ', ' + arc.thickness + ', ' + part + ');');
    const rounded = part === 'LV_PART_INDICATOR' && arc.cap === 'round';
    emit('lv_obj_set_style_arc_rounded(' + v + ', ' + rounded + ', ' + part + ');');
  }
  emit('lv_arc_set_rotation(' + v + ', 270);');
  emit('lv_arc_set_bg_angles(' + v + ', 0, 360);');
  emit('lv_arc_set_range(' + v + ', 0, 100);');
  emit('lv_arc_set_value(' + v + ', ' + arc.value + ');');
}

function previewArc({ arc, style, binding, overflow }) {
  const center = style.width / 2;
  const circle =
    '<circle cx="' +
    center +
    '" cy="' +
    center +
    '" r="' +
    (center - arc.thickness / 2) +
    '" fill="none" stroke-width="' +
    arc.thickness +
    '"';
  const indicator =
    arc.value === 0 && !binding
      ? ''
      : circle +
        ' stroke="' +
        arc.color +
        (arc.cap === 'round' ? '" stroke-linecap="round' : '') +
        '" pathLength="100" stroke-dasharray="' +
        arc.value +
        ' 100" transform="rotate(-90 ' +
        center +
        ' ' +
        center +
        ')" />';
  return (
    (overflow ? '<svg style="overflow:visible" width="' : '<svg width="') +
    style.width +
    '" height="' +
    style.height +
    '" role="progressbar" aria-valuenow="' +
    arc.value +
    '">' +
    circle +
    ' stroke="' +
    arc.track +
    '" />' +
    indicator +
    '</svg>'
  );
}

// LVGL retains the requested percentage. Interpolate the indicator in degrees
// with its own callback so a simultaneous radius change is not cancelled.
const progressC = `
static void forge_progress_angle(void *obj, int32_t angle) {
    ++forge_motion_steps;
    lv_arc_set_end_angle(obj, angle);
}
// Finish in the specified duration. Keep the clock running through bursts
// so a second publication before the next refresh cannot starve the sweep.
static int32_t forge_progress_path(const lv_anim_t *a) {
    int32_t t = a->act_time * 1024 / a->duration;
    int32_t weight = t * (2048 - t);
    int32_t delta = a->end_value - a->start_value;
    int32_t step = (LV_ABS(delta) * weight + 524288) / 1048576;
    return a->start_value + (delta < 0 ? -step : step);
}
static inline void forge_progress(lv_obj_t *arc, int32_t value, uint32_t ms) {
    if (lv_arc_get_value(arc) == value) return;
    int32_t from = lv_arc_get_angle_end(arc);
    lv_anim_t *active = lv_anim_get(arc, forge_progress_angle);
    // Setting a value temporarily jumps the arc to its final angle. Only
    // invalidate the visible part swept by each animation tick.
    lv_display_t *d = lv_obj_get_display(arc);
    lv_display_enable_invalidation(d, false);
    lv_arc_set_value(arc, value);
    int32_t to = lv_arc_get_angle_end(arc);
    lv_arc_set_end_angle(arc, from);
    lv_display_enable_invalidation(d, true);
    if (active) {
        lv_anim_set_values(active, from, to);
        lv_anim_set_delay(active, 0);
        return;
    }
    if (from == to) return;

    lv_anim_t a;
    lv_anim_init(&a);
    lv_anim_set_var(&a, arc);
    lv_anim_set_exec_cb(&a, forge_progress_angle);
    lv_anim_set_values(&a, from, to);
    lv_anim_set_duration(&a, ms);
    lv_anim_set_path_cb(&a, forge_progress_path);
    lv_anim_set_early_apply(&a, true);
    if (!lv_anim_start(&a)) lv_arc_set_end_angle(arc, to);
}
`;
module.exports = { emitArc, previewArc, progressC };
