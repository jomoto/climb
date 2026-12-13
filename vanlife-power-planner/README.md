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
   values. “Custom components” overrides them everywhere, including recharge,
   charge-controller clipping, reserve, and equipment warnings. Other component
   ratings are sized when there is no override.
3. Set starting charge, reserve, trip length, and the daily solar, drive, and
   shore schedule. Times use half-hour steps and retain precise imported values. Solar percentages scale
   the manual or historical irradiation baseline.
4. Drag or use the arrow keys to inspect hourly charge and jump to the low point.
   Compare the current bank with the size needed for both the trip and the backup
   goal. Test sunny, cloudy, winter or parked conditions and restore the schedule
   afterward. Weather tests are examples. The winter example uses a 35°F pack,
   up to eight hours of daylight and 50% solar. The cloudy test uses 15% solar
   and no driving or shore charging for the first three days.
   Net battery change is the difference between ending and starting stored
   energy. The daily table
   also shows generation available, energy delivered directly, energy stored,
   unused generation, and unmet demand. Applying a suggested setup preserves
   unrelated component overrides and re-runs the proposed scenario.
5. Plans autosave locally. Export/import and share links preserve appliances,
   custom wattages, component overrides and schedules. Files include pins.
   By default links use the current temperature, sunlight and daylight estimates
   without coordinates. Sharing pins is optional. API keys are excluded.
   Shared previews never autosave over the original. Save a copy uses a separate
   slot with a prompt before replacing a previous copy. Invalid fields pause
   results and autosave. Printing produces a results report.

## Calculation boundaries

`model.js` is the pure numerical engine. The UI adapts its inputs and renders its
outputs. Sizing reuses that engine.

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
- Automatic daylight uses the solar pin latitude and day 15 of the selected
  month. Daylight is centered at local noon. A manual window overrides it.
  The fridge can follow the same location and month with a user-entered indoor
  temperature adjustment. The battery uses a separate pack temperature.
- DC-DC watts and shore amps are output ratings. Enter available vehicle input
  watts to cap output after conversion and enable testing larger DC-DC units.
  The search tests actual driving windows, solar space and controller limits,
  then favors the smallest listed bank that passes both energy goals with
  the fewest changes to charging equipment. Fractional backup days include
  only the loads scheduled before the end of the last partial day.
- Battery capacity uses nominal voltage, health and an optional temperature
  override. The built-in estimates interpolate between LiFePO4, AGM or
  illustrative NMC data points. Verify NMC voltages and limits for the pack.
  Reserve is the larger of the user setting and the chemistry depth limit.
- Charge and discharge temperature limits operate separately. Charging sources
  can optionally serve concurrent loads while battery charging is locked out.
  A planning curve reduces the current ceiling linearly to 10% of the maximum
  at full charge. Enter a taper threshold of 100% to disable this estimate.
  AGM discharge above C20 uses a Peukert adjustment with a configurable
  exponent. The model gives no bonus capacity for slower discharge.
- Energy uses average duty cycles. The equipment check uses concurrent
  running and startup watts and accounts for generation at that instant.
  Discharge current uses nominal voltage. The additional peak warning uses
  90% of nominal voltage without help from charging sources. Battery sizing
  holds current limits fixed. An equipment conflict blocks applying a size.

Use the equipment manuals to check actual charge profiles, surge duration,
voltage sag, MPPT input voltage, alternator capacity, wire and fuse sizing.

Historical weather failures are displayed prominently. Climate data is cached
by location/year range so switching months can reuse the response. Invalid JSON
is rejected before mutation, and version 1 settings remain importable.

## Sources

- [PVWatts API](https://developer.nlr.gov/docs/solar/pvwatts/v8/)
- [Open-Meteo historical weather](https://open-meteo.com/en/docs/historical-weather-api)
- [Victron LiFePO4 capacity, efficiency, and operating temperatures](https://www.victronenergy.com/media/pg/Lithium_Battery_Smart/en/technical-data.html)
- [Victron lead-acid energy and charge efficiency](https://www.victronenergy.com/knowledge-articles/2026/9/15/lead-acid-battery-monitoring)
- [Trojan AGM temperature and capacity](https://www.trojanbattery.com/trojan-aes-batteries/aes-agm-standard-agm-battery-maintenance)
- [Victron battery capacity and Peukert’s law](https://www.victronenergy.com/media/pg/SmartShunt/en/battery-capacity-and-peukert-exponent.html)
- [Victron DC-DC output and efficiency specifications](https://www.victronenergy.com/media/pg/Orion_XS_12-12-50A_DC-DC_battery_charger/en/technical-data.html)
- [Victron inverter continuous output, surge, and idle specifications](https://www.victronenergy.com/media/pg/Inverter_Smart_2k5_%26_4k_230V_-_new_models/en/technical-specifications.html)
- [Starlink Mini specifications](https://www.starlink.com/public-files/specification_sheet_mini.pdf)
- [Starlink Standard 4 specifications](https://starlink.com/public-files/specification_sheet_standard4.pdf)

Generic curves and appliance defaults are planning assumptions. Use the ratings
for your actual hardware.

## Validation

Run `npm run validate` from the repository root. Tests cover the numerical engine
and the real app adapter, including energy conservation, schedule timing,
reserve timing, fractional overlap, panel and current limits, temperature
lockout, equipment ratings, manual-component consistency, tier overflow,
historical input validation, and legacy import/export fidelity.
