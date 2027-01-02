# Device drivers and board profiles

Start with [the hardware example](../examples/hardware). It is a compiler fixture for exercising all five peripheral types. Check pin assignments against your actual schematic before connecting a load. Use one output at a time when bringing up a new board.

```sh
device-forge validate examples/hardware
device-forge compile examples/hardware
```

Set `modular: true` and provide `hardware.profile` and `hardware.resources` in the project file. The physical pin map stays in JSON. Put board-independent logic in a TypeScript module imported from the application. An exported task takes `Task<Board>` as its first parameter. It can use named imports from `forge:hardware` and `forge:math`. The compiler resolves each resource from a string literal, checks its type and emits only the used calls. The web preview never drives physical pins.

```json
{
  "modular": true,
  "hardware": {
    "profile": "esp32-s3",
    "resources": {
      "sensor": { "type": "adc", "pin": 1 },
      "led": { "type": "output", "pin": 5 }
    }
  }
}
```

```ts
import { type Task } from 'forge:tasks';
import { adcRead, gpioWrite } from 'forge:hardware';

interface Board {}
export function sample(ctx: Task<Board>, threshold: number): number {
  const raw = adcRead('sensor');
  if (raw < 0) return -1;
  if (!gpioWrite('led', raw >= threshold)) return -1;
  return raw;
}
```

Include the generated header from your trusted firmware. The example below runs once. A [periodic task](scheduler.md) can also call this task.

```cpp
#include <Arduino.h>
#include "forge_tasks.h"

ForgeHardware board;
void setup() {
  if (board.begin()) forge_task_sample(board, 100);
}
void loop() { delay(10); }
```

## Task API

| Function | Contract |
| --- | --- |
| gpioRead(name) | Digital input as 0 or 1 |
| gpioWrite(name, boolean) | Configure an output and set its level |
| adcRead(name) | Raw ADC units, resolution depends on the core |
| pwmWrite(name, duty) | Arduino analogWrite scale 0–255, default core frequency |
| i2cRead(name, address, register) | One byte with a repeated start |
| i2cWrite(name, address, register, value) | One byte to a register |
| spiTransfer(name, value) | One full-duplex byte, MSB first, active-low chip select |

Reads and transfers return -1 on detected failure. Writes return false on detected failure. GPIO, PWM and SPI can only report what the underlying core exposes. Validate peripheral responses separately. The wrappers check 7-bit addresses 8–119, registers and data 0–255. Each profile allows one I²C bus at 100–400 kHz and one SPI device at 125 kHz–8 MHz, mode 0–3. Actual clock rates depend on the core. Pin conflicts and invalid clocks fail at compile time. Integer math supports `min(a,b)`, `max(a,b)`, `abs(x)` and `clamp(x,lo,hi)` in tasks, with signed 32-bit values. Absolute value saturates at INT32_MAX. Keep lo ≤ hi.

## Targets

| Profile | Hardware layer | Build boundary |
| --- | --- | --- |
| esp32-s3 | Xtensa, ADC1 pins 1–10, custom SPI and I²C pins | Managed Arduino core 3.3.8, LVGL application |
| uno | AVR ATmega328P, analog pins 14–19, fixed buses | External Arduino AVR core for direct calls only. Periodic tasks require atomics unavailable on Uno |
| rp2040 | Cortex-M0+, Pico pins 26–28 for ADC, default buses | External Pico integration. The cross test compiles a mock adapter only |

Copy the contents of [uno.json](../examples/hardware/uno.json) or [rp2040.json](../examples/hardware/rp2040.json) into the hardware field and set the matching target. Remove the managed ESP32 device section for external builds. Use `device-forge compile` and include the generated task and hardware headers in your project. The profile does not install a toolchain or configure a display.

## Driver contract and lifetime

The portable C++17 templates in `forge_hardware.h` accept a driver by reference. For a non-Arduino port or host tests, implement the used methods shown in [the cross test](https://github.com/jgabriel2302/device-forge/blob/main/tests/cross-arch.test.cjs). GPIO, ADC and PWM receive a numeric pin as their first argument. Bus methods operate on the adapter's configured bus and omit the logical name. Keep the driver alive until all workers have stopped.

Use one Arduino adapter per board and call begin once before starting workers. The ESP32 adapter serializes individual calls through a shared static mutex with a 20 ms acquisition budget. The driver operation can take longer. Use a single owning task for multi-call transactions and on targets without locks. Avoid ISR calls and update LVGL from its UI thread. Hardware initialization, external library conflicts, power, pull-ups and device-specific timeouts remain board responsibilities.
