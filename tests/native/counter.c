#include <assert.h>
#include <string.h>
#include "ui.h"

static void check(lv_obj_t *screen, const char *caption, int value) {
    assert(strcmp(lv_label_get_text(lv_obj_get_child(screen, 0)), caption) == 0);
    assert(lv_arc_get_value(lv_obj_get_child(screen, 1)) == value);
}

int main(void) {
    lv_init();
    lv_display_create(480, 480);
    lv_obj_t *a = forge_create_screen(), *b = forge_create_screen();
    check(a, "0", 0);
    for (int i = 0; i < 101; ++i)
        lv_obj_send_event(lv_obj_get_child(a, 2), LV_EVENT_CLICKED, NULL);
    check(a, "101", 100);
    check(b, "0", 0);
    lv_obj_send_event(lv_obj_get_child(a, 3), LV_EVENT_CLICKED, NULL);
    check(a, "0", 0);
    lv_obj_delete(a);
    lv_obj_send_event(lv_obj_get_child(b, 2), LV_EVENT_CLICKED, NULL);
    check(b, "1", 1);
    lv_obj_delete(b);
    lv_deinit();
}
