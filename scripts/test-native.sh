#!/bin/sh
# Use a local host build when available. CI builds the same pinned source as the SDK.
set -eu
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
if [ -z "${LVGL_ROOT:-}" ]; then
  node - "$work" <<'JS'
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const lvgl=require('./src/esp32s3.lock.json').libraries.find(l=>l.name==='lvgl');
const file=process.argv[2]+'/lvgl.zip';
execFileSync('curl',['-fsSL','--proto','=https','--max-time','180','--retry','2','-o',file,lvgl.url]);
const sha=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
if('SHA-256:'+sha!==lvgl.checksum)throw Error('Incorrect LVGL checksum');
JS
  unzip -q "$work/lvgl.zip" -d "$work/src"
  LVGL_ROOT=$(dirname "$(find "$work/src" -mindepth 2 -maxdepth 2 -name lvgl.h -print -quit)")
  unset LVGL_LIB
fi
test -f "$LVGL_ROOT/lvgl.h"
if [ -z "${LVGL_LIB:-}" ]; then
  cmake -S "$LVGL_ROOT" -B "$work/build" -DLV_CONF_SKIP=ON \
    -DCMAKE_C_FLAGS="-DLV_CONF_SKIP -DLV_FONT_MONTSERRAT_20=1 -DLV_FONT_MONTSERRAT_24=1 -DLV_FONT_MONTSERRAT_32=1 -DLV_FONT_MONTSERRAT_48=1"
  cmake --build "$work/build" --target lvgl --parallel 4
  LVGL_LIB=$(find "$work/build" -name liblvgl.a -print -quit)
fi
test -f "$LVGL_LIB"
export LVGL_ROOT LVGL_LIB
node --test tests/simulate-cli.test.cjs tests/simulator.test.cjs tests/native-snapshot.test.cjs
sh tests/native/check.sh
