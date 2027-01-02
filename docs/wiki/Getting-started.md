# Getting started

## Start with the published packages

Use Node.js 22 and a terminal.

```sh
npm create device-forge@1.0.1 my-device -- --template dashboard --target simulator --language tsx
cd my-device
npm install
npm run check
npm run dev
```

For the standalone CLI, run `npm install --global device-forge@1.0.1` or `brew install jgabriel2302/tap/device-forge`. Install the [VS Code extension](https://marketplace.visualstudio.com/items?itemName=jgabriel2302.device-forge) or use the [release VSIX](https://github.com/jgabriel2302/device-forge/releases/tag/v1.0.1). See [Device Forge 1.0](Device-Forge-1-0.md) for hardware profiles and native snapshots.

## Build from source

Install Git and Node.js 22. From a terminal, run

```sh
git clone --branch v1.0.1 https://github.com/jgabriel2302/device-forge.git
cd device-forge
npm ci
node src/cli.cjs validate examples/level.tsx
node src/cli.cjs compile examples/level.tsx examples/generated
```

Open `examples/generated/preview.html`. The level starts at 50 on first use. Try **Up**, **Down** and **Reset**. The first two buttons change it by five and the last restores 50. Inspect `ui.c` and `ui.h` to see the LVGL implementation.

## Work in VS Code

Run `npm run vsix`, then choose **Extensions → Install from VSIX**. Open the **examples/application** folder and run **Device Forge: Open Preview**. Change a label in index.tsx. If the editor shows the last valid preview, resolve the first source diagnostic before exporting.

## Start a project

Use [examples/application](https://github.com/jgabriel2302/device-forge/tree/v1.0.1/examples/application) as a template. Keep `device-forge.json` beside `index.tsx`. Set the screen dimensions to your display and declare only the peripherals present on your board. Keep generated files separate from authored sources.

[Home](Home.md) · [Services and state](Services-and-state.md)
