# ATC actuator

The Makera Z1's automatic tool changer (ATC) needs something to press the collet lever. An ESP32 drives a TB6600 and a stepper motor that turns the lever through a pulley drive (GT2, about 1:4 planned), homes on a limit switch and obeys line-based commands. Its firmware, its network bridge and a bench tool live in `tools/atc-actuator/`; this page is the contract OpenSpindle follows.

## Vocabulary

- **Closed** (`CLOSED`): lever released, resting on the home switch. The collet holds the tool. It is the rest position and the step origin.
- **Open** (`OPEN`): lever pressed by `open_steps` steps. The collet lets the tool go.
- **"Collet open" switch** (optional, `open_sensor_enabled 1`): confirms the lever reached the end of its travel.

Commands are named by their effect on the collet: `OPEN` opens it (the tool can fall), `CLOSE` closes it.

## Link

Serial over USB at 115200 baud, 8N1, one ASCII line per message ended by `\n` (`\r` is ignored). A line holds at most 96 characters.

### Opening the port and reboots

On macOS, opening the port reboots the board: the CP2102 driver toggles DTR and RTS, wired to the EN pin. A host therefore keeps the port open for its whole session and opens it exclusively. A 10 µF capacitor between EN and GND stops these reboots (BOOT must then be held to flash the board). Through the [Raspberry Pi bridge](#raspberry-pi-bridge), the port stays open and the board does not reboot on connect.

At boot:

- the motor is disabled and nothing moves;
- the state is `UNHOMED`: homing is required before any opening;
- the board sends `HELLO atc-z1 fw=<version> reset=<cause> state=UNHOMED`.

After connecting, the host waits for `HELLO`; if none comes (the board did not reboot), it sends `PING`. Lines that do not start with a protocol prefix (`HELLO`, `ACK`, `DONE`, `ERR`, `EVT`, `PARAM`, `#`) are ignored: the boot loader writes on the same port.

**A `HELLO` received during a session cancels any pending command**: the board rebooted, no `DONE` or `ERR` will come, and the position is lost.

### Raspberry Pi bridge

The ESP32 can be plugged into a Raspberry Pi running `tools/atc-actuator/bridge/atc-bridge.py` (systemd service `atc-bridge`). The bridge keeps the serial port open and the host connects over TCP, port 2230, with exactly the same protocol. There is usually no `HELLO` after connecting: the host sends `PING`.

- One client at a time. A client arriving while the previous one's departure is handled waits up to 1.5 s; after that it gets `ERR - BRIDGE_BUSY` and is disconnected.
- `BRIDGE RESET`, alone on its line without an id, reboots the ESP32 through EN; the line is not sent to the board, which answers with `HELLO`.
- When the client goes away (closed, reset, or silent past a TCP keepalive of about 3 s), and when the bridge's service stops, the bridge asks the board for its state and sends `STOP` only if it is moving. At rest it does nothing: an open collet stays open.
- A client that vanishes without closing its connection (computer asleep, Wi-Fi lost) is only noticed after about 3 s, and a move lasts about 1 to 3 s: such a move usually ends before the bridge can stop it. The firmware's own checks still apply to it. A closed or reset connection is noticed at once.
- The id `999999999` is reserved for the bridge's own commands: their replies are not forwarded, and a client line using it gets `ERR 999999999 BAD_ARGUMENT`.
- While the serial port is lost, a client line gets `ERR - SERIAL_UNAVAILABLE`; a client line longer than 256 characters gets `ERR - LINE_TOO_LONG` and is dropped up to its newline.

## Commands

Form: `[<id>] <VERB> [arguments]`. The id is an optional integer of 1 to 9 digits, echoed in the reply; without one, the reply carries `-`. An invalid id gets `ERR - BAD_ARGUMENT`, except `STOP`, which still runs and is answered as `-`. Verbs are case-insensitive.

| Command             | During a move | Effect                                                                                                               |
| ------------------- | ------------- | -------------------------------------------------------------------------------------------------------------------- |
| `PING`              | yes           | `DONE <id> PING atc-z1 fw=<version>`                                                                                 |
| `STATUS`            | yes           | full state (below)                                                                                                   |
| `STOP`              | yes           | immediate stop, motor disabled; state `UNHOMED`, except a fault, which stays `FAULT`                                 |
| `HOME`              | no            | homing, ends `CLOSED`; refused with the collet open, or with the "collet open" switch pressed (`OPEN_SENSOR_ACTIVE`) |
| `OPEN`              | no            | opens the collet; needs `CLOSED` and the home switch pressed                                                         |
| `CLOSE`             | no            | closes the collet; needs `OPEN`                                                                                      |
| `CLEAR`             | no            | clears a fault (`UNHOMED`); answers the actual state                                                                 |
| `GET [key]`         | no            | one setting, or all of them (`PARAM` lines)                                                                          |
| `SET <key> <value>` | no            | changes a setting in memory                                                                                          |
| `SAVE`              | no            | saves the settings (kept across reboots)                                                                             |
| `DEFAULTS`          | no            | restores the defaults except the wiring, without saving; refused with the collet open                                |

A command refused during a move gets `ERR <id> BUSY <state>`.

The wiring settings are `dir_invert`, `ena_on_level`, `home_active_level`, `open_sensor_enabled` and `open_sensor_active_level`, and `DEFAULTS` keeps them. Setting one of them, or `DEFAULTS`, disables the motor and returns to `UNHOMED`. Both are refused with the collet open (`NOT_CLOSED`), so the lever is never released uncontrolled. `SET` of `open_steps`, `home_overtravel` and `switch_clear_steps` is refused with the collet open too: they set the checks made while closing.

## Replies

- `ACK <id> <VERB>`: a move is accepted (`HOME`, `OPEN`, `CLOSE`).
- `DONE <id> <VERB> [details]`: the command succeeded. For a move it comes at the end, with `pos=<steps>` (and `already` if the collet was already in the requested state).
- `ERR <id> <CODE> [details]`: the command failed or was refused.
- `EVT FAULT <CODE>`: the board has just faulted.
- `# ...`: diagnostics, only with `debug=1`.

An accepted move gets `ACK`, then exactly one `DONE` or `ERR` with the same id, unless the board reboots (`HELLO`). A move refused outright gets only `ERR`. A command stopped by `STOP` gets `ERR <id> STOPPED`. The board never retries a command on its own. A line too long gets `ERR - LINE_TOO_LONG`.

`STATUS` answers:

```
DONE <id> STATUS state=<state> pos=<steps> target=<steps> home=<0|1> open_sensor=<0|1> motor=<on|off> fault=<code|none>
```

States: `UNHOMED`, `HOMING`, `CLOSED`, `OPENING`, `OPEN`, `CLOSING`, `FAULT`.

## What `DONE OPEN` guarantees

The motor runs open-loop: without a sensor, the board cannot tell whether the lever followed.

- **With the "collet open" switch**, `DONE OPEN` confirms the lever is at the end of its travel. The switch has 50 ms after the last step to close; otherwise `OPEN_NOT_CONFIRMED`.
- **Without it**, `DONE OPEN` only says the steps were sent. Steps lost while opening show at the next `CLOSE`, which finds the home switch too early (`POSITION_LOST`).

An automatic tool change must therefore rely on the "collet open" switch.

## Faults

A fault stops the move, disables the motor and answers `ERR` to the current command. `CLEAR` then `HOME` start again.

| Code                 | Cause                                                                                                                                  |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `HOME_NOT_FOUND`     | the home switch was not found within `home_max_steps` steps (switch unplugged, belt skipped)                                           |
| `SWITCH_STUCK`       | the home switch stays pressed while the lever moves away (stuck switch, wrong polarity)                                                |
| `POSITION_LOST`      | home switch missing on arriving closed or before an opening, or found too early while closing: the lever is not where the board thinks |
| `OVERTRAVEL`         | "collet open" switch reached while homing: the motor turns the wrong way                                                               |
| `OPEN_NOT_CONFIRMED` | end of opening without the "collet open" switch (when enabled)                                                                         |
| `MOVE_TIMEOUT`       | a move took longer than its expected duration plus `move_timeout_ms`                                                                   |

Refusals without a fault: `NOT_HOMED`, `NOT_CLOSED`, `FAULTED`, `BUSY`, `BAD_CONFIG`, `OPEN_SENSOR_ACTIVE`, `UNKNOWN_COMMAND`, `UNKNOWN_PARAM`, `OUT_OF_RANGE`, `BAD_ARGUMENT`, `LINE_TOO_LONG`, `SAVE_FAILED`.

## Homing

Homing starts from an unknown position. `HOME` and `OPEN` answer `BAD_CONFIG`, before any step, when the travels are inconsistent:

- `open_steps` must exceed `home_overtravel + switch_clear_steps`, or the switch checks during `OPEN` and `CLOSE` could never trigger;
- `home_backoff_max` is at most `home_overtravel + switch_clear_steps`: a switch that does not clear within that travel is stuck, and pushing further would open the collet;
- `home_max_steps` is at most twice `open_steps`.

1. If the switch is already pressed, the lever backs off towards opening, by at most `home_backoff_max` steps.
2. The lever returns towards closing at `home_speed` (capped at `speed`) until the switch trips, by at most `home_max_steps` steps.
3. The trip point counts as `home_overtravel`; the lever moves on to 0, switch firmly pressed.

Home is always found from the closed side, approaching from the same direction. The "collet open" switch, when enabled, is watched throughout homing.

## Checks during moves

- Switches are debounced: a change counts after 2 ms of stable reads.
- `OPEN`: past `home_overtravel + switch_clear_steps`, the home switch must be free; on arrival, the "collet open" switch must be pressed when enabled.
- `CLOSE`: the home switch must not trip before `home_overtravel + switch_clear_steps`; on arrival at 0 it must be pressed.
- Each move times out after its expected duration (travel, speed, ramp) plus `move_timeout_ms`.

## Settings

| Key                        | Default | Role                                                                                |
| -------------------------- | ------- | ----------------------------------------------------------------------------------- |
| `open_steps`               | 800     | steps between closed and open (to measure)                                          |
| `speed`                    | 1600    | steps/s when opening and closing                                                    |
| `accel`                    | 4000    | steps/s²                                                                            |
| `home_speed`               | 400     | steps/s while homing                                                                |
| `home_max_steps`           | 1200    | longest travel to find home (at most 2 × `open_steps`)                              |
| `home_backoff_max`         | 100     | longest travel to clear the switch (at most `home_overtravel + switch_clear_steps`) |
| `home_overtravel`          | 20      | steps past the trip point, at rest                                                  |
| `switch_clear_steps`       | 80      | travel past which the switch must be free                                           |
| `move_timeout_ms`          | 3000    | margin added to a move's expected duration                                          |
| `dir_invert`               | 0       | 1 reverses the motor                                                                |
| `ena_on_level`             | 0       | ENA pin level that enables the motor                                                |
| `home_active_level`        | 0       | level read with the home switch pressed (0: NO switch to ground)                    |
| `open_sensor_enabled`      | 0       | 1 requires the "collet open" switch                                                 |
| `open_sensor_active_level` | 0       | level read when it is pressed                                                       |
| `idle_disable`             | 1       | 1 disables the motor when closed                                                    |
| `debug`                    | 0       | 1 writes `#` lines                                                                  |

Saved settings survive a firmware update. When a new version tightens a bound, `HOME` and `OPEN` answer `BAD_CONFIG` with the rule at fault: fix the setting with `SET`, then `SAVE`.

## Wiring

Board: ESP32 DevKit (ESP32-D0WD-V3, 4 MB, CP2102 USB-serial), TB6600 driver, 17HS4401 motor.

| Signal                                   | ESP32 pin | To                               |
| ---------------------------------------- | --------- | -------------------------------- |
| Step                                     | GPIO25    | TB6600 PUL+                      |
| Direction                                | GPIO26    | TB6600 DIR+                      |
| Enable                                   | GPIO27    | TB6600 ENA+                      |
| Ground                                   | GND       | TB6600 PUL−, DIR− and ENA−       |
| Home switch (collet closed)              | GPIO32    | NO switch, other terminal to GND |
| "Collet open" switch (optional, advised) | GPIO33    | NO switch, other terminal to GND |

- The switch inputs use the internal pull-up: nothing else to wire. An NC switch is set with `home_active_level 1`.
- These pins do not disturb the ESP32's boot. GPIO34 to 39 are avoided: they have no pull-up.
- The TB6600 expects 5 V signals; the ESP32's 3.3 V is enough on most modules. If the motor skips steps or does not respond, a 3.3 → 5 V level shifter fixes it.
- The TB6600 and the ESP32 share only the signal ground; the 24 V supply goes straight to the TB6600.

To find on the bench:

- **ENA's active level.** On most TB6600 modules, a powered ENA input **disables** the motor, so `ena_on_level 0` (the default) enables it when low. Check by hand that the shaft turns freely at rest (`STATUS`: `motor=off`); otherwise `SET ena_on_level 1`.
- **During an ESP32 reboot** its pins float: ENA is not powered and the TB6600 keeps the motor enabled, without pulses. The motor holds its position and does not turn. The firmware disables the motor first thing at boot.
- **Direction**: check it **with the belt removed**, motor alone. `HOME` must turn the way that would bring the lever back onto the switch; otherwise `SET dir_invert 1`, then `SAVE`. The "collet open" switch, when fitted, also stops a homing that starts the wrong way.
- **Current**: 1.5 A on the TB6600 for the 17HS4401. **Microstepping**: 1/8 (1600 steps per turn) to start with.
