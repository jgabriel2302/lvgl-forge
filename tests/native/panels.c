#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "ui.h"

static int arcs, actions;
static const char *expected;
static void handle(const char *action) {
    printf("Received %s\n", action);
    assert(strcmp(action, expected)==0);
    actions++;
}
static void walk(lv_obj_t *obj, int dual) {
    if (lv_obj_check_type(obj, &lv_arc_class)) {
        int value = lv_arc_get_value(obj);
        printf("Arc %d, width %d\n", value, (int)lv_obj_get_width(obj));
        assert(value == (dual ? (arcs==0 ? 95 : 25) : 78));
        assert(!lv_obj_has_flag(obj, LV_OBJ_FLAG_CLICKABLE));
        assert(lv_obj_get_width(obj)==(dual ? 120 : 228));
        arcs++;
    }
    if (lv_obj_check_type(obj, &lv_button_class)) {
        expected=dual?(actions==0?"a.start":"b.start"):"timer.start";
        lv_obj_send_event(obj, LV_EVENT_CLICKED, NULL);
    }
    for (uint32_t i=0;i<lv_obj_get_child_count(obj);i++) walk(lv_obj_get_child(obj,i),dual);
}
int main(int argc, char **argv){
    int dual=argc>1;
    lv_init();
    lv_display_create(dual?320:480, dual?200:480);
    forge_set_action_handler(handle);
    lv_obj_t *root=forge_create_screen();
    lv_screen_load(root);
    lv_obj_update_layout(root);
    walk(root,dual);
    assert(actions==(dual?2:1) && actions==arcs);
    lv_deinit();
}
