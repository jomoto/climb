import test from 'node:test';
import assert from 'node:assert/strict';
import { equipment, planPassage, hoursOn } from '../sail/passage.js';
import { sailingPlan, encodePlan, decodePlan, encodePayload, decodePayload } from '../sail/plan-file.js';
import {
  newLog,
  raceForecast,
  raceFile,
  readRaceFile,
  daily,
  encodeRaceLink,
  decodeRaceLink
} from '../sail/race-model.js';
import { races, raceChecks, reviewKeys } from '../sail/race-profiles.js';

const gear = Object.values(equipment).flat();
const plan = {
  days: 3,
  hours: 0,
  departure: 8,
  chemistry: 'lifepo4',
  voltage: 12,
  batteryAh: 400,
  startSocPct: 100,
  reservePct: 20,
  capacityPct: 100,
  maxChargeAmps: null,
  solar: true,
  panels: 300,
  yieldPct: 75,
  sunHours: 4,
  solarChargerAmps: null,
  wind: 0,
  hydro: 0
};
const regular = sailingPlan(plan, gear);
const report = (options = {}, base = regular) => raceForecast(base, { ...newLog(), ...options });
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' vs ' + b);

test('the racing overlay filters the pilot by crew without overwriting the sailing plan', () => {
  const full = report(),
    doubled = report({ crew: 'double' }),
    normal = planPassage(plan, gear);
  close(doubled.dailyWh, normal.dailyWh);
  close(doubled.trip.minimumSocPct, normal.trip.minimumSocPct);
  close(doubled.dailyWh - full.dailyWh, 432);
  assert.ok(full.omitted);
  assert.ok(regular.gear.find((d) => d.id === 'pilot').enabled);
  assert.equal(doubled.omitted, null);
  assert.ok(full.trip.daily.every((d) => !d.alternatorWh && !d.shoreWh));
});

