# Getting started

Install Git and Node.js 22. From a terminal, run

```sh
git clone https://github.com/jgabriel2302/device-forge.git
cd device-forge
npm ci
node src/cli.cjs validate examples/level.tsx
node src/cli.cjs compile examples/level.tsx examples/generated
```

Open `examples/generated/preview.html`. The level starts at 50 on first use. Try **Up**, **Down** and **Reset**. The first two buttons change it by five and the last restores 50. Inspect `ui.c` and `ui.h` to see the LVGL implementation.

## Work in VS Code

Run `npm run vsix`, then choose **Extensions → Install from VSIX**. Open the **examples/application** folder and run **Device Forge: Open Preview**. Change a label in index.tsx. If the editor shows the last valid preview, resolve the first source diagnostic before exporting.

## Start a project

Use [examples/application](https://github.com/jgabriel2302/device-forge/tree/main/examples/application) as a template. Keep `device-forge.json` beside `index.tsx`. Set the screen dimensions to your display and declare only the peripherals present on your board. Keep generated files separate from authored sources.

[Home](Home.md) · [Services and state](Services-and-state.md)
