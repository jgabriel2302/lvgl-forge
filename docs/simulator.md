# Native LVGL framebuffer simulator

Render a trusted Device Forge project on the host using the same generated C as the firmware. This command compiles and executes native code with your account's permissions. Review all project sources and native dependencies before running it.

## Requirements

Use a C99 compiler (`cc`, or a single executable path in `CC`) and a host build of LVGL 9.1.0. Set `LVGL_ROOT` to the directory containing `lvgl.h` and `LVGL_LIB` to the matching static library. Build LVGL with `LV_CONF_SKIP`, Montserrat 20 and 24, and any extra Montserrat sizes requested by the project. Dashboard and media-player templates also require 32, and smartwatch requires 48. A library compiled for an ESP32 cannot run on a desktop.

For example, from a local LVGL 9.1.0 checkout with CMake installed:

```sh
export LVGL_ROOT="$PWD"
cmake -S . -B build-host -DLV_CONF_SKIP=ON \
  -DCMAKE_C_FLAGS="-DLV_CONF_SKIP -DLV_FONT_MONTSERRAT_20=1 -DLV_FONT_MONTSERRAT_24=1 -DLV_FONT_MONTSERRAT_32=1 -DLV_FONT_MONTSERRAT_48=1"
cmake --build build-host --target lvgl --parallel
export LVGL_LIB="$(find "$PWD/build-host" -name liblvgl.a -print -quit)"
```

## Capture a frame

From the Device Forge repository, compare these two snapshots:

```sh
device-forge simulate examples/interval.jsx idle.ppm
device-forge simulate examples/interval.jsx running.ppm --click 240,340 --ticks 2500
```

The simulator loads the screen and renders the initial frame. An optional click injects a pointer press and release at display coordinates measured from the top left. The second example clicks Start and advances the LVGL clock by 2,500 ms in steps of at most 5 ms, running timers before the final refresh. Each invocation starts a fresh process. The maximum simulated interval is 60,000 ms.

The headless display copies partial RGB565 flushes to a full framebuffer, then expands it to binary RGB888 PPM (P6). The output contains the rectangular framebuffer, including corners outside a physical circular panel. Use a PPM viewer or compare the files in tests. Output paths ending in `.ppm` are overwritten after a successful capture.

The host does not emulate board drivers, radio events, physical display timing or persistent device storage. A project that depends on native firmware symbols must supply compatible host implementations to link. The virtual clock is intended for visual checks and does not measure hardware FPS.

## Verification

Run `npm run test:native` on macOS or Linux to build the pinned LVGL source, run simulator tests and compile the native examples. It downloads the archive from the SDK lockfile and checks its SHA-256. To work offline, set `LVGL_ROOT` to a local checkout. Set `LVGL_LIB` as well to reuse a matching host build.

Run `node --test tests/simulator.test.cjs` with both environment variables exported. Tests validate RGB565 conversion across partial flushes and check that clicking Start and advancing time change the frame. Without the host library configuration, only input validation runs.

## VS Code

Start VS Code with `LVGL_ROOT` and `LVGL_LIB` exported in its environment. If VS Code was already open, quit the application completely and reopen it from the configured shell. Open a trusted project folder and run **Device Forge: Render Native LVGL Snapshot** from the Command Palette.

The command compiles the active project's current editor buffers, including unsaved edits. It shows the first frame in a separate read-only panel. Rerun the command after editing to replace the snapshot. The temporary source, executable and image are removed after the render. No project files are overwritten. Rendering requires workspace trust because the generated program runs locally. The standard preview remains available without the native library.

Use the CLI for click injection, timed captures and saving PPM files.
