# Service classes

## Write a service in a screen

The [complete example](../examples/level.tsx) compiles with `node src/cli.cjs compile examples/level.tsx /tmp/forge-level`. To type-check the example, include examples/application/forge.d.ts. An application class needs no native header or binding table.

```tsx
import { ForgeService, useService, persist } from 'forge:service';

class Counter extends ForgeService {
  count = persist('count', 0);
  add(step: number) {
    this.count = this.count + step;
  }
}

export default function App() {
  const counter = useService(Counter);
  return (
    <screen width={320} height={240}>
      <button onClick={() => counter.add(1)}>{counter.count}</button>
    </screen>
  );
}
```

The compiler checks class syntax and lowers used methods to application IR. The browser preview and C renderer use the same operations. A service has one set of scalar fields per compiled screen. Repeated consumers share updates. Named classes can also be exported from a service-only .ts or .tsx module. Use a named import for services and default imports for components.

- Initialize fields with boolean, number or string literals. Assign with `this.count = this.count + 1`. External writes, arbitrary JavaScript, recursive calls and dynamic property lookup are unsupported.
- Use `constructor(private readonly counter: Counter) { super(); }` to inject another imported or in-scope service. Dependency cycles are rejected. The compiler resolves dependencies statically.
- An optional parameterless onInit runs as a one-shot effect after creation. Reference a handler directly for early returns or async handlers. Inline calls accept typed arguments and synchronous method bodies. Expression helpers use a single return. Async methods follow the existing bounded command and try/catch grammar.
- persist uses preview storage and the firmware's standard numeric or text storage callbacks. Without a storage adapter the value lasts for the screen lifetime. Use a unique key and a consistent type and default for each stored preference.

## Bind a hardware capability

For a board with an existing driver, import its interface by name using `import type` from a local .ts module. A binding class injects one driver. It exposes dispatch and delta commands through useService. Request, cancellation and storage continue to use their dedicated runtime callbacks.

```ts
import { ForgeService } from 'forge:service';
import type { Light } from './devices.ts';

export class Lamp extends ForgeService {
  constructor(private readonly light: Light) { super(); }
  static readonly bindings = { dispatch: { 'light.on': 'enable' } };
  enable(): void { this.light.set(true); }
}
```

The board declares `export interface Light { set(value: boolean): void; }`. The generated task calls the set method of the board event returned by forge_device. Implement this board entry point once per callback signature used by the target. It receives the same arguments as the legacy factory table below. Drivers own physical I/O, borrowed buffers and async tokens. Adding a new service over existing capabilities requires no new native factory. A new peripheral still needs a working driver. Browser simulation uses the project's command mocks.

For multi-step driver workflows, extend `ForgeWorkflow<Light>`, use `this.device.set(true)` inside an instance method, and call earlier steps with `this.method()`. The compiler keeps the original task symbols. Rules and worker classes retain their static syntax.

## Compatibility with static services


Import a service module from the application's TS or TSX entry graph. Use modular output and C++17 for the port. The compiler reads the syntax tree and never instantiates a class. A port is a small firmware object that owns access to the device.

```ts
import { ForgeService, ForgeRules } from 'forge:service';
import { type Task } from 'forge:tasks';

interface Counter { total: number }
export class MeterRules extends ForgeRules {
  static twice(n: number): number { return n * 2; }
}

export class Meter extends ForgeService {
  static readonly bindings = { delta: { 'meter.add': 'add' } };
  static add(port: Task<Counter>, step: number): void {
    port.total = port.total + MeterRules.twice(step);
  }
}
```

### Organizing a static service

| Base | Responsibility | Generated output |
| --- | --- | --- |
| ForgeService | External bindings and typed handlers | native.h and forge_tasks.h |
| ForgeRules | Pure calculations, registered by method name | native_policy.h |
| ForgeWorkflow | Ordered steps on a typed Task port | forge_tasks.h |
| ForgeWorker | Bounded buffer, file, packet and HTTP operations | Selected library headers |

Use exported classes with static methods. Group related methods by feature. Import a rules class by name from its .ts file and call it as MeterRules.twice(step). Workflow methods may call earlier methods of the same class with the same port. Worker methods follow the existing library signatures. Only supported asynchronous worker flows accept async. Existing standalone functions and definePolicies remain valid.

The native.json groups array lists each file, class, base and method in source order. Keep method names unique within each generated symbol family, including across classes, to retain existing native call sites. Grouping adds no runtime object or allocation.

### Legacy firmware port

Include the port factory before the generated native.h in the firmware translation unit.

```cpp
struct MeterPort { int32_t total; };
inline MeterPort &forge_service_Meter(void *ctx) {
  return *static_cast<MeterPort *>(ctx);
}
#include "native.h"
```

The example requires ctx to point to a MeterPort. When sharing a firmware context across services, cast to that context and return the relevant port by value or reference. A temporary port may carry references into the persistent state. Do not retain borrowed pointers after returning.

| Binding group | Factory arguments after void *ctx | Method parameters after Task<Port> |
| --- | --- | --- |
| dispatch | const forge_item_t *item, const char *input | none |
| delta | none | signed number |
| request | uint32_t token | signed number |
| cancel | uint32_t token | none |
| storage | int32_t *value | write: boolean |
| textStorage | char *value, size_t capacity | write: boolean |

Declare cancel as a method name string and the other groups as maps of keys to method names. Dispatch, delta, request and cancel return void. Both storage groups return boolean to signal success. For a read, fill the borrowed buffer only if it fits, including the text terminator. For a write, validate and persist the value before acknowledging success. The underlying async service must be declared separately. The factory keeps tokens unsigned and the adapter completes requests via forge_resolve. Use [task syntax](tasks.md) for bodies. Constructors, instance state, dynamic inheritance and arbitrary JS calls are unsupported. Existing importNative storage bindings remain supported. Use separate ports when handlers have different device requirements.

The build emits the method bodies in forge_tasks.h and routes calls through native.h. native.json records each class, binding, symbol and TS location. The browser preview uses the existing simulators for service responses and commands. Hardware methods execute in firmware only.
