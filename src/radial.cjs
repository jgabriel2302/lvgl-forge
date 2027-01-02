'use strict';

// Animate the circle geometry, never the stroke or the container's other children.
function prepareRadial(node) {
  const { radial, children, style } = node;
  const ring = children[0];
  const size = style.width;
  if (
    !ring?.arc ||
    !size ||
    size !== style.height ||
    size !== ring.style.width ||
    size % 2 ||
    style.padding ||
    style['border-width'] ||
    ring.style.left ||
    ring.style.top
  )
    throw Error('Radial transition requires a square, even-sized div with a matching first arc');
  const inside = size / 2 - radial.inset;
  if (inside < Math.max(4, ring.arc.thickness))
    throw Error('Radial inset leaves too little room for the arc');
  node.radial = {
    inside,
    outside: size / 2 + ring.arc.thickness + 2,
    ms: radial.ms,
    stroke: ring.arc.thickness,
    partial:
      !style['background-color'] &&
      !ring.style['background-color'] &&
      !ring.style['border-width'] &&
      !ring.style.padding,
  };
  ring.style.width = ring.style.height = 2 * inside;
  ring.centered = true;
  ring.overflow = true;
}

// The LVGL object owns the animation. LVGL cancels it when deleting the object.
// These callbacks are only selected for transparent ring containers.
// Cover both old and new annuli with four angular ranges per quadrant.
const partialC = `
static void forge_ring_damage(lv_obj_t *arc, int32_t before, int32_t after) {
    static const int32_t cosQ[] = {1024, 946, 724, 392, 0};
    lv_obj_t *box = lv_obj_get_parent(arc);
    lv_area_t bounds;
    lv_obj_get_coords(box, &bounds);
    int32_t x = bounds.x1 + lv_obj_get_width(box) / 2;
    int32_t y = bounds.y1 + lv_obj_get_height(box) / 2;
    int32_t inner = LV_MAX(0, LV_MIN(before, after) - lv_obj_get_style_arc_width(arc, LV_PART_MAIN) - 3);
    int32_t outer = LV_MAX(before, after) + 3;
    for (int i = 0; i < 4; ++i) {
        int32_t u = inner * cosQ[i+1] / 1024, v = outer * cosQ[i] / 1024 + 1;
        int32_t s = inner * cosQ[4-i] / 1024, t = outer * cosQ[3-i] / 1024 + 1;
        for (int j = 0; j < 4; ++j) {
            lv_area_t part = {x + (j & 1 ? u : -v), y + (j & 2 ? s : -t),
                              x + (j & 1 ? v : -u), y + (j & 2 ? t : -s)};
            lv_obj_invalidate_area(box, &part);
        }
    }
}
static void forge_ring_size(void *obj, int32_t radius) {
    ++forge_motion_steps;
    lv_obj_t *arc = obj;
    int32_t before = lv_obj_get_style_width(arc, LV_PART_MAIN) / 2;
    if (before == radius) return;
    lv_display_t *d = lv_obj_get_display(arc);
    lv_obj_update_layout(arc);
    lv_display_enable_invalidation(d, false);
    lv_obj_set_size(arc, 2 * radius, 2 * radius);
    lv_obj_update_layout(arc);
    lv_display_enable_invalidation(d, true);
    forge_ring_damage(arc, before, radius);
}
static void forge_ring_visible(lv_obj_t *box, bool visible) {
    if (lv_obj_has_flag(box, LV_OBJ_FLAG_HIDDEN) != visible) return;
    lv_obj_t *arc = lv_obj_get_child(box, 0);
    lv_display_t *d = lv_obj_get_display(box);
    lv_obj_update_layout(box);
    if (visible) {
        lv_display_enable_invalidation(d, false);
        lv_obj_remove_flag(box, LV_OBJ_FLAG_HIDDEN);
        lv_obj_update_layout(box);
        lv_display_enable_invalidation(d, true);
    }
    int32_t r = lv_obj_get_style_width(arc, LV_PART_MAIN) / 2;
    forge_ring_damage(arc, r, r);
    for (uint32_t i = 1; i < lv_obj_get_child_count(box); ++i)
        lv_obj_invalidate(lv_obj_get_child(box, i));
    if (!visible) {
        lv_display_enable_invalidation(d, false);
        lv_obj_add_flag(box, LV_OBJ_FLAG_HIDDEN);
        lv_display_enable_invalidation(d, true);
    }
}
static void forge_ring_done(lv_anim_t *a) {
    forge_ring_visible(lv_obj_get_parent(a->var), false);
}
`;
const standardC = `
static void forge_radius(void *obj, int32_t radius) {
    ++forge_motion_steps;
    lv_obj_set_size(obj, 2 * radius, 2 * radius);
}
static void forge_radial_done(lv_anim_t *a) {
    lv_obj_add_flag(lv_obj_get_parent(a->var), LV_OBJ_FLAG_HIDDEN);
}
`;
function radialCode(branches) {
  const rings = branches.filter((b) => b.radial);
  if (!rings.length) return [];
  const partial = rings.every((b) => b.radial.partial);
  const resize = partial ? 'forge_ring_size' : 'forge_radius';
  const done = partial ? 'forge_ring_done' : 'forge_radial_done';
  const show = partial
    ? 'forge_ring_visible(box, true)'
    : 'lv_obj_remove_flag(box, LV_OBJ_FLAG_HIDDEN)';
  const hide = partial
    ? 'forge_ring_visible(box, false)'
    : 'lv_obj_add_flag(box, LV_OBJ_FLAG_HIDDEN)';
  return [
    partial ? partialC : standardC,
    `
${
  rings.some((b) => b.radial.peers)
    ? `static inline void forge_radial_clear(lv_obj_t *box) {
    if (lv_obj_has_flag(box, LV_OBJ_FLAG_HIDDEN)) return;
    lv_anim_delete(lv_obj_get_child(box, 0), ${resize});
    ${hide};
}`
    : ''
}
static inline void forge_radial(lv_obj_t *box, bool show, int32_t inside, int32_t outside, uint32_t ms) {
    lv_obj_t *arc = lv_obj_get_child(box, 0);
    int32_t target = show ? inside : outside;
    lv_anim_t *active = lv_anim_get(arc, ${resize});
    bool hidden = lv_obj_has_flag(box, LV_OBJ_FLAG_HIDDEN);
    if (active ? active->end_value == target : hidden == !show) return;
    int32_t start = hidden ? outside : lv_obj_get_style_width(arc, LV_PART_MAIN) / 2;
    if (active) lv_anim_delete(arc, ${resize});
    // Set geometry while hidden to avoid invalidating both radii on the first frame.
    if (hidden) lv_obj_set_size(arc, 2 * outside, 2 * outside);
    ${show};
    lv_anim_t a;
    lv_anim_init(&a);
    lv_anim_set_var(&a, arc);
    lv_anim_set_exec_cb(&a, ${resize});
    lv_anim_set_values(&a, start, target);
    lv_anim_set_duration(&a, ms);
    lv_anim_set_path_cb(&a, show ? lv_anim_path_ease_out : lv_anim_path_ease_in);
    if (!show) lv_anim_set_completed_cb(&a, ${done});
    if (start == target || !lv_anim_start(&a)) {
        ${resize}(arc, target);
        if (!show) ${hide};
    }
}
`,
  ];
}
module.exports = { prepareRadial, radialCode };
