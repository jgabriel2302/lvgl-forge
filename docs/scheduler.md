# Periodic tasks

A [task](tasks.md) with a second type argument declares a periodic worker. Use an imported TypeScript module and compile with modular output. Existing single-argument `Task<Port>` functions keep their direct-call behavior. Projects with no schedules emit no scheduler or FreeRTOS includes.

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

Only standalone functions returning `void` with a single task port can be scheduled. The three options must be literal integers in the inline object type.

| Option | Bounds |
| --- | --- |
| everyMs | 1–60,000 ms, rounded up to RTOS ticks |
| stackBytes | 1,024–32,768 bytes, divisible by 16, at least the port minimum |
| priority | 1–31, below the target's configMAX_PRIORITIES |

A build accepts up to 16 scheduled functions and a total of 65,536 requested stack bytes. Define `FORGE_TASK_STACK_BUDGET` in bytes to enforce a smaller board limit at C++ compile time. Budget separately for task control blocks, heap overhead, adapter memory and stacks waiting for idle-task reclamation. Check actual stack usage under load.

The scheduler requires C++17 with `<atomic>`. The Uno profile supports direct tasks only.

## Start and stop

The firmware owns the adapter and decides when its hardware is ready. Include the generated `forge_tasks.h` from C++17.

```cpp
#include "forge_tasks.h"
struct SensorPort {
  int32_t read();
  void enqueue(int32_t value);
  void close();
};
static SensorPort sensor;
using Sampler = forge_schedule_sample;

bool startSensor() {
  return Sampler::start(sensor, [](void *ptr) {
    static_cast<SensorPort *>(ptr)->close();
  });
}

void requestStop() { Sampler::stop(); }
bool released() { return !Sampler::active(); }
```

Supply thread-safe port implementations. Keep UI access on the LVGL thread by draining a bounded queue there. Workers may only call the methods exposed by their port and approved task logic. The compiler cannot check thread safety inside an adapter. Use bounded I/O and avoid blocking indefinitely.

- Serialize lifecycle calls from a controller outside interrupts. Start after the RTOS scheduler is running. One instance per generated job is allowed. The first call may execute immediately.
- A duplicate start returns false without taking ownership or calling cleanup. If task creation fails after admission, the optional cleanup runs on the caller and start returns false.
- Stop returns true on the transition to stopping. Cancellation never interrupts a port operation. The worker checks for cancellation between calls and during delays in slices of about 20 ms, rounded to ticks. Execution time and scheduler latency add to the interval. Missed calls do not accumulate.
- On shutdown the worker calls optional cleanup once and clears the adapter reference. Keep the port alive until active returns false. Never block the UI waiting for cleanup. The scheduler does not delete the adapter.
- ESP-IDF selects FreeRTOS automatically and uses byte stack sizes. Other FreeRTOS ports can set `FORGE_USE_FREERTOS=1` and use stack words. Enable dynamic task creation, task delay and task deletion. Worker control state is static. FreeRTOS allocates the stack and task control block at startup and reclaims them after self-deletion when its idle task runs. There is no per-tick allocation by the scheduler.

## Deterministic host tests

With `FORGE_USE_FREERTOS=0` (the host default), call `Sampler::poll(nowMs)` with a monotonic unsigned 32-bit millisecond clock from a single thread. The first poll runs immediately. Subsequent calls run at most once per interval, including across clock wrap. Continue polling after stop until inactive. Poll returns true only when the body ran. Avoid recursive polling. The HTML preview does not execute task source.

Run `node --test tests/scheduler.test.cjs` to exercise the generated C++ on the host and with simulated FreeRTOS APIs.
