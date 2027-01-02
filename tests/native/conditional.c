#include <assert.h>
#include "ui.h"

static void check(lv_obj_t *screen, bool active) {
    assert(lv_obj_get_child_count(screen) == 4);
    for (int i = 0; i < 3; i++) {
        lv_obj_t *obj = lv_obj_get_child(screen, i);
        assert(lv_obj_has_flag(obj, LV_OBJ_FLAG_HIDDEN) == (i == 1 ? active : !active));
    }
}

int main(void) {
    lv_init();
    lv_display_create(480, 480);
    lv_obj_t *a = forge_create_screen(), *b = forge_create_screen();
    check(a, false);
    for (int i = 0; i < 10; ++i) {
        lv_obj_send_event(lv_obj_get_child(a, 3), LV_EVENT_CLICKED, NULL);
        check(a, i % 2 == 0);
        check(b, false);
    }
    lv_obj_delete(a);
    lv_obj_delete(b);
    lv_deinit();
}
