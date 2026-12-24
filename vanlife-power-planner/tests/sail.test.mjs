import test from 'node:test';
import assert from 'node:assert/strict';
import { equipment, planPassage, hoursOn, savedGear } from '../sail/passage.js';
import { chargeAt } from '../sail/chart.js';

const defaults = {
  days: 3, hours: 0, departure: 8,
  chemistry: 'lifepo4', voltage: 12, batteryAh: 400, startSocPct: 100, reservePct: 20,
  solar: true, panels: 300, yieldPct: 75, sunHours: 4, wind: 0, hydro: 0
};
const all = Object.values(equipment).flat();
const light = { id: 'light', name: 'Nav light', enabled: true, watts: 4, hours: 12, startHour: 18 };
const forecast = (settings, loads = all) => planPassage({ ...defaults, ...settings }, loads);
const near = (actual, target) => assert.ok(Math.abs(actual - target) < 1e-6, actual + ' vs ' + target);

test('dragging the boat follows the plotted line between hours and stops at an empty battery', () => {
  const samples = [
    { hour: 0, socPct: 80 }, { hour: 0.25, socPct: 85 },
    { hour: 0.75, socPct: 0 }, { hour: 1, socPct: 0 }
  ];
  near(chargeAt(samples, 0), 80);
  near(chargeAt(samples, 0.125), 82.5);
  near(chargeAt(samples, 0.25), 85);
  near(chargeAt(samples, 0.5), 42.5);
  near(chargeAt(samples, 0.9), 0);
  near(chargeAt(samples, 1), 0);
});

test('the boat reaches every recorded point on a multi-day forecast', () => {
  const { trip } = forecast({ hours: 4 });
  for (const point of trip.samples) near(chargeAt(trip.samples, point.hour), point.socPct);
});

test('the three-day example has no shore or engine input and the bank is sized to the low point', () => {
  const { trip, loadWh, generatedWh, requiredAh, batteryOnlyAh, arrival } = forecast({});
  assert.equal(loadWh, 5328);
  near(generatedWh, 2700);
  assert.ok(trip.daily.every(d => d.shoreWh === 0 && d.alternatorWh === 0));
  near(arrival, 44.169508);
  assert.equal(requiredAh, 280);
  assert.equal(batteryOnlyAh, Math.ceil(loadWh / (12.8 * 0.8)));
  assert.ok(forecast({ batteryAh: requiredAh }).trip.passes);
  assert.ok(!forecast({ batteryAh: requiredAh - 1 }).trip.passes);
  assert.equal(forecast({ solar: false }).requiredAh, batteryOnlyAh);
});

test('the stress case replays demand and supply before storage, keeping the same reserve', () => {
  const { margin, trip } = forecast({});
  // Half output peaks below the 88.8 W stress load so all 1,350 Wh are used directly.
  const deficit = 1.2 * 5328 - 1350;
  near(margin.trip.minimumSocPct, (1 - deficit / 5120) * 100);
  assert.equal(margin.requiredAh, Math.ceil(deficit / (12.8 * 0.8)));
  assert.equal(margin.suggestedSolarW, 550);
  assert.ok(forecast({ panels: 550 }).margin.trip.passes);
  assert.ok(!forecast({ panels: 500 }).margin.trip.passes);
  assert.ok(!margin.trip.passes && trip.passes);
  assert.ok(forecast({ batteryAh: 493 }).margin.trip.passes);
  assert.ok(!forecast({ batteryAh: 492 }).margin.trip.passes);
  for (const [days, hours, minimum, cautious] of [[0, 8, 1, 32], [1, 0, 105, 165]]) {
    const result = forecast({ days, hours });
    assert.equal(result.requiredAh, minimum);
    assert.equal(result.margin.requiredAh, cautious);
  }
});

test('sunrise can break reserve before the first quarter-hour average covers demand', () => {
  const result = forecast({ days: 0, hours: 1, departure: 6, startSocPct: 20, batteryAh: 100,
    panels: 800, yieldPct: 80, sunHours: 6 }, [{ ...light, watts: 16, hours: 24 }]);
  const peakW = 800 * .8 * 6 * Math.PI / 24;
  const crossing = 12 * Math.asin(16 / peakW) / Math.PI;
  const generated = 800 * .8 * 6 * (1 - Math.cos(crossing * Math.PI / 12)) / 2;
  near(result.lowHour, crossing);
  near(result.trip.minimumSocPct, 20 - (16 * crossing - generated) / 12.8);
  assert.equal(result.trip.firstReserveHour, 0);
  assert.equal(result.requiredAh, null);
  assert.ok(result.arrival > 20 && !result.trip.passes);
});

