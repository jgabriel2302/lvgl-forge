/* Headless LVGL 9.1 host for deterministic RGB565 display snapshots. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "ui.h"

static int width, height;
static uint16_t *frame;
static int invalid_area, flushed;
static lv_point_t pointer;
static lv_indev_state_t state;

static void flush(lv_display_t *display, const lv_area_t *area, uint8_t *pixels) {
    if (!pixels || area->x1 < 0 || area->x2 >= width || area->x2 < area->x1 ||
        area->y1 < 0 || area->y2 >= height || area->y2 < area->y1) {
        invalid_area = 1;
    } else {
        const uint32_t cols = (uint32_t)lv_area_get_width(area);
        const uint32_t stride = lv_draw_buf_width_to_stride(cols, LV_COLOR_FORMAT_RGB565);
        for (int y = area->y1; y <= area->y2; ++y) {
            memcpy(frame + y * width + area->x1, pixels + (y - area->y1) * stride,
                   cols * sizeof(*frame));
        }
        flushed = 1;
    }
    lv_display_flush_ready(display);
}

static void read_pointer(lv_indev_t *indev, lv_indev_data_t *data) {
    (void)indev;
    data->point = pointer;
    data->state = state;
}

static int save_frame(void) {
    FILE *file = fopen("frame.ppm", "wb");
    if (!file) return 1;
    fprintf(file, "P6\n%d %d\n255\n", width, height);
    for (int i = 0; i < width * height; ++i) {
        unsigned r = frame[i] >> 11, g = (frame[i] >> 5) & 63, b = frame[i] & 31;
        fputc((r << 3) | (r >> 2), file);
        fputc((g << 2) | (g >> 4), file);
        fputc((b << 3) | (b >> 2), file);
    }
    int failed = ferror(file);
    return fclose(file) != 0 || failed;
}

static int number(const char *text, int min, int max) {
    char *end;
    long value = strtol(text, &end, 10);
    if (end == text || *end || value < min || value > max) exit(2);
    return (int)value;
}

int main(int argc, char **argv) {
    if (argc != 4 && argc != 6) return 2;
    width = number(argv[1], 1, 4096);
    height = number(argv[2], 1, 4096);
    int ticks = number(argv[3], 0, 60000);
    lv_init();
    const uint32_t stride = lv_draw_buf_width_to_stride(width, LV_COLOR_FORMAT_RGB565);
    const uint32_t size = stride * (height < 32 ? height : 32);
    uint8_t *draw = malloc(size);
    frame = calloc((size_t)width * height, sizeof(*frame));
    lv_display_t *display = lv_display_create(width, height);
    if (!display || !frame || !draw) return 3;
    lv_display_set_color_format(display, LV_COLOR_FORMAT_RGB565);
    lv_display_set_buffers(display, draw, NULL, size, LV_DISPLAY_RENDER_MODE_PARTIAL);
    lv_display_set_flush_cb(display, flush);
    lv_obj_t *screen = forge_create_screen();
    if (!screen) return 4;
    lv_screen_load(screen);
    lv_refr_now(display);
    if (argc == 6) {
        pointer.x = number(argv[4], 0, width - 1);
        pointer.y = number(argv[5], 0, height - 1);
        lv_indev_t *input = lv_indev_create();
        if (!input) return 5;
        lv_indev_set_type(input, LV_INDEV_TYPE_POINTER);
        lv_indev_set_mode(input, LV_INDEV_MODE_EVENT);
        lv_indev_set_read_cb(input, read_pointer);
        state = LV_INDEV_STATE_PRESSED;
        lv_indev_read(input);
        state = LV_INDEV_STATE_RELEASED;
        lv_indev_read(input);
    }
    while (ticks > 0) {
        int step = ticks < 5 ? ticks : 5;
        lv_tick_inc(step);
        lv_timer_handler();
        ticks -= step;
    }
    lv_refr_now(display);
    int result = invalid_area || !flushed || save_frame();
    lv_deinit();
    free(draw);
    free(frame);
    return result;
}
