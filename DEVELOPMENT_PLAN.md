# Device Forge development plan

## Project boundary

Forge owns the compiler, CLI, extension, MCP server and reusable primitives. Application workspaces own their entry file, template modules, build tasks and generated output. Keep examples and tests independent of external project directories.

The CLI accepts a directory containing index.html or an individual source file. Test project builds from an unrelated working directory. Next, improve diagnostics with module locations and editor completion for props and variants.

## Baseline review

| Area | Finding | Impact |
| --- | --- | --- |
| src/compiler.cjs | Shared parser, style resolution, C emitter and browser renderer. One screen, absolute positions, simple selectors. | Keep one language contract across clients. A full parser rewrite can wait. |
| src/cli.cjs | validate, preview and compile read files. Compile overwrites output without prompting. | Keep a dedicated build directory per example. |
| src/extension.cjs | Live preview follows the selected document. Export confirms overwrites. An invalid edit replaces the entire preview with an error. | Preserve the last successful render and add diagnostics. |
| src/mcp.cjs | Three tools take markup in memory. Tool errors are text. | Reuse compiler diagnostics and verify parity with the CLI. |
| package.json and .vscode | Node 18+, CommonJS, no runtime npm packages. F5 starts the development host. | Keep the local build task independent of extension installation. |
| tests | Original tests cover the example, invalid input, escaping and MCP. | Add an edit-to-export test now. Add native and editor checks separately. |

## Ordered backlog

### 1. Make editing predictable — next development session

- [x] Fix closing tags for h1 and h2. Both tag patterns now accept digits. Test both headings and a mismatched pair.
- [x] Resolve background:transparent in cascade order. A transparent button must override its default blue. Test both declaration orders, inline overrides and LV_OPA_TRANSP in C.
- [ ] Retain source offsets while parsing. Report line and column in CLI, MCP and VS Code. Keep the last valid preview visible with a stale indicator until the error clears.
- [ ] Exercise F5, switching documents, panel disposal, canceling export and declining overwrite in the development host.

Exit when a malformed edit identifies the offending location and correcting it updates the same panel without reopening it.

### 2. Verify native output — before device integration

- [ ] Pin LVGL v9.1.0 in CI. Compile both examples as C99 with Montserrat 20 and 24 enabled. Disable one required font in a negative test and verify the diagnostic.
- [ ] Link a desktop LVGL simulator with a 480 × 480 display. Compare text metrics, button alignment, clipping and colors with the browser. The browser uses Arial and a circular mask. The C emitter relies on the target display for the physical shape.
- [ ] Simulate a tap and verify that the registered handler receives timer.start once. Check memory cleanup across screen recreation.

Exit when the simulator displays the complete panel and emits the action. Local Clang object compilation against the 9.1.0 headers passed for both examples. The optional native test links both component examples and verifies objects and synthetic events. Pixel rendering and physical touch remain pending.

### 3. Firmware integration

- [ ] Generate stable references for named widgets so applications can update them without editing generated files.
- [ ] Document a board-independent integration contract for display, touch, fonts and action callbacks.
- [ ] Verify on a physical target and record touch accuracy, edge clipping, response time and memory use.

### 4. Expand authoring after the first device loop

Prioritize component-local styling and layout checks for circular displays. Add flex or grid when a second layout needs them. Defer a drag-and-drop editor, TypeScript compilation, multi-screen navigation and broader MCP changes until a concrete workflow requires them. See ARCHITECTURE.md for the longer roadmap.
