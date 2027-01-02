# Task functions

Import the `Task` type from `forge:tasks` to write bounded device logic that reads fields and calls methods on a C++ object. The compiler emits each exported task as a static inline function template in `forge_tasks.h`. The device adapter supplies the object and keeps the hardware code.

## Example

This task starts the work item selected by an event and reports whether it did so.

```ts
import { type Task } from 'forge:tasks';

interface Ops {
  ready: boolean;
  start(index: number): void;
}

export function readWork(ctx: Task<Ops>, event: number): boolean {
  if (!ctx.ready) return false;
  for (let i = 0; i < 32; i++) {
    if (i === event) {
      ctx.start(i);
      return true;
    }
  }
  return false;
}
```

The generated function has this signature.

```cpp
template<class T> static inline bool forge_task_readWork(T &ctx,int32_t event)
```

Define a C++ type with matching members and pass an instance by reference.

```cpp
#include <stdint.h>
#include "forge_tasks.h"

struct WorkAdapter {
  bool ready = false;
  int32_t active = -1;
  void start(int32_t index) { active = index; }
};

bool onEvent(WorkAdapter &work, int32_t event) {
  return forge_task_readWork(work, event);
}
```

The adapter can have members that the interface does not declare, such as `active`.

## Types

| TypeScript | C++ |
| --- | --- |
| `ctx: Task<Ops>` | `T &ctx` |
| `number` | `int32_t` |
| `boolean` | `bool` |
| `void` return | `void` |

Parameters after the context must be `number` or `boolean`. Declare the return type explicitly as `number`, `boolean` or `void`. Context access is one level deep, as in `ctx.ready` or `ctx.start(i)`.

## Statements and expressions

- `if` and `else`, `return`, `break` and `continue`.
- `const` and `let` with a simple initializer, and assignment with `=`.
- Counted loops in the form `for (let i = 0; i < 32; i++)` or `for (let i = 0; i < count; i++)`.
- Boolean `&&`, `||` and `!`.
- Arithmetic `+`, `-`, `*`, `/` and `%`.
- Comparisons `===`, `!==`, `>`, `>=`, `<` and `<=`.
- Conditional expressions with `? :`.

## Limits

The loop limit is 65535. Two levels of nesting are supported when the product of the bounds is at most 1048576 (dynamic bounds count as 65535). Unbounded loops, strings and `switch` are not supported.

A literal bound above 65535 is rejected. A loop with a dynamic bound stops after 65535 iterations. Arithmetic saturates at the `int32_t` limits, and division or remainder by zero returns 0.

## Tasks and policies

| | Task | [Policy](policy-body.md) |
| --- | --- | --- |
| Output | `forge_tasks.h` | `native_policy.h` |
| Language | C++ template | C99 and C++17 function |
| Context | Reads fields and calls methods on `ctx` | None, the result depends only on the arguments |
| Body | Assignment, `if`/`else` and counted loops | `const` locals and early returns before a final return |
| Selected by | `Task` parameter from `forge:tasks` | `policy` group of `importNative` |

Use a policy for a pure calculation, or when the caller is C. Use a task when the logic must act on the device through an adapter.
