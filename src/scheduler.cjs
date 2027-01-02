'use strict';
const ts = require('typescript');
const limits = { everyMs: [1, 60000], stackBytes: [1024, 32768], priority: [1, 31] };

function parse(node, tasks, check, valid) {
  check(valid, node, 'Periodic tasks require a standalone void function with only the task port');
  check(ts.isTypeLiteralNode(node), node, 'Expected inline periodic task options');
  const options = {};
  for (const field of node.members) {
    const key = field.name?.getText();
    check(
      ts.isPropertySignature(field) &&
        !field.questionToken &&
        !field.modifiers &&
        Object.hasOwn(limits, key) &&
        !Object.hasOwn(options, key) &&
        field.type &&
        ts.isLiteralTypeNode(field.type) &&
        ts.isNumericLiteral(field.type.literal),
      field,
      'Expected distinct numeric everyMs, stackBytes and priority literals',
    );
    const value = Number(field.type.literal.text);
    const [min, max] = limits[key];
    check(
      Number.isInteger(value) &&
        value >= min &&
        value <= max &&
        (key !== 'stackBytes' || value % 16 === 0),
      field,
      'Expected ' +
        key +
        ' in ' +
        min +
        '..' +
        max +
        (key === 'stackBytes' ? ' aligned to 16 bytes' : ''),
    );
    options[key] = value;
  }
  check(Object.keys(options).length === 3, node, 'Missing everyMs, stackBytes or priority');
  const previous = tasks.filter((t) => t.periodic);
  check(previous.length < 16, node, 'At most 16 periodic tasks');
  check(
    previous.reduce((sum, t) => sum + t.periodic.stackBytes, options.stackBytes) <= 65536,
    node,
    'Periodic task stack budget exceeds 65536 bytes',
  );
  return options;
}

const runtime = `
#include <atomic>
#ifndef FORGE_USE_FREERTOS
#ifdef ESP_PLATFORM
#define FORGE_USE_FREERTOS 1
#else
#define FORGE_USE_FREERTOS 0
#endif
#endif
#if FORGE_USE_FREERTOS
#ifdef ESP_PLATFORM
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#else
#include <FreeRTOS.h>
#include <task.h>
#endif
#endif

namespace forge_scheduler {
template<class Job, uint32_t Period, uint32_t StackBytes, unsigned Priority>
class Worker {
  enum Phase { idle, starting, running, stopping };
  std::atomic<Phase> state{idle};
  void *context = nullptr;
  void (*invoke)(void *) = nullptr;
  void (*release)(void *) = nullptr;
  static Worker &instance() { static Worker worker; return worker; }
  Worker() = default;
  void finish() {
    if (release) release(context);
    context = nullptr;
    invoke = release = nullptr;
    state.store(idle);
  }
#if FORGE_USE_FREERTOS
  static void entry(void *ptr) {
    Worker &w = *static_cast<Worker *>(ptr);
    constexpr uint64_t ticks = (uint64_t(Period)*configTICK_RATE_HZ+999)/1000;
    constexpr uint32_t slice = (configTICK_RATE_HZ+49)/50;
    while (w.state.load() == running) {
      w.invoke(w.context);
      for (uint64_t left = ticks; left && w.state.load() == running;) {
        const auto delayTicks = left < slice ? left : slice;
        vTaskDelay(static_cast<TickType_t>(delayTicks));
        left -= delayTicks;
      }
    }
    w.finish();
    vTaskDelete(nullptr);
  }
#else
  bool first = true;
  uint32_t last = 0;
#endif
public:
  template<class T>
  static bool start(T &ctx, void (*cleanup)(void *) = nullptr) {
    Worker &w = instance();
    Phase expected = idle;
    if (!w.state.compare_exchange_strong(expected, starting)) return false;
    w.context = &ctx;
    w.invoke = [](void *p) { Job::run(*static_cast<T *>(p)); };
    w.release = cleanup;
#if FORGE_USE_FREERTOS
    static_assert(Priority < configMAX_PRIORITIES, "Periodic task priority exceeds FreeRTOS config");
#ifdef ESP_PLATFORM
    constexpr uint32_t depth = StackBytes;
#else
    constexpr uint32_t depth = StackBytes / sizeof(StackType_t);
    static_assert(StackBytes % sizeof(StackType_t) == 0, "Stack must be word aligned");
#endif
    static_assert(depth >= configMINIMAL_STACK_SIZE, "Stack below FreeRTOS minimum");
    w.state.store(running);
    if (xTaskCreate(entry, Job::name(), depth, &w, Priority, nullptr) != pdPASS) {
      w.finish();
      return false;
    }
#else
    w.first = true;
    w.state.store(running);
#endif
    return true;
  }
  static bool active() { return instance().state.load() != idle; }
  static bool stop() {
    Phase expected = running;
    return instance().state.compare_exchange_strong(expected, stopping);
  }
#if !FORGE_USE_FREERTOS
  static bool poll(uint32_t nowMs) {
    Worker &w = instance();
    bool ran = false;
    if (w.state.load() == running && (w.first || uint32_t(nowMs-w.last) >= Period)) {
      w.first = false;
      w.last = nowMs;
      w.invoke(w.context);
      ran = true;
    }
    if (w.state.load() == stopping) w.finish();
    return ran;
  }
#endif
};
}
`;

function generate(tasks) {
  const jobs = tasks.filter((t) => t.periodic);
  if (!jobs.length) return [];
  return [
    runtime,
    `#ifdef FORGE_TASK_STACK_BUDGET
static_assert(${jobs.reduce((sum, t) => sum + t.periodic.stackBytes, 0)} <= FORGE_TASK_STACK_BUDGET, "Periodic tasks exceed board stack budget");
#endif`,
    ...jobs.map(
      ({ name, periodic: p }) => `
struct forge_job_${name} {
  static const char *name() { return "${name}"; }
  template<class T> static void run(T &ctx) { forge_task_${name}(ctx); }
};
using forge_schedule_${name} = forge_scheduler::Worker<forge_job_${name}, ${p.everyMs}, ${p.stackBytes}, ${p.priority}>;
`,
    ),
  ];
}
module.exports = { parse, generate };
