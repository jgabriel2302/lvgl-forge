# Devices and debugging

## Test inputs before flashing

Open [examples/inputs](https://github.com/jgabriel2302/device-forge/tree/v1.0.0/examples/inputs) in VS Code. In the preview, open Developer Tools and select Peripherals. Turn the encoder and press the side key. Compare the events with the channel names in device-forge.json. Physical buttons are distinct from on-screen buttons.

## Connect a target

1. Initialize the display and input drivers in your firmware. Enable the fonts listed by the compiler.
2. Build the generated UI with LVGL 9.1. Use the existing LVGL task to load the screen and drive timers. Modular projects may emit additional source and header files.
3. Review the project firmware commands before trusting a workspace. Verify the firmware, confirm the USB port, then upload when the device can safely restart.
4. Use the USB panel with a telemetry-enabled firmware. Compare active animation FPS with idle readings. Record internal RAM and PSRAM separately.

## Troubleshooting

| Symptom | First check |
| --- | --- |
| Missing input | Compare the manifest ID with useButton or useEncoder. |
| Storage resets | Verify that the device registered the correct numeric or text callback. |
| Port busy | Close other serial monitors and reconnect the USB session. |
| Preview differs from hardware | Compare fonts, screen size, color format and driver configuration. |

[Home](Home.md) · [Contributing](Contributing.md)
