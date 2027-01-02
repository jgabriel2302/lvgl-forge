# Packet readers

Import named helpers from `forge:packet` in an exported synchronous TypeScript function. The compiler emits a static inline function in `forge_packet.h`. A project using this library alone has no JSON or HTTP dependency. The preview does not open a device or run the native reader.

## Example

A device sends a one-byte message kind followed by the little-endian payload length and the payload. This reader accepts only complete messages of kind 7. The result is a nonzero offset to the payload, or zero to reject the packet.

```ts
import { u8, u16le } from 'forge:packet';

export function payloadOffset(packet: Uint8Array): number {
  const size = u16le(packet, 1);
  return u8(packet, 0) === 7 && packet.length === 3 + size ? 3 : 0;
}
```

Include the generated header from C99 or C++17.

```c
#include "forge_packet.h"

bool accepts(const uint8_t *packet, size_t length) {
  return forge_packet_payloadOffset(packet, length) != 0;
}
```

## Helpers

| TypeScript | Result |
| --- | --- |
| `u8(bytes, offset)` | Unsigned byte |
| `u16le(bytes, offset)` | Unsigned little-endian 16-bit value |
| `u32le(bytes, offset)` | Unsigned little-endian 32-bit value |
| `matchBytes(bytes, offset, expected)` | True when the complete second byte span matches at the offset |
| `textEquals(bytes, literal)` | Exact comparison against a nonempty UTF-8 literal of up to 128 bytes without NUL |
| `latinText(bytes)` | Bounded UTF-8 display text for a font covering ASCII and Latin-1 |

`latinText` preserves supported UTF-8 bytes. ASCII control bytes below 32 become spaces. Unsupported multibyte runs become a gap after existing text. Decoding stops at a malformed or incomplete sequence or insufficient output space. The helper is meant for labels, never for validating identifiers, credentials or command names. Use `textEquals` or `matchBytes` for exact matches.

## Generated calls and limits

- Each `Uint8Array` parameter becomes `const uint8_t *` and `size_t`. The caller owns the memory and supplies the actual readable byte count. Each numeric argument becomes `uint32_t`.
- Numeric and boolean readers return `uint32_t` and `bool`. An out-of-bounds integer read, a nonempty null span or a checked addition exceeding `UINT32_MAX` returns zero or false. Zero can also be valid data. Check framing separately if that distinction matters.
- A string reader appends `char *out, size_t capacity` to the input arguments and returns a boolean. Supply a separate writable buffer with capacity including the terminator. The boolean indicates a valid destination and input span. Valid but truncated display text can still succeed.
- Use up to eight parameters, at least one byte span, up to 24 statements including the final return, and at most 160 expression nodes. Local bindings are scalar `const` declarations. String results must directly return `latinText`.
- Use unsigned literals, byte span `.length`, addition, bitwise `&`, numeric comparisons (`===`, `!==`, `<`, `<=`, `>`, `>=`), boolean `&&`, `||` and conditional expressions. Give both branches of a conditional the same scalar type. Unselected branches do not read bytes.
- Keep packet acquisition, assembly across callbacks, concurrency and hardware writes in the device adapter. Passing partial spans to the reader does not store or append them.

Run `node --test tests/packet.test.cjs` to compile the generated sample with C99 and C++17, check library selection and verify diagnostics.
