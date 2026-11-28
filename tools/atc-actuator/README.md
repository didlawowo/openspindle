# ATC actuator

Firmware, network bridge and bench tool of the ESP32 that presses the Makera Z1's collet lever for the automatic tool changer. The protocol, wiring and settings are in [docs/atc-actuator.md](../../docs/atc-actuator.md).

- `firmware/`: PlatformIO project (Arduino, AccelStepper) for an ESP32 DevKit.
- `bridge/`: serial-to-TCP bridge for the Raspberry Pi the ESP32 is plugged into, with its systemd service and installer.
- `atc.py`: bench tool (console, single command, board check), run with uv.

## Commands

Prerequisites: PlatformIO (`uv tool install platformio`), esptool, uv, go-task. `PORT` is a local port (`/dev/cu.usbserial-0001` by default) or the bridge (`socket://<pi-host>:2230`).

```
task atc:build                                   # compile the firmware
task atc:flash                                   # flash the ESP32 plugged into this computer
task atc:check PORT=... -- --motor-unplugged     # board check, motor unplugged
task atc:console PORT=...                        # type commands by hand
task atc:cmd PORT=... CMD="STATUS"               # one command
task atc:bridge:install PI=<user>@<pi-host> -- --dry-run
```

- Opening a local port reboots the board on macOS: `atc:cmd` suits a single command (`STATUS`, `GET`). A sequence (`HOME` then `OPEN`, `SET` then `SAVE`) goes in `atc:console`, or through the bridge, where the board does not reboot.
- While the bridge runs, it holds the ESP32's port. Flash the ESP32 plugged back into the computer.
- On the Pi, `journalctl -u atc-bridge.service -f` follows the bridge's log. Installing again while a client is connected is refused (`--force` overrides).

## Limits

- `open_steps`, speeds and acceleration are provisional: they are measured on the bench.
- Without the "collet open" switch, `DONE OPEN` does not prove the collet opened.
- `atc:check` covers the protocol and the faults with nothing plugged in. A successful homing, the pulses to the TB6600 and ENA's active level are found on the bench.
