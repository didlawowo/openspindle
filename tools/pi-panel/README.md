# Pi panel

The Raspberry Pi beside the Makera Z1 links to the machine over USB and serves that link on the network. Its 4-inch touch screen (480 × 320 SPI, XPT2046 resistive touch) shows the machine's state, and jogs, stops and resets it, through the same link.

- `z1_relay.py`: the relay. One link to the machine (the Z1's USB device on the Pi, or a TCP address for testing), one pilot (OpenSpindle on the Mac, port 2222) and any number of screens (port 2224, local only by default). With `--name`, it announces the machine on UDP 3333 under the name the machine itself announces over Wi-Fi (`Makera_Z1_FE80` in `z1-relay.service`), so OpenSpindle knows it as the same machine whichever way it connects; a plate set up for the Z1 then follows it through the Pi.
- `panel.py`: the screen's program, in pygame. On the Pi it draws on the screen's framebuffer and reads its touch device (`fbscreen.py`), since the SPI screen has no DRM output; `--window` opens a 480 × 320 window instead.
- `policy.py`: what a screen may do, and when. `makera.py`: Makera framing and status reports.
- `z1-relay.service`, `pi-panel.service`: their systemd units; `99-makera-z1.rules`: the udev rule that lets the relay open the Z1 without root.

This is a separate program for the Pi, not a browser build of OpenSpindle: OpenSpindle stays an Electron app, and the panel uses none of its code at run time, like the simulator.

## What the screen does

- **Follow**: the state, the work position in large figures, the machine position small under it, the alarm and the tool, named "3D probe" when it is the number `--probe-tool` gives (9999 for the Z1 in `pi-panel.service`, as OpenSpindle numbers it); while a program plays, its line, percentage and elapsed time. The time left is not shown: only OpenSpindle knows it, and it does not send it to the relay.
- **Controls**: jog X, Y and Z by 0.1, 1 or 10 mm at 2, 10 or 25 % of the jog speed, Unlock while the machine is in alarm, and Reset, which asks before it reboots the controller. Presses closer than 0.4 s after a command are dropped (a resistive screen bounces), and Reset's confirmation takes no press in its first 0.6 s.
- **Stop**, at the bottom right, shown while the relay is linked to a machine and hidden otherwise. It is the controller's halt, not a hardware emergency stop.

There is no Run, spindle, vacuum or light: programs are run from OpenSpindle's Job tab.

## Who may do what

The Mac drives the machine; the screen follows it.

- The pilot's frames reach the machine unchanged, a whole frame at a time. Everything the machine sends reaches the pilot and every screen.
- A screen's Stop always reaches the machine, between two of the pilot's frames, even during a file transfer.
- A screen's jog, unlock and reset reach the machine only while no program is sent or played (no file frame from the pilot for 5 seconds and no progress in the machine's last status), the pilot has sent no other command for 2 seconds (OpenSpindle's status and `diagnose` polls do not count), and a status under 2 seconds old shows the machine Idle or in Alarm. A jog also needs Idle and the controller in millimetres: in inches (G20) the screen's millimetre steps would go 25.4 times too far, and a status report without a whole C field leaves the unit mode unknown. A greyed control says why on the screen. Otherwise the screen greys them, and the relay drops them if they come anyway.
- Anything else a screen sends is dropped. Neither side sends a command again by itself.
- While the pilot does not ask for the status, the relay asks for it twice a second so the screen stays current.

The relay lets go of a pilot whose link died without a word within about 25 seconds (TCP keepalive and user timeout) and of a screen that does not take its bytes within 0.5 seconds, so neither holds up the machine. A relay thread that fails ends the process, and systemd restarts it.

Limits: the pilot port listens on every interface without authentication, like the earlier bridge: anyone on the local network can drive the machine through it. While the Mac is connected and idle, the machine's answers to the screen's commands (an `ok` after a jog) also reach the Mac.

## Try it on a computer

Against the Z1 simulator, without a machine, from the repository root:

```
npm run sim:z1 -- --port 2242 --camera-port 2243 --name pi-panel-sim
python3 tools/pi-panel/z1_relay.py --upstream tcp://127.0.0.1:2242 --listen 127.0.0.1 --port 2232
uv run --with pygame tools/pi-panel/panel.py --window
```

Without `--name` the relay does not announce itself on the network. OpenSpindle can connect to the relay as the pilot at 127.0.0.1:2232.

`uv run --with pytest pytest tools/pi-panel` runs the policy's tests.

## Install on the Pi

These steps need root on the Pi, and the screen itself first: its overlay and checks are in docs/panel.md, "Installing the 4-inch screen on the Pi".

1. Stop the earlier bridge if it runs: `sudo systemctl disable --now z1-usb-pont.service`
2. Accounts and fonts: `sudo useradd --system --no-create-home --groups video,input pi-panel`, `sudo useradd --system --no-create-home --groups plugdev z1pont` if the earlier bridge did not create it, and `sudo apt install fonts-dejavu-core fontconfig` (Raspberry Pi OS Lite has no fonts; pygame finds them through `fc-list`).
3. Copy the folder: `scp -r tools/pi-panel <user>@<pi-host>:/tmp/pi-panel`, then on the Pi `sudo mkdir -p /opt/pi-panel && sudo cp /tmp/pi-panel/*.py /opt/pi-panel/`
4. Python environment: `sudo python3 -m venv /opt/pi-panel/.venv && sudo /opt/pi-panel/.venv/bin/pip install pyusb pygame` (the relay needs pyusb, the screen pygame).
5. USB access and units: `sudo cp /tmp/pi-panel/99-makera-z1.rules /etc/udev/rules.d/ && sudo udevadm control --reload && sudo udevadm trigger`, then `sudo cp /tmp/pi-panel/*.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now z1-relay.service pi-panel.service`
6. Check: `journalctl -u z1-relay.service -f` shows `machine linked`, then `screen connected`; the screen shows the position.

The relay runs as `z1pont` (group `plugdev`, which the udev rule for 303A:4002 lets open the Z1), the screen as `pi-panel` in the `video` and `input` groups, which reach the framebuffer and the touch device.

- **Touch**: the screen reads the `ADS7846 Touchscreen` device itself and logs each tap's raw and screen position (`journalctl -u pi-panel.service`). `pi-panel.service` carries the Waveshare 4inch (C)'s mapping with `rotate=90`: `--touch-swapxy --touch-invx --touch-calibration 420,3740,485,3820`, the raw values at the visible edges, measured from taps in the four corners. Another board or rotation needs its own, measured the same way.
- **Undo**: `sudo systemctl disable --now pi-panel.service z1-relay.service`, then `sudo systemctl enable --now z1-usb-pont.service` brings the earlier bridge back.
