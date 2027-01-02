# Services and state

Use a service for behavior shared by UI elements. The [level example](https://github.com/jgabriel2302/device-forge/blob/v1.0.0/examples/level.tsx) injects a step size into a service, clamps values and restores a preference.

```tsx
import { ForgeService, useService, persist } from 'forge:service';

class Counter extends ForgeService {
  count = persist('count', 0);
  add() { this.count = this.count + 1; }
}

export default function App() {
  const counter = useService(Counter);
  return (
    <screen width={320} height={240}>
      <button onClick={counter.add}>{counter.count}</button>
    </screen>
  );
}
```

The compiler resolves a service instance statically. Each consumer sees the shared fields. Put writes inside methods. Use private readonly constructor parameters to declare dependencies, and an optional onInit method for one-time work.

The preview uses browser storage. A target needs firmware storage callbacks to keep preferences across restarts. A hardware service can reuse the board's device interface. Keep physical I/O, task ownership and buffers in the driver.

See [service syntax and limits](https://github.com/jgabriel2302/device-forge/blob/v1.0.0/docs/services.md) and [bounded tasks](https://github.com/jgabriel2302/device-forge/blob/v1.0.0/docs/tasks.md).

[Home](Home.md) · [Devices and debugging](Devices-and-debugging.md)