test('an onboard measurement supersedes estimated watts only in the report, including a reading of zero', () => {
  const base = report(),
    r = report({ meters: { fridge: '24' } }),
    zero = report({ meters: { fridge: '0' } });
  assert.equal(r.measured.length, 1);
  close(r.dailyWh - base.dailyWh, 144);
  close(r.delta, 144);
  close(zero.delta, -432);
  close(gear.find((d) => d.id === 'fridge').watts, 18);
  assert.deepEqual(report({ actualUse: '9999', actualGen: '0', actualLow: '10' }).trip, base.trip);
});
test('Iridium uses measured draw only during active hours, with standby counted once', () => {
  const radio = { ...gear.find((d) => d.id === 'iridium'), standby: true, enabled: true };
  const source = { plan, gear: [radio] };
  const r = report({ meters: { iridium: '12' } }, source);
  close(r.dailyWh, 123.5);
  close(r.dailyWh, daily({ ...radio, watts: 12 }));
  close(r.loadWh, 370.5);
  close(r.delta, -1.5);
});
test('the example changes from above reserve to first crossing on day nine at 24 W', () => {
  const sample = gear.map((d) => ({ ...d }));
  for (const d of sample) {
    if (['talk', 'iridium', 'laptop', 'maker', 'radar'].includes(d.id)) d.enabled = true;
    if (d.id === 'iridium') d.standby = true;
    if (d.id === 'pilot') d.enabled = false;
    if (d.id === 'lights') d.startHour = 18;
  }
  const data = sailingPlan({ ...plan, days: 10, panels: 650 }, sample);
  const a = report({}, data),
    b = report({ meters: { fridge: '24' } }, data);
  close(a.dailyWh, 2068.5);
  close(a.trip.minimumSocPct, 38.268361913);
  close(b.trip.minimumSocPct, 12.208414);
  close(b.loadWh - a.loadWh, 1440);
  assert.ok(a.trip.passes && !b.trip.passes);
  assert.ok(b.trip.firstReserveHour >= 192 && b.trip.firstReserveHour < 216);
  assert.ok(a.margin.trip.firstReserveHour >= 48 && a.margin.trip.firstReserveHour < 72);
  assert.equal(b.requiredAh, 439);
  assert.equal(b.suggestedSolarW, 700);
});
test('engine sessions wrap midnight, honor partial passages, and do not inflate the charging failure case', () => {
  for (const [departure, hours, start, run] of [
    [22, 7, 23, 3.5],
    [0, 1, 23, 4],
    [6, 17, 23, 3],
    [17, 2, 18, 0.25],
    [6, 24, 23, 24],
    [0, 9, 11, 1],
    [0, 30, 22, 4]
  ]) {
    const p = { ...plan, departure, days: Math.floor(hours / 24), hours: hours % 24, solar: false };
    const r = report(
      { runWatts: '500', runHours: String(run), runStart: String(start), litres: '2', available: '1' },
      sailingPlan(p, gear)
    );
    const actual = hoursOn({ hours: run, startHour: start }, departure, hours);
    close(r.generatedWh, 500 * actual);
    close(r.alternatorWh, 500 * actual);
    close(r.runHours, actual);
    close(r.fuel, actual * 2);
    assert.equal(r.fuelShort, actual * 2 > 1);
    close(r.noCharge.minimumSocPct, report({}, sailingPlan(p, gear)).trip.minimumSocPct);
    close(
      r.margin.trip.daily.reduce((s, d) => s + d.alternatorWh, 0),
      250 * actual
    );
  }
});
test('the charge limit applies after source summation and the fuel comparison uses only the charging allocation', () => {
  const p = { ...plan, days: 1, solar: false, maxChargeAmps: 0, startSocPct: 60 };
  const r = report({ runWatts: '800', runHours: '2', litres: '0.8', available: '1' }, sailingPlan(p, gear));
  close(r.fuel, 1.6);
  assert.equal(r.fuelShort, true);
  close(r.generatedWh, 1600);
  assert.ok(r.trip.daily.every((d) => d.acceptedWh === 0));
  close(r.usedWh + r.trip.curtailedWh + r.trip.chargeLossWh, r.generatedWh);
  assert.equal(report({ runWatts: '50' }).run, null);
  assert.equal(report({ runHours: '1' }).run, null);
  assert.equal(report({ runHours: '2', runWatts: '300' }).fuel, null);
});
test('boat notes remain separate from ordinary sailing links, reading imports preserve custom loads, bad files are rejected', () => {
  const sailing = sailingPlan(plan, [
    ...gear,
    { id: 'custom-16', name: 'Router', hours: 24, startHour: null, watts: 8, enabled: true }
  ]);
  const file = {
    type: 'race-power-budget',
    version: 1,
    sailing,
    log: {
      ...newLog(),
      method: 'Shunt',
      boat: '私',
      trialDay: '2026-12-21',
      meters: { 'custom-16': '5.25' }
    }
  };
  const parsed = readRaceFile(file);
  assert.equal(parsed.log.meters['custom-1'], '5.25');
  assert.equal(parsed.log.boat, '私');
  close(report(parsed.log, parsed.sailing).delta, -66);
  assert.equal(readRaceFile(regular).log.method, '');
  assert.ok(!JSON.stringify(decodePlan(encodePlan(parsed.sailing))).includes('Shunt'));
  for (const patch of [
    { meters: { ais: '-3' } },
    { meters: { unknown: '4' } },
    { trialDay: '2026-02-31' },
    { runStart: '24' },
    { runHours: '25' },
    { crew: '0' },
    { boat: 3 },
    { actualLow: '101' }
  ]) {
    assert.throws(() => readRaceFile({ ...file, log: { ...file.log, ...patch } }));
  }
  assert.throws(() => readRaceFile({ type: 'van-power-plan' }));
});

