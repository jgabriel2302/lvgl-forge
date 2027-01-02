'use strict';
const { pixels } = require('./native.cjs');
const color = (c) => 'lv_color_hex(0x' + c.slice(1) + ')';
const symbol = (s) => 'LV_SYMBOL_' + s.toUpperCase();

function emitNative({ native: a, style: { width: w, height: h } }, v, emit, quote, connections) {
  const id = 'data_' + v;
  const call = (fn, ...args) => emit(`lv_${a.kind}_${fn}(${[v, ...args].join(', ')});`);
  const label = (parent, s, i = 0) => {
    emit(`lv_obj_t *${id}_label_${i} = lv_label_create(${parent});`);
    emit(`lv_label_set_text(${id}_label_${i}, ${quote(s)});`);
    emit(`lv_obj_center(${id}_label_${i});`);
  };
  switch (a.kind) {
    case 'obj':
      break;
    case 'label':
      call('set_text', quote(a.text));
      break;
    case 'bar':
    case 'slider':
      call('set_range', 0, 100);
      call('set_value', a.value, 'LV_ANIM_OFF');
      break;
    case 'arc':
      call('set_range', 0, 100);
      call('set_value', a.value);
      break;
    case 'switch':
    case 'checkbox':
      if (a.kind === 'checkbox') call('set_text', quote(a.text));
      if (a.checked) emit(`lv_obj_add_state(${v}, LV_STATE_CHECKED);`);
      break;
    case 'led':
      call('set_color', color(a.tint));
      call('set_brightness', a.brightness);
      break;
    case 'spinner':
      call('set_anim_params', a.period, 70);
      break;
    case 'scale':
      call('set_mode', 'LV_SCALE_MODE_HORIZONTAL_BOTTOM');
      call('set_total_tick_count', a.ticks);
      call('set_major_tick_every', Math.max(1, Math.floor((a.ticks - 1) / 2)));
      call('set_range', 0, 100);
      call('set_label_show', 'true');
      emit('lv_obj_set_style_length(' + v + ', 12, LV_PART_INDICATOR);');
      emit('lv_obj_set_style_length(' + v + ', 6, LV_PART_ITEMS);');
      emit('lv_obj_set_style_line_color(' + v + ', lv_color_hex(0x9AB5C6), LV_PART_ITEMS);');
      emit('lv_obj_set_style_line_color(' + v + ', lv_color_hex(0x9AB5C6), LV_PART_INDICATOR);');
      break;
    case 'line': {
      const points = a.points.map(
        (y, i) =>
          '{' +
          Math.round((i * (w - 1)) / (a.points.length - 1)) +
          ', ' +
          Math.round(((100 - y) * (h - 1)) / 100) +
          '}',
      );
      emit(`static const lv_point_precise_t ${id}[] = {${points.join(', ')}};`);
      call('set_points', id, points.length);
      emit(`lv_obj_set_style_line_color(${v}, ${color(a.tint)}, 0);`);
      emit(`lv_obj_set_style_line_width(${v}, 2, 0);`);
      break;
    }
    case 'chart':
      call('set_type', 'LV_CHART_TYPE_LINE');
      call('set_point_count', a.values.length);
      call('set_range', 'LV_CHART_AXIS_PRIMARY_Y', 0, 100);
      emit(
        `lv_chart_series_t *${id} = lv_chart_add_series(${v}, ${color(a.tint)}, LV_CHART_AXIS_PRIMARY_Y);`,
      );
      a.values.forEach((y, i) => call('set_value_by_id', id, i, y));
      break;
    case 'dropdown':
      call('set_options', quote(a.items.join('\n')));
      call('set_selected', a.selected);
      break;
    case 'roller':
      call('set_options', quote(a.items.join('\n')), 'LV_ROLLER_MODE_NORMAL');
      call('set_selected', a.selected, 'LV_ANIM_OFF');
      break;
    case 'spinbox':
      call('set_range', 0, 9999);
      call('set_digit_format', 4, 0);
      call('set_value', a.value);
      break;
    case 'textarea':
      call('set_placeholder_text', quote(a.placeholder));
      call('set_text', quote(a.text));
      break;
    case 'keyboard':
      call(
        'set_mode',
        a.mode === 'text' ? 'LV_KEYBOARD_MODE_TEXT_LOWER' : 'LV_KEYBOARD_MODE_NUMBER',
      );
      if (a.target) connections.push(`lv_keyboard_set_textarea(${v}, obj_${a.targetIndex});`);
      break;
    case 'buttonmatrix':
      emit(`static const char *${id}[] = {${a.items.map(quote).join(', ')}, ""};`);
      call('set_map', id);
      break;
    case 'calendar':
      call('set_today_date', ...a.date);
      call('set_showed_date', a.date[0], a.date[1]);
      break;
    case 'table':
      call('set_row_count', a.rows.length);
      call('set_column_count', a.rows[0].length);
      a.rows[0].forEach((_, i) =>
        call('set_column_width', i, Math.max(1, Math.floor((w - 2) / a.rows[0].length))),
      );
      a.rows.forEach((row, i) =>
        row.forEach((cell, j) => call('set_cell_value', i, j, quote(cell))),
      );
      break;
    case 'list':
      a.items.forEach((s) => call('add_button', 'NULL', quote(s)));
      break;
    case 'menu':
      emit(`lv_obj_t *${id} = lv_menu_page_create(${v}, ${quote(a.title)});`);
      a.items.forEach((s) =>
        emit(`lv_label_set_text(lv_label_create(lv_menu_cont_create(${id})), ${quote(s)});`),
      );
      call('set_page', id);
      break;
    case 'msgbox':
      call('add_title', quote(a.title));
      call('add_text', quote(a.text));
      call('add_close_button');
      break;
    case 'tabview':
      a.items.forEach((s, i) => label(`lv_tabview_add_tab(${v}, ${quote(s)})`, s, i));
      break;
    case 'tileview':
      a.items.forEach((s, i) => label(`lv_tileview_add_tile(${v}, ${i}, 0, LV_DIR_HOR)`, s, i));
      break;
    case 'win':
      call('add_title', quote(a.title));
      label(`lv_win_get_content(${v})`, a.text);
      break;
    case 'spangroup':
      emit(`lv_span_set_text(lv_spangroup_new_span(${v}), ${quote(a.text)});`);
      emit(`lv_span_t *${id} = lv_spangroup_new_span(${v});`);
      emit(`lv_span_set_text(${id}, ${quote(a.accent)});`);
      emit(`lv_style_set_text_color(&${id}->style, ${color(a.tint)});`);
      call('refr_mode');
      break;
    case 'image':
      call('set_src', symbol(a.symbol));
      break;
    case 'animimg':
      emit(`static const void *${id}[] = {${a.frames.map(symbol).join(', ')}};`);
      call('set_src', id, a.frames.length);
      call('set_duration', a.period);
      call('start');
      break;
    case 'canvas':
      emit(`LV_DRAW_BUF_DEFINE(${id}, ${w}, ${h}, LV_COLOR_FORMAT_RGB565);`);
      call('set_draw_buf', '&' + id);
      call('fill_bg', color(a.fill), 'LV_OPA_COVER');
      break;
    case 'icon':
      if (a.styled)
        return require('./icon-paint.cjs').emitIcon(a, w, pixels(a.bitmap), id, v, emit);
    // fall through
    case 'imagebutton':
      emit(`static const uint8_t ${id}_mask[] = {${pixels(a.bitmap).join(',')}};`);
      emit(
        `static const lv_image_dsc_t ${id} = {.header = {.magic=LV_IMAGE_HEADER_MAGIC, .cf=LV_COLOR_FORMAT_A8, .w=${w}, .h=${h}, .stride=${w}}, .data_size=sizeof(${id}_mask), .data=${id}_mask};`,
      );
      if (a.kind === 'icon') emit(`lv_image_set_src(${v}, &${id});`);
      else call('set_src', 'LV_IMAGEBUTTON_STATE_RELEASED', 'NULL', '&' + id, 'NULL');
      emit(`lv_obj_set_style_image_recolor(${v}, ${color(a.tint)}, 0);`);
      emit(`lv_obj_set_style_image_recolor_opa(${v}, LV_OPA_COVER, 0);`);
      break;
    default:
      throw Error('Missing LVGL emitter for ' + a.kind);
  }
}
module.exports = { emitNative };
