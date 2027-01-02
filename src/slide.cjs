'use strict';

const slideC = `
static void forge_slide_y(void *obj, int32_t y) {
    ++forge_motion_steps;
    lv_obj_set_style_translate_y(obj, y, 0);
}
static void forge_slide_hide(lv_anim_t *a) {
    lv_obj_add_flag(a->var, LV_OBJ_FLAG_HIDDEN);
}
static bool forge_slide(lv_obj_t *obj, bool show, int32_t height) {
    bool hidden = lv_obj_has_flag(obj, LV_OBJ_FLAG_HIDDEN);
    lv_anim_t *active = lv_anim_get(obj, forge_slide_y);
    if (active ? active->end_value == (show ? 0 : -height) : hidden == !show) return false;
    int32_t from = hidden ? -height : lv_obj_get_style_translate_y(obj, 0);
    int32_t to = show ? 0 : -height;
    lv_anim_delete(obj, forge_slide_y);
    lv_obj_remove_flag(obj, LV_OBJ_FLAG_HIDDEN);
    lv_anim_t a;
    lv_anim_init(&a);
    lv_anim_set_var(&a, obj);
    lv_anim_set_exec_cb(&a, forge_slide_y);
    lv_anim_set_duration(&a, 240);
    lv_anim_set_path_cb(&a, lv_anim_path_ease_out);
    lv_anim_set_values(&a, from, to);
    if (!show) lv_anim_set_completed_cb(&a, forge_slide_hide);
    if (from == to || !lv_anim_start(&a)) {
        forge_slide_y(obj, to);
        if (!show) lv_obj_add_flag(obj, LV_OBJ_FLAG_HIDDEN);
    }
    return show;
}
`;
const hintC = `
static void forge_hint_tick(void *obj, int32_t done) {
    if (done) lv_obj_add_flag(obj, LV_OBJ_FLAG_HIDDEN);
}
static void forge_hint(lv_obj_t *panel, uint32_t ms) {
    lv_obj_t *label = lv_obj_get_child(panel, -1);
    lv_anim_delete(label, forge_hint_tick);
    lv_obj_remove_flag(label, LV_OBJ_FLAG_HIDDEN);
    lv_anim_t a;
    lv_anim_init(&a);
    lv_anim_set_var(&a, label);
    lv_anim_set_exec_cb(&a, forge_hint_tick);
    lv_anim_set_values(&a, 0, 1);
    lv_anim_set_delay(&a, ms);
    lv_anim_set_duration(&a, 1);
    if (!lv_anim_start(&a)) forge_hint_tick(label, 1);
}
`;
module.exports = { slideC, hintC };
