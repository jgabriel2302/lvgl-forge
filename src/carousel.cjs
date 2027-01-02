'use strict';

// A card contains its main disc, then the previous and next discs when present.
function prepareCarousel(node, ms, items, requires, initial) {
  const swipe = node.swipe;
  if (
    typeof ms !== 'string' ||
    !/^\d+$/.test(ms) ||
    +ms < 16 ||
    +ms > 5000 ||
    !swipe?.right ||
    swipe.right.slot !== swipe.slot ||
    (items === undefined
      ? swipe.op !== 'set' ||
        swipe.arg !== true ||
        swipe.right.op !== 'set' ||
        swipe.right.arg !== false
      : swipe.op !== 'add' ||
        swipe.arg !== 1 ||
        swipe.right.op !== 'add' ||
        swipe.right.arg !== -1 ||
        initial[swipe.slot] !== 0)
  )
    throw Error(
      'carouselMs requires 16–5000 ms and left/right setters for true/false or index +/- 1',
    );
  function disc(bg, icon) {
    const box = bg?.style,
      img = icon?.style;
    if (
      !['div', 'button'].includes(bg?.tag) ||
      bg.native ||
      bg.arc ||
      bg.slide ||
      bg.radial ||
      bg.children.length ||
      bg.when ||
      bg.centered ||
      !box.width ||
      img?.width > box.width ||
      box.width !== box.height ||
      box.width % 2 ||
      box['border-radius'] < box.width / 2 ||
      !box['border-radius'] ||
      !box['background-color'] ||
      icon?.native?.kind !== 'icon' ||
      icon.when ||
      icon.centered ||
      (img.left || 0) * 2 + img.width !== (box.left || 0) * 2 + box.width ||
      (img.top || 0) * 2 + img.height !== (box.top || 0) * 2 + box.height
    )
      throw Error('Expected a circular button or disc followed by a centered lv-icon');
    return {
      x: (box.left || 0) + box.width / 2,
      y: (box.top || 0) + box.height / 2,
      radius: box.width / 2,
      size: img.width,
      border: box['border-width'] || 0,
      bg: box['background-color'],
      ink: icon.native.tint,
    };
  }
  if (items !== undefined) {
    const ids = items.trim().split(/\s+/);
    if (ids.length < 2 || ids.length > 16 || new Set(ids).size !== ids.length)
      throw Error('Expected 2–16 unique carouselItems');
    const cards = ids.map((id, i) => {
      const card = node.children.find((c) => c.attrs.id === id);
      if (
        !card ||
        card.tag !== 'div' ||
        card.when ||
        card.slide ||
        card.radial ||
        card.centered ||
        card.style.left ||
        card.style.top ||
        card.style.padding
      )
        throw Error('Expected unconditional carousel card ' + id);
      const [a, b, c, d, e, f] = card.children;
      card.carouselItem = true;
      card.hidden = i !== 0;
      return {
        index: card.index,
        main: disc(a, b),
        side: disc(c, d),
        extra: i && i < ids.length - 1 ? disc(e, f) : undefined,
      };
    });
    return { index: node.index, slot: swipe.slot, ms: +ms, cards, indexed: true, requires };
  }
  const cards = [false, true].map((expected) => {
    const found = node.children.filter(
      (c) =>
        c.when?.length === 1 && c.when[0].slot === swipe.slot && c.when[0].expected === expected,
    );
    if (found.length !== 1 || found[0].tag !== 'div' || found[0].slide || found[0].radial)
      throw Error('carouselMs requires two conditional cards');
    const card = found[0],
      [a, b, c, d] = card.children;
    if (card.centered || card.style.left || card.style.top || card.style.padding)
      throw Error('Carousel cards must share the parent origin');
    return { index: card.index, main: disc(a, b), side: disc(c, d) };
  });
  for (const [i, card] of cards.entries()) {
    if (card.main.size < cards[1 - i].side.size)
      throw Error('Carousel center icon must be at least as large as its thumbnail');
  }
  return { index: node.index, slot: swipe.slot, ms: +ms, cards };
}

