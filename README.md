# LVGL Forge

**Experimental v0.1.0** — a VS Code extension, CLI and MCP server that translate a deliberately restricted HTML/CSS language into native LVGL 9.1 C code. The goal is to make embedded GUI development approachable to web developers and coding agents, without embedding a browser in the device.

## Quick start (macOS, Windows, Linux)

Install Node.js 18+ and VS Code. No npm dependencies are required for the prototype.

```sh
npm test
npm run compile:example
```

Open `examples/generated/preview.html` in a browser to see the approximate preview. The generated `ui.c` and `ui.h` are written beside it.

In VS Code, open this folder, press F5 to launch the Extension Development Host, then open `examples/mini-agent.html`. Use the command palette:

- **LVGL Forge: Open Preview** — live static preview with errors on invalid syntax.
- **LVGL Forge: Compile to C** — choose an output directory; confirms before replacing existing output.

## Example

```html
<style>
  .caption { left: 100px; top: 100px; color: #FFFFFF; }
  button { left: 160px; top: 330px; width: 160px; height: 50px; }
</style>
<screen width="480" height="480" shape="round">
  <label class="caption">Hello LVGL</label>
  <button data-action="agent.start">Start</button>
</screen>
```

This is Forge markup, not unrestricted browser HTML. Start with one <screen>. Supported children: div, button, label, span, p, h1, h2. Use quoted attributes and matching closing tags. CSS includes simple tag, class and ID selectors, inline styles, integer pixel positions/sizes, #RRGGBB colors, radius, border, padding, text alignment and even Montserrat font sizes 12–48. No arbitrary HTML scripts or CSS expressions are executed. This release intentionally rejects unknown properties instead of silently ignoring them.

## Firmware integration

The generated C source is device-independent and expects an initialized LVGL 9.1 display and input driver. Keep your vendor-specific initialization, enable the listed Montserrat fonts in lv_conf.h and call:

```cpp
#include "ui.h"

static void on_action(const char *action) {
    Serial.println(action);
}

void show_forge_ui() {
    forge_set_action_handler(on_action);
    lv_screen_load(forge_create_screen());
}
```

Run the existing LVGL tick and timer handling as before; create/update LVGL objects on the LVGL task or while holding the appropriate lock. Copy the generated C and header into an Arduino sketch only after backing up its working UI. This example does not include display or Wi-Fi drivers.

## MCP integration

The server runs over stdio and implements an experimental subset of the session-based MCP protocol (through 2025-11-25). It only accepts source text and returns results in memory. It never writes files or executes source. For VS Code, add a workspace `.vscode/mcp.json`:

```json
{
  "servers": {
    "lvgl-forge": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/src/mcp.cjs"]
    }
  }
}
```

For clients using TOML, such as Codex, configure a local server with command node and an absolute path to src/mcp.cjs.

Available tools:
- lvgl_validate: report required fonts and action names.
- lvgl_compile: return ui.c and ui.h.
- lvgl_preview: return static HTML preview.

## Current limitations

This is a proof of concept, not a released Marketplace extension. The compiler tests run in Node; actual LVGL C compilation, simulator and physical ESP32 testing remain pending. The browser preview is approximately styled, not pixel-identical and does not execute events. Only absolute pixel layout, one screen and basic widgets are supported. JavaScript/TypeScript behavior compilation, reusable components, flex/grid, multi-screen navigation, native rendering and animation are roadmap items. No browser DOM runtime will be embedded.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the development roadmap.
