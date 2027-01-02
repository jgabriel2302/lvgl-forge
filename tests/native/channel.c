#include <assert.h>
#include <string.h>
#include "ui.h"

static void advance(uint32_t ms) {
    lv_tick_inc(ms);
    lv_timer_handler();
}

int main(void) {
    lv_init();
    lv_display_delete_refr_timer(lv_display_create(480, 480));
    lv_obj_t *a = forge_create_screen(), *b = forge_create_screen();
    lv_obj_t *arc = lv_obj_get_child(a, 0), *label = lv_obj_get_child(a, 1);
    assert(lv_obj_has_flag(arc, LV_OBJ_FLAG_HIDDEN));
    assert(!forge_publish_int(a, "unknown", 42));
    assert(!forge_publish_int(arc, "sensor.level", 40));
    assert(forge_publish_int(a, "sensor.level", 75));
    assert(lv_arc_get_value(arc) == 75 && !strcmp(lv_label_get_text(label),"75"));
    assert(!lv_obj_has_flag(arc, LV_OBJ_FLAG_HIDDEN));
    advance(1800);
    assert(forge_publish_int(a, "sensor.level", 75));
    advance(1999);
    assert(!lv_obj_has_flag(arc, LV_OBJ_FLAG_HIDDEN));
    advance(1);
    assert(lv_obj_has_flag(arc, LV_OBJ_FLAG_HIDDEN));
    assert(lv_obj_has_flag(lv_obj_get_child(b, 0), LV_OBJ_FLAG_HIDDEN));
    assert(forge_publish_int(a, "sensor.level", 34));
    assert(lv_arc_get_value(arc) == 34);
    lv_obj_delete(a);
    advance(2500);
    lv_obj_delete(b);
    lv_deinit();
}
