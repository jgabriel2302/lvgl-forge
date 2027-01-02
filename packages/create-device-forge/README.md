# create-device-forge

Create a Device Forge project for LVGL 9.1 with Node.js 18.3+.

```sh
npm create device-forge@latest my-device -- --template dashboard --target esp32-s3 --language tsx
cd my-device
npm install
npm run dev
```

Alternatively run `yarn create device-forge`, `pnpm create device-forge` or `bun create device-forge`. Use one package manager throughout a project.

Choose **blank**, **dashboard**, **smartwatch** or **media-player**. Targets are **simulator**, **lvgl**, **esp32-s3** and **stm32**. Choose **tsx** or **jsx**. Use `--yes` for defaults (simulator, blank, tsx), `--dry-run` to inspect the plan, and `--json` for automation. Existing nonempty directories are protected.

Install dependencies in the new directory. Run `npm run check` to validate, then `npm run build` for C and a standalone preview. ESP32-S3 starters install a pinned toolchain on macOS and Linux and build the firmware with npm run build. Configure the board and implement the display driver in Device.ino. Upload is initially disabled. Other hardware profiles require project firmware commands. See [Device Forge](https://github.com/jgabriel2302/device-forge).
