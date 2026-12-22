# How van power works

The illustrated tour runs locally inside the Vanlife Power Planner. The van in the header starts the full 68 seconds. The appliance help and charging section open the relevant chapters. On devices with reduced motion the tour starts paused. Use the scene buttons or arrow keys to step through it. Sound is optional.

**Try it yourself** changes only the example van. Nothing in the tour saves settings, writes to the URL or calls the trip calculator. Return to the tour to restore the original playhead. Closing the dialog returns to the opener.

## Understanding the readings

The green strip shows instantaneous DC power. Incoming watts minus appliance watts gives the power available to charge the battery or the shortfall the battery supplies. The moving bars show direction of flow. They do not estimate a state of charge. The paths are illustrative and omit wiring and protection details.

- A 12 V light drawing 1 A needs 12 W. Four hours of use adds up to 48 Wh.
- The fridge compressor draws 45 W while running. The fan draws 28 W. When both run together they use 73 W.
- Solar delivery of 180 W in sun or 20 W in shade illustrates two possible readings. Actual output depends on the installation and conditions.
- The DC–DC charger supplies 20 A at 14.2 V, or 284 W. At steady output it delivers 142 Wh in 30 minutes or 284 Wh in an hour. If the fridge and fan run for that full hour, they use 73 Wh, leaving 211 Wh for the battery before storage losses. Driving time matters because the same distance can take different amounts of time.
- With both sources active, 464 W comes in and 391 W remains after appliance use.

The trip forecast separately models conversion losses, charge limits, schedules, capacity and temperature. See the [planner model notes](../README.md#calculation-boundaries), the [US Department of Energy guide to appliance energy use](https://www1.eere.energy.gov/education/pdfs/lesson301.pdf#page=14) and [Victron’s description of controlled DC charging](https://www.victronenergy.com/media/pg/Orion_XS_12-12-50A_DC-DC_battery_charger/en/general.html).

## Maintaining the tour

- `story.js` defines the timeline, caption text and power balance. Entry points use seconds in `data-power-tour`.
- `cutaway.js` draws the van, pulleys, wheels and power paths. Its coordinates match the 1960 × 802 van illustration. The driver in `driver.webp` is clipped to the cab windows during driving scenes. The circuit overlay and the weather both follow the same playhead.
- `landscape.js` draws the sky, sun, moon, road and layers of scenery. `sprites.webp` holds the tree, cloud, wildflowers and rocks.
- `tour.js` controls the native dialog, keyboard navigation, seeking, sound and independent switches. The four scene images load on first open. `preview.webp` is the small header image.
- `sound.js` synthesizes an original instrumental loop using Web Audio. The loop and animation pause when the tab is hidden.

Serve the site with its existing preview server. From the repository root run `node --test vanlife-power-planner/tests/tour.test.mjs` to check the story, transitions and all 48 switch combinations.
