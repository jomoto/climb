import { planPassage, marginCase, equipment } from './passage.js?v=20261221-race';
import {
  races,
  crewNames,
  defaultRace,
  pilotRestricted,
  reviewKeys
} from './race-profiles.js?v=20261221-checks';
import {
  readPlan,
  sailingPlan,
  compactPlan,
  restorePlan,
  encodePayload,
  decodePayload
} from './plan-file.js?v=20261221-crew';

// Only the report gets the optional charging run, trial data and crew notes.
// A link to the ordinary sailing plan must not disclose those entries.
export const fields = {
  boat: 48,
  race: Object.keys(races),
  crew: Object.keys(crewNames),
  autopilot: ['plan', 'off'],
  drive: ['inboard', 'outboard', 'other'],
  runWatts: [0, 20000],
  runHours: [0, 24],
  runStart: [0, 23],
  litres: [0, 1000],
  available: [0, 100000],
  trialDay: 10,
  method: 170,
  actualUse: [0, 50000000],
  actualGen: [0, 50000000],
  actualLow: [0, 100],
  ...Object.fromEntries(reviewKeys.map((key) => [key, 120]))
};
export const newLog = () => ({
  ...Object.fromEntries(Object.keys(fields).map((key) => [key, ''])),
  race: defaultRace,
  autopilot: 'plan',
  crew: 'full',
  drive: 'inboard',
  runStart: '18',
  meters: {}
});

export const daily = (d) => d.watts * d.hours + (d.id === 'iridium' && d.standby ? 5 * (24 - d.hours) : 0);
export const raceFile = (sailing, log) => ({ type: 'race-power-budget', version: 2, sailing, log });
const wholeNumber = (s, a, b) => Number.isInteger(+s) && +s >= a && +s <= b;
export function readRaceFile(value) {
  const race = value?.type === 'race-power-budget';
  const source = readPlan(race ? value.sailing : value);
  // Retain only known fields. A plan may contain old names or nonconsecutive custom IDs.
  const plan = Object.fromEntries(
    [
      'days',
      'hours',
      'departure',
      'chemistry',
      'voltage',
      'batteryAh',
      'startSocPct',
      'reservePct',
      'capacityPct',
      'maxChargeAmps',
      'solar',
      'panels',
      'sunHours',
      'yieldPct',
      'solarChargerAmps',
      'wind',
      'hydro'
    ].map((k) => [k, source.plan[k]])
  );
  const known = Object.values(equipment).flat();
  const custom = source.gear.filter((d) => d.id.startsWith('custom-'));
  const reindex = new Map();
  const gear = [...known, ...custom].map((d) => {
    const { id, enabled, watts, hours, startHour, standby } = source.gear.find((item) => item.id === d.id);
    const next = id.startsWith('custom-') ? 'custom-' + (custom.indexOf(d) + 1) : id;
    reindex.set(id, next);
    return {
      id: next,
      name: d.name,
      enabled,
      watts,
      hours,
      startHour,
      ...(id === 'iridium' ? { standby } : {})
    };
  });
  const log = newLog();
  const fail = () => {
    throw new Error('Choose a saved race budget or a sailing plan exported from the planner.');
  };
  if (race) {
    const data = value.log;
    if (
      ![1, 2].includes(value.version) ||
      !data?.meters ||
      typeof data.meters !== 'object' ||
      Array.isArray(data.meters)
    )
      fail();
    // Version 1 was always Transpac 2027 with the planner's steering choice.
    if (
      value.version === 1 &&
      (('race' in data && data.race !== defaultRace) || ('autopilot' in data && data.autopilot !== 'plan'))
    )
      fail();
    for (const [key, rule] of Object.entries(fields)) {
      if (value.version === 1 && (key === 'race' || key === 'autopilot')) continue;
      const raw = data[key];
      if (typeof raw !== 'string') fail();
      if (typeof rule === 'number') {
        if (raw.length > rule) fail();
      } else if (typeof rule[0] === 'string') {
        if (!rule.includes(raw)) fail();
      } else if (raw !== '' && !validNumber(raw, rule[0], rule[1])) fail();
      log[key] = raw;
    }
    if (!races[log.race].crews.includes(log.crew)) fail();
    if (!log.runStart || !wholeNumber(log.runStart, 0, 23) || String(+log.runStart) !== log.runStart) fail();
    if (
      log.trialDay &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(log.trialDay) ||
        !Number.isFinite(Date.parse(log.trialDay)) ||
        new Date(log.trialDay).toISOString().slice(0, 10) !== log.trialDay)
    )
      fail();
    for (const [id, draw] of Object.entries(data.meters)) {
      if (!reindex.has(id) || !validNumber(draw, 0, 20000)) fail();
      log.meters[reindex.get(id)] = draw;
    }
  }
  return { sailing: sailingPlan(plan, gear), log };
}
// A distinct, versioned fragment keeps worksheet data out of ordinary links.
// Blank fields are omitted for shorter links. Preserve explicit zero readings.
export function encodeRaceLink(sailing, log) {
  const file = raceFile(sailing, log);
  const snapshot = readRaceFile(file);
  const entries = Object.entries(snapshot.log).filter(([, value]) => value !== '');
  return encodePayload(
    { version: file.version, sailing: compactPlan(snapshot.sailing), log: Object.fromEntries(entries) },
    'This worksheet is too large for a link. Use Save file to share the complete budget.'
  );
}