test('incoming Ah and charge limits apply to every candidate, including at reserve', () => {
  const plan = { days: 0, hours: 2, solar: false, wind: 600, batteryAh: 20, startSocPct: 20 };
  const gear = [{ ...light, watts: 800, startHour: 9, hours: 1 }];
  const { trip, requiredAh, batteryOnlyAh } = forecast(plan, gear);
  // First hour accepts 10 A x 14.2 V, storing only 10 Ah x 12.8 V.
  near(trip.daily[0].acceptedWh, 128);
  near(trip.chargeLossWh, 14);
  near(trip.curtailedWh, 458);
  near(trip.firstReserveHour, 1.64);
  near(trip.unservedWh, 20.8);
  assert.equal(requiredAh, 32);
  assert.equal(batteryOnlyAh, null);
  assert.ok(forecast({ ...plan, batteryAh: 32 }, gear).trip.passes);
  assert.ok(!forecast({ ...plan, batteryAh: 31 }, gear).trip.passes);
  assert.equal(forecast({ ...plan, maxChargeAmps: 10 }, gear).requiredAh, null);
});

test('charge voltage scales with system voltage and charge acceptance tapers near full', () => {
  for (const voltage of [12, 24, 48]) for (const chemistry of ['lifepo4', 'agm']) {
    const agm = chemistry === 'agm';
    const source = (agm ? 14.4 : 14.2) * voltage / 12 * 10;
    const p = { voltage, chemistry, batteryAh: 100, startSocPct: 50, days: 0, hours: 1,
      solar: false, wind: source };
    near(forecast(p, []).arrival, 60);
    near(forecast({ ...p, maxChargeAmps: 3 }, []).arrival, 53);
    near(forecast({ ...p, maxChargeAmps: 0 }, []).arrival, 50);
    const tapered = forecast({ ...p, wind: 10 * source, startSocPct: agm ? 80 : 95, hours: 1 },
      [{ ...light, startHour: 8, hours: 0.9, watts: 10 * source }]);
    assert.ok(tapered.arrival < (agm ? 82 : 100) && tapered.arrival > (agm ? 80 : 95));
  }
});

test('capacity loss affects both bank estimates and available energy, not device watts', () => {
  const result = forecast({ capacityPct: 80, startSocPct: 90, solar: false });
  near(result.trip.capacityWh, 400 * 12.8 * .8);
  near(result.trip.startWh - result.trip.reserveWh, 400 * 12.8 * .8 * .7);
  assert.equal(result.loadWh, 5328);
  assert.equal(result.requiredAh, Math.ceil(5328 / (12.8 * .8 * .7)));
  assert.equal(result.margin.requiredAh, Math.ceil(5328 * 1.2 / (12.8 * .8 * .7)));
});

test('controller clipping limits the forecast, stress supply and proposed panel upgrades', () => {
  const clipped = forecast({ days: 1, departure: 0, panels: 10000, wind: 12, hydro: 4, solarChargerAmps: 5 });
  assert.ok(clipped.solarWh < 12 * 5 * 14.2);
  near(clipped.margin.trip.daily[0].solarWh, clipped.solarWh * 0.5);
  near(clipped.margin.trip.daily[0].otherWh, 24 * 8);
  near(clipped.margin.trip.daily[0].loadWh, 1.2 * 1776);
  assert.equal(forecast({ batteryAh: 250, solarChargerAmps: 5 }).suggestedSolarW, null);
  assert.equal(forecast({ batteryAh: 250, solarChargerAmps: 5 }).margin.suggestedSolarW, null);
  assert.equal(forecast({ batteryAh: 250, solarChargerAmps: 10 }).suggestedSolarW, 350);
  assert.equal(forecast({ solarChargerAmps: 0 }).solarWh, 0);
});

test('partial-day use can be higher than a pro-rated load, respecting standby and explicit sessions', () => {
  const short = { days: 0, hours: 8 };
  near(forecast(short).extraFlexibleWh, 144);
  near(forecast({}, all).extraFlexibleWh, 0);
  const satellite = { ...equipment.radio[2], enabled: true, standby: true };
  const partial = forecast({ ...short, days: 1 }, [satellite, light]);
  near(partial.loadWh + partial.extraFlexibleWh, 15 * 1 + 5 * 31 + 4 * 12);
  near(forecast(short, [{ ...satellite, startHour: 10 }]).extraFlexibleWh, 0);
});

