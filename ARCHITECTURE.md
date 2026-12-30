# Architecture and roadmap

## Design

HTML/CSS subset -> parser + validated intermediate tree -> code generator (LVGL C) / preview renderer.
The CLI, extension and MCP use the same compiler, so language support and validation stay consistent. Target compatibility starts with LVGL 9.1 (CrowPanel ESP32-S3), but the generated UI must remain independent of board drivers.

## Roadmap

1. **Compiler foundations**: replace experimental parser with a robust tokenizer/AST; source locations; diagnostics; schema; deterministic generated code; C compile CI against LVGL 9.1.
2. **Portable layout**: flex/grid mapping, percentages, responsive sizes, more widgets, theme tokens, image/font conversion, reusable components and multi-screen project model.
3. **Vanilla TypeScript authoring**: typed UI builder and declarative reactive state, bounded event/action expressions. Compile supported AST forms to C functions. Explicitly reject dynamic eval, browser APIs, arbitrary async/DOM/network access. Keep user-owned native handlers separate from generated files.
4. **Simulator**: same LVGL-generated code compiled with SDL2 (or WASM) for pixel-accurate previews, input events and screenshot tests. Add desktop encoder emulator and ESP32 hardware validation.
5. **Editor tooling**: syntax diagnostics, completion, component palette, optional visual editor, inspector, native simulator panel, VSIX packaging and release automation.
6. **MCP**: migrate to official SDK and supported protocol versions, typed tool schema, structured diagnostics, project-aware tools with scoped writes, simulator screenshots, layout checks. Keep code execution behind explicit control.
7. **Hardware targets**: Arduino and ESP-IDF examples, board adapters, profiling and memory budgets. First real device: Elecrow CrowPanel 2.1-inch round 480x480.

## Non-goals

A browser engine on ESP32, unrestricted JavaScript-to-C compilation, or exact CSS specification compatibility. Do not silently downgrade unsupported features.