test('a crew link recreates the whole worksheet and forecast without adding notes to plan links', () => {
  const sailing = sailingPlan(plan, [
    ...gear,
    { id: 'custom-20', name: 'Éclairage ⚓', hours: 6, startHour: 0, watts: 4, enabled: true }
  ]);
  const log = {
    ...newLog(),
    boat: 'Hōkū',
    crew: 'double',
    drive: 'outboard',
    runStart: '0',
    runWatts: '500',
    runHours: '1.5',
    litres: '1.2',
    available: '1',
    meters: { 'custom-20': '0', fridge: '24' },
    trialDay: '2026-12-01',
    method: 'Night test ✓',
    actualLow: '0',
    radio: 'Handheld in the cockpit',
    voice: 'Iridium & backup',
    text: '確認済み'
  };
  const expected = readRaceFile({ type: 'race-power-budget', version: 1, sailing, log });
  const token = encodeRaceLink(sailing, log);
  assert.match(token, /^[A-Za-z0-9_-]+$/);
  assert.ok(encodeRaceLink(regular, newLog()).length < 2000);
  assert.equal(encodePlan({ ...sailing, log }), encodePlan(sailing));
  log.boat = 'Edited later';
  log.meters.fridge = '7';
  const copy = decodeRaceLink(token);
  assert.deepEqual(copy, expected);
  assert.equal(copy.log.meters['custom-1'], '0');
  assert.deepEqual(
    raceForecast(copy.sailing, copy.log).trip,
    raceForecast(expected.sailing, expected.log).trip
  );
  assert.equal(encodeRaceLink(copy.sailing, copy.log), token);
});

test('invalid links fail before applying the budget and the two link types cannot be mixed', () => {
  const token = encodeRaceLink(regular, newLog());
  assert.throws(() => decodePlan(token));
  for (const bad of ['', token.slice(0, -3), token + '#', 'a'.repeat(16001), encodePlan(regular)]) {
    assert.throws(() => decodeRaceLink(bad));
  }
  for (const alter of [
    (data) => {
      data.version = 3;
    },
    (data) => {
      delete data.log.race;
    },
    (data) => {
      data.log.race = 'not-an-event';
    },
    (data) => {
      data.log.race = 'singlehanded-2027';
    },
    (data) => {
      data.log.crew = 'solo';
    },
    (data) => {
      delete data.log.autopilot;
    },
    (data) => {
      data.log.autopilot = 'unknown';
    },
    (data) => {
      delete data.log;
    },
    (data) => {
      delete data.log.crew;
    },
    (data) => {
      data.log.meters.fridge = '-1';
    },
    (data) => {
      data.log.meters.unknown = '10';
    },
    (data) => {
      data.sailing.plan.days = 91;
    },
    (data) => {
      data.sailing.gear.pop();
    }
  ]) {
    const data = decodePayload(token);
    alter(data);
    assert.throws(() => decodeRaceLink(encodePayload(data)));
  }
});

test('large budgets are never silently shortened to fit a crew link', () => {
  const custom = Array.from({ length: 220 }, (_, n) => ({
    id: 'custom-' + n,
    name: 'A'.repeat(60),
    hours: 1,
    startHour: null,
    watts: 1,
    enabled: true
  }));
  assert.throws(() => encodeRaceLink(sailingPlan(plan, [...gear, ...custom]), newLog()), /Save file/);
});

test('old worksheets and crew links retain Transpac 2027 steering behavior and notes', () => {
  for (const crew of ['full', 'double']) {
    const log = { ...newLog(), crew, boat: 'Legacy', text: 'SMS ready', meters: { fridge: '23' } };
    const data = decodePayload(encodeRaceLink(regular, log));
    const { race, autopilot, ...old } = log;
    const file = { type: 'race-power-budget', version: 1, sailing: regular, log: old };
    data.version = 1;
    delete data.log.race;
    delete data.log.autopilot;
    const budget = decodeRaceLink(encodePayload(data));
    assert.deepEqual(budget, readRaceFile(file));
    assert.deepEqual(budget.log, log);
    assert.equal(budget.log.race, 'transpac-2027');
    assert.equal(!!report(budget.log).omitted, crew === 'full');
  }
});

