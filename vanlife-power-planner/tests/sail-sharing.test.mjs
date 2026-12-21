import test from 'node:test';
import assert from 'node:assert/strict';
import { equipment, planPassage } from '../sail/passage.js';
import { sailingPlan, readPlan, encodePlan, decodePlan } from '../sail/plan-file.js';

function example() {
  const gear = structuredClone(Object.values(equipment).flat());
  Object.assign(gear.find(item => item.id === 'iridium'), { enabled: true, standby: true });
  Object.assign(gear.find(item => item.id === 'mini'), { hours: 1.75, startHour: 0 });
  gear.push({ id: 'custom-5', name: 'Éclairage ⚓', enabled: true, watts: 12, hours: 0.3, startHour: null });
  return sailingPlan({
    days: 2, hours: 7, departure: 23, solar: false, panels: 300, sunHours: 4, yieldPct: 75,
    solarChargerAmps: 12.5, wind: 3.2, hydro: 0, batteryAh: 400, voltage: 12, chemistry: 'lifepo4',
    startSocPct: 90, reservePct: 20, capacityPct: 95, maxChargeAmps: null
  }, gear);
}

test('sailing files and short links retain exact gear settings, optional start times and forecast', () => {
  const original = example();
  const file = readPlan(JSON.parse(JSON.stringify(original)));
  const link = encodePlan(file);
  assert.match(link, /^[a-zA-Z0-9_-]+$/);
  assert.ok(link.length < 2000);
  const preview = decodePlan(link);
  assert.deepEqual(JSON.parse(JSON.stringify(preview)), original);
  const actual = planPassage(preview.plan, preview.gear);
  const expected = planPassage(original.plan, original.gear);
  assert.equal(actual.trip.minimumSocPct, expected.trip.minimumSocPct);
  assert.equal(actual.loadWh, expected.loadWh);
});

test('sailing imports reject van files, incomplete trips and invalid settings', () => {
  assert.throws(() => readPlan({ version: 2, defaults: { trip: {} } }));
  for (const edit of [
    file => { file.version = 100; },
    file => { file.plan.days = file.plan.hours = 0; },
    file => { file.plan.voltage = 36; },
    file => { file.plan.panels = -10; },
    file => { file.plan.solar = 'false'; },
    file => { file.plan.batteryAh = Infinity; },
    file => { file.gear[0].hours = 25; },
    file => { file.gear[0].startHour = 24; },
    file => file.gear.shift(),
    file => { file.gear.at(-1).name = '  '; },
    file => file.gear.push(file.gear[0])
  ]) {
    const file = example();
    edit(file);
    assert.throws(() => readPlan(file));
  }
});

test('bad links and oversized links cannot be loaded as a sailing plan', () => {
  for (const value of ['', 'broken', 'a'.repeat(16001), btoa('{"gear": []}')]) {
    assert.throws(() => decodePlan(value));
  }
  const file = example();
  file.gear[0].hours = -1;
  assert.throws(() => decodePlan(encodePlan(file)));
});
