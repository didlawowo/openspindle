# Panel

## Installing the 4-inch screen on the Pi

This section sets up the Waveshare 4inch RPi LCD (C), a 480 × 320 touch screen that sits on the GPIO header of a Raspberry Pi 4, so the Pi shows its console on it and reads touches. It covers the screen only; installing the panel program on the Pi is a separate step. The steps need root on the Pi.

### Which screen this is

The Waveshare 4inch RPi LCD (C) uses the SPI0 bus: LCD chip select on CE0 (GPIO 8), touch chip select on CE1 (GPIO 7), D/C on GPIO 24, reset on GPIO 25 and the touch interrupt on GPIO 17. Its LCD controller is an ST7796S and its touch controller an XPT2046, which the kernel's `ads7846` driver reads.

The kernel's `piscreen` overlay and a plain `ili9486` setup leave this screen white: they send an ILI9486 init sequence the ST7796S ignores. Waveshare's `waveshare4c` overlay sends the right one, through the fbtft `fb_ili9486` driver.

Waveshare's `LCD4C-show` script installs that overlay but also overwrites `config.txt` and removes the KMS graphics driver: do not run it. Copy only the overlay.

### Steps

1. Keep a copy of the boot configuration: `sudo cp /boot/firmware/config.txt /boot/firmware/config.txt.before-screen`
2. Copy the overlay from Waveshare's repository (`waveshare4c-overlay.dtb` in `waveshareteam/LCD-show`) to the boot partition under the name the kernel expects: `sudo cp waveshare4c-overlay.dtb /boot/firmware/overlays/waveshare4c.dtbo`
3. Add these lines at the end of `/boot/firmware/config.txt`, under `[all]`, and keep the existing `dtoverlay=vc4-kms-v3d` line:

   ```ini
   dtparam=spi=on
   dtoverlay=waveshare4c,rotate=90
   ```

4. Restart the Pi: `sudo reboot`
5. Check, after it is back on the network:
   - display: the console appears on the screen; `cat /sys/class/graphics/fb0/name` prints `fb_ili9486` and `cat /sys/class/graphics/fb0/virtual_size` prints `480,320`;
   - touch: `cat /proc/bus/input/devices` lists `ADS7846 Touchscreen`, and `sudo evtest` on its event device prints events while someone touches the screen;
   - kernel messages: `dmesg | grep -Ei 'fbtft|ili9486|ads7846'`.

### Orientation and touch

`rotate` takes 0, 90, 180 or 270; 90 gives landscape. If the touch axes do not follow the picture after a rotation, a libinput calibration matrix in a udev rule corrects them without an interactive tool.

### Undo

If the Pi does not come back, put the card in another computer and copy `config.txt.before-screen` over `config.txt` on the boot partition. On a running Pi: `sudo cp /boot/firmware/config.txt.before-screen /boot/firmware/config.txt && sudo reboot`
