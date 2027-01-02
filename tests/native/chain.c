#include "ui.h"
#include <assert.h>
#include <string.h>
static uint32_t token;
static int cancelled;
static void request(void *ctx,const char *name,int32_t value,uint32_t id){
  if (!strcmp(name,"chain.read")) assert(value==42);
  else assert(!strcmp(name,"chain.lookup"));
  token=id;
}
static void cancel(void *ctx,uint32_t id){assert(token==id);++cancelled;}
int main(void){
  lv_init();
  lv_display_delete_refr_timer(lv_display_create(320,240));
  lv_obj_t *screen=forge_create_screen(), *run=lv_obj_get_child(screen,0), *stop=lv_obj_get_child(screen,1);
  assert(forge_bind_services(screen,request,cancel,NULL));
  lv_obj_send_event(run,LV_EVENT_CLICKED,NULL);
  assert(forge_resolve(screen,token,true,41));
  uint32_t stale=token;
  lv_obj_send_event(run,LV_EVENT_CLICKED,NULL);
  assert(cancelled==1 && !forge_resolve(screen,stale,true,1));
  assert(forge_resolve(screen,token,true,41));
  lv_obj_send_event(stop,LV_EVENT_CLICKED,NULL);
  assert(cancelled==2 && !forge_resolve(screen,token,true,1));
  lv_obj_send_event(run,LV_EVENT_CLICKED,NULL);
  assert(forge_resolve(screen,token,true,41) && forge_resolve(screen,token,true,1));
  assert(!strcmp(lv_label_get_text(lv_obj_get_child(screen,2)),"11"));
  lv_obj_send_event(run,LV_EVENT_CLICKED,NULL);
  assert(forge_resolve(screen,token,true,41) && forge_resolve(screen,token,false,0));
  assert(!strcmp(lv_label_get_text(lv_obj_get_child(screen,2)),"9"));
  lv_obj_delete(screen);
  lv_deinit();
}