test('either upgrade covers the passage with the other settings unchanged', () => {
  for (const plan of [{ batteryAh: 250 }, { solar: false }, { batteryAh: 250, chemistry: 'agm' },
    { days: 8, panels: 325, wind: 4, hydro: 5 }]) {
    const { trip, requiredAh, suggestedSolarW } = forecast(plan);
    assert.ok(!trip.passes);
    assert.ok(forecast({ ...plan, batteryAh: requiredAh }).trip.passes);
    assert.ok(suggestedSolarW > (plan.solar === false ? 0 : plan.panels ?? defaults.panels));
    assert.equal(suggestedSolarW % 50, 0);
    const solar = panels => forecast({ ...plan, solar: true, panels }).trip.passes;
    assert.ok(solar(suggestedSolarW));
    assert.ok(!solar(suggestedSolarW - 50));
  }
  assert.equal(forecast({ batteryAh: 250 }).suggestedSolarW, 350);
  assert.equal(forecast({}).suggestedSolarW, null);
  assert.equal(forecast({ days: 6, panels: 325, wind: 4, hydro: 5 }).suggestedSolarW, null);
});

test('check the starting charge before suggesting new panels', () => {
  const partial = forecast({ startSocPct: 50 });
  assert.ok(!partial.trip.passes);
  assert.ok(partial.fullChargeEnough);
  assert.equal(partial.suggestedSolarW, null);
  const short = forecast({ startSocPct: 50, days: 6 });
  assert.ok(!short.fullChargeEnough);
  assert.ok(!forecast({ days: 6 }).trip.passes);
});

test('solar cannot fix a shortfall before daylight, even if the bank fills up later', () => {
  const overnight = { days: 0, hours: 18, departure: 0, batteryAh: 40, panels: 2000 };
  const result = forecast(overnight);
  assert.ok(result.trip.firstReserveHour < 6);
  assert.ok(result.arrival > 90);
  assert.equal(result.suggestedSolarW, null);
  for (const plan of [{ ...overnight, hours: 6 }, { sunHours: 0 }, { yieldPct: 0 }]) {
    const estimate = forecast(plan);
    assert.ok(!estimate.trip.passes);
    assert.equal(estimate.suggestedSolarW, null);
  }
});

test('untimed devices spread daily use across the whole day, regardless of departure', () => {
  assert.ok(all.every(load => load.startHour === null));
  const mini = all.find(load => load.id === 'mini');
  for (const departure of [0, 8, 18, 23]) {
    const result = forecast({ days: 0, hours: 12, departure, solar: false }, [mini]);
    near(result.dailyWh, 60);
    near(result.loadWh, 30);
    near(result.entries[0].runtime, 1);
    near(result.entries[0].wh, result.loadWh);
    for (const sample of result.trip.samples) near(sample.socPct, 100 * (1 - 2.5 * sample.hour / 5120));
  }
  const partial = forecast({ days: 1, hours: 6 }, [mini]);
  near(partial.loadWh, 75);
  near(partial.entries[0].runtime, 2.5);
});

test('an optional start can be midnight and can be cleared to resume flexible use', () => {
  const mini = { ...equipment.radio[0], startHour: 0 };
  const time = { days: 0, hours: 6, departure: 23 };
  near(forecast(time, [mini]).loadWh, 60);
  near(forecast({ ...time, departure: 6 }, [mini]).loadWh, 0);
  near(forecast(time, [{ ...mini, startHour: null }]).loadWh, 15);
});

test('flexible satellite use and standby share the same hours without double counting', () => {
  const satellite = { ...equipment.radio[2], enabled: true, standby: true };
  const settings = { days: 0, hours: 8, departure: 20 };
  for (const hours of [0, 0.5, 1.75, 24]) {
    const result = forecast(settings, [{ ...satellite, hours }]);
    near(result.dailyWh, 15 * hours + 5 * (24 - hours));
    near(result.loadWh, result.dailyWh / 3);
    near(result.entries[0].wh, result.loadWh);
  }
});

test('older plans clear suggested times but retain custom schedules, hours and gear', () => {
  const gear = [{ id: 'mini', startHour: 10, hours: 3 }, { id: 'lights', startHour: 0 },
    { id: 'custom-1', startHour: 8 }, { id: 'custom-2', startHour: 11 }];
  const saved = { plan: { departure: 8 }, gear };
  const migrated = savedGear(saved);
  assert.deepEqual(migrated.map(item => item.startHour), [null, 0, null, 11]);
  assert.equal(migrated[0].hours, 3);
  assert.deepEqual(savedGear({ ...saved, version: 2 }).map(item => item.startHour), [10, 0, 8, 11]);
  assert.deepEqual(savedGear(null), []);
});