// Serialized into the preview. Keep the same normalized position on reversal.
function installCarousel(model, element, initial) {
  const views = model.cards.map((c) => element(c.index));
  let position = Number(initial),
    target = position,
    frame;
  const originals = views.map((v, i) => [
    v.children[3].firstElementChild,
    model.cards[i].extra && v.children[5].firstElementChild,
  ]);
  const large = views.map((v) => v.children[1].firstElementChild);
  for (const svg of large) svg.style.width = svg.style.height = '100%';
  const copies = large.map((svg) => svg.cloneNode(true));
  function draw() {
    const view = views[target],
      card = model.cards[target];
    const from = position < target ? target - 1 : position > target ? target + 1 : target;
    const other = model.cards[from],
      t = 1 - Math.min(1, Math.abs(target - position));
    const startMain =
      from === target ? card.main : from < target ? other.extra || other.side : other.side;
    const pairs = [[0, startMain, card.main, target]];
    for (const [j, end] of [
      [2, card.side],
      [4, card.extra],
    ]) {
      if (!end) continue;
      const neighbor = target + (j === 4 || !target ? 1 : -1);
      const start = neighbor === from ? other.main : { ...end, x: end.x + (end.x - card.main.x) };
      pairs.push([j, start, end, neighbor]);
    }
    const mix = (a, b) => a + (b - a) * t;
    const color = (a, b) =>
      'rgb(' +
      [1, 3, 5]
        .map((i) =>
          Math.round(mix(parseInt(a.slice(i, i + 2), 16), parseInt(b.slice(i, i + 2), 16))),
        )
        .join(',') +
      ')';
    for (const [i, a, b, neighbor] of pairs) {
      const bg = view.children[i],
        icon = view.children[i + 1];
      const x = mix(a.x, b.x),
        y = mix(a.y, b.y),
        d = 2 * mix(a.radius, b.radius),
        size = mix(a.size, b.size);
      function place(o, w) {
        o.style.left = x - w / 2 + 'px';
        o.style.top = y - w / 2 + 'px';
        o.style.width = o.style.height = w + 'px';
      }
      place(bg, d);
      bg.style.borderRadius = '50%';
      if (a.border !== b.border) bg.style.borderWidth = Math.round(mix(a.border, b.border)) + 'px';
      if (a.bg !== b.bg) bg.style.backgroundColor = color(a.bg, b.bg);
      if (i && neighbor === from && t < 1) {
        if (icon.firstElementChild !== copies[neighbor]) icon.replaceChildren(copies[neighbor]);
      } else if (i && icon.firstElementChild !== originals[target][i / 2 - 1])
        icon.replaceChildren(originals[target][i / 2 - 1]);
      place(icon, size);
      if (t === 1) {
        if (a.bg !== b.bg) bg.style.backgroundColor = b.bg;
      }
    }
  }
  return (value) => {
    const next = Number(value);
    if (next === target) return;
    cancelAnimationFrame(frame);
    target = next;
    views.forEach((v, i) => {
      v.hidden = i !== target;
    });
    position = Math.max(target - 1, Math.min(target + 1, position));
    const from = position,
      start = performance.now();
    const duration = Math.max(1, Math.round(model.ms * Math.abs(target - from)));
    function tick(now) {
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      position = t === 1 ? target : from + (target - from) * t * t * (3 - 2 * t);
      draw();
      if (t < 1) frame = requestAnimationFrame(tick);
    }
    tick(start);
  };
}

