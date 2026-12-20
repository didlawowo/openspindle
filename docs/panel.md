# Panel

The **Panel** tab shows the machine in the size of a 4-inch touch screen, 480 × 320, for following a job and jogging from one small view. It shows the same machine state as the rest of the app, over the same connection, so it reads and controls whichever device the app is connected to, the simulators included.

- **Follow**: the device's name and state, the work position of X, Y and Z in large figures, and of A when the machine reports one, the running job's name, phase and progress (line, percentage and elapsed time, as the Job tab shows them), and the tool in the spindle with the one the machine asks for during a tool change. For a job this window started, the time left shows under the progress, from the same estimate as the Job tab's timeline; for a job it did not start, the machine reports no estimate and the Panel shows none.
- **Controls**: the Device page's jog card, with steps of 0.1, 1 and 10 mm instead of the Device page's five, and the same speeds, homing and go-to moves, each disabled with the reason the machine would refuse it.
- Under both: Reset, which asks before it reboots the controller, as on the Device page; Pause while the program runs, Resume while it waits; and Stop, shown while a machine is connected and hidden without one. Stop follows the machine's availability as everywhere in the app, and is the app's stop, not a hardware emergency stop.

The Panel never runs a program: Run stays on the Job tab. Nothing moves the machine without a press on one of its controls, and a command is never sent again by itself. The spindle, vacuum and light stay on the Device page.

The panel is the 4-inch touch screen on the Raspberry Pi that sits beside the Makera Z1.

## Installing the 4-inch screen on the Pi

This section sets up the Waveshare 4inch RPi LCD (C), a 480 × 320 touch screen that sits on the GPIO header of a Raspberry Pi 4, so the Pi shows its console on it and reads touches. It covers the screen only. The steps need root on the Pi.

### Which screen this is

The Waveshare 4inch RPi LCD (C) uses the SPI0 bus: LCD chip select on CE0 (GPIO 8), touch chip select on CE1 (GPIO 7), D/C on GPIO 24, reset on GPIO 25 and the touch interrupt on GPIO 17. On the board checked here, its LCD controller is an ST7796S and its touch controller an XPT2046, which the kernel's `ads7846` driver reads.

The kernel's `piscreen` overlay and a plain `ili9486` setup leave this screen white: they send an ILI9486 init sequence, not the ST7796S one. Waveshare's `waveshare4c` overlay sends the right one, through the fbtft `fb_ili9486` driver.

Waveshare's `LCD4C-show` script installs that overlay but also overwrites `config.txt` and removes the KMS graphics driver: do not run it. Copy only the overlay.

### Steps

1. Keep a copy of the boot configuration, once, so a second run does not replace it: `sudo cp -n /boot/firmware/config.txt /boot/firmware/config.txt.before-screen`
2. Download the overlay from Waveshare's repository, at the commit checked here, to the boot partition under the name the kernel expects: `sudo curl -fL -o /boot/firmware/overlays/waveshare4c.dtbo https://raw.githubusercontent.com/waveshareteam/LCD-show/38c9edcdd856a6b73d3ef83b3e1d9472728680ba/waveshare4c-overlay.dtb`. Its SHA-256 is `463d1cb027d874d7a125b3410d8f3945b784fe67ceaf70e9e064e1546f312f7a` (`sha256sum /boot/firmware/overlays/waveshare4c.dtbo`).
3. Add these lines at the end of `/boot/firmware/config.txt`, after an `[all]` line (add one if the last section is a filter such as `[pi4]`), and keep the existing `dtoverlay=vc4-kms-v3d` line:

   ```ini
   dtparam=spi=on
   dtoverlay=waveshare4c,rotate=90
   ```

4. Restart the Pi: `sudo reboot`
5. Check, after it is back on the network:
   - display: the console appears on the screen; `cat /sys/class/graphics/fb*/name` lists `fb_ili9486` (`fb0` without an HDMI display, `fb1` with one), and that framebuffer's `virtual_size` is `480,320`;
   - touch: `cat /proc/bus/input/devices` lists `ADS7846 Touchscreen`, and `sudo evtest` (`sudo apt install evtest`) on its event device prints events while someone touches the screen;
   - kernel messages: `dmesg | grep -Ei 'fbtft|ili9486|ads7846'`.

### Orientation and touch

`rotate` takes 0, 90, 180 or 270; 90 gives landscape. The touch controller reports raw positions that do not follow `rotate`: a program that reads the touch device maps them to the screen itself.

### Undo

If the Pi does not come back, put the card in another computer and copy `config.txt.before-screen` over `config.txt` on the boot partition. On a running Pi: `sudo cp /boot/firmware/config.txt.before-screen /boot/firmware/config.txt && sudo reboot`
