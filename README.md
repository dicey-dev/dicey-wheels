# Dicey Wheels

OBD-II motorcycle telemetry and Strava-style ride tracker tailored for the **2025 Triumph Scrambler 400X** (and any Euro 5 / OBD-II motorcycle).

## Highlights

- **Dual Bluetooth OBD-II Transport**: Connects to both Bluetooth Classic (SPP / RFCOMM) and Bluetooth Low Energy (BLE / GATT) ELM327 adapters, plus a built-in Virtual Scrambler 400X Simulator.
- **Full ECU Parameter Discovery**: Dynamically queries Mode 01 bitmasks (`0100`–`01A0`) to discover and stream every parameter emitted by the bike's ECU, plus Mode 03/07 DTC diagnostics, Mode 09 ECU info, and `ATRV` battery voltage.
- **Phone + Bike Sensor Fusion**: Combines OBD-II data with GPS and IMU sensors for speed, RPM, gear estimation (2025 Scrambler 400X gear ratios), smoothed acceleration/deceleration (m/s² & G), lean angle, elevation gain, and 0–60 / 0–100 km/h sprint metrics.
- **Strava-Style Map Overlay & Analytics**: Interactive route heatmaps colored by Speed, RPM, Acceleration/Braking, Throttle, Lean Angle, or Coolant Temp, with peak-event pins, timeline scrubbing, and GPX/CSV/JSON export.
