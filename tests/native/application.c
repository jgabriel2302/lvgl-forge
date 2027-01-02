#include <assert.h>
#include <string.h>
#include "ui.h"

static uint32_t token;
static int32_t saved=60,command;
static unsigned cancelled;
static bool storage(void *ctx,const char *key,bool write,int32_t *value){
    assert(!strcmp(key,"level"));
    if(write) saved=*value; else *value=saved;
    return true;
}
static void delta(void *ctx,const char *name,int32_t value){
    assert(!strcmp(name,"device.level"));
    command=value;
}
static void start(void *ctx,const char *name,int32_t value,uint32_t id){
    assert(!strcmp(name,"device.apply") && value==saved);
    token=id;
}
static void cancel(void *ctx,uint32_t id){
    assert(id==token);
    cancelled++;
}
int main(void){
    lv_init();
    lv_display_delete_refr_timer(lv_display_create(320,240));
    lv_obj_t *screen=forge_create_screen();
    assert(forge_bind_storage(screen,storage,NULL));
    assert(forge_bind_delta(screen,delta,NULL));
    assert(forge_bind_services(screen,start,cancel,NULL));
    assert(forge_rotate(screen,"dial",2));
    assert(saved==70 && command==70);
    assert(!strcmp(lv_label_get_text(lv_obj_get_child(screen,1)),"140"));
    assert(!lv_obj_has_flag(lv_obj_get_child(screen,6),LV_OBJ_FLAG_HIDDEN));
    lv_tick_inc(1600);
    lv_timer_handler();
    assert(lv_obj_has_flag(lv_obj_get_child(screen,6),LV_OBJ_FLAG_HIDDEN));
    lv_obj_t *apply=lv_obj_get_child(screen,3);
    lv_obj_send_event(apply,LV_EVENT_CLICKED,NULL);
    uint32_t first=token;
    lv_obj_send_event(apply,LV_EVENT_CLICKED,NULL);
    assert(cancelled==1 && !forge_resolve(screen,first,true,8));
    assert(forge_resolve(screen,token,true,70));
    assert(!strcmp(lv_label_get_text(lv_obj_get_child(screen,2)),"70"));
    assert(!strcmp(lv_label_get_text(lv_obj_get_child(screen,5)),"Applied"));
    lv_obj_send_event(apply,LV_EVENT_CLICKED,NULL);
    assert(forge_resolve(screen,token,false,0));
    assert(!strcmp(lv_label_get_text(lv_obj_get_child(screen,5)),"Failed"));
    lv_obj_send_event(apply,LV_EVENT_CLICKED,NULL);
    lv_obj_delete(screen);
    assert(cancelled==2);
    lv_deinit();
}
