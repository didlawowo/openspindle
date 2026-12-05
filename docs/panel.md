# Panel

## Installing the 4-inch screen on the Pi

This section sets up a 4-inch touch screen that sits on the GPIO header of a Raspberry Pi 4, so the Pi shows its console on it and reads touches. It covers the screen only; installing OpenSpindle on the Pi is a separate step.

Status: written from the screen's family and the overlays the Raspberry Pi kernel ships, not yet tried on the hardware. The steps need root on the Pi.

### Which screen this is

The common 4-inch screens that sit on the GPIO header come in two kinds:

- **SPI**, 480 × 320, with a resistive XPT2046 touch controller (Waveshare 4inch RPi LCD (A), "MHS-4.0"). They use only the SPI0 bus and a few pins: LCD chip select on CE0 (GPIO 8), touch chip select on CE1 (GPIO 7), D/C on GPIO 24, reset on GPIO 25 and the touch interrupt (PENIRQ) on GPIO 17.
- **DPI**, 480 × 800 or 720 × 720, with an I²C capacitive touch controller (Pimoroni HyperPixel 4, Waveshare 4inch DPI). They take almost every GPIO pin.

A screen whose touch controller is an XPT2046 is the SPI kind. Its LCD controller is an ILI9486. The kernel's driver for the XPT2046 is `ads7846`, which is compatible.

Without any overlay, the Pi shows no SPI device (`/dev/spidev*`), no framebuffer and no touch input. A quick read-only check of the touch line: with the board fitted, GPIO 17 reads high even with its pull-down, since the XPT2046 holds PENIRQ high while nothing touches the screen (`pinctrl get 17`).

### Overlays to try

Neither `waveshare35a` nor `mhs40` ships with the kernel, and makers' `LCD-show` scripts rewrite the system: do not use them. The kernel's overlays that fit, in order:

1. **`piscreen`**: an ILI9486 at 480 × 320 on SPI0 CE0 with an `ads7846` touch controller on CE1, D/C on GPIO 24, reset on GPIO 25 and PENIRQ on GPIO 17, the same wiring as the Waveshare 4-inch (A). Its `drm` option selects the DRM driver instead of the older fbtft one.
2. **`mipi-dbi-spi` with `ads7846`**: the generic DRM driver for SPI panels, if the `piscreen` controller setup shows wrong colours or a garbled picture. It needs the panel's init commands in `/lib/firmware/panel.bin`, built with the `mipi-dbi-cmd` tool from the panel-mipi-dbi project.

### Steps

1. Keep a copy of the boot configuration: `sudo cp /boot/firmware/config.txt /boot/firmware/config.txt.before-screen`
2. Add these lines at the end of `/boot/firmware/config.txt`, under `[all]`:

   ```ini
   dtparam=spi=on
   dtoverlay=piscreen,drm,speed=16000000,rotate=90
   ```

3. Restart the Pi: `sudo reboot`
4. Check, after it is back on the network:
   - display: `kmsprint` lists a 480 × 320 connector besides HDMI, or `ls /sys/class/drm` shows a new card; the console appears on the screen;
   - touch: `cat /proc/bus/input/devices` lists `ADS7846 Touchscreen`, and `sudo evtest` on its event device prints events while someone touches the screen;
   - kernel messages: `dmesg | grep -Ei 'ili9486|ads7846|spi'`.

### Orientation and touch

`rotate` takes 0, 90, 180 or 270; 90 gives landscape with the header on the long side. The touch axes follow the overlay's options, added to the same `dtoverlay=piscreen` line:

- `swapxy` when moving a finger across moves the pointer up and down;
- `invx` or `invy` when one axis runs the wrong way.

Change one option at a time, then restart. If the touch still drifts after that, a libinput calibration matrix in a udev rule corrects it without an interactive tool.

### Undo

If the Pi does not come back, put the card in another computer and copy `config.txt.before-screen` over `config.txt` on the boot partition. On a running Pi: `sudo cp /boot/firmware/config.txt.before-screen /boot/firmware/config.txt && sudo reboot`
