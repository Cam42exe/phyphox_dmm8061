# phyphox dual-channel device reader

The `phyphox_dmm8061.ino` sketch reads two serial measurement channels and sends them to
phyphox over BLE. Each channel can use either a Tecpel DMM-8061 (FS9721 protocol, 2400 baud)
or a KERN scale (9600 baud).

In phyphox, open the **Geräte** page and select the device connected to each channel. Both
channels default to the Tecpel DMM-8061. The **XY-Plot** and **Zeit** pages show the latest
readings; the time page also shows the KERN scale stability flag for each channel.

## CSV plotter

The `site/` directory contains a client-only CSV plotter for comparing multiple phyphox
exports. It plots `myData3` against `myData2`, supports per-file X/Y scale multipliers, and
can normalize each file independently to 0–100. Raw measurements are shown by default, with
5% axis padding and a small fallback range for constant values; normalization is optional. Its
theme follows the browser preference by default and can be changed with the dark mode switch.
Files are processed locally in the browser.

The GitHub Actions workflow in `.github/workflows/pages.yml` deploys the site from `site/`
to GitHub Pages when changes are pushed to `main`.

| Channel | RX pin | TX pin |
| --- | ---: | ---: |
| 1 | GPIO 4 | GPIO 5 |
| 2 | GPIO 3 | GPIO 21 |
