#include <assert.h>
#include <string.h>
#include "ui.h"

static int32_t saved=95;
static bool store(void *context,const char *key,bool write,int32_t *value){
    assert(!strcmp(key,"level"));
    if(write) saved=*value; else *value=saved;
    return true;
}
int main(void){
    lv_init();
    lv_display_delete_refr_timer(lv_display_create(320,240));
    lv_obj_t *screen=forge_create_screen();
    assert(forge_bind_storage(screen,store,NULL));
    lv_tick_inc(5);
    lv_timer_handler();
    assert(!strcmp(lv_label_get_text(lv_obj_get_child(screen,0)),"95"));
    lv_obj_send_event(lv_obj_get_child(screen,1),LV_EVENT_CLICKED,NULL);
    assert(saved==100);
    lv_obj_send_event(lv_obj_get_child(screen,1),LV_EVENT_CLICKED,NULL);
    assert(saved==100);
    lv_obj_send_event(lv_obj_get_child(screen,2),LV_EVENT_CLICKED,NULL);
    assert(saved==95);
    lv_obj_send_event(lv_obj_get_child(screen,3),LV_EVENT_CLICKED,NULL);
    assert(saved==50);
    lv_obj_delete(screen);
    return 0;
}
