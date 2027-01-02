# Device Forge

**A TypeScript framework for embedded interfaces.** Build screens, services and interactions in TSX, try them in VS Code, and compile them to native C for LVGL 9.1. The device runs the generated code without a JavaScript engine or browser.

[Get started](docs/wiki/Getting-started.md) · [Wiki](docs/wiki/Home.md) · [Service API](docs/services.md) · [Examples](examples) · [Contribute](CONTRIBUTING.md)

## Device Forge 1.0

| Build step | Guide |
| --- | --- |
| Connect a typed task to GPIO, PWM, ADC, I²C or SPI | [Hardware SDK and board profiles](docs/hardware.md) |
| Run a periodic worker with a stack budget | [FreeRTOS and cooperative scheduling](docs/scheduler.md) |
| Install local TSX components with integrity checks | [Components](docs/components.md) |
| Capture native LVGL frames from the CLI or VS Code | [Simulator](docs/simulator.md) |
| Upgrade an existing project | [Compatibility](docs/compatibility.md) |

The ESP32-S3 environment supports managed firmware builds. The Uno and Pico profiles cover drivers and require external build tools. See the [walkthrough](docs/wiki/Device-Forge-1-0.md) for a complete example.

## Install 1.0.1

- Install the [CLI](https://www.npmjs.com/package/device-forge) with `npm install --global device-forge@1.0.1` or `brew install jgabriel2302/tap/device-forge`.
- In VS Code, run `code --install-extension jgabriel2302.device-forge` or download the VSIX from the [GitHub release](https://github.com/jgabriel2302/device-forge/releases/tag/v1.0.1).
- See the [wiki](https://github.com/jgabriel2302/device-forge/wiki) for setup and [compatibility](docs/compatibility.md) for existing projects.

## Create a project

Use Node.js 18.3+ and a package manager.

```sh
npm create device-forge@latest my-device -- --template dashboard --target simulator --language tsx
cd my-device
npm install
npm run dev
```

You can also use `pnpm create device-forge my-device`, `yarn create device-forge my-device` or `bun create device-forge my-device`. Use the same manager to install and run scripts. To use an existing installation, run `device-forge init my-device`.

| Starter | Example |
| --- | --- |
| `blank` | Toggle a button on a 320 × 240 screen |
| `dashboard` | Set a level with buttons and an arc |
| `smartwatch` | Start and pause a timer on a 480 × 480 round screen |
| `media-player` | Switch between sample tracks with local playback state |

Choose TSX or JSX. Target profiles provide integration instructions for the local simulator, LVGL, ESP32-S3, RP2040 and STM32. Board pins, display drivers and flashing commands belong to your firmware project. Templates contain no device credentials or network clients.

| Command in a new project | Result |
| --- | --- |
| `npm run dev` | Loopback preview with reload and last valid output on errors. Pass `-- --port 0` for a free port. |
| `npm run check` | Validate the supported language and project configuration |
| `npm run typecheck` | Check TSX against the starter declarations from `device-forge/types` |
| `npm run build` | Emit C, headers and standalone HTML under `generated/` |
| `npm run verify` | Generate code and run the project's firmware verification command |
| `npm run upload -- --port PORT` | Verify, then upload on the explicitly selected serial port |

Review firmware commands before using verify or upload. Both execute programs defined in the project manifest. Run `npx device-forge doctor .` for project details. Use `--json` in automation and `--dry-run` to check a build or upload without writing or executing firmware commands. The package also exports `compile`, `parse` and `preview` and installs the `device-forge-mcp` stdio server.

See [release instructions](docs/releasing.md) for testing unpublished tarballs and preparing a release.

## Managed ESP32-S3 builds (1.0.1)

On macOS or Linux (x64 or arm64), install Node.js 18.3+, curl, tar and unzip. Start with Device Forge 1.0.1 or a checkout of this version. No Arduino IDE, system Arduino CLI, sketchbook or PlatformIO installation is required.

```sh
device-forge init my-board --target esp32-s3 --template dashboard --yes
cd my-board
device-forge install
device-forge doctor
device-forge build --offline
```

The starter builds a real firmware image with LVGL 9.1.0, 4 MB flash and disabled PSRAM. Edit Device.ino to initialize the physical display and input drivers. Until then the sketch runs without displaying the UI. The generated TSX or JSX is also available in the browser via `device-forge dev`. Use `compile` to generate only C and HTML. For managed devices, `build` and `verify` generate those files, run the optional preparation command, then compile a board image. Only run these commands on trusted projects.

In VS Code, run **Device Forge: Install Device Environment** in a trusted workspace. Verify and Upload also install missing dependencies after confirmation. The extension requires Node on PATH for project scripts. Existing projects with `firmware.verify` and `firmware.upload` keep their command arrays. Choose either that interface or the managed `device` profile.

Example manifest for an ESP32-S3 with 16 MB flash, octal PSRAM and an existing dual-app layout:

```json
{
  "target": "esp32-s3",
  "device": {
    "platform": "espressif32",
    "board": "esp32-s3-devkitc-1",
    "framework": "arduino",
    "core": "3.3.8",
    "flash": "16MB",
    "psram": "opi",
    "partitions": "app3M_fat9M_16MB",
    "application": "app0",
    "output": "build",
    "sketch": "build/Device",
    "prepare": ["node", "prepare.cjs"],
    "lvConfig": "lv_conf.h"
  },
  "dependencies": { "lvgl": "9.1.0" }
}
```

Paths are relative to the UI directory. The preparation command stages the Arduino sketch, generated modules and board files before the compiler runs. Select flash from 4MB, 8MB and 16MB and PSRAM from disabled, qspi and opi. Supported partitions are default and app3M_fat9M_16MB. The bundled catalog pins Arduino CLI 1.6.1, the Espressif core, Xtensa toolchain, esptool, OpenOCD, GDB and Arduino discovery tools. It also supports GFX Library for Arduino 1.6.7, Adafruit BusIO 1.16.2, Adafruit CST8XX Library 1.1.1 and PCF8574 library 2.3.7. Declare each dependency explicitly, including transitives. Unknown versions fail validation.

The manager checks SHA-256 against [the bundled catalog](src/esp32s3.lock.json) before unpacking official Arduino and Espressif downloads. Tools are shared under `~/.device-forge` or `DEVICE_FORGE_DATA`. Library directories are keyed by versions and LVGL configuration. Allow about 2.5 GiB plus build output for a full installation on Apple Silicon. Keep the cache for offline installation. Run `device-forge install --offline` to disallow missing downloads. Use `--dry-run --json` for planning. To recover a damaged installation move the affected directory reported by doctor aside and reinstall.

- `device-forge monitor --port /dev/ttyACM0` opens a serial monitor at the configured telemetry baud rate (default 115200).
- `device-forge debug` starts the local OpenOCD server for built-in USB JTAG. Use the GDB path from doctor and the ELF under the configured output's bin directory.
- `device-forge upload --port /dev/ttyACM0` rebuilds and writes only the application. Substitute the actual device port. Upload is opt-in via `application: "app0"` and requires an already provisioned board with the matching 16 MB layout. The tool checks the local partition CSV and image size (offset 0x10000, capacity 0x300000). It does not read the live partition table or select an active OTA slot. There is no initial provisioning or flash erase command.

## Try it from source

From a checkout with Node.js 18.3 or later, run

```sh
npm ci
node src/cli.cjs compile examples/level.tsx examples/generated
```

Open `examples/generated/preview.html`. Adjust the level, reset it and inspect the generated `ui.c` and `ui.h`. The [source](examples/level.tsx) fits in a single file.

## What you can build

| Layer | What you write | What Device Forge provides |
| --- | --- | --- |
| Interface | TSX components, styles, routes and gestures | Interactive preview and LVGL widgets |
| Application | Services, typed state, effects and preferences | Static dependency resolution and native event handlers |
| Devices | Peripheral declarations and typed capabilities | Input simulation, bindings and USB telemetry |
| Tooling | A project manifest and firmware commands | VS Code, CLI and MCP tools sharing one compiler |

### A service in a screen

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

The counter needs no handwritten C. On a device, the board supplies display and input drivers and a storage callback for durable preferences. The framework accepts a checked subset of TypeScript, JSX and CSS. Existing Forge HTML projects remain supported.

**v1.0.1** · [MIT license](LICENSE) · [Report an issue](https://github.com/jgabriel2302/device-forge/issues/new/choose)

## Service classes

Declare [ForgeService](docs/services.md) in a TSX screen or a named service module. Bind its state and methods with `useService`. The [single-file example](examples/level.tsx) covers constructor injection, onInit, typed actions and persistent fields. For hardware, use a shared board adapter and typed capabilities. Legacy static services, definePolicies and importNative remain supported.

## Application tasks

Use [forge:tasks](docs/tasks.md) for bounded TypeScript functions that call device adapters. Imported tasks compile into a project-specific C++17 header. Projects without tasks omit the header.

## Verify and upload in VS Code

Open **Device Forge** on the Activity Bar. Drag the section headers to reorder them, click to collapse, or drag a divider to resize.

| Section | Actions |
| --- | --- |
| USB Ports | Select a port or refresh the list. The header shows the selected port. |
| Interface | Open Preview, Verify UI, Compile to C |
| Firmware | Verify, Upload, Build Output |
| Debug & Telemetry | Debug, Start Debugger, USB Telemetry, Disconnect USB when connected |

Select a device in **USB Ports**. The list refreshes while visible. The check mark identifies the selected port for the current window. **Verify** on the sidebar or preview toolbar runs the configured firmware build, falling back to UI verification when no build is configured. **Upload** shows the target and commands for confirmation. **Debug** starts the VS Code launch configuration named by `"debug": { "configuration": "Native" }` in the project manifest. Without that field, Debug retains the USB diagnostics behavior. **USB Telemetry** always opens the live monitor. A native debugger uses its own probe configuration, independent of the selected serial port. For cppdbg, the named configuration can use `${workspaceFolder}/` paths on both sides of sourceFileMap to match staged sources. Stop debugging before building or uploading. Choose synchronization only when you want to exchange navigation events. **Start Debugger** uses the workspace launch configuration and requires a suitable debugger extension and hardware. **Build Output** shows the most recent build log.

Use **Device Forge: Verify UI** (check mark) to validate the current interface and preview with unsaved edits, without writing files. **Device Forge: Verify Firmware** runs a project-defined build on disk. **Device Forge: Upload to Device** (cloud arrow) prompts for a USB port, shows the commands for confirmation, builds, and flashes only after a successful build. Save the project first. See Output → Device Forge for logs.

For externally managed projects, add the following property to the project manifest and adapt both programs to the target board.

```json
{
  "firmware": {
    "verify": ["sh", "../build.sh"],
    "upload": ["sh", "../upload.sh", "{port}"]
  }
}
```

The first array entry is the executable. The remaining arguments are passed literally from the UI directory. The build script must regenerate the UI and compile the current firmware. Upload is optional and requires one standalone `{port}` argument. Only approve trusted scripts. Their permissions and flash layout depend on the project. Commands never run on project open or preview. USB selection uses local macOS or Linux serial ports. An active Forge monitor on the chosen port pauses for upload and resumes afterwards. Close other serial monitors before uploading.

## Moving from LVGL Forge

Install the Device Forge VSIX in place of the old extension to avoid duplicate task providers.
Use `device-forge.json` for new projects. If both files exist it takes precedence over
`lvgl-forge.json`. Existing projects keep working with their original file, explicit
`lvglForge` tasks, and `lvglForge.preview` and `lvglForge.compile` keybindings.
New commands and tasks use `deviceForge`. Run `npm link` from the checkout to install
both `device-forge` and its `lvgl-forge` alias, or run `node src/cli.cjs` directly.
For example, run `device-forge validate .` or `device-forge compile .` from a UI folder.
The LVGL target, generated C interface and MCP tool names remain compatible.

## Quick start (macOS, Windows, Linux)

Install Node.js 18.3+ and VS Code. Run npm ci in the Forge checkout to install the TypeScript parser for CLI use.

```sh
npm test
npm run compile:example
```

Open `examples/generated/preview.html` in a browser to see the approximate preview. The generated `ui.c` and `ui.h` are written beside it.

## Installed VS Code extension

Run `npm run vsix` in the Forge checkout to package the extension, then install the VSIX in VS Code. The installed extension includes its compiler. No separate Node process or Forge checkout is required to preview or export.

Open a trusted local project folder containing index.tsx, index.jsx or index.html. Add device-forge.json at its root to enable project mode.

```json
{ "autoPreview": true }
```

- The entry and preview open side by side. Set autoPreview to false for manual opening. **Device Forge: Open Preview** reopens the panel.
- Edit the entry or project-local modules. Unsaved changes refresh the preview. Errors appear in Problems and above the last valid render. JSX syntax errors include the module and position. Other errors may point to the entry file.
- Click **Device Forge Build** in the status bar or run **Device Forge: Compile to C** to export the entire project into generated/. Confirm before overwriting. With no marker, the commands operate on an individual HTML file and ask for an output directory.
- To make **Run Build Task** use the bundled compiler, add this .vscode/tasks.json in the UI project. VS Code may save edited files when running a task.

```json
{
  "version": "2.0.0",
  "tasks": [{
    "label": "Build UI",
    "type": "deviceForge",
    "group": { "kind": "build", "isDefault": true },
    "problemMatcher": []
  }]
}
```

## Standalone UI projects

Keep application sources in their own directory outside this repository. A project has one entry file, any local modules it imports and a generated/ directory owned by the build. No project registration is required. From the Forge checkout run

```sh
node src/cli.cjs validate ../my-ui
node src/cli.cjs compile ../my-ui
```

The default outputs are ../my-ui/generated/ui.c, ui.h and preview.html. Rebuilding replaces those files. The CLI still accepts a single HTML file and an explicit destination. Open the entry file for live preview in the extension.

## Application logic in TSX

Open [examples/application](examples/application) as a standalone folder. Rotate the simulated encoder, press Apply and open Developer tools → Service to resolve or reject the operation. Press Cancel to invalidate the outstanding token. Run `node src/cli.cjs compile examples/application` to generate ui.c, ui.h and preview.html. The same compiler powers VS Code and MCP.

```tsx
const [level, setLevel] = useStorage('level', 50);
const doubled = level * 2;

function adjust(delta: number) {
  const next = Math.max(0, Math.min(100, level + delta * 5));
  if (next === level) return;
  setLevel(next);
  dispatch('device.level', next);
}

useEncoder('dial', { onRotate: adjust });
```

### Language and execution

- Use named imports from relative .ts files under the entry directory. A .ts module can import other local modules and export named functions, stores or service contracts. Imported declarations are analyzed as data. Use tsc for full TypeScript diagnostics. See [editor declarations](examples/application/forge.d.ts).
- Declare named component handlers for button onClick, physical button events and onRotate. Handler bodies support const, let, local assignment, if/else, switch with explicit break or return, early return, setters, dispatch and navigation. Pure helper functions return a single expression. Recursion, loops, arbitrary JavaScript, promises outside the supported service grammar and DOM access are excluded.
- Arithmetic uses saturated signed 32-bit integers. Division truncates toward zero. Division and remainder by zero yield zero. Math.min and Math.max accept two integers. Math.round receives an already integral value. Strings in application state and expressions are limited to 95 UTF-8 bytes.
- Declare a flat object with useState and update named fields with a literal patch. Import a createStore record and call useStore in multiple components to mirror field writes within a screen. Use store.set({ field: value }) inside a handler. Ordinary local slots stay instance-specific. Operations execute in source order. Computed bindings refresh after a handler completes. There is no React scheduler.
- A parameterless use-prefixed function may group declarations and bindings. It may return a shorthand object whose names must all be destructured unchanged. Names expand in the consuming component, so avoid collisions. Encoder and hardware button registration still belongs to the entry component.
- useMemo(() => expression, deps) lowers to a derived expression evaluated on refresh. Its expression must be pure. useRef(initial) exposes a scalar current field. useDebounce(value, ms) accepts a boolean or integer slot. useAnimation(value, ms) follows a numeric slot using LVGL animation and requestAnimationFrame in the preview.
- useEffect(callback, [dependencies]) schedules supported commands on the next timer tick after a dependency changes. useFocusEffect('/path', handler) runs on route entry. useTimeout and useInterval take a callback, integer delay in milliseconds and optional dependencies. A useEffect with a single setTimeout and matching clearTimeout cleanup is also supported. Intervals and timeouts are released with their screen. General user-defined cleanup functions are outside this subset.
- Bounds include 128 slots per screen, 32 application timers, 16 numeric animations, 128 handlers and 64 handler locals per source component. Timers use 10 to 3,600,000 ms and numeric animations use 16 to 60,000 ms. Oversized IR and incompatible operations produce diagnostics.

### Native contracts

The generated header exposes callbacks. Run all generated APIs on the LVGL thread. Keep network and hardware work on native workers and deliver completed values back on the UI thread.

| Binding | Use |
| --- | --- |
| forge_bind_dispatch | Receive named commands and existing form submissions |
| forge_bind_delta | Receive named integer commands including computed absolute values |
| forge_bind_services | Register asynchronous request and cancellation callbacks |
| forge_resolve | Complete the current token with success and a signed integer value |
| forge_bind_storage | Restore and persist integer or boolean preferences |
| forge_bind_text_storage | Restore and persist bounded UTF-8 preferences |

Declare methods in a relative .ts module with defineService, for example `export const storage = defineService('storage', { count: command<void, number>(), remove: command<number, boolean>() })`. Inputs accept void, boolean or integer and outputs accept boolean or integer. Native booleans use 0 and 1. A named async handler ends in try/catch with an optional finally. Start the try block with a typed awaited result. Up to eight sequential awaits can share the continuation chain. Use the [example](examples/application/index.tsx) as a template. Up to 32 methods can run independently on a screen. Replacing a request for the same method invalidates the previous token. Use cancelRequest(storage.count) for one method or cancelRequest() for all pending requests. Deleting a screen cancels every outstanding request. Named onShow and onHide handlers run when the enclosing route or conditional becomes active or inactive. Bind the native service callbacks before opening the first route. Cancellation skips both continuations. Clear any pending UI indicator in the cancel action. Native adapters must stop delivering completions after screen destruction. A token only identifies a request on a live screen. Channels carry structured lists separately.

Storage adapters receive a key and a write flag. On read, fill the provided buffer and return true if a value exists. On write, copy the new value and schedule persistence in board code. Returning false rejects the update for all slots sharing the key. Group flash commits in the adapter and report errors through a channel. Preview persistence uses localStorage when available. Reserve this API for preferences. Keep passwords in dedicated native services.

### Recycled lists

```tsx
const rows = useChannel('messages', { type: 'list', capacity: 32 });
const form = useForm(rows, { readOnly: true, pageSize: 5 });

<div scroll="vertical" style="width:300px;height:240px">
  <list form={form} left={0} top={0} width={300} rowHeight={72} gap={8}>
    {rows.map(item => (
      <div>
        <label>{item.label}</label>
        <label style="top:32px">{item.detail}</label>
      </div>
    ))}
  </list>
</div>
```

Use a dedicated fixed-height viewport. The map callback returns one plain div containing row children. The list supplies each card's style and geometry. pageSize specifies the object pool and must cover the visible rows plus one. The channel retains up to its declared capacity. Use const count = rows.length to read the current number of records regardless of scroll position. Replacing the list resets the scroll position. This form supports fixed-height read-only rows. Existing editable forms retain their paging controls.

### Developer tools

Open **Device Forge: Open Preview** in VS Code. The canvas sits to the left of **Developer tools**. Expand **Peripherals** at the top of the sidebar to simulate the inputs declared by your project while inspecting state or USB telemetry. Scroll the sidebar independently. **Tools** toggles the sidebar and opens it as a drawer in narrow windows (Escape closes it).

Use **Fit** for automatic sizing, **−** and **+** for manual zoom, or click the percentage for 1:1. Ctrl/Cmd + wheel zooms over the canvas. Drag with Space held or with the middle mouse button to pan. Normal drags still simulate touch. The extension remembers the zoom, sidebar, peripheral section and active tab across source refreshes. The exported HTML and C firmware exclude this panel. Test changes stay local to the preview.

| Tab | Workflow |
| --- | --- |
| State | Search by name and change scalar slots or channels. Shared fields update together. Computed values, device availability and list counts are read-only. |
| Event | Filter the last 120 events, pause the display or clear it. Includes button and encoder input, routes, actions, commands, channel names and service tokens. Form submissions and channel contents are omitted. |
| Service | Choose Project, Manual, Success or Failure independently per method. Set an integer or boolean response. Resolve and Reject target only the current pending token. |
| Network | Add 0–60,000 ms of latency and 0–100% failure probability to typed service calls. Offline rejects pending and new calls and cancels delayed publications. Reconnecting allows future requests. No system networking or physical radio is changed. |
| Storage | View localStorage values scoped to the entry file, edit preferences or reset one key to the declared default. The simulator never writes to the board. |
| Navigation | Inspect the current route, jump to an available path or go back through up to 50 visits. Guarded routes still enforce navigation checks. |
| Performance | Compare count, last, mean and peak synchronous update, refresh and action times. These overlap and exclude browser paint and worker time. Reset before measuring a new interaction. |
| Memory | Estimate selected 32-bit C payloads in bytes. Scalar state, channel scalars and fixed list buffers are counted separately. Widget heaps, alignment, form metadata, stacks, frame buffers and assets are excluded. |
| USB | Choose Connect USB to follow live device FPS and heap usage. Disconnect releases the serial port. |
| Component | Browse the expandable hierarchy or filter by component, widget, #id, route or file. Select a row to outline its widget, or use Select element on the canvas to reveal its row. Open TSX jumps to the widget definition. Alt-click opens it directly. Hidden branches remain inspectable without navigating. Components sharing one rendered root appear together on one row. |

For a reproducible service test, select Manual before starting an operation. Turn Offline on while the request is pending and check the rejection in Event. Turn Offline off, choose Project, and retry. A project mock can finish a request using a step such as `{"ms":300,"publish":{},"reply":{"ok":true,"value":3}}` or `"reply":{"ok":false}`. Without a matching reply the request stays available for manual completion.

### USB telemetry

Use **Developer tools → USB → Connect USB** and select the serial port on the extension host. Disconnect before uploading firmware or opening a separate serial monitor. Closing the preview or switching projects also releases the port. The reader runs on macOS and Linux with /usr/bin/python3 and the standard library. Supported device names include cu.usbmodem, cu.usbserial, ttyACM and ttyUSB. Set `"telemetry": {"baudRate": 115200}` in device-forge.json if needed. Project files cannot open a port automatically.

The USB tab keeps the last 60 samples and reports presented FPS, display timeouts during the interval, uptime, allocated and free heap, minimum free bytes since boot and largest contiguous free block. Performance and Memory also show a live summary. Device metrics include the entire firmware. A static screen may submit zero frames. Data goes stale after at least 3.5 seconds or three sample intervals, whichever is longer.

Any board can publish a newline-terminated LF1 frame once per second. Use unsigned decimal integers separated by single spaces.

```text
LF1 uptime_ms interval_ms presented_frames display_timeouts ram_used ram_free ram_min_free ram_largest psram_used psram_free psram_min_free psram_largest
LF1 11200 1000 32 0 135484 114556 113716 102388 2688056 5669520 5666552 5636084
```

Use interval deltas for frames and timeouts, milliseconds for timing, bytes for memory and four zeros for absent PSRAM. Count new frames at presentation, excluding repeated refreshes of an unchanged buffer. After a stale sample or an unexpected disconnect, the host reopens only the selected port with delays from 800 ms to 10 seconds. An explicit disconnect cancels retries. The reader discards unrelated logs and 350 ms of serial backlog.

Version 0.44 also accepts LF2 with the same fields followed by animation frame intervals and their cumulative duration in milliseconds. Use two zeros for idle. The active mean divides the sum of frame intervals by total active time for up to 60 active samples. Emit a separate LFM line before the sample for up to 20 numeric diagnostics. For example, `LFM network.rssi=-55 service.status=200`. Keep each line under 512 bytes. Optional `telemetry.labels` maps metric names to arrays of display names indexed by numeric value.

#### Optional view synchronization

```json
{
  "telemetry": {
    "sync": {
      "id": "demo-v1",
      "routes": ["/", "/menu"],
      "selection": {"route": "/menu", "state": "selected", "max": 2}
    }
  }
}
```

Choose **Sync navigation and telemetry** when connecting to a trusted device. **Telemetry only** opens the serial device for reading. A project cannot initiate the connection. Change the sync ID when changing the contract and reconnect after changing configuration. The ID checks protocol compatibility, not identity.

Both ends exchange absolute views, for example `LFS demo-v1 /menu 1` or `LFS demo-v1 / -1`. Send a snapshot on change and periodically for recovery. Selection is optional and requires one unambiguous numeric state name. The host requires live telemetry and a compatible device snapshot before sending. Remote updates apply to the canvas without echo. Firmware must independently allowlist routes and bounded indices, honor navigation guards and keep side effects outside this protocol. Routed data projects expose `forge_current_route(screen)`. Sample `forge_animation_ticks()` at flush to tag generated carousel, slide, radial and arc motion.

## JSX and TSX

The directory resolver prefers index.tsx, then index.jsx, then index.html. Use one entry per project. See examples/feedback.jsx. Each JSX or TSX module exports a single function with a single JSX return. Import default components by their exported name with explicit relative .tsx or .jsx paths. Each import is resolved from its own file. A nested component may import a sibling folder using `../icons/Play.tsx`. Paths must remain within the entry directory. Pass props as literals, bind destructured parameters, and place {children} where child elements belong.

Declare CSS using a static styles string. Use :active, :hover and :focus-visible for pressed, hovered and keyboard focus feedback on button and native widgets. State rules accept background-color, color, border-color, border-width and border-radius. The web preview uses CSS pseudo-classes. The C emitter uses LV_STATE_PRESSED, LV_STATE_HOVERED and LV_STATE_FOCUS_KEY. Firmware actions remain click events.

The TypeScript parser reads syntax only. Run tsc --noEmit in a configured UI project for type checking. Only the state and event forms below are supported. Other calls, arbitrary expressions, spreads and executable modules are unsupported. For MCP, use the existing html source field plus format set to jsx or tsx, and supply modules keyed by project-relative paths.
### Interactive components

```tsx
export default function App() {
  const [playing, setPlaying] = useState(false);
  return (
    <screen>
      <arc value={playing ? 100 : 5} />
      <button style="top:160px; width:160px; height:56px" onClick={() => setPlaying(!playing)}>
        {playing ? 'Pause' : 'Start'}
      </button>
    </screen>
  );
}
```

Forge recognizes useState without an import. Declare hooks before the return in an entry or local component. Each instance has its own state (128 slots per screen). Scalar initializers are boolean, string or signed 32-bit integer literals. Flat records use the application layer above. For editor types, add overloads to a project .d.ts file.

```ts
declare function useState(value: boolean): [boolean, (value: boolean) => void];
declare function useState(value: number): [number, (value: number) => void];
declare function useState(value: string): [string, (value: string) => void];
```

- A button accepts one inline zero-argument arrow calling one setter. Set a literal of the same type, toggle with setPlaying(!playing), or add/subtract an integer literal as in examples/counter.jsx. Arithmetic saturates at the signed 32-bit limits.
- Numeric state and channel text accepts a literal suffix, as in `<label suffix="%">{level}</label>`. The label stays centered as one string when styled with `text-align: center`. The suffix is data in both the preview and LVGL.
- Bind a whole text value on a button or text element, or bind a numeric arc value (clamped to 0–100). A boolean state can select two literal alternatives. Props can forward bindings and onClick to nested components. For an optional handler destructure onClick and forward it to a button.
- Each preview rebuild starts fresh. A hash-authorized Forge script reads escaped data and updates text or SVG. No user code runs. Native screens allocate state on creation and release it on deletion. Check for NULL on allocation failure and keep bound widgets alive until screen deletion.
- Local changes run before an optional data-action callback in LVGL. Preview clicks never dispatch firmware actions. Use named application handlers for multi-step changes and service calls. Runtime widget creation is unsupported.
### Conditional rendering

Use a boolean state or forwarded boolean prop to choose JSX children. Each alternative accepts one element or null. Use a container to group elements. See examples/conditional.jsx.

```tsx
{active ? <label>Working</label> : <label>Ready</label>}
{active && <arc value={75} />}
{!active ? <label>Idle</label> : null}
```

A prop such as `variant={active ? 'busy' : 'idle'}` can select cases in a local component that uses `<switch value={variant}>`. The compiler validates both cases and toggles all their children together. Direct JSX tests accept an identifier and optional negation. Keep a single unconditional screen root.

Both branches are created once. The preview toggles hidden and LVGL toggles LV_OBJ_FLAG_HIDDEN. Hidden branches retain local state and their interval effects remain mounted. Gate timers explicitly when needed. Both branches count toward memory and widget limits and IDs must be unique across branches.

### Animated arc progress

Add `cap="round"` to round both ends of a progress indicator in LVGL and SVG. The default `cap="butt"` keeps flat ends.

Use `<arc value={level} progressMs={160} />` to animate a bound arc. The default 0 updates immediately. Positive durations from 16 to 5000 ms animate the indicator with ease-out. New targets update the running animation in place from the visible position. The preview keeps the scheduled animation frame and LVGL retains its animation clock even when several updates arrive before refresh. Identical targets leave it running. The animation never delays the channel, the accessible value or the hardware update.

The preview interpolates the SVG dash length. LVGL sets the requested value immediately and animates the indicator end angle in degrees. Its callback is distinct from the radial size callback so the two can run together.

### Radial transitions

On a round screen, a conditional square div can animate its first arc from outside the circle to a fixed inset. Keep the div and arc the same even size with no padding, borders or arc offsets.

```tsx
{recent && (
  <div size={480} radialInset={14} transitionMs={260}>
    <arc size={480} thickness={6} value={level} />
  </div>
)}
```

The outer radius moves from 248 px to 226 px in this example. The center and stroke width stay fixed. A positive radialInset enables the effect (0 disables it). transitionMs defaults to 260 and accepts 16–5000 ms. The preview animates SVG radii. LVGL animates the size of the centered arc. A new input during exit reverses the motion from its current radius. Other children retain their geometry. Hide occurs after the exit finishes.

### Firmware channels

Use a named integer channel to receive device values without a widget reference. See examples/channel.jsx. The hook returns the latest value and a boolean indicating recent activity.

```tsx
const [level, recent] = useChannel('sensor.level', { initial: 50, timeout: 2000, previewStep: 5 });
```

Render any supported binding, for example `{recent && <arc value={level} />}`. Each publication refreshes the timeout, including repeated values. Activity starts false. When it expires, the last value is retained. Each subscriber has its own timer, released with the screen. Options are integer literals. The initial value defaults to 0 and the timeout to 2000 ms (minimum 10 ms). For TSX add this declaration to the project's .d.ts file.

```ts
declare function useChannel(name: string, options: {
  initial?: number; timeout?: number; previewStep?: number; previewMin?: number; previewMax?: number;
}): [number, boolean];
```

On the LVGL thread call `forge_publish_int(screen, "sensor.level", value)` with a live screen and signed 32-bit value. The function returns true when at least one subscriber received the channel. The API remains callable if no widgets subscribe. Keep hardware reads, writes and range enforcement in firmware. Use forge_set_action_handler for commands from the UI.

In the preview, window.forgePublishInt(name, value) injects a simulated publication. In standalone files without device-forge.json, optional previewStep assigns one channel to the wheel and Up/Down keys. Preview bounds default to 0–100. These inputs never connect to a physical device.

### Interval effects

See examples/interval.jsx for a complete example. Use an empty dependency list for continuous updates, or guard the effect with one local boolean state as shown below.

```tsx
const [running, setRunning] = useState(false);
const [progress, setProgress] = useState(1);
useEffect(() => {
  if (!running) return;
  const timer = setInterval(() => {
    setProgress(prev => prev >= 100 ? 0 : prev + 1);
  }, 150);
  return () => clearInterval(timer);
}, [running]);
```

For continuous updates omit the guard and pass []. One effect owns one interval. The callback takes no arguments and calls a numeric setter with a functional update. Supported forms are prev + step, prev - step and prev >= limit ? reset : prev + step with integer literals. The delay is a literal from 10 to 2147483647 ms. Return the matching clearInterval cleanup. Up to 32 intervals can exist per screen. Other effect bodies and dependencies are rejected.

In the preview, pausing clears the interval. In LVGL 9.1, the screen owns a timer that pauses, resets its deadline on resume and is deleted with the screen. The value survives a pause. The first update follows a full period. The firmware must supply LVGL ticks and service lv_timer_handler regularly. Actual timing depends on the event loop.

For TSX, replace the number overload above and add these declarations when the project has no DOM library.

```ts
declare function useState(value: number): [number, (value: number | ((prev: number) => number)) => void];
declare function useEffect(effect: () => void | (() => void), deps: [] | [boolean]): void;
declare function setInterval(callback: () => void, milliseconds: number): number;
declare function clearInterval(timer: number): void;
```



## Example

```html
<style>
  .caption { left: 100px; top: 100px; color: #FFFFFF; }
  button { left: 160px; top: 330px; width: 160px; height: 50px; }
</style>
<screen width="480" height="480" shape="round">
  <label class="caption">Hello LVGL</label>
  <button data-action="timer.start">Start</button>
</screen>
```

This is Forge markup, not unrestricted browser HTML. Start with one <screen>. Supported children: div, rect, arc, button, label, span, p, h1, h2. Use quoted attributes and matching closing tags or self-closing elements. CSS includes simple tag, class and ID selectors, inline styles, compile-time lengths, #RRGGBB colors, radius, border, padding, text alignment and even Montserrat font sizes 12–48. No arbitrary HTML scripts or CSS expressions are executed. This release intentionally rejects unknown properties instead of silently ignoring them.

## Project components

Keep UI components in the application folder. Forge 0.3 compiles lowercase primitives. PascalCase tags must be defined by the project. When upgrading a 0.2 screen, use lowercase screen, button and arc for native elements or import your own wrappers.

For example, create components/Meter.forge.html in a UI project.

```html
<component name="Meter" props="amount tint" default-tint="#3899FF">
  <div size="120">
    <arc size="120" value="{{amount}}" color="{{tint}}" />
    <slot />
  </div>
</component>
```

Import the file from index.html.

```html
<import src="components/Meter.forge.html" />
<screen>
  <Meter amount="70">
    <label style="left:45px; top:50px">70%</label>
  </Meter>
</screen>
```

- Import files directly from the entry using relative paths with slash separators. Each path segment accepts letters, digits, underscores and hyphens. Files end in .forge.html. Modules may contain definitions and global styles. Nested imports, parent traversal and symlink directories are rejected. MCP uses the exact same paths as keys in its modules map.
- Give each definition one root and a space-separated list of props. An attribute such as default-tint makes the prop optional. Bind whole attributes or text with {{prop}}. IDs must be unique after expansion.
- A single slot inserts caller children or its own fallback children. Use `<slot pass="size color" />` to forward defaults to direct component children declaring those props. Explicit child attributes take precedence.
- Use `<switch value="{{mode}}"><case value="on">...</case><case value="off">...</case></switch>` for static alternatives or boolean-driven variants. Unmatched values fail compilation.
- The arc primitive accepts size, thickness, value (0–100), track and color. The preview uses SVG. The generated C uses a non-interactive LVGL arc and requires LV_USE_ARC.
- Use `<div size="80" viewbox="160">` to scale direct rect children from a 160-unit square to 80 pixels. A rectangle such as `<rect box="20 30 40 60" fill="#3899FF" radius="pill" />` provides x, y, width and height in that order.
- Styles are global. Imported rules precede entry rules. Use classes on template elements. The compiler limits expansion to 384 nodes, 64 component imports and 200,000 characters per file. The combined source limit is 400,000 characters for JSX and TSX projects including imported .ts modules and 200,000 for HTML. No project JavaScript runs.

See [the timer](examples/timer.html) and [two instances of an inline template](examples/dual-panel.html).

### Centering inside the parent

Forward a template prop with `placement="{{placement}}"` on a primitive. Set `placement="center"` on the component to center both axes inside its immediate parent. Inline pixel declarations still work. Centering overrides left and top from classes. The preview animates spinners using their period in milliseconds and respects reduced motion.

### Native LVGL widgets

Use a lowercase lv- tag for the corresponding LVGL 9.1 constructor. Native controls keep LVGL theme styles. Give every control explicit CSS width and height in pixels. All attributes in the table are required except data-action. Project templates supply defaults. The editor approximates the native appearance without executing events or animations.

```html
<screen>
  <lv-slider value="45" data-action="gain.changed" style="left:80px;top:80px;width:180px;height:16px" />
</screen>
```

| Primitive | Attributes |
| --- | --- |
| lv-label | text |
| lv-obj | none |
| lv-bar | value |
| lv-slider | value |
| lv-arc | value |
| lv-switch | checked |
| lv-checkbox | text, checked |
| lv-led | tint, brightness |
| lv-spinner | period |
| lv-scale | ticks |
| lv-line | points, tint |
| lv-chart | values, tint |
| lv-dropdown | items, selected |
| lv-roller | items, selected |
| lv-spinbox | value |
| lv-textarea | text, placeholder, ref |
| lv-keyboard | mode, target |
| lv-buttonmatrix | items |
| lv-calendar | date |
| lv-table | rows |
| lv-list | items |
| lv-menu | title, items |
| lv-msgbox | title, text |
| lv-tabview | items |
| lv-tileview | items |
| lv-win | title, text |
| lv-spangroup | text, accent, tint |
| lv-image | symbol |
| lv-animimg | frames, period |
| lv-canvas | fill |
| lv-imagebutton | tint, data-action |

Inputs support an optional data-action for value changes. Image buttons dispatch click actions and require a 32×32 size and an 8×8 hexadecimal mask. Use unique nonempty textarea ref and matching keyboard target strings for linked inputs or empty strings for standalone controls. Options and samples use | separators with at most 16 entries. Numeric series and percentages use 0–100. Canvas buffers are static RGB565 and capped at 65,536 pixels per widget. Enable the corresponding LV_USE_* flags in the target LVGL configuration.

### Optional native check

Build a static LVGL 9.1.0 library with LV_CONF_SKIP, LV_FONT_MONTSERRAT_20=1 and LV_FONT_MONTSERRAT_24=1. Set LVGL_ROOT to the directory containing lvgl.h and LVGL_LIB to the absolute path of liblvgl.a. Run `sh tests/native/check.sh` to compile the sample screens and counter, create LVGL objects, check arc values and dispatch click events in memory. This test does not render pixels or drive a physical display.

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

The server runs over stdio and implements an experimental subset of the session-based MCP protocol (through 2025-11-25). Pass html and an optional modules object mapping filenames to source strings, for example {"html":"...","modules":{"components/Meter.forge.html":"..."}}. For a modular TSX build pass `format`, `modular: true`, and optionally `hardware` with the same profile and resources as the project file. `lvgl_compile` returns extra generated sources under `modules`. Results stay in memory. It never writes files or executes source. For VS Code, add a workspace `.vscode/mcp.json`:

```json
{
  "servers": {
    "device-forge": {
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
- lvgl_preview: return the HTML preview with local interactions.

## Current limitations

The browser preview approximates LVGL. Check typography, timing, memory and input on the target. Drivers and firmware commands are board-specific. Arbitrary npm libraries and unrestricted JavaScript are outside the compiled language. Use the VSIX build for local installation.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the development roadmap.

## Custom LVGL surfaces

Use one empty `<div id="instrument" size={480} scene="components/instrument.json" />` to reserve a native component inside a screen. When a scene is present, generated C also exports `forge_mount_screen(callback, context)`. The callback receives each named LVGL object, its ID and your context after construction. Attach the custom renderer in application code. The original `forge_create_screen()` leaves the surface empty. Project scripts are never executed by the editor.

The optional simulator is driven by a local JSON file up to 800,000 bytes. It describes a square design grid (`size`), named `themes` (colors ordered base, shadow, accent, ink, secondary, highlight and optional extra colors), named grayscale `maps` (base64 bytes, one per pixel, base at 160) and `frames` with an id and equal-length arrays of layers. Each layer has `type` (oval, glow, curve, shade or ring), `paint` (color index), `motion` (empty string, shut, follow or pulse) and `v` (center x and y, width, height, bend, tilt or angular speed, opacity in percent). The optional `overlay` identifies a radial screen child. Tap to advance frames, hold for theme and texture controls. This preview approximates the application renderer. Its settings last for the current page only.

### Compact scene materials

A map may replace its full-resolution data with a grayscale material. Use a kind of `solid`, `procedural` (seeded grain) or `wang`. All three take an unsigned 32-bit seed, integer gain and illumination weights from 0 to 256, and a base64 light grid with (ceil(size/16) + 1)² samples. Neutral is 128. Wang maps contain 16 monochrome 64 × 64 tiles in base64 `tiles` and ceil(size/64)² indices in base64 `cells`. Index bits 0–3 encode north, east, south and west edge labels. Adjacent labels must match. A theme can provide a three-color `filter` array with shadow, base and light colors at 0, 128 and 255. The filter applies before vector layers. Existing full-resolution maps and legacy color interpolation are still supported.

Procedural maps optionally provide a `fiber` object for directional noise. Use integer frequency and density from 1 to 256, slope from -256 to 256, bend from 0 to 8, and contrast, fuzz and grain from 0 to 255. The sampler uses fixed-point value noise, directional warping and a seeded grain layer. Keep the seed unchanged to recolor the same surface.

Scene JSON can enable `overlayAccent: true` to recolor explicit text and background fills inside the radial overlay with the active indicator color. Native scene adapters apply the corresponding theme during palette changes.

## Routes and direct links

Declare pages in a `nav` group. Each `route` has one unconditional component or element. The compiler flattens both tags, so the existing LVGL parent, child order and hit areas stay intact.

```tsx
<nav>
  <route path="/notifications"><Notifications /></route>
</nav>
<nav rootPath="/settings">
  <route path="/wifi"><WifiScreen /></route>
  <route path="/bluetooth"><BluetoothScreen /></route>
</nav>
```

All groups in a screen share a path table. Child paths start with a slash and append to the optional prefix. Use `root-path` in HTML. An index route with `path="/"` resolves to the prefix. When mounted inside its own parent route this index supplies the default view for that parent. Without a prefix, `/` is the home page. Content outside nav groups stays mounted, so overlays can share a persistent home surface.

Use `onClick={() => navigate('/settings/wifi')}` or the same expression in a swipe handler. Only literal paths are accepted. Optional `onEnter={() => setSelected(true)}` assigns a local boolean to synchronize selection on a direct link. It retains its value on other pages until changed by the application or another onEnter binding.

Use up to 64 destinations with unique absolute paths of up to 128 characters. Each segment accepts letters, digits, underscores and hyphens. The compiler checks destinations, hierarchy and route links. Older conditional divs with `route="/path"` continue to work.

- Open an exported preview at `preview.html#/settings/network`, call `window.forgeNavigate('/settings/network')`, or use **Developer tools → Navigation** in the project editor.
- Generated C exposes `bool forge_navigate(lv_obj_t *screen, const char *path)` for routed projects. Call it on the LVGL thread. The application owns external URL delivery.
- Unknown paths return false without changing the screen. Direct links set page state without synthesizing taps or executing button actions.

## Swipe gestures and sliding panels

In TSX or JSX, bind one of `onSwipeDown`, `onSwipeUp`, `onSwipeLeft` or `onSwipeRight` to a div. You can pair onSwipeUp and onSwipeDown on one div. Use swipeDownEdge to restrict only the downward start, leaving upward travel available anywhere. Set slideFrom="bottom" for a sheet that rises into view. Each handler uses the same single state setter supported by onClick. A custom component can forward the handler to its div.

```tsx
export default function App() {
  const [open, setOpen] = useState(false);
  return (
    <screen width={480} height={480}>
      <div size={480} onSwipeDown={() => setOpen(true)} swipeEdge={72} swipeDistance={64} />
      {open && (
        <div size={480} slideFrom="top" style="background-color: #102E39"
          onSwipeUp={() => setOpen(false)}>
          <label style="left: 140px; top: 210px; width: 200px; color: #FFFFFF">Swipe up</label>
        </div>
      )}
    </screen>
  );
}
```

The optional swipeEdge limits where a drag can start, measured from the opposite edge of the travel direction. Zero allows any starting point. swipeDistance defaults to 56 design pixels and accepts integers from 12 to 4096. A gesture fires once when travel reaches the threshold and exceeds perpendicular movement. A conditional div with a fixed height can use slideFrom="top" for a 240 ms transition. The panel animates after the threshold and can reverse during motion. The browser uses pointer events and LVGL uses the current pointer input device. Interactive child controls should have their own distinct hit areas.

A scene may supply overlayMorph, an array of up to 64 rows. Each row gives two zero-based child indices within the overlay followed by two sets of x, y, width and height in pixels for the ends of the arc range. Preview interpolates between the boxes using the displayed indicator. A native scene adapter implements matching geometry.

### Temporary hints and icon paint

Add `hintMs={3000}` to a conditional div with `slideFrom="top"`. Put the hint in its last direct child, an unconditional label. It hides after 10–99999 ms and restarts each time the panel opens. An initially visible panel starts the timer at mount.

Use `lv-icon` with a square size of 16 to 128 px in multiples of four, a six-digit hex tint and a bitmap of exactly two hexadecimal characters per pixel. Each byte represents one alpha value in row-major order. Convert trusted SVG artwork to this mask in the application build. By default LVGL uses an A8 image and preview draws the same mask with the supplied tint. Icons are passive, so they can be positioned over buttons.

For a vertical gradient, add `gradient="vertical" gradientEnd="#65ABB4"`. The tint supplies the top color. Optional `shading="cel"` adds a distinct shade at 60% of the height. To outline the silhouette, add `stroke="#175362" strokeWidth={3}` with an integer width of 1–8 pixels. Leave transparent padding for the stroke within the square. In HTML use `gradient-end` and `stroke-width`.

The compiler expands the contour and stores one mask, run-length encoded when smaller. Each painted icon requires ARGB8888 drawing support and four bytes per pixel on the C heap until deletion. Palette changes reuse this buffer. Plain thumbnails retain the A8 path. If allocation fails the painted image remains empty.

### Horizontal navigation

A div can pair `onSwipeLeft` (next) and `onSwipeRight` (previous) with one optional vertical gesture (`onSwipeDown` or `onSwipeUp`) for dismissal. Use swipeDistance to set the threshold. Swipes can start over a child button. Send LV_EVENT_KEY with a pointer to a uint32_t LV_KEY_RIGHT or LV_KEY_LEFT to the mounted div for rotary navigation. In standalone previews without device-forge.json the visible pair takes priority over channel controls for the wheel and arrow keys. Use one visible pair at a time.

### Physical button events

Declare a raw input such as `{"type":"button","id":"key","label":"Select"}` in the peripherals array. In the entry function use one binding per ID and exact route (default `/`).

```tsx
useButton('key', {
  route: '/menu',
  onClick: () => activate('cards'),
  onDoubleClick: () => navigate('/'),
  doubleClickMs: 300,
});
```

Use a single literal action per handler: `navigate(path)`, `dispatch(command)` or `activate(id)`. For a button with a data action (for instance `onClick={() => form.submit('send')}`), activate invokes its click handler only when visible and enabled. For a carousel it opens the main button's navigation destination for the indexed carousel selection captured on press. Every main button must navigate. Route changes discard unfinished gestures. A single click fires on release unless a double-click handler is present. In that case the next press must start within doubleClickMs (default 300) of release to replace the single click with a double click. Optional onLongPress fires once after longPressMs (default 800) and suppresses clicks. Both durations accept 50–10000 ms. Optional onPress and onRelease handle edges directly.

On the LVGL thread call `forge_button(screen, "key", down)` with debounced logical levels. Repeated levels are ignored. The function returns false for an unbound route or ID. In preview use the Press control with the mouse, Space or Enter, or call `window.forgeButton("key", down)`. Existing channel-based buttons continue to publish integer levels.


### Indexed carousels

For 2–16 cards, start with `const [page, setPage] = useState(0)`. Give the horizontal div `carouselItems="first second third"`, `carouselMs={240}`, `onSwipeLeft={() => setPage(page + 1)}` and `onSwipeRight={() => setPage(page - 1)}`. List the IDs of direct, unconditional card divs in navigation order. Each card begins with its main circular button and centered icon, then one button/icon pair for each neighbor, previous before next. Use the same step handlers on the side buttons. Indices stop at either end. A detail route can use `onEnter={() => setPage(2)}` to select the third card on return.

Optional `carouselLastRequires="knob"` hides the last thumbnail and bounds the index when the peripheral is unavailable. Guard its detail route with `requires="knob"` and use `usePeripheral('knob')` to hide its page indicator.

### Animated two-option carousels

Set `carouselMs={240}` on the horizontal swipe div to animate between two conditional cards. Left sets a boolean to true and right sets it to false. Both actions, encoder keys and button setters drive the same transition. Durations range from 16 to 5000 ms. Reversing mid-flight starts at the displayed position and shortens the duration proportionally.

Each branch must be a div at the same origin. Start it with four direct children in this order.

1. Circular button or filled disc for the main option
2. Centered square lv-icon for the main option
3. Circular button or filled disc for the other option
4. Centered square lv-icon for the other option

Use even diameters and centered, explicit positions. Swap option roles between cards. Keep icon contrast consistent as colors interpolate. Additional labels and page markers switch immediately. During motion the large icon masks are reused at variable scale. At rest the thumbnail uses its original mask. LVGL 9.1 partial displays redraw a strip-aligned horizontal band to keep scaled mask edges consistent.

## Layout expressions and button content

See [controls.jsx](examples/controls.jsx) for a runnable example. Static styles in TSX, JSX and HTML use the same resolver. Declare custom properties on `:root`, elements, classes, IDs or inline styles. Names are case-sensitive. Values cascade and inherit through the expanded component tree. Use `var(--accent, #60F3D0)` for a fallback. Cycles, missing variables without a fallback and unsupported functions are errors.

```css
:root { --gap: 12px; --accent: #60F3D0; }
.panel { left: var(--gap); width: calc(100% - var(--gap) * 2); height: 100%; }
.panelButton { width: 100%; height: 64px; background-color: var(--accent); }
.panelButton:active { background-color: var(--pressed, #B5E5FF); }
```

The compiler evaluates nested calc(), parentheses, addition, subtraction and multiplication or division by scalars, then rounds the result to pixels. Width, left and padding percentages use the parent's content width. Height and top use its content height. Set explicit parent dimensions on the relevant axes. A percentage border radius uses the smaller element dimension for LVGL's circular corners. Geometry is static for the configured screen size. CSS custom properties apply to CSS declarations only.

Buttons accept decorative content including project icons, lv-icon, labels, divs, rects and arcs. Children paint in source order after the button background. Give them positions relative to the button. A single inline caption stays centered, including a state binding. Use explicit labels for multiple text runs. The button receives the touch anywhere on its content. Nested buttons, swipe areas and interactive native controls are rejected.

## Additional radial overlays

A scene with a primary overlay may define up to eight extra conditional radial siblings using `extraOverlays`, for example `[{"id":"meter","bands":[[1,2,34,100]]}]`. Showing a dial dismisses the previous one in both preview and generated C. Each band specifies a child group, layer index and inclusive percentage bounds. The browser uses the animated arc value rounded to the nearest percent. Native scene renderers should apply the same band data in their update callback. With overlayAccent enabled the browser tints plain icon masks, text and the arc indicator from the current palette.

## Optional peripherals

Use `const present = usePeripheral('knob')` in a TSX component and bind `visible={present}` to its entry button. Add `requires="knob"` to the corresponding route. The route and its descendants reject direct navigation while the input is unavailable. The home route remains accessible. A button can use `:disabled` styling for a selected option.

Preview availability follows device IDs in device-forge.json, including devices without shortcuts. On the LVGL thread publish `forge_publish_bool(screen, "peripheral.knob", true)` after successful hardware initialization. Availability starts false. When a peripheral is referenced by usePeripheral or requires, encoder events for that ID also check the flag. Choose the IDs and hardware checks in your own project.

## Rotary events in TSX

In the entry function, bind a physical input ID to an exact route. The default route is `/`. Specify one handler per ID and route. Unknown IDs, zero deltas and routes without a handler return false. A target must support horizontal swipes. It receives one directional navigation event per call. Optional `blockedBy` suppresses input until a closing sheet is hidden.

```tsx
const mode = useChannel('control.mode', { type: 'string', initial: 'level' });
useEncoder('knob', {
  route: '/',
  onRotate: delta => dispatch(mode === 'level' ? 'level.adjust' : 'track.move', delta),
});
useEncoder('knob', { route: '/menu', target: 'cards' });
```

Declare the raw device in device-forge.json as `{"type":"encoder","id":"knob","shortcuts":true}` inside peripherals. Leave channel, step, range and target off the device. Command names must be literals or conditional choices between literals. The handler forwards the signed 32-bit delta intact. On the LVGL thread call `forge_bind_delta(screen, callback, context)` after mounting and `forge_rotate(screen, "knob", delta)` for each event. The callback receives context, command name and delta. The application publishes any resulting state independently.

The preview exposes `window.forgeRotate("knob", -1)` and emits `forge-dispatch` with name and delta. To model feedback, add a command to simulation, for example `"level.adjust":[{"ms":0,"publish":{"level":{"step":5,"min":0,"max":100}}}]` for an integer subscription named level. The simulator adds delta times step and clamps the result.

## VS Code peripheral simulator

Declare physical inputs in `device-forge.json` beside the project entry. Open **Device Forge: Open Preview**. The editor shows only declared inputs in order. With no declarations the panel is hidden. Editing the configuration resets the simulation. See [the input example](examples/inputs/index.tsx) and [its configuration](examples/inputs/device-forge.json).

```json
{
  "autoPreview": true,
  "peripherals": [
    { "id": "knob", "type": "encoder", "label": "Level", "channel": "input.level", "step": 5, "min": 0, "max": 100, "shortcuts": true },
    { "id": "side", "type": "button", "label": "Side key", "channel": "input.key", "pressed": 1, "released": 0 },
    { "id": "sensor", "type": "number", "label": "Sensor", "channel": "input.sample", "min": -40, "max": 125 }
  ]
}
```

- Give each input a unique `id` and an optional display `label`. Bind `channel` to an existing `useChannel` name. The initial value comes from that subscription.
- **encoder** in legacy channel mode applies a positive integer `step` (default 1) within optional `min` and `max`. One encoder can opt into wheel and arrow input with `shortcuts`. To route turns to a visible horizontal swipe pair, set `target` to its element ID. Turns fall back to the channel when the target is hidden. Set `captureWithin` to a containing panel ID to ignore that fallback while the panel remains visible. A navigation-only encoder can omit the channel.
- **button** represents a physical switch. Hold with a pointer, Space or Enter. Press publishes `pressed` (default 1). Release, cancellation or lost focus publishes `released` (default 0). For active-low signals use 0 and 1 respectively and initialize the channel to 1. Read the channel value for the current level. The second hook result indicates recent traffic. Touchscreen buttons remain independent.
- **number** publishes a signed 32-bit sample on Send or Enter, respecting optional integer bounds.

The project file declares simulation behavior. Firmware owns GPIO, drivers and debouncing, and sends the same values through `forge_publish_int`. The exported HTML retains configured shortcuts without the editor panel. The CLI validates the configuration on project validate, preview and compile. Standalone files without a project file keep legacy keyboard shortcuts.

## Scene palette bindings

An optional scene JSON `paints` array binds painted lv-icon, button or div IDs (including rects) to zero-based entries in every theme's colors. Example entry `{"target":"network","fill":6,"gradient":7,"border":8}` sets the top color, vertical gradient end and border color. For painted icons these colors control the glyph itself. Supply all three indices for outlined gradients. Declare border width and radius in the UI. Omit gradient or border for solid fills or unmodified borders. Set `editBackground` to a palette index to customize the preview editor surface.

The preview follows theme selection automatically. The C renderer initializes theme zero. Call `forge_set_theme(screen, index)` on the LVGL thread when loading settings or changing palettes. The function returns false on an invalid index or screen. Use the same base CSS background for a carousel disc and its thumbnail so the zoom preserves palette colors. Border width interpolates between the two sizes.

## TSX data channels and commands

Declare channels inside a component. Use literal channel and command names. The same declarations drive the browser and the generated LVGL screen.

```tsx
export default function App() {
  const busy = useChannel('busy', { type: 'boolean' });
  const title = useChannel('title', { type: 'string', initial: 'Choose' });
  const items = useChannel('items', { type: 'list', capacity: 12 });
  const form = useForm(items, { pageSize: 3, minLength: 4, maxLength: 12 });
  return <screen>
    <label>{form.editing ? form.mask : title}</label>
    <button disabled={busy} onClick={() => dispatch('reload')} style="top:40px">Load</button>
    <list form={form} visible={!form.editing} left={40} top={100} width={250} rowHeight={42} />
    <keyboard form={form} visible={form.editing && form.flag} style="top:100px;width:340px;height:170px" />
    <button visible={form.editing} onClick={() => form.submit('apply')} style="top:280px">Apply</button>
  </screen>
}
```

On the LVGL thread, call `forge_bind_dispatch(screen, callback, context)` after mounting. Publish values through `forge_publish_string`, `forge_publish_bool` and `forge_publish_list`. Strings hold up to 95 bytes. Each copied list item has a label up to 63 bytes and a flag indicating whether to collect input, plus an unsigned 8-bit level. Zero-initialize `forge_item_t` before assigning fields. Preview items may omit level (default 0). The limit is 64 items per list and 128 total. The compiler allocates up to 12 reusable buttons per page. Enable LV_USE_BUTTONMATRIX for the keyboard.

Use `form.previous` and `form.next` to show controls calling `form.prevPage()` and `form.nextPage()`. Use `form.cancel()` to discard input and `form.clear()` to also reset pagination. Conditional pages can dispatch commands onShow and clear forms onHide. The synchronous callback receives borrowed item and input pointers only during submission. Never retain the pointers. The keyboard supports printable ASCII and wipes its buffers on submission, cancellation, list replacement and screen destruction.

For preview only, add a simulation to device-forge.json. Steps use delays in milliseconds from dispatch. Optional when conditions match the initial scalar channel values. A string channel can receive the selected label with {"selected":true}.

```json
{
  "simulation": {
    "reload": [
      {"ms":0,"when":{"busy":false},"publish":{"busy":true}},
      {"ms":400,"publish":{"busy":false,"items":[{"label":"Example","flag":true}]}}
    ],
    "apply": [{"ms":0,"publish":{"title":{"selected":true}}}]
  }
}
```

Use a fixed-size `<div scroll="vertical" style="width:300px;height:220px">` to scroll its children vertically. Drag the content or use the preview wheel. Horizontal swipes still reach a parent carousel. Start a vertical dismissal outside the viewport.

For two-line display rows, declare a list channel and use `useForm(items, { readOnly: true, pageSize: 32 })` with a capacity of 32. Place a `<list>` inside the viewport with a template containing `{form.rowLabel}` and `{form.rowDetail}`. Set pageSize to the list capacity to include every row. Each row is a passive div. Publish with `forge_publish_rows(screen, name, rows, count)` and zero-initialized `forge_row_t` entries. Label and detail limits are 95 and 79 UTF-8 bytes. Simulator entries include label, optional detail, flag and optional level.

A list can contain a custom row template. Children replace the default label and stay inside one clickable button. Inside that template, bind `form.rowLabel`, `form.rowFlag`, `form.rowLevel >= 3` (integer thresholds from 0 to 255) or `form.rowMatched` (requires a matching channel). Row bindings follow pagination and update on list publications.

For list rows, `useForm(items, { matchChannel: 'favorites', matchRoute: '/favorites' })` looks up the first exact, case-sensitive label in another list form before editing. A match selects the destination item with its own flag and opens the declared route. Unmatched rows edit normally. Use unique labels for this interaction. Both options are required together.

The preview also accepts `window.forgePublish(name, value)` and emits `forge-dispatch` with name and selected label only. By default it tracks only the input length. Set `revealLast: true` in useForm to show the last password character until the next edit, including after Del. A trailing space appears as `[ ]`. The preview then keeps a bounded in-memory byte buffer during editing and clears it on form reset or page exit. Use dummy data in the simulator. Set `keyPopovers: true` to raise the pressed key by one row until release, with no auto-repeat. Leave a row of clearance above the keyboard. Both flags default to false. Use `pillKeys: true` for fully rounded keys.

Bind `disabled={!form.canSubmit}` to prevent early submission. This flag is true while editing a valid item outside a discard prompt. Unflagged items need no input. With `confirmDiscard: true`, cancel and route changes request confirmation when input is nonempty. Show a prompt using `form.discarding` and provide buttons for `form.resume()` (keep editing) and `form.discard()` (clear and follow the pending route, if any). While blocked, forge_navigate returns false. The explicit clear action and list replacement still reset immediately.

### Simulating selected list items

In a simulation step, a string condition such as `"when":{"current":{"selected":true}}` compares the channel to the submitted item's label. Publish `{"selected":"prepend"}` to a list to move that label to the front with flag false, or `{"selected":"remove"}` to remove it. Inserting a new label into a full list does nothing. Changes last only for the current preview session. Never use real credentials in the simulator.

A native `<lv-bar value={progress} />` accepts numeric state or a numeric channel. The preview and LVGL clamp updates to 0–100.

### Preview variants for mounted surfaces

A scene can simulate a firmware-drawn surface with `previewVariants`.
Each group shares one random color index across div targets, changes it on a
string channel update, and rotates marked targets while a boolean channel is true.
For example, `[{"key":"item","running":"go","period":8000,"targets":[{"id":"tile","fills":[0,1,2],"rotate":true}]}]`
uses an eight-second revolution and theme color indices. The firmware owns drawing
and animation at the named C mounts.

## Modular application projects

In version 0.43, a project with application logic can opt in using the following fields in `device-forge.json`.

```json
{
  "modular": true,
  "mocks": ["mocks/network.json", "mocks/player.json"]
}
```

Compile and link both `ui.c` and `app.c`. Firmware includes `ui.h`, which imports the public channel and input API from `bindings.h` and the asynchronous service and persistence API from `services.h`. The two C files share private state through `app.h`. The default output remains a single C translation unit. Use a clean output folder when switching formats.

Each mock file contains a command map in the same format as `simulation`. Up to 32 files under mocks/ can supply 800,000 bytes in total. Commands must be unique across files and inline simulation. Mock responses only affect preview.

Named relative imports in TypeScript logic modules can reference other project .ts modules. The compiler resolves these statically and rejects cycles and conflicting local names. Keep dependency names distinct within each component. Hooks can return state setters alongside their values.

### Clickable regions and fixed-size layouts

Use `onClick` on a TSX `div` or `label` with the same handler syntax as a button. A container groups decorative children into one touch target. Keep other click targets, swipe surfaces and scroll containers outside the clickable group. Place the group inside a swipe surface to support drag gestures. The preview also supports keyboard activation with Enter or Space.

```tsx
<div style="width:300px;height:80px;display:grid;grid-template-columns:80px 1fr;gap:8px"
     onClick={() => navigate('/details')}>
  <div style="background-color:#258A9C" />
  <label>Details</label>
</div>
<div style="top:90px;width:300px;height:64px;display:flex;justify-content:space-between;align-items:center">
  <button style="width:80px;height:44px">Back</button>
  <button style="width:80px;height:44px">Next</button>
</div>
```

The compiler places children in source order using the content box of a sized screen or div. Both renderers use the same integer coordinates. Omit left, top and centering on direct children. Use a single pixel gap. Flex supports one row or column via flex-direction, explicit item sizes, flex-start, center and flex-end on both axes, and space-between on the main axis. Grid uses grid-template-columns and optional grid-template-rows with positive integer px and fr tracks. Omitted rows share remaining height equally. Items fill cells unless given a smaller size. Hidden items retain their slots. Wrapping, intrinsic sizing, spanning and runtime reflow are outside this subset.

### Memory policies and ownership

Opt in with a project memory section or a typed declaration. Existing projects keep their LVGL allocation path. The default applies to the screen state and undeclared store policy. Owners are stable aggregate names, limited to 32 entries including runtime.ui. Each name has one policy. Programs using the same store in multiple components account for all compiled slots together.

```json
{
  "memory": {
    "default": "prefer-psram",
    "owners": { "service.sensor": "prefer-internal", "component.Chart": "psram" }
  }
}
```

```tsx
// In a component
const [level, setLevel] = useState(0, { memory: 'prefer-internal' });
useBuffer('chartPixels', { width: 200, height: 100, format: 'RGB565', memory: 'psram' });
```

```ts
// In an imported .ts module
export const readings = createStore({ busy: false }, { memory: 'internal' });
export const sensor = defineService('sensor', {
  read: command<void, number>()
}, { memory: 'prefer-internal' });
```

- A scalar useState annotation groups the slot under component plus the compiled component name (App at the entry). Use createStore for a flat record. Service policies group matching channel storage by the first segment of the channel name. A service can also request its own native buffers. The policy does not move a task or its stack.
- Use one unique useBuffer name per screen. Formats are A8, RGB565 and ARGB8888. From the LVGL thread call `forge_buffer(screen, "chartPixels", 40000)` to borrow a block until screen deletion. The first call allocates, later calls reuse it. Check NULL for a size mismatch or allocation failure. Initialize the bytes before use. Never free borrowed storage.
- Bind once at startup with `forge_memory_bind(allocate, release)`. The adapter receives an owner index, a policy and a size and must provide suitably aligned storage. Look up names with forge_owner(index). For native allocations pair `forge_alloc("service.sensor", bytes)` with forge_free. Keep the adapter thread-safe if workers use it. Auto uses the board allocator, internal and psram require the specified region, and prefer-internal and prefer-psram try the other region on failure. Without an adapter, strict requests fail and other requests use LVGL. A failure during initial state creation releases previous blocks and returns NULL.
- The Memory tab separates static estimates from tracked device payloads. Emit one ASCII line per owner before its matching LF1 or LF2 packet: `LFA uptime_ms owner_count component.Chart internal_bytes psram_bytes peak_bytes live_blocks failed_allocations`. Repeat the same timestamp and owner count on all lines. Use numeric fields in unsigned decimal. The peak is the maximum concurrent payload for that owner across both regions. The receiver discards incomplete snapshots. Only send stable identifiers and counters, never application values.

## Native service adapters

Enable `"modular": true` in the project configuration. Declare `importNative` at the top level of a reachable `.ts` module. Import its named hooks or functions from the application. The compiler reads literal declarations without executing the module or the driver. Editor types live in [forge.d.ts](examples/application/forge.d.ts).

```ts
importNative('./native/Motor.h', {
  delta: { 'motor.turn': 'motorTurn' },
  policy: { limitSpeed: limitSpeed },
});

export function limitSpeed(speed: number, delta: number): number {
  return Math.max(0, Math.min(100, speed + delta));
}
```

```c
// services/native/Motor.h
#pragma once
static inline void motorTurn(void *ctx, int32_t delta) {
  Motor *motor = (Motor *)ctx;
  motor->speed = forge_rule_limitSpeed(motor->speed, delta);
  motor_write(motor, motor->speed);
}
```

Declare `Motor` and `motor_write` before including `generated/native.h`. Bind `forge_bind_delta(screen, forge_native_delta, &motor)` once after screen creation. Keep the context alive for the lifetime of the binding. One context is shared per binding group. A C++ adapter can forward to a class through this pointer. Paths are relative to the declaring module and confined to the entry directory. Keep the generated directory one level below the project root and preserve relative header paths when staging a build. For a `.c` path, compile the file separately **once** and link it with the firmware. The generated header provides the external C declaration. The firmware compiler and linker check native definitions.

| Group | Driver function after the leading `void *ctx` | Result |
| --- | --- | --- |
| `request` | `int32_t value, uint32_t token` | `void` |
| `cancel` | `uint32_t token` | `void` |
| `dispatch` | `const forge_item_t *item, const char *input` | `void` |
| `delta` | `int32_t delta` | `void` |
| `storage` | `bool write, int32_t *value` | `bool` |
| `textStorage` | `bool write, char *value, size_t capacity` | `bool` |

Use a key-to-symbol map for each group except `cancel`, which takes one symbol string per adapter. Register generated `forge_native_<group>` callbacks with the corresponding `forge_bind_*` API. If using request routing, map every async method. Complete requests with `forge_resolve` on the UI thread. Cancellation fans out by token. Ignore tokens owned by other adapters, suppress stale results and copy any borrowed input needed beyond the callback.

A project can declare up to 256 unique native policies. Policy exports accept typed numeric or boolean parameters and a single synchronous return expression. Numbers use signed 32-bit integer semantics. The generator emits `forge_rule_<key>` in `native_policy.h`. No TypeScript engine is needed on the device. Preview mocks simulate the hardware side of the boundary. They never run C or C++.

In VS Code, press F12 on the path or function string in `importNative`. Symbol lookup finds the first matching call or declaration in that file. For macro-generated symbols use the path. `generated/native.json` records module lines, bindings, adapter files and policy signatures. Debug with breakpoints in adapter functions or the generated C using the matching ELF. Rebuild after changing a policy.

## Standard libraries for compiled services

Use named imports in a reachable `.ts` module. The compiler resolves these names statically. There is no npm resolution, JavaScript VM, dynamic import or background thread created by the libraries. Use modular output in an application with state or services. The [example declarations](examples/application/forge.d.ts) describe the TypeScript surface. Existing `useChannel` and `dispatch` calls remain valid.

| Import | Compiled behavior |
| --- | --- |
| `forge:events` | `dispatch` sends a command or delta. `useChannel` reads a typed publication in a hook. Both use the existing preview and firmware bindings. |
| `forge:http` | Declare a typed `Request` and call `fetch` in a worker. Existing `defineHttp` and `get` calls remain supported. |
| `forge:path` | `join` builds a path in caller-provided storage. |
| `forge:fs` | `readFile`, `writeFile`, `rename` and `unlink` use callbacks provided by the target. |

### Request and fetch

Declare requests as top-level constants in a reachable TypeScript module. Export them for named imports in other workers. The compiler reads literal options without running JavaScript.

```ts
import { Request, type RequestInit, fetch } from 'forge:http';

const defaults: RequestInit = { timeoutMs: 3500 };
export const update: Request = {
  ...defaults,
  url: 'https://example.test/items/{id}',
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json' },
};
export const status = new Request('https://example.test/status', { method: 'HEAD' });

export async function save(id: string, body: string): Promise<boolean> {
  const response = await fetch(update, { params: { id }, body });
  return response.ok;
}
```

GET is the default. HEAD and OPTIONS also omit the body. POST, PUT, PATCH and DELETE accept a string or Uint8Array worker parameter as the body. Alternatively set a fixed string body of up to 4096 UTF-8 bytes on the request. Use only one body source. Supply URL parameters by name. Forge checks the placeholders and percent-encodes values. Use one same-module defaults object as the first spread. Up to 16 literal headers are supported. Keep secrets out of declarations because literals are compiled into firmware.

### Reading a Response

`fetch` is typed as `Promise<Response>`. Bind the latest response to a local const. Only that binding remains valid because the transport can reuse its receive buffer on the next request.

```ts
import { Request, fetch } from 'forge:http';

const lookup = new Request('https://example.test/items/{id}');
export async function item(id: string) {
  const response = await fetch(lookup, { params: { id } });
  return await response.json();
}
export async function missing(id: string) {
  const response = await fetch(lookup, { params: { id } });
  return response.statusCode === 404;
}
```

Workers support a sequence of const fetch bindings and one return. Return a reader directly or use a boolean expression with status checks and schema selectors. Use a typed JSON binding for direct property access. Untyped documents remain borrowed views.

| TS worker result | C worker output after the input parameters |
| --- | --- |
| `response.ok` | Boolean return, true for 200–299 |
| `response.statusCode` or `response.status` | `int *out` |
| `await response.text()` | `char *out, size_t capacity` including the terminator. Embedded NUL or insufficient space fails |
| `await response.body()` | `const uint8_t **out, size_t *size` borrowing the original bytes |
| `await response.json()` | `forge_json_doc_t *out, jsmntok_t *tokens, unsigned capacity` for a root object or array |
| `await response.json('schema', ...filters)` | Boolean result from the flow selector for a declared JSON schema |
| `response` | `forge_http_response_t *out` with borrowed bytes |

For data results, check the C worker's success flag before using outputs. Keep the payload and tokens alive until the reader finishes. Use explicit `Promise<Response>` to forward a bare awaited fetch. Existing bare boolean fetch expressions still compile in Forge. When updating TypeScript declarations, use `.ok` for a boolean result.

When the generated request has a non-null `response` pointer, fill its `status_code`, `data` and `size` before returning true, including for a completed 4xx or 5xx. Return false on transport failure. The output pointer is only valid during the callback. Keep received bytes in transport-owned memory. A null output uses the previous boolean transport contract.

 The target implements `forge_http_client_t.fetch` and receives the URL and `forge_http_request_t` with method, headers, header_count, body and body_size. Consume the body during the callback using its explicit byte count. A missing fetch callback fails the request. The legacy get callback handles only legacy requests. The preview uses service mocks.

### Legacy GET and file bindings

```ts
import { defineHttp } from 'forge:http';
import { join } from 'forge:path';
import { readFile, writeFile, rename } from 'forge:fs';
import { dispatch, useChannel } from 'forge:events';

defineHttp('lookup', {
  url: 'https://example.test/items/{id}?q={term}',
  timeoutMs: 2500,
  deadlineMs: 8000,
  minIntervalMs: 1000,
});

export function load(root: string, dst: Uint8Array): boolean {
  return readFile(join(root, 'prefs.bin'), dst);
}

export function save(root: string, data: Uint8Array): boolean {
  return writeFile(join(root, 'prefs.tmp'), data)
    && rename(join(root, 'prefs.tmp'), join(root, 'prefs.bin'));
}

export function useLink() {
  const online = useChannel('link.online', { type: 'boolean' });
  return { online };
}

export function refresh() {
  dispatch('link.refresh');
}
```

### HTTP transport

Include `forge_http.h` in the network worker. Call `forge_get_lookup(client, id, term)` with a `forge_http_client_t` containing context, URL scratch buffer, capacity and a GET callback. The callback receives context, request metadata and the mutable URL. A false return signals failure. Repeated placeholders reuse the same argument. Arguments are percent-encoded in first appearance order. The generator rejects dynamic hosts, invalid options and paths outside the supported template syntax. For an existing response URL, use `origins: ['https://img.example.test']` instead of `url` and optionally append a literal `suffix`. The caller must supply a terminated URL inside the scratch buffer. Do not put credentials in declarations or URLs. The build map includes the templates.

Timeout and deadline defaults are 5000 and 15000 ms. Redirects and minimum spacing default to zero. `group` shares a rate limit and breaker, and `dependsOn` references another group. These are instructions for the transport. The target must enforce deadlines, spacing, cancellation, certificate verification, response size and redirect validation on every hop. Keep the response in target-owned storage. The preview uses service mocks and never contacts the network.

### Typed JSON workers

```ts
import { Request, fetch } from 'forge:http';

interface Item { id: string; details: { title: string; active: boolean } }
type Page = { result: { items: Item[] } };
const search = new Request('https://example.test/items');

export async function title(id: string) {
  const response = await fetch(search);
  if (!response.ok) return undefined;
  const page = await response.json<Page>();
  const row = page.result.items.find(item => item.id === id && item.details.active === true);
  return row?.details.title;
}
```

The alternative binding is `const page: Page = await response.json()`. Declare interfaces and aliases in the worker module. Nested objects, nullable properties, arrays, ReadonlyArray, constant indices, array length, quoted keys and optional access are supported. Only accessed fields are checked at runtime. Return a scalar or an object literal with up to eight scalar fields. Use a comparison such as `return best.score >= 95 ? best.id : undefined` to reject a low score. A worker can filter one array with `.find()` using comparisons joined by `&&`. Rows with a missing or mistyped comparison field are skipped. A missing output field, no match, an invalid index or insufficient capacity fails the worker. Use `if (!response.ok) return undefined` or an explicit status guard when needed.

Call `forge_worker_title(&flow, id, tokens, token_count, title, title_capacity)`. Provide a JSMN workspace and output arguments in field order. Strings use a caller-owned char buffer and capacity including NUL. Numbers use a double pointer and booleans use a bool pointer. Consume outputs only on success. The decoder reads a bounded token view of the HTTP payload without constructing an object tree. String comparisons use 256 bytes of temporary storage and paired `.toLowerCase()` comparisons fold ASCII only. UTF-8 bytes outside ASCII are preserved. Numeric reads accept finite JSON numbers up to 63 bytes.

Import `normalizeText` from `forge:text` in a service to declare a reusable string normalizer. For example, `export function clean(s: string) { return normalizeText(s, { trim: true, removeSuffixes: [' (Live)'], cutAt: [' feat. '] }); }`. Rules trim ASCII spaces, strip listed suffixes in declaration order and cut at the first matching separator after the first character. The generated `forge_text_clean` operates on a writable NUL-terminated buffer. Use the helper on a JSON field in a find comparison.

### Library selection

Only used workers and native declarations generate optional library headers. A standalone Request or defineJson declaration is a native entry point. An unused import alone emits nothing. The CLI and VS Code remove obsolete optional headers marked by this version only if their contents are unchanged. Existing unmarked files are preserved.

```ts
import { readFile } from 'forge:fs';

export function load(data: Uint8Array) {
  return readFile('prefs.bin', data);
}
```

This emits only `forge_io.h` alongside the core application outputs and metadata. Call `forge_io_load(&fs, data, length)`. Simple file names require no scratch buffers. Use `forge:path` for directory composition. HTTP-only response readers for status, text and bytes have no JSMN dependency. Calling `json()` or declaring a JSON schema adds the JSON reader.

### File workers

Worker functions export a single return expression. Use string parameters, Uint8Array buffers and literal file names. Boolean `&&` and `||` preserve short-circuit evaluation. Worker helpers are entry points for the native worker and cannot be called directly from a render function. No file operation runs at compile time. The compiler emits `forge_io.h` only for projects using file or path helpers. The map in `native.json` records source lines and parameter types.

Provide a `forge_fs_t` with context and operation callbacks. Read and write callbacks receive the exact buffer length. The sample translates to `forge_io_load(&fs, scratch, capacity, root, dst, length)` and `forge_io_save(&fs, scratch, secondScratch, capacity, root, data, length)`. Rename needs two distinct scratch buffers of equal capacity. A missing callback or insufficient space returns false. Use a trusted mounted directory as the first argument of `join`. Subsequent segments cannot be empty, absolute, dot segments or contain slashes, backslashes or colons. The adapter owns filesystem isolation, symlink checks, locking, atomicity, failed-write cleanup and durability. Keep costly calls off the display thread. The preview does not access the host filesystem.

## Worker functions and response data

Device Forge 0.56 adds bounded operations for service modules. Only reachable .ts modules are processed. Refer to [the declarations](examples/application/forge.d.ts) and include the generated `forge_workers.h` from the worker adapter. The `flows` and `json` entries in `native.json` identify the corresponding source declarations. The preview continues to use service mocks. It never issues network requests or executes these native helpers.

```ts
import { defineHttp, get } from 'forge:http';
import { defineJson, selectJson, selectedText } from 'forge:json';
import { byteLength, hasPrefix } from 'forge:buffer';
import { type ByteStream, appendChunk } from 'forge:stream';

defineHttp('lookup', { url: 'https://example.test/items?q={term}' });
defineHttp('asset', { url: 'https://example.test/assets/{id}' });
defineJson('candidate', {
  list: 'items', fields: ['id'], first: true, range: ['score', 95, 100],
});

export async function download(term: string): Promise<boolean> {
  return (await get('lookup', term)) &&
    selectJson('candidate') &&
    (await get('asset', selectedText()));
}
export function receive(stream: ByteStream, chunk: Uint8Array): boolean {
  return appendChunk(stream, chunk);
}
export function plausible(data: Uint8Array): boolean {
  return byteLength(data, 4, 65536) && hasPrefix(data, [0xff, 0xd8]);
}
```

The compiler lowers these exports to `forge_worker_download`, `forge_worker_receive` and `forge_worker_plausible`. These boolean flows support up to 24 short-circuited steps. See Reading a Response for additional return types. Inputs are string parameters for GET flows and borrowed Uint8Array or ByteStream values for binary operations. Pattern literals contain 1–64 bytes. `hasSuffix` is also available. Stream append rejects overflow without advancing the cursor. A failed operation does not roll back earlier writes.

Run GET flows on a worker outside the display thread. Each awaited GET completes through the supplied transport before the next step. The worker polls cancellation between steps. Its transport must also poll during I/O. There is no generated scheduler or heap-allocated Promise. Pass a `forge_flow_t` with a client, cancellation callback and, for JSON, a selection buffer and callback. Keep the selected text separate from the URL scratch buffer when interpolating `selectedText()`. For an allowed-origin GET, the adapter can supply the selected URL directly in the client's URL buffer.

For JSON projects provide `jsmn.h` in the firmware include path. `forge_json_parse` takes a caller-owned input span and token workspace. `forge_json_next` iterates direct children of an array on the root object. Initialize the cursor to zero and supply an output span per field. Supported records contain one to eight nonempty string fields, with an optional inclusive nonnegative integer range. `first` restricts selection to the first record even if it fails validation. The adapter compares the supplied filter arguments against all but the last field, validates the selected data and terminates the result within capacity. The reader decodes UTF-8 escapes including surrogate pairs. Treat false as a miss or invalid response. This is a bounded field reader using JSMN, without full JSON Schema validation or serialization.

The UI service API has separate asynchronous semantics. A handler can issue up to eight sequential typed service calls in a try block. For each stage write `const result = await api.method(...)`. The last result can feed the next request. Persist values needed beyond that continuation in state. The chain shares catch and finally blocks. Starting the same handler again or cancelling its first method also cancels pending later steps belonging to that chain. Cancellation skips catch and finally. See [the executable example](tests/chain/index.tsx).

### Bounded worker inputs in 0.61

[Packet readers](docs/packet.md) emit forge_packet.h on demand. A typed JSON string projection accepts `row?.image ?? ''` for null or missing values. Invalid field types and oversized strings still fail. Dynamic HTTPS requests can add `pathPrefix: '/photo/', pathExtensions: ['.jpeg', '.jpg']` alongside origins. A prefix enables restricted ASCII paths without query strings, percent escapes or parent traversal. Check redirect locations with the same generated origin helper before fetching.

### TypeScript policies in 0.62

[Policy functions](docs/policy-body.md) support local scalar constants and early returns. Request templates can restrict individual placeholders with `uuidParams: ['id']`. The generated URL builder rejects a malformed UUID before invoking the transport. For a fixed URL with redirects, `redirectDomain` generates an HTTPS domain and subdomain checker. The transport must apply it before following each redirect.
