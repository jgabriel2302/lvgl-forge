'use strict';
// Strict, intentionally small HTML/CSS language. No JavaScript or browser execution.
const TAGS = new Set(['screen','div','button','label','span','p','h1','h2']);
const TEXT = new Set(['label','span','p','h1','h2']);
const ATTRS = new Set(['id','class','style','data-action','width','height','shape']);
const numeric = new Set(['left','top','width','height','border-width','border-radius','padding']);
const colors = new Set(['background-color','color','border-color']);
const fonts = new Set([12,14,16,18,20,22,24,26,28,30,32,34,36,38,40,42,44,46,48]);
const fail = msg => {throw new Error(msg);};
const decode = s => s.replace(/&(?:amp|lt|gt|quot|apos|#39);/g, e=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&#39;':"'"})[e]);
const escape = s => String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
function decls(input) {
  const out={};
  if(input.length>10000)fail('CSS declaration is too large');
  for(const entry of input.split(';').map(x=>x.trim()).filter(Boolean)){
    const m=/^([a-z-]+)\s*:\s*(.*?)$/.exec(entry);
    if(!m)fail('Invalid CSS: '+entry);
    const [,k,v]=m;
    if(numeric.has(k)){
      if(!/^-?\d+(px)?$/.test(v))fail(k+' requires integer pixels');
      const n=parseInt(v); if(Math.abs(n)>4096||(!['left','top'].includes(k)&&n<0)||(['width','height'].includes(k)&&n===0))fail('Invalid range for '+k);
      out[k]=n;
    }else if(colors.has(k)){if(!/^#[a-fA-F0-9]{6}$/.test(v))fail(k+' requires #RRGGBB');out[k]=v.toUpperCase();}
    else if(k==='font-size'){if(!/^\d+px$/.test(v)||!fonts.has(parseInt(v)))fail('Use an even Montserrat font size from 12 to 48px');out[k]=parseInt(v);}
    else if(k==='text-align'){if(!['left','center','right'].includes(v))fail('Invalid text-align');out[k]=v;}
    else if(k==='position'){if(v!=='absolute')fail('Only position:absolute is supported');}
    else if(k==='background'&&v==='transparent'){out['background-transparent']=true;}
    else fail('Unsupported CSS property: '+k);
  }
  return out;
}
function parse(source){
  if(typeof source!=='string'||source.length>200000)fail('Expected HTML source up to 200KB');
  let css='';
  source=source.replace(/<!--[^]*?-->/g,'').replace(/<style\s*>([^]*?)<\/style\s*>/gi,(_,s)=>{css+=s+'\n';return '';});
  const rules=[]; css=css.replace(/\/\*[^]*?\*\//g,'');
  const re=/([^{}]+)\{([^{}]*)\}/g; let r;
  while((r=re.exec(css))){
    const selector=r[1].trim();if(!/^(?:[.#][a-zA-Z_][\w-]*|[a-z][a-z0-9-]*)$/.test(selector))fail('Unsupported selector: '+selector);
    rules.push({selector,style:decls(r[2]),specificity:selector[0]==='#'?100:selector[0]==='.'?10:1});
  }
  if(css.replace(/([^{}]+)\{([^{}]*)\}/g,'').trim())fail('Malformed CSS');
  const stack=[],ids=new Set();let root=null,count=0;
  const tokens=source.match(/<[^>]*>|[^<]+/g)||[];
  if(tokens.join('')!==source)fail('Malformed markup');
  for(const token of tokens){
    if(token.startsWith('</')){
      const m=/^<\/([a-z]+)\s*>$/.exec(token);if(!m||stack.pop()?.tag!==m[1])fail('Mismatched closing tag: '+token);continue;
    }
    if(!token.startsWith('<')){if(!token.trim())continue;const n=stack.at(-1);if(!n||(!TEXT.has(n.tag)&&n.tag!=='button'))fail('Text only allowed inside labels or buttons');n.text+=(n.text?' ':'')+decode(token.trim());continue;}
    const m=/^<([a-z][a-z0-9-]*)([^>]*?)>$/.exec(token);if(!m||!TAGS.has(m[1]))fail('Unsupported tag: '+token);
    if(++count>250||stack.length>24)fail('UI exceeds node/depth limit');
    const [,tag,raw]=m,attrs=Object.create(null);let cursor=0;
    const ar=/\s+([a-z][a-z0-9-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let a;while((a=ar.exec(raw))){if(raw.slice(cursor,a.index).trim())fail('Invalid attribute syntax');cursor=ar.lastIndex;const key=a[1];if(!ATTRS.has(key)||Object.hasOwn(attrs,key))fail('Unsupported or duplicate attribute: '+key);attrs[key]=decode(a[2]??a[3]);}
    if(raw.slice(cursor).trim())fail('Invalid attribute syntax');
    if(attrs.id){if(!/^[A-Za-z_][\w-]*$/.test(attrs.id)||ids.has(attrs.id))fail('Invalid or duplicate ID: '+attrs.id);ids.add(attrs.id);}
    if(attrs['data-action']&&(tag!=='button'||!/^[A-Za-z_][\w.-]{0,63}$/.test(attrs['data-action'])))fail('data-action requires button and identifier');
    if(tag!=='screen'&&['width','height','shape'].some(k=>attrs[k]))fail('Use CSS dimensions on child nodes');
    const parent=stack.at(-1);
    if(!parent&&tag!=='screen'||parent&&tag==='screen'||parent&&(TEXT.has(parent.tag)||parent.tag==='button'))fail('Invalid nesting for '+tag);
    const n={tag,attrs,text:'',children:[],style:{},index:count-1};
    const defaults=tag==='screen'?{'background-color':'#080D16',color:'#FFFFFF'}:tag==='button'?{'background-color':'#2563EB',color:'#FFFFFF','border-radius':12}:TEXT.has(tag)?{'background-transparent':true,color:'#FFFFFF'}:{'background-transparent':true};
    Object.assign(n.style,defaults);
    for(const rule of [...rules].sort((a,b)=>a.specificity-b.specificity)){
      const s=rule.selector;if(s===tag||s[0]==='#'&&s.slice(1)===attrs.id||s[0]==='.'&&(attrs.class||'').split(/\s+/).includes(s.slice(1)))Object.assign(n.style,rule.style);
    }
    if(attrs.style)Object.assign(n.style,decls(attrs.style));
    if(n.style['background-color'] && n.style['background-transparent'] && tag==='div')delete n.style['background-transparent'];
    if(tag==='screen'){
      if(root)fail('Only one screen allowed');
      for(const k of ['width','height']){const v=attrs[k]||'480';if(!/^\d+$/.test(v)||+v<64||+v>4096)fail('Invalid screen '+k);n.style[k]=+v;}
      if(attrs.shape&&!['round','rect'].includes(attrs.shape))fail('Invalid screen shape');root=n;
    }else{if(!parent)fail('Missing screen');parent.children.push(n);}
    stack.push(n);
  }
  if(stack.length||!root)fail('Expected one fully closed screen');
  return root;
}
const cstr=s=>'"'+Buffer.from(String(s),'utf8').reduce((acc,b)=>acc+(b===34?'\\"':b===92?'\\\\':b>=32&&b<127?String.fromCharCode(b):'\\'+b.toString(8).padStart(3,'0')),'')+'"';
function compile(source){
  const root=parse(source), lines=[],fontsUsed=new Set(), actions=[];
  const emit=s=>lines.push('    '+s);
  const props={'border-width':'border_width','border-radius':'radius',padding:'pad_all'};
  function node(n,parent){
    const v='obj_'+n.index,s=n.style, label=TEXT.has(n.tag),button=n.tag==='button';
    emit('lv_obj_t *'+v+' = '+(label?'lv_label_create':button?'lv_button_create':'lv_obj_create')+'('+parent+');');
    emit('lv_obj_remove_style_all('+v+');');
    emit('lv_obj_clear_flag('+v+', LV_OBJ_FLAG_SCROLLABLE);');
    if(n.tag==='screen'||s.width!==undefined)emit('lv_obj_set_width('+v+', '+s.width+');');
    if(n.tag==='screen'||s.height!==undefined)emit('lv_obj_set_height('+v+', '+s.height+');');
    if(n.tag!=='screen')emit('lv_obj_set_pos('+v+', '+(s.left||0)+', '+(s.top||0)+');');
    for(const [k,fn] of Object.entries(props))if(s[k]!==undefined)emit('lv_obj_set_style_'+fn+'('+v+', '+s[k]+', 0);');
    if(s['background-color']){emit('lv_obj_set_style_bg_color('+v+', lv_color_hex(0x'+s['background-color'].slice(1)+'), 0);');emit('lv_obj_set_style_bg_opa('+v+', LV_OPA_COVER, 0);');}
    else emit('lv_obj_set_style_bg_opa('+v+', LV_OPA_TRANSP, 0);');
    if(s['border-color'])emit('lv_obj_set_style_border_color('+v+', lv_color_hex(0x'+s['border-color'].slice(1)+'), 0);');
    if(s.color)emit('lv_obj_set_style_text_color('+v+', lv_color_hex(0x'+s.color.slice(1)+'), 0);');
    if(s['font-size']){fontsUsed.add(s['font-size']);emit('lv_obj_set_style_text_font('+v+', &lv_font_montserrat_'+s['font-size']+', 0);');}
    if(s['text-align'])emit('lv_obj_set_style_text_align('+v+', LV_TEXT_ALIGN_'+s['text-align'].toUpperCase()+', 0);');
    if(label)emit('lv_label_set_text('+v+', '+cstr(n.text)+');');
    if(button&&n.text){emit('lv_obj_t *label_'+n.index+' = lv_label_create('+v+');');emit('lv_label_set_text(label_'+n.index+', '+cstr(n.text)+');');emit('lv_obj_center(label_'+n.index+');');}
    if(n.attrs['data-action']){actions.push(n.attrs['data-action']);emit('lv_obj_add_event_cb('+v+', forge_on_click, LV_EVENT_CLICKED, (void *)'+cstr(n.attrs['data-action'])+');');}
    n.children.forEach(c=>node(c,v));
  }
  node(root,'NULL');emit('return obj_0;');
  const header='#ifndef LVGL_FORGE_UI_H\n#define LVGL_FORGE_UI_H\n#include <lvgl.h>\n#ifdef __cplusplus\nextern "C" {\n#endif\ntypedef void (*forge_action_handler_t)(const char *action);\nvoid forge_set_action_handler(forge_action_handler_t handler);\nlv_obj_t *forge_create_screen(void);\n#ifdef __cplusplus\n}\n#endif\n#endif\n';
  const checks=[...fontsUsed].sort((a,b)=>a-b).map(n=>'#if !LV_FONT_MONTSERRAT_'+n+'\n#error "Enable LV_FONT_MONTSERRAT_'+n+' in lv_conf.h"\n#endif').join('\n');
  const code='#include "ui.h"\n'+checks+'\nstatic forge_action_handler_t action_handler = NULL;\nvoid forge_set_action_handler(forge_action_handler_t handler) { action_handler = handler; }\n'+(actions.length?'static void forge_on_click(lv_event_t *event) {\n    if (action_handler) action_handler((const char *)lv_event_get_user_data(event));\n}\n':'')+'\nlv_obj_t *forge_create_screen(void) {\n'+lines.join('\n')+'\n}\n';
  return {root,header,code,fonts:[...fontsUsed].sort((a,b)=>a-b),actions:[...new Set(actions)]};
}
function preview(root){
  function draw(n){
    const s=n.style,style=['position:'+(n.tag==='screen'?'relative':'absolute'),'box-sizing:border-box','overflow:hidden'];
    for(const [k,v] of Object.entries(s)){
      if(k==='background-transparent')continue;
      style.push(k+':'+(numeric.has(k)||k==='font-size'?v+'px':v));
    }
    if(s['border-width'])style.push('border-style:solid');
    if(n.tag==='screen'&&n.attrs.shape==='round')style.push('border-radius:50%');
    if(n.tag==='button')style.push('display:flex;align-items:center;justify-content:center');
    if(TEXT.has(n.tag))style.push('white-space:pre-wrap;overflow-wrap:break-word');
    const tag=n.tag==='button'?'button':'div';
    return '<'+tag+' style="'+escape(style.join(';'))+'" '+(n.attrs['data-action']?'title="Action: '+escape(n.attrs['data-action'])+'"':'')+'>'+escape(n.text)+n.children.map(draw).join('')+'</'+tag+'>';
  }
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><style>body{display:grid;place-items:center;min-height:100vh;margin:0;background:#181b22;font-family:Arial,sans-serif}button{font:inherit;border:0}div{line-height:1.15}</style></head><body>'+draw(root)+'</body></html>';
}
module.exports={parse,compile,preview};
