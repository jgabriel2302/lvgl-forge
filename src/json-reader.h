// The caller owns the input bytes and JSMN workspace throughout iteration.
#ifndef JSMN_STATIC
#define JSMN_STATIC
#define FORGE_LOCAL_JSMN
#endif
#include <jsmn.h>
#ifdef FORGE_LOCAL_JSMN
#undef JSMN_STATIC
#undef FORGE_LOCAL_JSMN
#endif
typedef struct {
  const char *list, *fields[8];
  unsigned count;
  bool first;
  const char *range;
  int32_t min, max;
} forge_json_spec_t;
typedef struct { const char *text; jsmntok_t *tokens; int count; } forge_json_doc_t;
typedef struct { char *data; size_t capacity; } forge_json_out_t;
static inline int forge_json_skip(const forge_json_doc_t *d, int i) {
  int end = d->tokens[i++].end;
  while (i < d->count && d->tokens[i].start < end) ++i;
  return i;
}
static inline bool forge_json_parse(forge_json_doc_t *d, const char *text, size_t length,
                                    jsmntok_t *workspace, unsigned capacity) {
  if (!d) return false;
  d->count = 0;
  if (!text || !length || length > INT32_MAX || !workspace || !capacity || memchr(text,0,length)) return false;
  jsmn_parser parser;
  jsmn_init(&parser);
  int n = jsmn_parse(&parser, text, length, workspace, capacity);
  if (n <= 0 || (workspace[0].type != JSMN_OBJECT && workspace[0].type != JSMN_ARRAY)) return false;
  d->text = text; d->tokens = workspace; d->count = n;
  if (forge_json_skip(d,0) != n) { d->count = 0; return false; }
  return true;
}
static inline int forge_json_field(const forge_json_doc_t *d, int row, const char *key) {
  if (row < 0 || row >= d->count || d->tokens[row].type != JSMN_OBJECT) return -1;
  for (int i = row+1; i+1 < d->count && d->tokens[i+1].start < d->tokens[row].end;
       i = forge_json_skip(d,i+1)) {
    const jsmntok_t *t = &d->tokens[i];
    if (t->type == JSMN_STRING && (size_t)(t->end-t->start) == strlen(key) &&
        !memcmp(d->text+t->start,key,strlen(key))) return i+1;
  }
  return -1;
}
static inline int forge_hex4(const char *s) {
  int value = 0;
  for (int i=0; i<4; ++i) {
    char c = s[i];
    int v = c>='0' && c<='9' ? c-'0' : c>='A' && c<='F' ? c-'A'+10 : c>='a' && c<='f' ? c-'a'+10 : -1;
    if (v<0) return -1;
    value = value*16+v;
  }
  return value;
}
static inline bool forge_json_string(const forge_json_doc_t *d,int i,forge_json_out_t out) {
  if (!out.data || !out.capacity || i<0 || i>=d->count || d->tokens[i].type!=JSMN_STRING) return false;
  size_t used=0;
  int end=d->tokens[i].end;
  for (int p=d->tokens[i].start; p<end; ++p) {
    unsigned c=(unsigned char)d->text[p];
    if (c<32) return false;
    if (c=='\\') {
      if (++p>=end) return false;
      c=(unsigned char)d->text[p];
      if(c=='u'){
        if(end-p<5) return false;
        int code=forge_hex4(d->text+p+1); p+=4;
        if(code<=0) return false;
        if(code>=0xd800 && code<=0xdbff) {
          if(end-p<7 || d->text[p+1]!='\\' || d->text[p+2]!='u') return false;
          int lo=forge_hex4(d->text+p+3); p+=6;
          if(lo<0xdc00 || lo>0xdfff) return false;
          code=0x10000+((code-0xd800)<<10)+(lo-0xdc00);
        } else if(code>=0xdc00 && code<=0xdfff) return false;
        c=(unsigned)code;
        if(c>=128) {
          unsigned n=c<2048?2:c<65536?3:4;
          if(n>=out.capacity-used) return false;
          out.data[used++]=(char)((n==2?192:n==3?224:240)|(c>>(6*(n-1))));
          for(unsigned j=n-1;j>1;--j)out.data[used++]=(char)(128|((c>>(6*(j-1)))&63));
          c=128|(c&63);
        }
      } else if(c!='/' && c!='"' && c!='\\') {
        const char *codes="bfnrt", *at=strchr(codes,(int)c);
        if(!at)return false;
        c=(unsigned)"\b\f\n\r\t"[at-codes];
      }
    }
    if(!c || used+1>=out.capacity)return false;
    out.data[used++]=(char)c;
  }
  out.data[used]=0;
  return used!=0;
}
static inline bool forge_json_next(const forge_json_doc_t *d,const forge_json_spec_t *spec,
                                   int *cursor,forge_json_out_t *out,unsigned count) {
  if(!d || !spec || !cursor || !out || count!=spec->count || count>8 || *cursor<0) return false;
  int list=forge_json_field(d,0,spec->list);
  if(list<0 || d->tokens[list].type!=JSMN_ARRAY)return false;
  int row=*cursor?*cursor:list+1;
  while(row>list && row<d->count && d->tokens[row].start<d->tokens[list].end) {
    int next=forge_json_skip(d,row);
    *cursor=spec->first?-1:next;
    bool ok=true;
    if(spec->range){
      int idx=forge_json_field(d,row,spec->range);
      ok=idx>=0 && d->tokens[idx].type==JSMN_PRIMITIVE;
      int32_t value=0;
      if(ok)for(int j=d->tokens[idx].start;j<d->tokens[idx].end;++j){
        int digit=d->text[j]-'0';
        if(digit<0 || digit>9 || value>(INT32_MAX-digit)/10){ok=false;break;}
        value=value*10+digit;
      }
      ok=ok && value>=spec->min && value<=spec->max;
    }
    for(unsigned n=0;ok && n<count;++n)
      ok=forge_json_string(d,forge_json_field(d,row,spec->fields[n]),out[n]);
    if(ok)return true;
    if(spec->first)return false;
    row=next;
  }
  *cursor=-1;
  return false;
}
