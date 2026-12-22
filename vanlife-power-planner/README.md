# Vanlife Power Planner

A static browser app for checking a selected power system over a scheduled trip.
No build or server-side API is required. Serve the repository with a local HTTP
server and open `/vanlife-power-planner/`.

## How to use it

1. **Appliances** starts with a Weekender setup. Switch on the devices you use,
   then drag the sliders or type watts and hours. Set the daytime temperature
   around the fridge and open Details for nighttime temperatures, local climate,
   start times, power connections, quantity or measured Wh/day per device. Group
   totals show device energy. Daily energy use also includes conversion losses
   and the inverter's own draw. The figures are rounded independently.
2. **Charging** sets solar and driving inputs. Use the panel rating, exposure
   and peak sun hours or choose historical sunlight by month. Under While
   driving, enter the DC-DC charger's output in amps or watts. If the label
   lists both, enter amps and add the watt limit under “Where do I find this
   number?” Set driving hours for all days or edit individual days in Trip.
   Open **Can I skip solar?** to test driving alone with a Renogy 12 V 40 A
   example or your own charger. Moving the slider updates the forecast, hourly
   breakdown and battery sizing immediately. Switch between **My plan** and
   **Driving only** above the chart, or close the guide to return to your plan.
   The preview leaves your saved settings intact. **Save without solar or
   hookups** turns off solar, clears hookup hours and sets the same drive
   duration every day. It keeps your start times. **Undo** restores the plan.
3. **Battery** sets the size to test, type, voltage and backup goal. Backup
   tests a stretch without any charging and does not change the trip schedule.
   The suggested battery is the smallest listed size that covers both goals
   with your chargers, or the exact requirement above the listed sizes. A size
   requiring charger changes is labeled separately. Equipment & custom sizes
   lets you override components. Those choices take priority over the inputs.
4. **Trip** sets trip length, starting charge, the reserve and daily charging
   schedule. The reserve is the minimum charge you want left. The battery
   type can raise that minimum. The forecast shows the lowest charge, when
   it happens and how much is left at the end. Drag the camper or focus the
   graph and use the arrow keys to check each hour. Open **What changed the
   charge?** for an explanation or to jump to the lowest charge.
   Show details includes the sizing calculation, daily energy and comparisons.
   Weather tests are examples. Winter uses a 35°F battery, up to eight hours
   of daylight and 50% solar. The cloudy test uses 15% solar and no driving
   or shore charging for the first three days. Restore my schedule brings back
   the original values.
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
- The DC-DC charger uses output amps × charging voltage in Amps mode. In
  Watts mode, changing the voltage changes the equivalent amps and holds
  watts fixed. Switching units converts the rating before limits. A separate
  charger watt limit can cap either input. The daily estimate averages the
  scheduled output across the trip, before appliance use and storage losses.
  The battery's charge current limit applies to surplus from all sources.
  Enter available vehicle input watts to cap output after conversion and
  enable testing larger DC-DC units. Shore amps are an output rating.
  The search tests actual driving windows, solar space and controller limits,
  then favors the smallest listed bank that passes both energy goals with
  the fewest changes to charging equipment. Fractional backup days include
  only the loads scheduled before the end of the last partial day.
- The driving guide tests durations in five-minute increments. The trip
  minimum can use stored energy above reserve at departure. The daily target
  also checks whether the schedule can repeat without a net loss of charge.
  It includes drives that cross midnight and allows for unused energy when
  the battery is full. Both tests use the selected battery and appliances.
- The Renogy example uses the selected 10, 20, 30 or 40 A setting at the
  plan's charging voltage. The model applies the 584 W output rating and a
  600 W input limit. With 90% assumed conversion efficiency, the maximum
  modeled output is 540 W before battery losses. Lower available vehicle
  power reduces that ceiling. Actual performance depends on the installation.
- Appliances use available generation first. For surplus from solar, driving
  and shore power, the forecast uses the lower of the chosen energy efficiency
  and nominal voltage divided by charging voltage. This credits at most one
  stored Ah per Ah delivered, including during taper. For example, 50 A at
  14.2 V for one hour supplies 710 Wh. With a 12.8 V nominal bank and 92%
  efficiency, at most 640 Wh can be stored. A lower efficiency setting can
  reduce that further. The displayed charger output is before these losses.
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
In `defaults.alternator`, `outputAmps` takes priority over the exported
`powerWatts` equivalent. Plans with only `powerWatts` open in Watts mode.
`maxOutputWatts` is optional.

## Sources

- [PVWatts API](https://developer.nlr.gov/docs/solar/pvwatts/v8/)
- [Open-Meteo historical weather](https://open-meteo.com/en/docs/historical-weather-api)
- [Victron LiFePO4 capacity, efficiency, and operating temperatures](https://www.victronenergy.com/media/pg/Lithium_Battery_Smart/en/technical-data.html)
- [Victron lead-acid energy and charge efficiency](https://www.victronenergy.com/knowledge-articles/2026/9/15/lead-acid-battery-monitoring)
- [Trojan AGM temperature and capacity](https://www.trojanbattery.com/trojan-aes-batteries/aes-agm-standard-agm-battery-maintenance)
- [Victron battery capacity and Peukert’s law](https://www.victronenergy.com/media/pg/SmartShunt/en/battery-capacity-and-peukert-exponent.html)
- [Victron DC-DC output and efficiency specifications](https://www.victronenergy.com/media/pg/Orion_XS_12-12-50A_DC-DC_battery_charger/en/technical-data.html)
- [Renogy RBC40D1U output specifications](https://www.renogy.com/collections/dc-dc-battery-chargers/products/12v-40a-dc-to-dc-battery-charger)
- [Renogy user manual, sections 6.3 and 10.2, current settings and input limit](https://www.renogy.com/cdn/shop/files/RBC40D1U-G2_20RBC20D1U-G1_E3_80_9012V_2020A40A_20Battery_20Charger_20EN_E3_80_91_UM_A3.pdf?v=15654249396075011949#page=29)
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
