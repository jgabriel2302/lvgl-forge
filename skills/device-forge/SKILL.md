---
name: device-forge
description: Create, validate and compile Device Forge TSX or JSX projects for LVGL. Use for starter projects, local previews, compiler diagnostics and firmware integration.
---

Find the project root using device-forge.json or lvgl-forge.json. Inspect the entry and configuration before changing files. Prefer the installed project CLI. Run device-forge init --help before scaffolding in an empty directory.

Validate with device-forge validate . --json and run npm run typecheck when available. Run device-forge build . and inspect generated/ui.c, ui.h and preview.html. Edit source files instead of generated output. Enable the fonts reported by the compiler in the LVGL build.

Use device-forge dev . --port 0 for a loopback preview. Stop the server after testing. Distinguish preview observations from native tests. Review firmware argument arrays before verification. Only upload with explicit authorization and an identified serial port.