test('edition, crew, readings and steering survive a link and file for every valid combination', () => {
  const original = structuredClone(regular);
  for (const [race, { crews }] of Object.entries(races)) {
    for (const crew of crews) {
      for (const autopilot of ['plan', 'off']) {
        const log = { ...newLog(), race, crew, autopilot, helm: 'Éole ⚓', meters: { pilot: '29' } };
        const fromFile = readRaceFile(raceFile(regular, log));
        const copy = decodeRaceLink(encodeRaceLink(regular, log));
        assert.deepEqual(copy, fromFile);
        assert.deepEqual(copy.log, log);
        const r = raceForecast(copy.sailing, copy.log);
        const include = autopilot === 'plan' && !(race === 'transpac-2027' && crew === 'full');
        assert.equal(!!r.omitted, !include);
        assert.equal(r.measured.length, +include);
        close(r.dailyWh, 1344 + (include ? 29 * 18 : 0));
        assert.deepEqual(r.trip, report(log).trip);
        const { checks } = raceChecks(r, plan, log);
        assert.deepEqual(Object.keys(checks), reviewKeys);
        assert.ok(Object.values(checks).every(([title, , text]) => title && text));
        if (race === 'other')
          assert.doesNotMatch(JSON.stringify(checks), /Transpac|12 Ah|120 Ah|PCER|NOR|SER/);
      }
    }
  }
  assert.deepEqual(regular, original);
});

function flagsFor(settings = {}, changes = {}, p = plan) {
  const log = { ...newLog(), ...settings };
  const sailing = sailingPlan(
    p,
    gear.map((d) => ({ ...d, ...changes[d.id] }))
  );
  const original = structuredClone({ sailing, log });
  const { flags } = raceChecks(report(log, sailing), p, log);
  assert.deepEqual({ sailing, log }, original);
  return flags;
}

test('the original pilot request stays visible as a conflict only for fully crewed Transpac', () => {
  const restricted = (settings, pilot) =>
    flagsFor(settings, { pilot }).filter((f) => f.kind === 'restricted');
  const [issue] = restricted({}, { hours: 16.5 });
  assert.equal(issue.target, 'pilot');
  assert.match(issue.message, /16.5 h.*doublehanded.*excludes/);
  for (const setting of [
    { crew: 'double' },
    { autopilot: 'off' },
    { race: 'pacific-cup-2026' },
    { race: 'singlehanded-2027', crew: 'solo' },
    { race: 'other' }
  ]) {
    assert.deepEqual(restricted(setting), []);
  }
  assert.deepEqual(restricted({}, { enabled: false }), []);
  assert.deepEqual(restricted({}, { hours: 0 }), []);
});

test('settings that are off, too short or recorded at zero watts need different follow-ups', () => {
  const changes = { vhf: { hours: 8 }, lights: { enabled: false }, plotter: { hours: 0 }, ais: { watts: 0 } };
  const flags = flagsFor({ meters: { mini: '0' } }, changes);
  assert.deepEqual(
    flags.map((f) => [f.kind, f.target]),
    [
      ['restricted', 'pilot'],
      ['missing', 'lights'],
      ['missing', 'plotter'],
      ['short', 'vhf'],
      ['verify', 'ais'],
      ['verify', 'meter-mini']
    ]
  );
  assert.match(flags[3].message, /8 h.*Channel 16.*80 Wh\/day/);
  const vhf = flagsFor({ meters: { vhf: '6.5' } }, changes).find((f) => f.target === 'vhf');
  assert.match(vhf.message, /104 Wh\/day/);
  assert.ok(flagsFor({ meters: { ais: '0' } }).some((f) => f.target === 'meter-ais'));
  for (const race of ['transpac-2027', 'pacific-cup-2026', 'singlehanded-2027']) {
    const off = Object.fromEntries(['ais', 'lights', 'plotter', 'vhf'].map((id) => [id, { enabled: false }]));
    const issues = flagsFor({ race, crew: race === 'singlehanded-2027' ? 'solo' : 'full' }, off);
    assert.deepEqual(
      issues
        .filter((f) => f.kind === 'missing')
        .map((f) => f.target)
        .sort(),
      Object.keys(off).sort()
    );
  }
  assert.deepEqual(flagsFor({ race: 'other' }, changes), []);
});

