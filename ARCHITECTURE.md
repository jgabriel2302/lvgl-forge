# Architecture and roadmap

## Design

JSX/TSX modules or HTML with optional .forge.html modules → source trees → component expansion and validated styles → shared widget tree → LVGL C and an HTML preview. src/hooks.cjs parses a bounded set of state transitions. src/channels.cjs defines the named integer input API. Firmware publishes values per screen on the LVGL thread and presentation remains in UI components. src/effects.cjs validates interval setup, dependency guards and cleanup. Component expansion assigns per-instance slots and relocates timer references. JSX child conditions and variant switches share the same branch expansion in src/templates.cjs. Visibility conditions belong to branch roots and are updated when their boolean slots change. src/interactive.cjs emits LVGL callbacks and a fixed preview interpreter with a CSP hash.
src/jsx.cjs reads the TypeScript syntax tree without evaluating the source. src/states.cjs maps CSS interaction feedback to LVGL selectors. Application projects own every PascalCase component in their components/ directory. src/templates.cjs resolves project templates and slots. src/primitives.cjs validates lowercase primitives. Keep application-specific geometry, names, states and styling in project markup. CLI and VS Code supply a local module loader. MCP supplies an in-memory lookup. The compiler never imports JavaScript from markup.
The CLI, extension and MCP use the same compiler, so language support and validation stay consistent. Target compatibility starts with LVGL 9.1 (CrowPanel ESP32-S3), but the generated UI must remain independent of board drivers.

## Roadmap

1. **Compiler foundations**: replace experimental parser with a robust tokenizer/AST; source locations; diagnostics; schema; deterministic generated code; C compile CI against LVGL 9.1.
2. **Portable layout**: flex/grid mapping, percentages, responsive sizes, more widgets, theme tokens, image/font conversion, component-local styling and a multi-screen project model.
3. **Vanilla TypeScript authoring**: typed UI builder and declarative reactive state, bounded event/action expressions. Compile supported AST forms to C functions. Explicitly reject dynamic eval, browser APIs, arbitrary async/DOM/network access. Keep user-owned native handlers separate from generated files.
4. **Simulator**: same LVGL-generated code compiled with SDL2 (or WASM) for pixel-accurate previews, input events and screenshot tests. Add desktop encoder emulator and ESP32 hardware validation.
5. **Editor tooling**: syntax diagnostics, completion, component palette, optional visual editor, inspector, native simulator panel, VSIX packaging and release automation.
6. **MCP**: migrate to official SDK and supported protocol versions, typed tool schema, structured diagnostics, project-aware tools with scoped writes, simulator screenshots, layout checks. Keep code execution behind explicit control.
7. **Hardware targets**: Arduino and ESP-IDF examples, board adapters, profiling and memory budgets. First real device: Elecrow CrowPanel 2.1-inch round 480x480.

## Non-goals

A browser engine on ESP32, unrestricted JavaScript-to-C compilation, or exact CSS specification compatibility. Do not silently downgrade unsupported features.

## Static lengths and simulated input

The style cascade resolves inherited custom properties and content boxes during depth-first expansion. src/css.cjs parses a bounded numeric expression grammar. Both emitters consume the same pixel values. Mixed button captions become real label nodes, so updating a state binding preserves sibling icons and their order. The extension requests the optional simulator from preview(). src/peripherals.cjs is serialized into the fixed hash-authorized script and sends events to the existing swipe, click and integer channel paths.

src/paints.cjs validates scene palette references and emits shared color tables. Each screen keeps its own target pointers. Gradients use LVGL style properties and CSS backgrounds without raster assets.

## Application IR in 0.40

The JSX reader passes bounded application statements to src/application.cjs. It checks scalar types, builds expression trees, and resolves relative named exports without executing modules. Template expansion allocates a contiguous slot range for each instance. Linking relocates slots and continuation IDs, resolves input channels and groups store fields by module and export. The native backend in src/application-c.cjs emits typed operations within ui.c. The preview interpreter in src/application-preview.cjs consumes the same serialized IR under the existing CSP hash. Neither backend requires a board-specific import.

Native work is initiated through callbacks. Each service method owns a pending token per screen and a pair of success and error continuations. Method signatures are checked at link time. Tokens are cleared before calling a cancellation callback, and stale completions cannot commit state. The preview also stops scheduled mock publications for a cancelled token. The owner cancels outstanding work and frees timers and animations during teardown. The application supplies persistence and device drivers. Mapped list templates allocate a fixed-size pool in both backends. Scroll events change row offsets and reposition that pool over a transparent scroll extent.

Run tests/native/check.sh with LVGL_ROOT and LVGL_LIB set to a compatible 9.1 build. The application fixture covers persistence, encoder input, timers, service replacement, cancellation and completion. The hooks fixture also compiles with warnings treated as errors.
