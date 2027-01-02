# Compatibility

## Versioning policy

Within 1.x, the documented compiler entry points, project keys, CLI commands and documented TypeScript library signatures remain source compatible. Additive features use minor releases. Fixes may reject previously accepted invalid input. Breaking changes to supported source require a major version and a migration guide.

Regenerate the entire output directory from the same source version when upgrading. Treat the parsed tree, native helper names, generated file layout and diagnostic wording as implementation details. Keep application code outside generated files. The portable task wrappers require C++17. Pin the framework and toolchain while qualifying hardware.


This page describes the interfaces checked by `tests/release-contract.test.cjs` for Device Forge 1.0. Existing LVGL Forge projects do not need to rename their project file.

## Project files

Place the project file beside `index.tsx`, `index.jsx` or `index.html`. Both names use the same format.

| Files present | File used |
| --- | --- |
| `device-forge.json` | `device-forge.json` |
| `lvgl-forge.json` | `lvgl-forge.json` |
| Both | `device-forge.json` |
| Neither | None. The entry still validates and compiles. |

When both files exist, they are not merged and `lvgl-forge.json` is not read. An invalid `device-forge.json` is an error, with no fallback to the older file. Diagnostics name the file in use.

To migrate, rename `lvgl-forge.json` to `device-forge.json`. The contents can stay the same:

```json
{ "peripherals": [] }
```

## Compiler API

```js
const { compile, preview } = require('device-forge');

const result = compile(source, loadModule, filename, options);
const html = preview(result.root);
```

Only `source` is required. `loadModule` receives a project-relative file name and returns its text, or `undefined` if the file does not exist. `compile` throws an `Error` for unsupported input.

| Result | Contents |
| --- | --- |
| `root` | Parsed screen to pass to `preview`. Its internal structure is not a stable interface. |
| `code` | Text of `ui.c` |
| `header` | Text of `ui.h` |
| `fonts` | Montserrat sizes to enable in LVGL, unique and in ascending order |
| `actions` | Unique action names passed to the handler |

`preview` returns a complete HTML document. It approximates the screen and does not run LVGL.

Generated headers keep `forge_create_screen`, `forge_set_action_handler` and `forge_action_handler_t`. Call these from firmware instead of relying on local names or formatting in `ui.c`.

## CLI validation

```sh
device-forge validate path/to/project --json
```

A valid project exits with status 0 and writes JSON to stdout:

```json
{ "valid": true, "fonts": [], "actions": [] }
```

An invalid project exits with status 1, leaves stdout empty and writes `{ "error": "..." }` to stderr. Do not match the full error text in scripts, since the wording may change. The `lvgl-forge` command is an alias for `device-forge`.

## Checking the contract

```sh
node --test tests/release-contract.test.cjs
```

These tests do not compile the generated C against LVGL or run it on a device.
