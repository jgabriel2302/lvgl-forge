'use strict';
// Each sample is either stroke coverage (0..127) or fill over stroke (128..255).
// Bake dilation once on the host. A gradient alone retains the original A8.
function samples(alpha, w, r) {
  if (!r) return alpha;
  const disk = [];
  for (let y = -r; y <= r; y++)
    for (let x = -r; x <= r; x++) {
      const weight = Math.min(1, r + 1 - Math.hypot(x, y));
      if (weight > 0) disk.push([x, y, weight]);
    }
  return alpha.map((v, i) => {
    if (v) return 128 + Math.round((v * 127) / 255);
    const x = i % w,
      y = Math.floor(i / w);
    let outer = 0;
    for (const [dx, dy, k] of disk) {
      if (x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= w) continue;
      outer = Math.max(outer, alpha[i + dy * w + dx] * k);
      if (outer === 255) break;
    }
    return Math.round((outer * 127) / 255);
  });
}
function runs(data) {
  const out = [];
  for (let i = 0, j; i < data.length; i = j) {
    for (j = i + 1; j < data.length && j - i < 255 && data[j] === data[i]; j++);
    out.push(j - i, data[i]);
  }
  return out;
}
function emitIcon(a, w, alpha, id, v, emit) {
  const data = samples(alpha, w, a.radius);
  const packed = runs(data);
  const compressed = packed.length < data.length;
  emit(`static const uint8_t ${id}_mask[] = {${(compressed ? packed : data).join(',')}};`);
  emit(
    `forge_icon_init(${v}, ${id}_mask, ${w}, ${+compressed}, ${+!!a.radius}, ${+a.cel}, 0x${a.tint.slice(1)}, 0x${a.end.slice(1)}, 0x${a.stroke.slice(1)});`,
  );
}
// Group horizontal spans, keeping gradient coordinates local to the bitmap
// even when a carousel clones the SVG into another card.
function previewIcon(a, w, alpha, index) {
  const data = samples(alpha, w, a.radius);
  const key = '--forge-icon-' + index + '-';
  const stroke = 'var(' + key + 'stroke,' + a.stroke + ')';
  const groups = new Map();
  for (let i = 0, j; i < data.length; i = j) {
    const x = i % w,
      y = Math.floor(i / w),
      v = data[i];
    for (j = i + 1; j < (y + 1) * w && data[j] === v; j++);
    if (!v) continue;
    const t = Math.round(
      100 * (a.cel ? (0.65 * y) / (w - 1) + (y * 5 >= 3 * w ? 0.35 : 0) : y / (w - 1)),
    );
    let color = `color-mix(in srgb,var(${key}fill,${a.tint}),var(${key}end,${a.end}) ${t}%)`;
    let opacity = v / 255;
    if (a.radius) {
      if (v < 128) {
        color = stroke;
        opacity = v / 127;
      } else {
        opacity = 1;
        if (v < 255)
          color = `color-mix(in srgb,${stroke},${color} ${Math.round(((v - 128) * 100) / 127)}%)`;
      }
    }
    const style = `fill:${color};opacity:${opacity.toFixed(3)}`;
    groups.set(style, (groups.get(style) || '') + `M${x} ${y}h${j - i}v1h-${j - i}Z`);
  }
  return (
    '<g shape-rendering="crispEdges">' +
    Array.from(groups, ([s, d]) => `<path style="${s}" d="${d}"/>`).join('') +
    '</g>'
  );
}
const runtime = `
#include <stdlib.h>
typedef struct {
    lv_image_dsc_t image;
    const uint8_t *mask;
    bool packed, outline, cel;
    lv_color32_t pixels[];
} forge_icon_t;
static void forge_icon_release(lv_event_t *event) {
    forge_icon_t *icon = lv_event_get_user_data(event);
    lv_image_cache_drop(&icon->image);
    free(icon);
}
static lv_color32_t forge_icon_mix(lv_color32_t a, lv_color32_t b, int t) {
    a.red += ((int)b.red-a.red)*t/255;
    a.green += ((int)b.green-a.green)*t/255;
    a.blue += ((int)b.blue-a.blue)*t/255;
    return a;
}
static lv_color32_t forge_icon_rgb(uint32_t c) {
    return (lv_color32_t){.red=c>>16,.green=(c>>8)&255,.blue=c&255,.alpha=255};
}
static void forge_icon_colors(lv_obj_t *obj, uint32_t first, uint32_t last, uint32_t edge) {
    // A carousel may temporarily borrow a different source. Paint only our own buffer.
    forge_icon_t *icon = NULL;
    for (uint32_t i=0; i<lv_obj_get_event_count(obj); ++i) {
        lv_event_dsc_t *event = lv_obj_get_event_dsc(obj,i);
        if (event && lv_event_dsc_get_cb(event)==forge_icon_release) {
            icon=lv_event_dsc_get_user_data(event);
            break;
        }
    }
    if (!icon) return;
    int w = icon->image.header.w;
    const uint8_t *src = icon->mask;
    int count = 0, v = 0;
    lv_color32_t stroke = forge_icon_rgb(edge);
    for (int y=0; y<w; ++y) {
        int t = icon->cel ? 166*y/(w-1) + (5*y>=3*w ? 89 : 0) : 255*y/(w-1);
        lv_color32_t fill = forge_icon_mix(forge_icon_rgb(first),forge_icon_rgb(last),t);
        for (int x=0; x<w; ++x) {
            if (!count) {
                count = icon->packed ? *src++ : 1;
                v = *src++;
            }
            --count;
            lv_color32_t c = fill;
            if (!icon->outline) c.alpha = v;
            else if (v<128) { c=stroke; c.alpha=v*255/127; }
            else if (v<255) c=forge_icon_mix(stroke,fill,(v-128)*255/127);
            icon->pixels[y*w+x]=c;
        }
    }
    lv_image_cache_drop(&icon->image);
    lv_obj_invalidate(obj);
}
static void forge_icon_init(lv_obj_t *obj, const uint8_t *mask, int w, bool packed,
                            bool outline, bool cel, uint32_t first, uint32_t last, uint32_t edge) {
    size_t bytes = w*w*sizeof(lv_color32_t);
    forge_icon_t *icon = calloc(1,sizeof(*icon)+bytes);
    if (!icon) return;
    icon->mask=mask;
    icon->packed=packed;
    icon->outline=outline;
    icon->cel=cel;
    icon->image=(lv_image_dsc_t){.header={.magic=LV_IMAGE_HEADER_MAGIC,.cf=LV_COLOR_FORMAT_ARGB8888,
        .w=w,.h=w,.stride=4*w},.data_size=bytes,.data=(const uint8_t *)icon->pixels};
    if (!lv_obj_add_event_cb(obj,forge_icon_release,LV_EVENT_DELETE,icon)) {
        free(icon);
        return;
    }
    lv_image_set_src(obj,&icon->image);
    forge_icon_colors(obj,first,last,edge);
}
`;
module.exports = { emitIcon, previewIcon, runtime };
