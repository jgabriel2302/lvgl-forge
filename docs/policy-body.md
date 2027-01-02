# Policy functions

A function bound through the `policy` group of `importNative` compiles to a static inline C function in `native_policy.h`. It can declare `const` locals and return early before its final return.

```ts
importNative('./motor.h', { policy: { speed: speed } });

export function speed(level: number, enabled: boolean): number {
  const scaled = level * 2;
  const high: boolean = scaled > 100;
  if (!enabled) return 0;
  if (high) { return 100; }
  return scaled;
}
```

## Rules

- The last statement must be `return expression;`. Only `const` declarations and `if (condition) return value;` can precede it. An `if` block must contain exactly one return. `else`, `let`, `var`, loops and assignments are rejected.
- Parameters need a `number` or `boolean` type. A `const` infers its type, and an annotation must match it.
- Conditions must be boolean. Every return must have the same type, and must match the function return type when it is declared.
- Names must be unique among parameters and locals. A local is visible only after its declaration. It can shadow a module binding, but cannot be called or have properties read.
- Expressions can use parameters, earlier locals, scalar literals, `Math.min`, `Math.max` and `Math.round`.
- A policy with more than one statement cannot be called as a helper by another expression. Calls to helper functions declared in the same service module are currently rejected inside policies, including single-return policies.

## Limits

A policy accepts up to 12 parameters, 32 statements and 16 locals. One expression can use up to 12 different parameters and locals. The compiler limits on expression depth and total application expressions still apply.

## Numbers

Numbers are signed 32-bit integers. Arithmetic saturates at the `int32_t` limits, division truncates toward zero, and division or remainder by zero returns 0. Policies with locals or early returns reject fractional literals and literals outside the 32-bit range.

The generated code supports C99 and C++17.
