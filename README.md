# phyphox dual-channel device reader

The `phyphox_dmm8061.ino` sketch reads two serial measurement channels and sends them to
phyphox over BLE. Each channel can use either a Tecpel DMM-8061 (FS9721 protocol, 2400 baud)
or a KERN scale (9600 baud).

In phyphox, open the **Geräte** page and select the device connected to each channel. Both
channels default to the Tecpel DMM-8061. The **XY-Plot** and **Zeit** pages show the latest
readings; the time page also shows the KERN scale stability flag for each channel.

| Channel | RX pin | TX pin |
| --- | ---: | ---: |
| 1 | GPIO 4 | GPIO 5 |
| 2 | GPIO 3 | GPIO 21 |
