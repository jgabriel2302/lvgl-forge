// Typed reads never retain a token beyond the caller's workspace lifetime.
#include <stdlib.h>
#include <math.h>
static inline bool forge_is_array(const forge_json_doc_t *d,int i) {
  return i>=0 && i<d->count && d->tokens[i].type==JSMN_ARRAY;
}
static inline int forge_json_at(const forge_json_doc_t *d,int i,unsigned index) {
  if(!forge_is_array(d,i) || index>=(unsigned)d->tokens[i].size) return -1;
  int row=i+1;
  while(index-- && row<d->count) row=forge_json_skip(d,row);
  return row<d->count && d->tokens[row].start<d->tokens[i].end ? row : -1;
}
static inline bool forge_json_number(const forge_json_doc_t *d,int i,double *out) {
  if(!out || i<0 || i>=d->count || d->tokens[i].type!=JSMN_PRIMITIVE) return false;
  const jsmntok_t *t=d->tokens+i;
  int length=t->end-t->start;
  if(length<=0 || length>63) return false;
  char value[64],*end=NULL;
  memcpy(value,d->text+t->start,length);
  value[length]=0;
  const char *s=value;
  if(*s=='-') ++s;
  if(*s=='0') ++s;
  else { if(*s<'1'||*s>'9') return false; while(*s>='0'&&*s<='9') ++s; }
  if(*s=='.') { ++s; if(*s<'0'||*s>'9') return false; while(*s>='0'&&*s<='9') ++s; }
  if(*s=='e'||*s=='E') {
    ++s; if(*s=='+'||*s=='-') ++s;
    if(*s<'0'||*s>'9') return false;
    while(*s>='0'&&*s<='9') ++s;
  }
  if(*s) return false;
  double n=strtod(value,&end);
  if(end!=value+length || !isfinite(n)) return false;
  *out=n; return true;
}
static inline bool forge_json_boolean(const forge_json_doc_t *d,int i,bool *out) {
  if(!out || i<0 || i>=d->count || d->tokens[i].type!=JSMN_PRIMITIVE) return false;
  const jsmntok_t *t=d->tokens+i;
  if(t->end-t->start==4 && !memcmp(d->text+t->start,"true",4)) *out=true;
  else if(t->end-t->start==5 && !memcmp(d->text+t->start,"false",5)) *out=false;
  else return false;
  return true;
}
static inline bool forge_array_length(const forge_json_doc_t *d,int i,double *out) {
  if(!out || !forge_is_array(d,i)) return false;
  *out=d->tokens[i].size;
  return true;
}
static inline bool forge_read_string(const forge_json_doc_t *d,int i,char *data,size_t capacity) {
  forge_json_out_t dest={data,capacity};
  if(data && capacity && i>=0 && i<d->count && d->tokens[i].type==JSMN_STRING && d->tokens[i].start==d->tokens[i].end){
    data[0]=0;
    return true;
  }
  return forge_json_string(d,i,dest);
}

static inline bool forge_optional_string(const forge_json_doc_t *d,int i,char *data,size_t capacity) {
  if(!data || !capacity) return false;
  if(i<0 || (i<d->count && d->tokens[i].type==JSMN_PRIMITIVE &&
      d->tokens[i].end-d->tokens[i].start==4 && !memcmp(d->text+d->tokens[i].start,"null",4))) {
    data[0]=0;
    return true;
  }
  return forge_read_string(d,i,data,capacity);
}
