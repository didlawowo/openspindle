# Panel

The **Panel** tab shows the machine in the size of a 4-inch touch screen, 480 × 320, for following a job and jogging from one small view. It shows the same machine state as the rest of the app, over the same connection, so it reads and controls whichever device the app is connected to, the simulators included.

- **Follow**: the device's name and state, the work position of X, Y and Z in large figures, and of A when the machine reports one, the running job's name, phase and progress (line, percentage and elapsed time, as the Job tab shows them), and the tool in the spindle with the one the machine asks for during a tool change. For a job this window started, the time left shows under the progress, from the same estimate as the Job tab's timeline; for a job it did not start, the machine reports no estimate and the Panel shows none.
- **Controls**: the Device page's jog card, with steps of 0.1, 1 and 10 mm instead of the Device page's five, and the same speeds, homing and go-to moves, each disabled with the reason the machine would refuse it.
- Under both: Reset, which asks before it reboots the controller, as on the Device page; Pause while the program runs, Resume while it waits; and Stop, shown while a machine is connected and hidden without one. Stop follows the machine's availability as everywhere in the app, and is the app's stop, not a hardware emergency stop.

The Panel never runs a program: Run stays on the Job tab. Nothing moves the machine without a press on one of its controls, and a command is never sent again by itself. The spindle, vacuum and light stay on the Device page.

## Screen on the Pi: design note for the USB relay

Status: design only. Nothing of this runs on the Pi yet, and nothing is installed there without Chris's agreement.

The Pi beside the Z1 carries the USB relay (`z1-usb-pont.py`): it opens the Z1's USB link, which speaks the same framed protocol as the machine's TCP port 2222, and serves it to one TCP client. The 4-inch screen (480 × 320 SPI, XPT2046 resistive touch) sits on the same Pi. The chosen transport is that the screen talks to the machine through this relay, without OpenSpindle on the Pi.

### Two clients

The relay accepts **one client at a time** (`listen(1)`, a lock around the USB device): while OpenSpindle on the Mac is connected through it, a second client is refused. The Z1 itself takes a USB client and a Wi-Fi client at once (tried read-only for 6 s), but that does not make the relay share.

Options, to decide:

1. **The relay fans out**: it keeps the one USB link and serves several TCP clients. Every client's bytes go to the machine; every reply goes to every client. Two writers on one stream interleave commands and file transfers, so the relay would have to give the line to one writer and let the others only read, except for Stop.
2. **The screen reads, the Mac drives**: the relay gives the screen a read-only copy of what the machine sends (status reports), and forwards from the screen only the Makera adapter's halt frame (`adapter.halt`). Whether the relay can slip that frame in while the Mac uploads a file, without breaking the transfer's framing, is still to check. Jog and Reset from the screen then work only while no other client is connected.
3. **The screen goes through OpenSpindle**: the Mac's app exposes the Panel's state and commands to the Pi. That is a server in the app, which the product rule "Electron only" excludes without Chris's agreement.

Recommendation: option 2. It keeps one writer on the machine at a time, keeps Stop available on both sides, and needs no server in OpenSpindle. The screen's jog is then for when the Mac is not connected, or the Mac's connection gives way to it while it is idle.

Stop always available: in option 2 the relay forwards the screen's Stop even while the Mac holds the line, so Stop stays on both sides, once the point above is checked. Neither side retries a command after reconnecting.

### What the screen shows when the Mac runs the job

The relay sees only the serial stream. From the machine's status reports the screen gets the state, the work and machine positions, the tool, the feed and spindle overrides, and, while it runs a file, the line it plays, its percentage and the elapsed time. The time left comes from OpenSpindle, which follows the job along the plan it sent, and so does the program's name as the app shows it. Without a channel from the Mac, the screen shows the state, the position, the tool, the progress and the elapsed time, and no time left rather than a made-up one.

### Technology on the Pi

A Pi 4 with 1 GB and an SPI screen redraws slowly (a full 480 × 320 frame in 16-bit colour at 16 MHz takes about 150 ms, some six frames a second) and has no room for a browser beside the relay. A small native program is the candidate, to try on the hardware: Python, as the relay already is, drawing on the framebuffer or DRM device with a light toolkit (pygame, or LVGL through its Python binding), reading touches from the `ads7846` input device. It shares the relay's process or talks to it over a local socket.

What it keeps of the Panel: the layout and its decisions as `src/features/panel/panel-layout.ts` states them (work position in large figures, Pause or Resume beside Stop, Stop hidden without a machine, jog steps of 0.1, 1 and 10 mm, Reset behind a confirmation), and the machine's status parsing, which would be written again in Python from `src/machine/firmware/makera` rather than shared.

### The "Electron only" rule

The screen's program is another program for the Pi, not a browser build or a browser fallback of OpenSpindle: OpenSpindle stays an Electron app. The program reuses none of OpenSpindle's code at run time, so the rule holds; it is a separate tool, like the simulator or the relay.