export function decodeRaceLink(value) {
  const data = decodePayload(value);
  if (
    ![1, 2].includes(data?.version) ||
    !data.log?.meters ||
    !data.log.crew ||
    !data.log.drive ||
    !data.log.runStart ||
    (data.version === 2 && (!data.log.race || !data.log.autopilot))
  ) {
    throw new Error('Incomplete race budget.');
  }
  return readRaceFile({
    type: 'race-power-budget',
    version: data.version,
    sailing: restorePlan(data.sailing),
    log: { ...newLog(), ...data.log }
  });
}

function validNumber(s, min, max) {
  return (
    typeof s === 'string' &&
    s.length < 50 &&
    /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s) &&
    Number.isFinite(+s) &&
    +s >= min &&
    +s <= max
  );
}

// Both the meter table and the forecast must use the same loads. Keep the
// planner's pilot setting and any measurement when the pilot is excluded.
export function raceLoads(gear, log) {
  const skipPilot = pilotRestricted(log) || log.autopilot === 'off';
  return gear.filter((d) => d.enabled && !(skipPilot && d.id === 'pilot'));
}

export function raceForecast({ plan, gear }, log) {
  const pilot = gear.find((d) => d.id === 'pilot');
  const base = raceLoads(gear, log);
  const loads = base.map((d) => (log.meters[d.id] == null ? d : { ...d, watts: +log.meters[d.id] }));
  const run =
    +log.runWatts && +log.runHours
      ? { watts: +log.runWatts, hours: +log.runHours, start: +log.runStart }
      : null;
  const result = planPassage(plan, loads, run);
  const noCharge =
    result.generatedWh === 0
      ? result.trip
      : planPassage({ ...plan, solar: false, wind: 0, hydro: 0 }, loads).trip;
  const runHours = run ? result.alternatorWh / run.watts : 0;
  const fuel = run && +log.litres > 0 ? runHours * +log.litres : null;
  const fuelShort = fuel != null && log.available !== '' && fuel > +log.available + 1e-8;
  const measured = loads.filter((d) => log.meters[d.id] != null);
  const delta = loads.reduce((sum, load, i) => sum + daily(load) - daily(base[i]), 0);
  const sources = {
    solar: result.solarWh,
    wind: plan.wind * result.duration,
    hydro: plan.hydro * result.duration,
    engine: result.alternatorWh
  };
  const missed = base
    .filter((d) => d.hours > 0 && log.meters[d.id] == null && d.watts > 0)
    .sort((a, b) => b.watts * b.hours - a.watts * a.hours);
  return {
    ...result,
    loads,
    base,
    omitted: pilot?.enabled && !base.includes(pilot) ? pilot : null,
    sources,
    noCharge,
    run,
    runHours,
    fuel,
    fuelShort,
    measured,
    delta,
    missed,
    stressLoad: Math.round(100 * (marginCase.draw - 1)),
    stressGeneration: 100 * marginCase.supply
  };
}
