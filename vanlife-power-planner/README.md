# Vanlife Power Planner

A static browser app for checking a selected power system over a scheduled trip.
No build or server-side API is required. Serve the repository with a local HTTP
server and open `/vanlife-power-planner/`.

## How to use it

1. Choose a starting profile and enter operating watts, runtime, and power path.
   The wattage button is editable. Appliance details accept fractional
   hours, quantity, and measured Wh/day per device. Enter startup watts
   separately from running watts. Add other devices through the custom-appliance form.
2. Enter the battery, panel, and DC-DC sizes being tested. “Input setup” uses these
   values; “Custom components” overrides them everywhere, including recharge,
   charge-controller clipping, reserve, and equipment warnings. Other component
   ratings are sized when there is no override.
3. Set starting charge, reserve, trip length, and the daily solar, drive, and
   shore schedule. Decimal start hours time the events. Solar percentages scale
   the manual or historical irradiation baseline.
4. Read the battery charge chart and daily energy table. Net battery change is
   the difference between ending and starting stored energy. The daily table
   also shows generation available, energy delivered directly, energy stored,
   unused generation, and unmet demand. Applying a suggested setup preserves
   unrelated component overrides and re-runs the proposed scenario.
5. Plans autosave locally. Export/import and share links preserve appliances,
   custom wattages, component overrides, and schedules. Export/share URLs exclude
   API keys; pinned coordinates are included. Printing produces a results report.

## Calculation boundaries

`model.js` is the pure numerical engine. The UI adapts its inputs and renders its
outputs; it does not maintain a second system for component recommendations.

- Energy is expressed in Wh at the battery bus. Enter measured energy at one
  appliance's input. The model applies quantity and AC or DC conversion losses.
  Measured energy is distributed over the entered runtime, or over 24 hours
  when runtime is zero. The inverter's self-draw applies to the exact union of
  AC use and its extra on-time.
- Scheduled loads recur daily. Drive and shore events can carry into the
  following day. The model splits at event boundaries so that generation only
  supplies simultaneous demand or charges the battery for later use.
- Solar uses peak sun-hours, daylight centered at noon, and a smooth curve
  averaged over intervals of up to 15 minutes. The delivery-efficiency factor
  and shading are applied once. Harvest is capped by the derated panel output
  and the MPPT's output current at charging voltage. The PVWatts irradiation
  is for a flat array and represents typical monthly historical conditions.
- DC-DC watts and shore amps are output ratings. DC-DC efficiency estimates
  vehicle-side demand, rather than deducting losses from an already-rated output.
- Battery energy uses nominal voltage, health, and either entered capacity at
  temperature or a generic curve based on one LiFePO4 datasheet. The floor is
  the higher of the reserve setting and the chemistry's default depth limit.
  Fridge cycling uses separate daytime and nighttime ambient temperatures.
  Outdoor climate is a proxy for the temperature inside a van.
- Remaining capacity, current limits, charge-to-use efficiency, and temperature
  cutoffs affect stored energy. Charging sources can optionally supply loads
  during temperature lockout if the equipment supports it. The model uses
  nominal voltage for discharge current and charging voltage for source and
  charge current ratings.
- Trip sizing uses the same simulation as the results. The equipment check
  compares inverter continuous and surge ratings separately. Battery peak
  estimates assume coincident peaks without source assistance and use 90% of
  nominal voltage as a planning margin.

Duty-cycled loads use average power within their scheduled windows for energy
and running/peak watts for equipment sizing. Weather, voltage sag, AGM
discharge-rate effects, battery-specific charge taper, A/C thermal performance,
fuse and wire sizing, MPPT input-voltage compatibility, and vehicle alternator
capacity require additional data. Battery sizing holds the entered current
limits fixed.

Historical weather failures are displayed prominently. Climate data is cached
by location/year range so switching months can reuse the response. Invalid JSON
is rejected before mutation, and version 1 settings remain importable.

## Sources

- [PVWatts API](https://developer.nlr.gov/docs/solar/pvwatts/v8/)
- [Open-Meteo historical weather](https://open-meteo.com/en/docs/historical-weather-api)
- [Victron LiFePO4 capacity, efficiency, and operating temperatures](https://www.victronenergy.com/media/pg/Lithium_Battery_Smart/en/technical-data.html)
- [Victron lead-acid energy and charge efficiency](https://www.victronenergy.com/knowledge-articles/2026/9/15/lead-acid-battery-monitoring)
- [Victron DC-DC output and efficiency specifications](https://www.victronenergy.com/media/pg/Orion_XS_12-12-50A_DC-DC_battery_charger/en/technical-data.html)
- [Victron inverter continuous output, surge, and idle specifications](https://www.victronenergy.com/media/pg/Inverter_Smart_2k5_%26_4k_230V_-_new_models/en/technical-specifications.html)
- [Starlink Mini specifications](https://www.starlink.com/public-files/specification_sheet_mini.pdf)
- [Starlink Standard 4 specifications](https://starlink.com/public-files/specification_sheet_standard4.pdf)

Generic curves and appliance defaults are planning assumptions. Use the ratings
for your actual hardware. Sources checked November 2026.

## Validation

Run `npm run validate` from the repository root. Tests cover the numerical engine
and the real app adapter, including energy conservation, schedule timing,
reserve timing, fractional overlap, panel and current limits, temperature
lockout, equipment ratings, manual-component consistency, tier overflow,
historical input validation, and legacy import/export fidelity.
