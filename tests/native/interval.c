#include <assert.h>
#include "ui.h"

static void advance(uint32_t ms) {
    lv_tick_inc(ms);
    lv_timer_handler();
}

static lv_obj_t *find_widget(lv_obj_t *obj, const lv_obj_class_t *type) {
    if (lv_obj_check_type(obj, type)) return obj;
    for (uint32_t i = 0; i < lv_obj_get_child_count(obj); i++) {
        lv_obj_t *hit = find_widget(lv_obj_get_child(obj, i), type);
        if (hit) return hit;
    }
    return NULL;
}

int main(void) {
    lv_init();
    lv_display_delete_refr_timer(lv_display_create(480, 480));
    lv_obj_t *a = forge_create_screen(), *b = forge_create_screen();
    assert(a && b);
    lv_obj_t *arc = find_widget(a, &lv_arc_class);
    lv_obj_t *button = find_widget(a, &lv_button_class);
    assert(arc && button);
    advance(500);
    assert(lv_arc_get_value(arc) == 1);
    lv_obj_send_event(button, LV_EVENT_CLICKED, NULL);
    advance(149);
    assert(lv_arc_get_value(arc) == 1);
    advance(1);
    assert(lv_arc_get_value(arc) == 2);
    lv_obj_send_event(button, LV_EVENT_CLICKED, NULL);
    advance(1500);
    assert(lv_arc_get_value(arc) == 2);
    lv_obj_send_event(button, LV_EVENT_CLICKED, NULL);
    advance(149);
    assert(lv_arc_get_value(arc) == 2);
    advance(1);
    assert(lv_arc_get_value(arc) == 3);
    for (int i = 4; i <= 100; ++i) {
        advance(150);
        assert(lv_arc_get_value(arc) == i);
    }
    advance(150);
    assert(lv_arc_get_value(arc) == 0);
    assert(lv_arc_get_value(find_widget(b, &lv_arc_class)) == 1);
    lv_obj_delete(a);
    advance(150);
    lv_obj_delete(b);
    lv_deinit();
}