test('partial satellite hours prompt a coverage question without requiring a particular service', () => {
  const texts = (changes) => flagsFor({ crew: 'double' }, changes).filter((f) => f.topic === 'text');
  assert.match(texts()[0].message, /2 h.*Starlink Mini/);
  assert.equal(texts({ mini: { enabled: false } })[0].kind, 'missing');
  assert.deepEqual(texts({ iridium: { enabled: true, standby: true, hours: 0 } }), []);
  assert.deepEqual(texts({ standard: { enabled: true, hours: 24 } }), []);
  const overlap = texts({
    mini: { hours: 12, startHour: 7 },
    standard: { enabled: true, hours: 12, startHour: 7 }
  });
  assert.match(overlap[0].message, /overlap/);
  const cup = { race: 'pacific-cup-2026' };
  assert.equal(flagsFor(cup)[0].target, 'note-voice');
  assert.equal(flagsFor(cup, { mini: { enabled: false } })[0].kind, 'missing');
  assert.deepEqual(flagsFor(cup, { mini: { enabled: false }, iridium: { enabled: true } }), []);
});

test('the same AIS schedule triggers a timing check for Pacific Cup and a shortfall for the solo race', () => {
  const ais = (settings) => flagsFor(settings, { ais: { hours: 12 } }).find((f) => f.target === 'ais');
  assert.equal(ais({}), undefined);
  const cup = ais({ race: 'pacific-cup-2026' });
  assert.equal(cup.kind, 'verify');
  assert.match(cup.message, /12 h.*overnight.*100 miles/);
  const solo = ais({ race: 'singlehanded-2027', crew: 'solo' });
  assert.equal(solo.kind, 'short');
  assert.match(solo.message, /12 h.*60 Wh\/day/);
});

test('capacity and night charging checks apply to the solo edition', () => {
  const p = { ...plan, batteryAh: 100, solar: false };
  const sailing = sailingPlan(
    p,
    gear.map((d) => (d.id === 'ais' ? { ...d, hours: 12 } : d))
  );
  const log = { ...newLog(), race: 'singlehanded-2027', crew: 'solo' };
  const { flags, checks } = raceChecks(report(log, sailing), p, log);
  const battery = flags.find((f) => f.target === 'battery');
  assert.equal(battery.kind, 'verify');
  assert.match(battery.message, /100 Ah.*all batteries.*120 Ah/);
  assert.match(flags.find((f) => f.target === 'charging').message, /No charging/);
  assert.ok(flags.some((f) => f.target === 'ais'));
  assert.match(checks.power[2], /inspection/);
  const atLimit = { ...plan, batteryAh: 120 };
  assert.deepEqual(raceChecks(report(log, sailingPlan(atLimit, gear)), atLimit, log).flags, []);
  const general = { ...log, race: 'other' };
  assert.deepEqual(raceChecks(report(general, sailing), p, general).flags, []);
  assert.deepEqual(
    flagsFor({ ...log, runHours: '1', runWatts: '300' }, {}, { ...atLimit, solar: false }),
    []
  );
});

test('Pacific Cup separates fuel for propulsion from the charging allocation and checks backup power', () => {
  for (const drive of ['inboard', 'outboard']) {
    const log = { ...newLog(), race: 'pacific-cup-2026', drive };
    const { checks } = raceChecks(report(log), plan, log);
    assert.match(checks.power[2], drive === 'inboard' ? /8 hours/ : /4 hours/);
    assert.match(checks.text[2], /starting battery.*12 Ah/);
    assert.match(checks.helm[2], /18 h/);
  }
});

test('unsupported races or crews cannot silently fall back to a different race', () => {
  for (const patch of [
    { race: undefined },
    { race: 'future' },
    { race: '__proto__' },
    { crew: 'solo' },
    { race: 'singlehanded-2027', crew: 'double' },
    { race: 'pacific-cup-2026', crew: 'solo' },
    { autopilot: true }
  ]) {
    const log = { ...newLog(), ...patch };
    assert.throws(() => readRaceFile(raceFile(regular, log)));
    assert.throws(() => encodeRaceLink(regular, log));
  }
});
