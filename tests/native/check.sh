#!/bin/sh
# Use a matching LVGL 9.1.0 static library built with LV_CONF_SKIP and fonts 20/24.
set -eu
: "${LVGL_ROOT:?Set LVGL_ROOT to the LVGL source directory}"
: "${LVGL_LIB:?Set LVGL_LIB to the absolute path of liblvgl.a}"
cd "$(dirname "$0")/../.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
for name in timer dual-panel; do
  dir="$work/$name"
  node src/cli.cjs compile "examples/$name.html" "$dir"
  "${CC:-cc}" -std=c99 -Wall -Werror -DLV_CONF_SKIP -DLV_FONT_MONTSERRAT_20=1 \
    -DLV_FONT_MONTSERRAT_24=1 -I"$LVGL_ROOT" -I"$dir" tests/native/panels.c \
    "$dir/ui.c" "$LVGL_LIB" -lm -o "$dir/check"
done
"$work/timer/check"
"$work/dual-panel/check" dual
for name in counter interval conditional channel controls; do
  dir="$work/$name"
  node src/cli.cjs compile "examples/$name.jsx" "$dir"
  "${CC:-cc}" -std=c99 -Wall -Werror -DLV_CONF_SKIP -DLV_FONT_MONTSERRAT_20=1 \
    -DLV_FONT_MONTSERRAT_24=1 -I"$LVGL_ROOT" -I"$dir" "tests/native/$name.c" \
    "$dir/ui.c" "$LVGL_LIB" -lm -o "$dir/check"
  "$dir/check"
done

dir="$work/application"
node src/cli.cjs compile examples/application "$dir"
"${CC:-cc}" -std=c99 -Wall -Werror -DLV_CONF_SKIP -DLV_FONT_MONTSERRAT_20=1 \
  -DLV_FONT_MONTSERRAT_24=1 -I"$LVGL_ROOT" -I"$dir" tests/native/application.c \
  "$dir/ui.c" "$LVGL_LIB" -lm -o "$dir/check"
"$dir/check"

dir="$work/modular"
mkdir -p "$dir"
cp examples/application/*.ts examples/application/index.tsx "$dir/"
echo '{"modular":true,"peripherals":[{"type":"encoder","id":"dial","shortcuts":true}]}' > "$dir/lvgl-forge.json"
node src/cli.cjs compile "$dir" "$dir"
"${CC:-cc}" -std=c99 -Wall -Werror -DLV_CONF_SKIP -DLV_FONT_MONTSERRAT_20=1 \
  -DLV_FONT_MONTSERRAT_24=1 -I"$LVGL_ROOT" -I"$dir" tests/native/application.c \
  "$dir/ui.c" "$dir/app.c" "$LVGL_LIB" -lm -o "$dir/check"
"$dir/check"

node src/cli.cjs compile tests/application-hooks.tsx "$work/hooks"
"${CC:-cc}" -std=c99 -Wall -Werror -DLV_CONF_SKIP -DLV_FONT_MONTSERRAT_20=1 \
  -DLV_FONT_MONTSERRAT_24=1 -I"$LVGL_ROOT" -c "$work/hooks/ui.c" -o "$work/hooks.o"

dir="$work/chain"
node src/cli.cjs compile tests/chain "$dir"
"${CC:-cc}" -std=c99 -Wall -Werror -DLV_CONF_SKIP -DLV_FONT_MONTSERRAT_20=1 \
  -DLV_FONT_MONTSERRAT_24=1 -I"$LVGL_ROOT" -I"$dir" tests/native/chain.c \
  "$dir/ui.c" "$LVGL_LIB" -lm -o "$dir/check"
"$dir/check"

dir="$work/level"
node src/cli.cjs compile examples/level.tsx "$dir"
"${CC:-cc}" -std=c99 -Wall -Werror -DLV_CONF_SKIP -DLV_FONT_MONTSERRAT_20=1 \
  -DLV_FONT_MONTSERRAT_24=1 -I"$LVGL_ROOT" -I"$dir" tests/native/level.c \
  "$dir/ui.c" "$LVGL_LIB" -lm -o "$dir/check"
"$dir/check"

# Compile every starter with its required fonts. The test library only links 20/24.
for entry in packages/create-device-forge/templates/*.jsx; do
  dir="$work/$(basename "$entry" .jsx)"
  node src/cli.cjs compile "$entry" "$dir"
  "${CC:-cc}" -std=c99 -Wall -Werror -DLV_CONF_SKIP -DLV_FONT_MONTSERRAT_20=1 \
    -DLV_FONT_MONTSERRAT_24=1 -DLV_FONT_MONTSERRAT_32=1 -DLV_FONT_MONTSERRAT_48=1 \
    -I"$LVGL_ROOT" -c "$dir/ui.c" -o "$dir/ui.o"
done
