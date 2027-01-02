#include <assert.h>
#include <string.h>
#include "ui.h"

int main(void) {
    lv_init();
    lv_display_create(480, 480);
    lv_obj_t *screen = forge_create_screen();
    lv_screen_load(screen);
    lv_obj_update_layout(screen);
    lv_obj_t *box = lv_obj_get_child(screen, 0);
    lv_obj_t *button = lv_obj_get_child(box, 0);
    lv_obj_t *icon = lv_obj_get_child(button, 0);
    lv_obj_t *label = lv_obj_get_child(button, 1);
    assert(lv_obj_get_width(button) == 456 && lv_obj_get_height(button) == 116);
    assert(lv_obj_check_type(icon, &lv_image_class));
    assert(!lv_obj_has_flag(icon, LV_OBJ_FLAG_CLICKABLE));
    assert(!lv_obj_has_flag(label, LV_OBJ_FLAG_CLICKABLE));
    lv_obj_send_event(button, LV_EVENT_CLICKED, NULL);
    assert(strcmp(lv_label_get_text(label), "1") == 0);
    assert(lv_obj_get_child(button, 0) == icon);
    assert(forge_publish_int(screen, "gpio.key", 1));
    assert(strcmp(lv_label_get_text(lv_obj_get_child(box, 2)), "1") == 0);
    lv_deinit();
}