const carouselTypes = `
typedef struct { int32_t x,y,radius,size,border; uint32_t bg,ink; } forge_disc_t;
typedef struct {
    lv_obj_t **cards;
    const void **thumbs;
    int count;
    const forge_disc_t *geometry;
    int32_t position, target;
} forge_carousel_t;`;
const helpers =
  carouselTypes +
  `

static int32_t forge_lerp(int32_t a, int32_t b, int32_t t) {
    return (a * (1024 - t) + b * t + 512) / 1024;
}
static lv_color_t forge_blend(uint32_t a, uint32_t b, int32_t t) {
    return lv_color_make(forge_lerp(a >> 16, b >> 16, t),
                         forge_lerp((a >> 8) & 255, (b >> 8) & 255, t),
                         forge_lerp(a & 255, b & 255, t));
}
static void forge_carousel_tick(void *var, int32_t pos) {
    ++forge_motion_steps;
    forge_carousel_t *c = var;
    c->position = pos;
    int i = c->target;
    int from = pos<i*1024?i-1:pos>i*1024?i+1:i;
    int32_t t = 1024 - LV_ABS(pos-i*1024);
    lv_obj_t *card = c->cards[i];
    // LVGL 9.1 computes A8 scale steps per clipped draw strip. Keep the
    // animated band on the same row boundaries as a full-width refresh.
    lv_display_t *display = lv_obj_get_display(card);
    lv_draw_buf_t *buf = lv_display_get_buf_active(display);
    int32_t width = lv_display_get_horizontal_resolution(display);
    uint32_t stride = lv_draw_buf_width_to_stride(width,lv_display_get_color_format(display));
    int32_t rows = buf && stride ? buf->data_size / stride : 0;
    // A custom renderer can hide every source and paint on the discs.
    // In that case the scaled LVGL image strip workaround is unnecessary.
    int discs = i>0 && i+1<c->count ? 3 : 2;
    bool nativeImages = false;
    for (int j=0; j<discs; ++j)
        if (!lv_obj_has_flag(lv_obj_get_child(card,j*2+1),LV_OBJ_FLAG_HIDDEN)) nativeImages=true;
    if (nativeImages && rows > 0 && rows < lv_obj_get_height(card) && lv_obj_get_width(card) == width) {
        lv_area_t band;
        lv_obj_get_coords(card,&band);
        int32_t top = band.y2, bottom = band.y1;
        for (int k = 0; k < c->count*3; ++k) {
            const forge_disc_t *disc = &c->geometry[k];
            top = LV_MIN(top,band.y1 + disc->y - disc->radius);
            bottom = LV_MAX(bottom,band.y1 + disc->y + disc->radius);
        }
        band.y1 = LV_MAX(band.y1,top / rows * rows);
        band.y2 = LV_MIN(band.y2,(bottom + rows - 1) / rows * rows - 1);
        lv_obj_invalidate_area(card,&band);
    }
    for (int j = 0; j < discs; j++) {
        int neighbor = !j ? i : (j==2 || !i ? i+1 : i-1);
        const forge_disc_t *b = &c->geometry[i*3+j];
        forge_disc_t outside = *b;
        outside.x += b->x - c->geometry[i*3].x;
        const forge_disc_t *a = j ? (neighbor==from ? &c->geometry[from*3] : &outside)
            : &c->geometry[from*3+(from==i?0:from<i && from>0?2:1)];
        lv_obj_t *bg = lv_obj_get_child(card, j*2);
        lv_obj_t *icon = lv_obj_get_child(card, j*2+1);
        int32_t x = forge_lerp(a->x,b->x,t), y = forge_lerp(a->y,b->y,t);
        int32_t r = forge_lerp(a->radius,b->radius,t);
        int32_t size = forge_lerp(a->size,b->size,t);
        lv_obj_set_size(bg,2*r,2*r);
        lv_obj_set_pos(bg,x-r,y-r);
        if (!nativeImages) lv_obj_invalidate(bg);
        if (lv_obj_get_style_radius(bg,0)!=LV_RADIUS_CIRCLE) lv_obj_set_style_radius(bg,LV_RADIUS_CIRCLE,0);
        if (a->border != b->border) lv_obj_set_style_border_width(bg,forge_lerp(a->border,b->border,t),0);
        if (a->bg != b->bg) lv_obj_set_style_bg_color(bg,forge_blend(a->bg,b->bg,t),0);
        // Borrow the full-size mask while shrinking. Restore the exact
        // thumbnail at rest, including after an interrupted transition.
        int32_t source = j && neighbor==from && t < 1024 ? a->size : b->size;
        if (j) {
            const void *src = neighbor==from && t < 1024 ? lv_image_get_src(lv_obj_get_child(c->cards[from],1)) : c->thumbs[i*2+j-1];
            if (lv_image_get_src(icon) != src) {
                lv_image_set_src(icon,src);
                lv_obj_set_style_image_recolor_opa(icon,src && ((const lv_image_dsc_t *)src)->header.cf==LV_COLOR_FORMAT_A8 ? LV_OPA_COVER : LV_OPA_TRANSP,0);
                lv_obj_set_size(icon,source,source);
            }
        }
        lv_obj_set_pos(icon,x-source/2,y-source/2);
        lv_image_set_scale(icon,(size*256+source/2)/source);
        lv_obj_set_style_image_recolor(icon,forge_blend(a->ink,b->ink,t),0);
    }
}
static int32_t forge_carousel_path(const lv_anim_t *a) {
    int32_t t = a->act_time * 1024 / a->duration;
    int32_t s = (t*t*(3072-2*t)+524288)/1048576;
    return forge_lerp(a->start_value,a->end_value,s);
}
static void forge_carousel_move(forge_carousel_t *c, int next, int32_t ms) {
    if (c->target == next) return;
    c->target = next;
    lv_anim_delete(c,forge_carousel_tick);
    for(int k=0;k<c->count;k++)lv_obj_update_flag(c->cards[k],LV_OBJ_FLAG_HIDDEN,k!=next);
    int32_t to = next * 1024;
    c->position=LV_CLAMP(to-1024,c->position,to+1024);
    int32_t duration = (ms*LV_ABS(to-c->position)+512)/1024;
    forge_carousel_tick(c,c->position);
    if (!duration) { forge_carousel_tick(c,to); return; }
    lv_anim_t a;
    lv_anim_init(&a);
    lv_anim_set_var(&a,c);
    lv_anim_set_exec_cb(&a,forge_carousel_tick);
    lv_anim_set_values(&a,c->position,to);
    lv_anim_set_duration(&a,duration);
    lv_anim_set_path_cb(&a,forge_carousel_path);
    lv_anim_set_early_apply(&a,false);
    if (!lv_anim_start(&a)) forge_carousel_tick(c,to);
}
`;
function carouselC(models, { lines, mount, release }) {
  for (const { index, slot, cards } of models) {
    const field = 'carousel' + index,
      c = 'state->' + field;
    lines.push(
      `    forge_carousel_t ${field}; lv_obj_t *${field}_views[${cards.length}]; const void *${field}_images[${2 * cards.length}];`,
    );
    const rows = cards
      .flatMap((card) => [card.main, card.side, card.extra || card.side])
      .map(
        (d) =>
          `{${d.x},${d.y},${d.radius},${d.size},${d.border},0x${d.bg.slice(1)},0x${d.ink.slice(1)}}`,
      );
    mount.push(
      `static const forge_disc_t ${field}_geometry[] = {${rows.join(',')}};`,
      `${c}.count=${cards.length}; ${c}.cards=${c}_views; ${c}.thumbs=${c}_images;`,
      `${c}.geometry = ${field}_geometry;`,
      `${c}.target = state->s${slot};`,
      `${c}.position = ${c}.target * 1024;`,
    );
    cards.forEach((card, i) =>
      mount.push(
        `${c}.cards[${i}] = obj_${card.index};`,
        `${c}.thumbs[${2 * i}] = lv_image_get_src(lv_obj_get_child(obj_${card.index},3));`,
        ...(card.extra
          ? [`${c}.thumbs[${2 * i + 1}]=lv_image_get_src(lv_obj_get_child(obj_${card.index},5));`]
          : []),
      ),
    );
    release.push(`    lv_anim_delete(&${c},forge_carousel_tick);`);
  }
}
module.exports = { carouselTypes, prepareCarousel, installCarousel, helpers, carouselC };
