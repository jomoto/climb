import test from 'node:test';
import assert from 'node:assert/strict';
import { equipment, planPassage, hoursOn } from '../sail/passage.js';

const defaults = {
  days: 3, hours: 0, departure: 8,
  chemistry: 'lifepo4', voltage: 12, batteryAh: 400, startSocPct: 100, reservePct: 20,
  solar: true, panels: 300, yieldPct: 75, sunHours: 4, wind: 0, hydro: 0
};
const all = Object.values(equipment).flat();
const light = { id: 'light', name: 'Nav light', enabled: true, watts: 4, hours: 12, startHour: 18 };
const forecast = (settings, loads = all) => planPassage({ ...defaults, ...settings }, loads);
const near = (actual, target) => assert.ok(Math.abs(actual - target) < 1e-6, actual + ' vs ' + target);

test('the three-day example has no shore or engine input and the bank is sized to the low point', () => {
  const { trip, loadWh, generatedWh, requiredAh, batteryOnlyAh, arrival } = forecast({});
  assert.equal(loadWh, 5328);
  near(generatedWh, 2700);
  assert.ok(trip.daily.every(d => d.shoreWh === 0 && d.alternatorWh === 0));
  near(arrival, 43.070787);
  assert.equal(requiredAh, 285);
  assert.equal(batteryOnlyAh, Math.ceil(loadWh / (12.8 * 0.8)));
  assert.ok(forecast({ batteryAh: requiredAh }).trip.passes);
  assert.ok(!forecast({ batteryAh: requiredAh - 1 }).trip.passes);
  assert.equal(forecast({ solar: false }).requiredAh, batteryOnlyAh);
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