test('day sails, nights, and partial final days count only scheduled operating time', () => {
  assert.equal(hoursOn(light, 8, 8), 0);
  assert.equal(hoursOn(light, 16, 12), 10);
  assert.equal(hoursOn(light, 3, 6), 3);
  const result = forecast({ days: 2, hours: 7, departure: 4 }, [light]);
  near(result.loadWh, 26 * 4);
  near(result.entries[0].wh, result.loadWh);
  assert.equal(result.trip.samples.at(-1).hour, 55);
  near(forecast({ days: 0, hours: 12, departure: 18 }).solarWh, 0);
  near(forecast({ days: 0, hours: 12, departure: 6 }).solarWh, 900);
});

test('Iridium transfers and standby never overlap, including across midnight', () => {
  const iridium = { ...all.find(l => l.id === 'iridium'), enabled: true, hours: 1.5, startHour: 23 };
  const interval = { days: 0, hours: 3, departure: 0 };
  near(forecast(interval, [iridium]).loadWh, 0.5 * 15);
  iridium.standby = true;
  const result = forecast(interval, [iridium]);
  near(result.loadWh, 0.5 * 15 + 2.5 * 5);
  near(result.entries[0].wh, result.loadWh);
  near(result.dailyWh, 1.5 * 15 + 22.5 * 5);
  near(forecast(interval, [{ ...iridium, enabled: false }]).loadWh, 0);
  near(forecast(interval, [{ ...iridium, hours: 24 }]).loadWh, 45);
});

test('Starlink and custom equipment support fractional hours, disabled loads and zero consumption', () => {
  const mini = all.find(l => l.id === 'mini');
  const other = { ...light, id: 'custom-1', watts: 550, hours: 0.1 };
  const plan = forecast({ days: 1 }, [mini, other]);
  near(plan.dailyWh, 115);
  near(plan.loadWh, 115);
  const off = forecast({ solar: false }, []);
  assert.equal(off.loadWh, 0);
  assert.equal(off.arrival, 100);
  assert.equal(off.requiredAh, 0);
});

test('constant wind and hydro serve concurrent loads and cannot overfill the bank', () => {
  const result = forecast({ days: 0, hours: 5, solar: false, wind: 10, hydro: 15 }, [{ ...light, hours: 24 }]);
  near(result.generatedWh, 125);
  near(result.trip.daily[0].otherWh, 125);
  near(result.usedWh, 20);
  near(result.trip.curtailedWh, 105);
  near(result.arrival, 100);
  assert.equal(result.requiredAh, 0);
  assert.equal(result.batteryOnlyAh, 2);
});

test('a depleted bank stays flagged even if solar restores it before arrival', () => {
  const result = forecast({ days: 0, hours: 18, departure: 0, batteryAh: 10, panels: 500 },
    [{ ...light, watts: 32, hours: 6, startHour: 0 }]);
  assert.ok(result.trip.hasUnservedLoad);
  near(result.trip.firstReserveHour, 3.2);
  near(result.lowHour, 4);
  near(result.arrival, 100);
  near(result.trip.unservedWh, 64);
  assert.equal(result.trip.passes, false);
  assert.equal(result.requiredAh, 19);
});

test('voltage, effective reserve and initial state affect sizing without changing energy use', () => {
  const agm = forecast({ chemistry: 'agm', startSocPct: 40, voltage: 24 });
  assert.equal(agm.nominalVoltage, 24);
  assert.equal(agm.trip.reservePct, 50);
  assert.equal(agm.trip.firstReserveHour, 0);
  assert.equal(agm.requiredAh, null);
  for (const voltage of [12, 24, 48]) {
    const result = forecast({ voltage, solar: false, reservePct: 30, startSocPct: 80 });
    near(result.loadWh, agm.loadWh);
    assert.equal(result.requiredAh, Math.ceil(5328 / (result.nominalVoltage * 0.5)));
  }
});

test('device totals and the energy balance agree for every departure hour', () => {
  const loads = all.map(load => ({ ...load, enabled: true, standby: load.id === 'iridium' }));
  for (let departure = 0; departure < 24; departure++) {
    const { entries, trip, loadWh, generatedWh, usedWh } = forecast({
      departure, chemistry: departure % 2 ? 'agm' : 'lifepo4', days: 1, hours: 5,
      wind: 7, hydro: 3.5, batteryAh: 60
    }, loads);
    near(entries.reduce((sum, item) => sum + item.wh, 0), loadWh);
    near(trip.startWh + generatedWh + trip.unservedWh, trip.storedWh + loadWh +
      trip.chargeLossWh + trip.rateLossWh + trip.curtailedWh);
    near(usedWh, generatedWh - trip.curtailedWh - trip.chargeLossWh);
    assert.equal(trip.samples[0].hour, 0);
    assert.equal(trip.samples.at(-1).hour, 29);
  }
});
