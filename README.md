# Dicey Wheels

OBD-II motorcycle telemetry and ride tracker built for Euro 5 / OBD-II motorcycles.

## Highlights

- **Dual Bluetooth OBD-II Transport**: Connects to both Bluetooth Classic (SPP / RFCOMM) and Bluetooth Low Energy (BLE / GATT) OBD-II adapters, plus a built-in Virtual Bike Simulator.
- **Full ECU Parameter Discovery**: Dynamically queries Mode 01 bitmasks (`0100`–`01A0`) to discover and stream every parameter emitted by the bike's ECU, plus Mode 03/07 DTC diagnostics, Mode 09 ECU info, and `ATRV` battery voltage.
- **Phone + Bike + Watch Telemetry**: Combines direct OBD-II telemetry with GPS route tracking and BLE Heart Rate (`0x180D`) smartwatches for speed, RPM, signed acceleration/braking, elevation gain, and 0–60 / 0–100 km/h sprint metrics.
- **Interactive Map Overlay & Analytics**: Route heatmaps colored by Speed, RPM, Acceleration/Braking, Throttle, Coolant Temp, Heart Rate, or HRV (RR intervals), with peak-event pins, timeline scrubbing, share cards, and GPX/CSV/JSON export.

## License & Attributions

- **Public Domain Dedication**: All original source code, documentation, and assets in this repository are dedicated to the public domain under [CC0 1.0 Universal](LICENSE) (No Rights Reserved).
- **Runtime Map Tiles**: Live map tiles rendered in the app are fetched at runtime from open tile providers and retain their respective licenses and attributions:
  - Streets / Dark: OpenStreetMap (`© OpenStreetMap contributors`, ODbL)
  - Terrain: OpenTopoMap (`© OpenStreetMap contributors · OpenTopoMap`, CC-BY-SA)
  - Satellite: Sentinel-2 cloudless by EOX (`CC BY 4.0`)
- **Third-Party Dependencies & Marks**: External npm and Android dependencies installed from package registries remain under their respective open-source licenses. Technical standards and platform names (such as OBD-II, Bluetooth, Android, and iOS) belong to their respective owners and are referenced solely for interoperability.
