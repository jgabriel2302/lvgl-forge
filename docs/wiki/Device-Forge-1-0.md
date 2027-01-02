# Device Forge 1.0

This tutorial covers Device Forge 1.0 features including local component packages, hardware profiles, periodic tasks and native LVGL snapshots. Run it from a repository checkout that contains these modules. If this is your first screen, begin with [Getting started](Getting-started.md).

In the checkout, install the parser and link the CLI.

```sh
npm ci
npm link
device-forge validate examples/hardware
```

## 1. Keep an existing project

A project with `lvgl-forge.json` still works. Rename the file to `device-forge.json` when convenient. The contents can stay the same. If both files exist, only `device-forge.json` is read.

See [Compatibility](https://github.com/jgabriel2302/device-forge/blob/v1.0.0/docs/compatibility.md) for the compiler API and CLI output.

## 2. Share a component

Create a `my-ui` folder with these three files.

`packages/Panel/forge-component.json`

```json
{ "name": "Panel", "version": "1.0.0", "entry": "Panel.tsx" }
```

`packages/Panel/Panel.tsx`

```tsx
export default function Panel({}) {
  return <label>Ready</label>
}
```

`index.tsx`

```tsx
import Panel from "./components/Panel/Panel.tsx"
export default function App() {
  return <screen width="240" height="240"><Panel /></screen>
}
```

From `my-ui`, install the package and check the result.

```sh
device-forge components add ./packages/Panel
device-forge components verify
device-forge validate .
```

Commit `packages/` and `device-forge.components.lock.json`. On a fresh checkout, run `device-forge components install` before compiling.

Packages are local folders inside the project. There is no remote registry, and only one version of each package can be installed. The lock detects changed files but does not prove who wrote them. See [Local component packages](https://github.com/jgabriel2302/device-forge/blob/v1.0.0/docs/components.md) for dependencies and upgrades.

## 3. Describe the board

The [hardware example](https://github.com/jgabriel2302/device-forge/tree/v1.0.0/examples/hardware) names its pins in `device-forge.json` and uses those names in `driver.ts`. This is an excerpt.

```ts
const raw = adcRead('sensor');
const pressed = gpioRead('button');
gpioWrite('led', raw > threshold && pressed === 1);
```

Return to the Device Forge checkout and compile it.

```sh
device-forge compile examples/hardware examples/generated/hardware
```

Open `examples/generated/hardware/forge_hardware.h` to see the generated wrappers, and `forge_tasks.h` for the task that calls them. The compiler rejects reserved pins, pin conflicts and unsupported bus settings.

| Profile | ADC pins | I2C SDA, SCL | SPI SCK, MOSI, MISO, CS |
| --- | --- | --- | --- |
| `esp32-s3` | 1–10 | Your choice | Your choice |
| `rp2040` | 26–28 | 4, 5 | 18, 19, 16, 17 |
| `uno` | 14–19 | 18, 19 | 13, 11, 12, 10 |

To try another profile, work in a copy of the example. Set `target` to the profile name and replace the `hardware` object with the contents of [rp2040.json](https://github.com/jgabriel2302/device-forge/blob/v1.0.0/examples/hardware/rp2040.json) or [uno.json](https://github.com/jgabriel2302/device-forge/blob/v1.0.0/examples/hardware/uno.json).

- Hardware calls work inside tasks, not in screen components. Resource names must be string literals.
- The generated `ForgeHardware` class requires an Arduino core. Other firmware can pass its own driver object with the same methods.
- Your firmware calls `ForgeHardware::begin()` and then the task. Display and touch drivers remain your responsibility.
- Each profile supports one I2C and one SPI controller. I2C calls read or write one register byte, and SPI calls transfer one byte.
- Only the ESP32-S3 class locks access between threads. On RP2040 and Uno, call it from one context.
- A profile covers pins and generated wrappers. It does not mean that an LVGL screen fits in the board's memory. Managed firmware builds support ESP32-S3 only.

## 4. Run work periodically

Add a second type argument to a task in an imported `.ts` module. Compile with `"modular": true` in `device-forge.json`.

```ts
import { type Task } from 'forge:tasks';

interface Sensor {
  read(): number;
  enqueue(value: number): void;
}

export function sample(ctx: Task<Sensor, {
  everyMs: 250;
  stackBytes: 4096;
  priority: 2;
}>): void {
  ctx.enqueue(ctx.read());
}
```

The compiler adds `forge_schedule_sample` to `forge_tasks.h`. It does not start the worker. Call `start` from your C++17 firmware once the RTOS and the sensor are ready, and keep the sensor object alive until `active` returns false.

- A periodic task returns `void` and takes only its port. All three options must be literal integers.
- The interval is the delay between runs, so execution time adds to it. This is not a hard real-time schedule.
- Workers must not touch LVGL objects. Send values through a bounded queue and read it on the LVGL thread.
- ESP-IDF selects FreeRTOS automatically. Other FreeRTOS ports set `FORGE_USE_FREERTOS=1`. Without FreeRTOS, your code calls `forge_schedule_sample::poll(nowMs)`. The generated header also needs a C++ toolchain that provides `<atomic>`.

See [Periodic tasks](https://github.com/jgabriel2302/device-forge/blob/v1.0.0/docs/scheduler.md) for limits, cleanup and stack budgets.

## 5. Capture a native frame

The HTML preview is approximate. `simulate` compiles the generated C with LVGL on your computer and saves the rendered frame. It needs a C compiler and a host build of LVGL 9.1.0. Set `LVGL_ROOT` and `LVGL_LIB` as described in [the simulator guide](https://github.com/jgabriel2302/device-forge/blob/v1.0.0/docs/simulator.md).

From the Device Forge checkout, capture the screen before and after clicking **Start**.

```sh
device-forge simulate examples/interval.jsx examples/generated/idle.ppm
device-forge simulate examples/interval.jsx examples/generated/running.ppm --click 240,340 --ticks 2500
```

This runs native code with your account's permissions, so use it only with trusted projects. It does not emulate board drivers, radios, display timing or persistent storage, and it does not measure device frame rate. Projects that call native firmware functions also need host versions of those functions.

## Before using a board

Validation, previews and snapshots run on your computer. They do not show that wiring, drivers, timing or memory use are correct on a device. Check those on your own hardware with the steps in [Devices and debugging](Devices-and-debugging.md).

[Home](Home.md) · [Services and state](Services-and-state.md) · [Devices and debugging](Devices-and-debugging.md)
