import { copySnapshot } from './sharing.js?v=20261221-crew';
import {
  daily,
  newLog,
  fields,
  raceForecast,
  raceLoads,
  raceFile,
  readRaceFile,
  encodeRaceLink,
  decodeRaceLink
} from './race-model.js?v=20261221-checks';
import {
  races,
  crewNames,
  pilotRestricted,
  reviewKeys,
  raceChecks
} from './race-profiles.js?v=20261221-checks';
import { percent, clock } from './chart.js?v=passage-limits';
import { maxFileBytes } from './plan-file.js?v=20261221-crew';

const el = (id) => document.getElementById(id);
const put = (id, text) => {
  el(id).textContent = text;
};
const root = el('race');
const format = (value, places = 1) => value.toLocaleString('en-US', { maximumFractionDigits: places });
const wh = (n) => (n > 0 && n < 0.05 ? '<0.1 Wh' : format(n) + ' Wh');
const kwh = (n) => (n >= 1000 ? format(n / 1000, 2) + ' kWh' : wh(n));
const ah = (energy, voltage) => format(energy / voltage) + ' Ah';
const word = (val, unit) => (val ? val + ' ' + unit + (val === 1 ? '' : 's') : '');
const length = (hours) =>
  [word(Math.floor(hours / 24), 'day'), word(hours % 24, 'hour')].filter(Boolean).join(' ');
const when = (h) =>
  h == null
    ? 'Never'
    : h === 0
      ? 'At departure'
      : h < 1
        ? 'First hour'
        : h < 48
          ? 'After ' + word(Math.floor(h), 'hour')
          : 'Day ' + (Math.floor(h / 24) + 1);
const label = (d, fallback) => d.trim() || fallback;

function updateChart(r) {
  const svg = el('racePlot');
  const w = svg.clientWidth < 365 ? 310 : 450;
  const x = (h) => 40 + ((w - 51) * h) / r.duration;
  const y = (n) => 145 - n * 1.25;
  svg.setAttribute('viewBox', `0 0 ${w} 174`);
  const percentLow = (t) => percent(t.minimumSocPct, t.reservePct);
  svg.setAttribute(
    'aria-label',
    `Forecast low ${percentLow(r.trip)}. Stress test low ${percentLow(r.margin.trip)}. Reserve ${r.trip.reservePct}%.`
  );
  const path = (t) => t.samples.map((s) => x(s.hour).toFixed(2) + ',' + y(s.socPct).toFixed(2)).join(' ');
  const normal = path(r.trip);
  let content = '';
  for (const n of [100, 50, 0]) {
    content += `<path class="rule" d="M40 ${y(n)}H${x(r.duration)}"/><text x="33" y="${y(n) + 4}" text-anchor="end">${n}%</text>`;
  }
  const units = r.duration % 24 === 0 ? 24 : 1;
  const step = [1, 2, 3, 4, 6, 8, 12, 16, 24, 36, 48, 72, 120, 168, 240, 360, 480, 600].find(
    (n) => n >= r.duration / units / (w > 350 ? 5 : 4)
  );
  const ticks = [0];
  for (let n = step * units; n < r.duration * 0.86; n += step * units) ticks.push(n);
  ticks.push(r.duration);
  for (const n of ticks) {
    const anchor = n === 0 ? 'start' : n === r.duration ? 'end' : 'middle';
    const tick = n ? n / units + (units === 1 ? 'h' : 'd') : 'Start';
    content += `<text x="${x(n)}" text-anchor="${anchor}" y="166">${tick}</text>`;
  }
  const reserveY = y(r.trip.reservePct);
  content += `<path fill="currentColor" opacity=".09" d="M${normal}V145H40Z"/>
    <path class="reserve" d="M40 ${reserveY}H${x(r.duration)}"/>
    <polyline class="plan" points="${normal}"/><polyline class="test" points="${path(r.margin.trip)}"/>`;
  for (const [t, c] of [
    [r.trip, 'plan'],
    [r.margin.trip, 'test']
  ]) {
    if (t.firstReserveHour != null)
      content += `<circle class="${c}" cx="${x(t.firstReserveHour)}" cy="${y(Math.min(r.trip.samples[0].socPct, r.trip.reservePct))}" r="3"/>`;
  }
  svg.innerHTML = content;
  put('plotReserve', r.trip.reservePct + '% reserve');
}

function forecastText(trip, duration) {
  if (trip.firstReserveHour === 0)
    return trip.samples[0].socPct < trip.reservePct
      ? 'Below reserve at departure'
      : 'Below reserve just after departure';
  if (!trip.passes)
    return `Below ${trip.reservePct}% reserve ${
      trip.firstReserveHour < 1
        ? 'in the first hour'
        : trip.firstReserveHour < 48
          ? when(trip.firstReserveHour).toLowerCase()
          : 'on ' + when(trip.firstReserveHour).toLowerCase()
    }`;
  return trip.minimumSocPct <= trip.reservePct + 0.05
    ? 'At the edge of your reserve'
    : `Above reserve for ${length(duration)}`;
}

function describeSteering(r, log) {
  const pilot = r.omitted || r.loads.find((d) => d.id === 'pilot');
  const on = !!pilot?.hours && !r.omitted;
  const pilotHours = pilot?.hours ? format(pilot.hours, 3) + ' h/day' : '';
  const measured = log.meters.pilot != null;
  const watts = measured ? +log.meters.pilot : pilot?.watts;
  put('pilotHours', pilotHours ? `${format(watts, 2)} W${measured ? ' measured' : ''} · ${pilotHours}` : '');
  put('pilotEnergy', (on ? '+' : '') + wh(on ? daily(pilot) : 0) + '/day');
  let note;
  if (pilotRestricted(log)) {
    note =
      (pilotHours ? 'This report excludes ' + pilotHours + ' of autopilot use. ' : '') +
      'Transpac permits autopilot steering only for doublehanded boats (NOR 1.9).';
  } else if (!pilotHours) {
    note = 'Autopilot is off in your sailing plan. Enable it and set hours under Gear to include it here.';
  } else if (!on) {
    note = 'Autopilot is excluded from this report. Your sailing plan and readings are unchanged.';
  } else if (log.race === 'pacific-cup-2026') {
    note = 'Pacific Cup permits electric self-steering for both crew sizes (SI 1.8).';
  } else if (log.race === 'transpac-2027') {
    note = 'Transpac allows autopilot steering for doublehanded boats (NOR 1.9).';
  } else {
    note =
      'This estimate uses the planned autopilot hours. Check your event and class rules for steering restrictions.';
  }
  put('pilotNote', note);
}

function describe(r, plan, log) {
  const { trip, duration, margin, noCharge, nominalVoltage: v, generatedWh, loadWh, solarWh } = r;
  const days = duration / 24;
  const name = label(log.boat, 'Unnamed boat') + ' · ' + crewNames[log.crew] + ' · ' + length(duration);
  put(
    'paperTitle',
    name + ' · ' + el('raceMeta').querySelector('[data-log="drive"] option:checked').textContent
  );
  root.querySelectorAll('.identity').forEach((span) => (span.textContent = name));
  put('raceLength', length(duration) + ' · Edit');
  describeSteering(r, log);
  const headline = !loadWh ? 'No loads on this passage' : forecastText(trip, duration);
  put('raceVerdict', r.fuelShort ? 'Charging fuel falls short' : headline);
  const test = margin.trip;
  const stressWhen = test.firstReserveHour == null ? '' : when(test.firstReserveHour).toLowerCase();
  const low = percent(trip.minimumSocPct, trip.reservePct);
  const stress = test.passes
    ? `In the stress test the low is ${percent(test.minimumSocPct, trip.reservePct)}.`
    : test.firstReserveHour === 0
      ? 'The stress test starts at or below reserve.'
      : `In the stress test, charge falls below ${trip.reservePct}% ${stressWhen.startsWith('day') ? 'on ' : stressWhen.startsWith('first') ? 'in the ' : ''}${stressWhen}.`;
  put(
    'raceStress',
    !loadWh
      ? 'Check the equipment and hours in your plan.'
      : `${r.fuelShort ? 'With every run, your' : 'Your'} lowest charge is ${low}. ${stress}`
  );
  updateChart(r);
  put('dayUse', wh(r.dailyWh));
  put('dayAh', ah(r.dailyWh, v) + ' per day');
  put('raceGen', wh(generatedWh / days));
  put('sourceLabel', 'Passage average');
  put('raceTotal', kwh(loadWh));
  put('totalAh', ah(loadWh, v) + ' at ' + v + ' V');
  put('startUsable', kwh(Math.max(0, trip.startWh - trip.reserveWh)));
  put('raceBank', `${format(plan.batteryAh)} Ah · ${plan.chemistry === 'lifepo4' ? 'LiFePO₄' : 'AGM'}`);
  const count = r.loads.length
    ? `${r.measured.length} of ${r.loads.length} ${r.loads.length === 1 ? 'load' : 'loads'} measured`
    : 'No active loads';
  const effect = !r.measured.length
    ? 'All wattages are estimates.'
    : Math.abs(r.delta) < 0.05
      ? 'Readings match the estimated daily total.'
      : `Daily use is ${wh(Math.abs(r.delta))} ${r.delta > 0 ? 'higher' : 'lower'} than planned.`;
  put(
    'raceEvidence',
    count +
      '. ' +
      (r.measured.length ? effect + ' ' : '') +
      (r.missed.length
        ? 'Measure next · ' +
          r.missed
            .slice(0, 2)
            .map((d) => d.name.split(' · ')[0])
            .join(' and ') +
          '.'
        : '')
  );
  put('meterCount', count);
  put('meterEffect', effect);
  el('readings').classList.toggle('has-trial', !!r.measured.length);
  put(
    'meterStatus',
    r.measured.length
      ? r.fuelShort
        ? 'Charging fuel falls short. Review the forecast.'
        : `Lowest charge ${low} · ${headline}`
      : ''
  );
  el('scenarios').replaceChildren();
  for (const [title, t] of [
    ['As planned', trip],
    ['Stress test', test],
    ['No charging', noCharge]
  ]) {
    const row = el('scenarios').insertRow();
    const heading = document.createElement('th');
    heading.scope = 'row';
    heading.textContent = title;
    row.append(heading);
    row.insertCell().textContent = percent(t.minimumSocPct, trip.reservePct);
    row.insertCell().textContent = percent(t.samples.at(-1).socPct, trip.reservePct);
    const cell = row.insertCell();
    cell.textContent = t.passes ? 'Never' : when(t.firstReserveHour);
    if (!t.passes) cell.className = 'danger';
  }
  put(
    'stressTerms',
    `The stress test assumes ${r.stressLoad}% more use${generatedWh ? ' and ' + r.stressGeneration + '% less generation' : ''}. These are the planner’s assumptions. Day 1 covers the first 24 hours.`
  );
  const options = [];
  if (r.requiredAh > plan.batteryAh) options.push(format(r.requiredAh, 0) + ' Ah of total battery capacity');
  if (r.suggestedSolarW != null && plan.solar)
    options.push(format(r.suggestedSolarW, 0) + ' W of panels in total');
  let advice = 'Check the gear list.';
  let detail = 'No energy use was budgeted for this passage.';
  if (loadWh > 0) {
    if (!trip.passes) {
      advice =
        trip.firstReserveHour === 0 && plan.startSocPct < trip.reservePct
          ? 'Starting charge is already below reserve.'
          : trip.hasUnservedLoad
            ? `The bank runs empty. ${kwh(trip.unservedWh)} of demand goes unmet.`
            : 'The plan draws on your reserve.';
      detail = r.fullChargeEnough
        ? 'Starting at full charge would keep this schedule at or above reserve.'
        : plan.startSocPct <= trip.reservePct
          ? 'Review the starting charge and reserve before changing equipment.'
          : options.length
            ? 'To hold reserve in this forecast, model ' +
              options.join(' or ') +
              '. Each option changes one thing.'
            : 'Review your charging window, usable capacity and load schedule.';
    } else {
      const drain = trip.startWh - trip.storedWh;
      advice =
        drain > 0.05
          ? `You finish with ${kwh(drain)} less energy than you started with.`
          : drain < -0.05
            ? `The bank gains ${kwh(-drain)} over the passage.`
            : 'You finish close to your starting charge.';
      detail = test.passes
        ? 'Check the overnight load and repeat the forecast for a slower passage.'
        : drain > 0.05
          ? `That averages ${wh(drain / days)} a day from the bank. Test the biggest loads and charging output before sizing a larger bank.`
          : 'Measure the largest loads and charging output on a low-generation day.';
    }
  }
  put(
    'raceAdvice',
    r.fuelShort ? 'Reduce the scheduled charging hours to match the fuel allocation.' : advice
  );
  put(
    'raceExplain',
    r.fuelShort ? 'The forecast includes every scheduled run. Check propulsion needs separately.' : detail
  );
  const solar = plan.solar
    ? `${format(plan.panels)} W of panels · ${format(plan.sunHours)} peak sun hours/day · ${plan.yieldPct}% output` +
      (plan.solarChargerAmps != null ? ' · ' + plan.solarChargerAmps + ' A controller' : '')
    : 'Solar off';
  put(
    'supplyInputs',
    solar + ` · ${format(plan.wind)} W wind · ${format(plan.hydro)} W hydro. Totals below cover the passage.`
  );
  el('sourceRows').replaceChildren();
  for (const [source, value] of [
    ['Solar', solarWh],
    ['Wind', r.sources.wind],
    ['Hydro', r.sources.hydro],
    ['Engine / genset', r.alternatorWh]
  ]) {
    const row = document.createElement('div');
    const num = document.createElement('strong');
    num.textContent = kwh(value);
    row.append(source, num);
    el('sourceRows').append(row);
  }
  put(
    'raceLoss',
    generatedWh
      ? `You generate ${kwh(generatedWh)}. After charging losses (${kwh(trip.chargeLossWh)}) and unused output (${kwh(trip.curtailedWh)}), ${kwh(r.usedWh)} is available for equipment and storage.`
      : 'All of the planned demand falls on the house battery.'
  );
  put(
    'raceAssumptions',
    `Start at ${clock(plan.departure)} with ${plan.startSocPct}% charge. The bank holds ${plan.capacityPct}% of its rated capacity. The model uses a ${trip.reservePct}% reserve and a ${format(trip.chargeLimitAmps)} A charging limit. No shore power.` +
      (r.extraFlexibleWh > 0.05
        ? ` On this partial day, overlapping sessions could add up to ${kwh(r.extraFlexibleWh)}.`
        : '') +
      ' Check peak currents and actual battery limits separately.'
  );
  return headline;
}

function describeRun(r, log) {
  const warnings = [];
  if (!!+log.runWatts !== !!+log.runHours)
    warnings.push(
      'Enter positive watts and hours to include engine charging. The forecast currently excludes it.'
    );
  if (r.fuelShort)
    warnings.push(
      `Charging needs ${format(r.fuel, 2)} L but only ${format(+log.available, 2)} L is allocated. The forecast assumes all runs occur.`
    );
  el('runCaution').hidden = !warnings.length;
  put('runCaution', warnings.join(' '));
  el('runSummary').classList.toggle('danger', r.fuelShort);
  put(
    'runSummary',
    r.run
      ? `${format(r.run.watts)} W for ${format(r.run.hours, 2)} h/day at ${clock(r.run.start)} · ${format(r.runHours, 2)} hours over the passage. ` +
          (r.fuel == null
            ? 'Fuel use unknown. Enter the fuel rate.'
            : `At ${format(+log.litres, 2)} L/h, charging takes ${format(r.fuel, 2)} L. ` +
              (log.available === ''
                ? 'Fuel allocation unknown.'
                : `${format(+log.available, 2)} L allocated.`))
      : ''
  );
}
function comparison(r, log) {
  const details = [];
  function compare(actual, target, name) {
    if (actual === '') return;
    const diff = +actual - target;
    details.push(
      `${name} ${Math.abs(diff) < 0.05 ? 'matched the forecast' : 'was ' + wh(Math.abs(diff)) + (diff > 0 ? ' higher' : ' lower') + ' than forecast'}.`
    );
  }
  compare(log.actualUse, r.dailyWh, 'Demand');
  if (log.actualGen !== '' && r.duration % 24)
    details.push('A partial day changes the generation average. Compare a whole-day plan.');
  else compare(log.actualGen, (r.generatedWh * 24) / r.duration, 'Generation');
  if (log.actualLow !== '')
    details.push(
      `The trial low was ${+log.actualLow < r.trip.reservePct ? 'below' : 'at or above'} the planned reserve.`
    );
  put('trialComparison', details.join(' '));
}
function makeReviews() {
  for (const key of reviewKeys) {
    const row = document.createElement('div');
    row.className = 'review';
    row.innerHTML = `<div><h3 id="topic-${key}"></h3><small id="ref-${key}"></small><span class="review-flag" id="flag-${key}"></span></div>
      <div><p id="check-${key}"></p><input type="text" data-log="${key}" id="note-${key}" placeholder="Equipment, backup or test result" /></div>`;
    el('reviewRows').append(row);
  }
}

const flagLabels = {
  restricted: 'Not allowed',
  missing: 'Not budgeted',
  short: 'Too few hours',
  verify: 'Verify'
};
const visibleFlags = 2;

function expandFlags(expand) {
  const list = el('raceFlags');
  const more = el('moreFlags');
  const count = list.children.length - visibleFlags;
  more.hidden = count <= 0;
  more.setAttribute('aria-expanded', String(expand));
  more.textContent = count <= 0 ? '' : expand ? 'Show fewer' : `Show ${count} more`;
  [...list.children].forEach((row, i) => (row.hidden = !expand && i >= visibleFlags));
}

function showFlags(flags, checks, log) {
  const list = el('raceFlags');
  const generic = log.race === 'other';
  const count = flags.length;
  put(
    'flagCount',
    generic ? 'No event selected' : count ? `${count} to review` : 'No gaps found in the settings checked'
  );
  put(
    'flagScope',
    generic
      ? 'Check your event’s rules with your crew. This budget applies no race restrictions.'
      : 'Checks cover the built-in gear. Review custom loads, backups and current rules with your crew.'
  );
  el('pilotNote').classList.toggle(
    'paper',
    flags.some((flag) => flag.kind === 'restricted')
  );
  put(
    'paperFlags',
    count
      ? 'Review with the crew · ' +
          flags.map((f) => `${f.title} (${flagLabels[f.kind].toLowerCase()})`).join(' · ')
      : ''
  );
  list.hidden = !count;
  list.replaceChildren();
  for (const { kind, title, message, topic, target } of flags) {
    const row = document.createElement('li');
    row.dataset.kind = kind;
    row.innerHTML = `<div><span class="flag-kind"></span><strong></strong><small></small></div>
      <p></p><button class="back" type="button"></button>`;
    row.querySelector('.flag-kind').textContent = flagLabels[kind];
    row.querySelector('strong').textContent = title;
    row.querySelector('small').textContent = checks[topic][1];
    row.querySelector('p').textContent = message;
    const edit = row.querySelector('button');
    edit.dataset.fix = target;
    edit.textContent = target.startsWith('note-')
      ? 'Notes'
      : target.startsWith('meter-')
        ? 'Reading'
        : 'Edit';
    edit.setAttribute('aria-label', edit.textContent + ' · ' + title);
    list.append(row);
  }
  expandFlags(false);
}

let lastReview;
function reviews(r, plan, log) {
  const { checks, flags } = raceChecks(r, plan, log);
  const reviewKey = JSON.stringify([log.race, log.crew, checks, flags]);
  if (lastReview === reviewKey) return;
  lastReview = reviewKey;
  for (const key of reviewKeys) {
    const [title, ref, message] = checks[key];
    put('topic-' + key, title);
    put('ref-' + key, ref);
    put('check-' + key, message);
    const flagged = flags.find((f) => f.topic === key);
    put('flag-' + key, flagged ? flagLabels[flagged.kind] : '');
    el('note-' + key).setAttribute('aria-label', title + ' crew notes');
  }
  showFlags(flags, checks, log);
}

function makeRows(data, log) {
  const tbody = el('meterRows');
  tbody.replaceChildren();
  const sorted = raceLoads(data.gear, log).sort((a, b) => daily(b) - daily(a));
  for (const d of sorted) {
    const row = tbody.insertRow();
    const name = document.createElement('th');
    name.scope = 'row';
    name.textContent = d.name;
    if (d.id === 'iridium' && d.standby) name.append(' + standby');
    row.append(name);
    row.insertCell().textContent = format(d.watts, 2);
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '0';
    input.max = '20000';
    input.step = 'any';
    input.inputMode = 'decimal';
    input.dataset.meter = d.id;
    input.setAttribute('aria-label', d.name + ' measured watts');
    input.value = log.meters[d.id] ?? '';
    input.placeholder = 'W';
    const cell = row.insertCell();
    cell.append(input);
    row.insertCell().textContent = format(d.hours, 3);
    row.insertCell();
    row.insertCell();
  }
}
function updateRows(r) {
  const byId = new Map(r.loads.map((d) => [d.id, d]));
  for (const row of el('meterRows').rows) {
    const input = row.querySelector('input');
    const d = byId.get(input.dataset.meter);
    const use = daily(d);
    row.classList.toggle('measured', input.value !== '');
    row.cells[4].textContent = format(use);
    row.cells[5].textContent = format(use / r.nominalVoltage, 2);
    row.cells[0].style.setProperty('--fraction', (r.dailyWh ? (use * 100) / r.dailyWh : 0) + '%');
  }
  put('meterWh', format(r.dailyWh));
  put('meterAh', format(r.dailyWh / r.nominalVoltage, 2));
  const iridium = r.loads.find((d) => d.id === 'iridium' && d.standby);
  put(
    'meterNote',
    `Ah/day uses ${r.nominalVoltage} V nominal. Daily use is based on a full 24 hours.` +
      (iridium
        ? ` Iridium adds 5 W for ${format(24 - iridium.hours)} standby hours. The reading applies only during active use.`
        : '') +
      (r.loads.some((d) => d.id === 'talk') ? ' VHF transmit watts are additional to listening.' : '')
  );
}

// The editor and the report share one sailing plan. Trial readings never
// overwrite a plan wattage, even after several trips back to the editor.
export function setupRace(applySailing) {
  let data,
    last,
    log = newLog(),
    dirty = false,
    frame = 0,
    forecastKey;
  // Notes, trial totals and the boat name can change without rerunning the passage model.
  function forecast() {
    const key = JSON.stringify([
      data,
      log.race,
      log.crew,
      log.autopilot,
      log.meters,
      log.runStart,
      log.runHours,
      log.runWatts,
      log.litres,
      log.available
    ]);
    if (!last || key !== forecastKey) {
      last = raceForecast(data, log);
      forecastKey = key;
    }
  }
  const previousTitle = document.title;
  const status = (text, fail = false) => {
    put('raceNotice', text);
    el('raceNotice').classList.toggle('danger', fail);
  };
  const link = el('raceShareLink');
  function shareStatus(text, error = false) {
    put('raceShareStatus', text);
    el('raceShareStatus').classList.toggle('danger', error);
  }
  function clearLink() {
    if (!link.value && !el('raceShareStatus').textContent) return;
    link.value = '';
    link.classList.add('hidden');
    shareStatus('');
  }
  const edition = el('raceEdition');
  const crew = el('raceCrew');
  const pilot = el('racePilot');
  let previousCrew = 'full';
  for (const [id, profile] of Object.entries(races)) edition.add(new Option(profile.name, id));

  function setEdition() {
    const profile = races[log.race];
    const allowed = profile.crews;
    if (!allowed.includes(log.crew)) {
      log.crew = allowed.includes(previousCrew) ? previousCrew : allowed[0];
    }
    crew.replaceChildren(...allowed.map((id) => new Option(crewNames[id], id)));
    crew.value = log.crew;
    crew.disabled = allowed.length === 1;
    const name = profile.name;
    document.title = 'Race power budget · ' + name;
    put('raceKicker', name + (profile.route ? '  /  ' + profile.route : ''));
    root.querySelectorAll('.edition').forEach((el) => (el.textContent = name));
    root.querySelectorAll('[data-refs]').forEach((el) => (el.hidden = el.dataset.refs !== log.race));
    put('raceRefsTitle', log.race === 'other' ? 'Planning assumptions' : 'Race references');
    el('reviewDate').hidden = log.race === 'other';
  }

  function setSteering() {
    const planned = data.gear.find((d) => d.id === 'pilot');
    pilot.disabled = pilotRestricted(log) || !planned?.enabled || !planned.hours;
    pilot.checked = !pilot.disabled && log.autopilot === 'plan';
    makeRows(data, log);
  }

  makeReviews();
  const controls = [...root.querySelectorAll('[data-log]')];
  for (const field of controls) {
    const key = field.dataset.log,
      spec = fields[key];
    if (typeof spec === 'number') {
      if (key !== 'trialDay') field.maxLength = spec;
    } else if (key === 'runStart') {
      for (let h = 0; h < 24; h++) field.add(new Option(clock(h), h));
    } else if (typeof spec[0] === 'number') {
      field.type = 'number';
      field.step = 'any';
      field.inputMode = 'decimal';
      [field.min, field.max] = spec;
    }
    if (key === 'trialDay') {
      field.min = '0001-01-01';
      field.max = '9999-12-31';
    }
  }
  function syncPrint() {
    for (const field of root.querySelectorAll('[data-log],[data-meter]')) {
      if (field.closest('.screen')) continue;
      let copy = field.nextElementSibling;
      if (!copy?.classList.contains('writein')) {
        copy = document.createElement('span');
        copy.className = 'paper writein';
        field.after(copy);
      }
      copy.textContent = field.value;
    }
  }
  function invalidField() {
    return [...root.querySelectorAll('input:invalid,textarea:invalid,select:invalid')].find(
      (field) => !field.validity.valid && !(field.type === 'date' && !field.value && !field.validationMessage)
    );
  }
  function render() {
    cancelAnimationFrame(frame);
    frame = 0;
    const invalid = invalidField();
    el('raceError').hidden = !invalid;
    root.classList.toggle('bad-input', !!invalid);
    for (const id of ['raceSave', 'racePrint', 'shareRace']) el(id).disabled = !!invalid;
    if (invalid) {
      const field = invalid.getAttribute('aria-label') || invalid.labels[0]?.firstChild.textContent;
      put('raceError', field + ' · ' + invalid.validationMessage);
      put('meterStatus', 'Correct the highlighted value to update the forecast.');
      return;
    }
    forecast();
    describe(last, data.plan, log);
    describeRun(last, log);
    comparison(last, log);
    updateRows(last);
    reviews(last, data.plan, log);
    syncPrint();
  }
  let ready = false;
  const returnButton = document.createElement('button');
  returnButton.type = 'button';
  returnButton.className = 'ghost-btn race-return';
  returnButton.dataset.raceOpen = '';
  returnButton.textContent = 'Return to race report';
  const openButtons = [...document.querySelectorAll('[data-race-open]'), returnButton];

  function open() {
    if (!ready) return;
    returnButton.remove();
    for (const [i, field] of controls.entries()) {
      if (field === pilot || field === crew) continue;
      const value = log[field.dataset.log];
      // A WebKit date editor can retain an invalid state when a populated
      // date is cleared by opening another file. Start with a fresh editor.
      if (field.type === 'date' && !value) {
        const fresh = field.cloneNode(false);
        field.replaceWith(fresh);
        controls[i] = fresh;
      }
      controls[i].value = value;
    }
    el('runPanel').open = !!(log.runHours || log.runWatts || log.available || log.litres);
    setEdition();
    setSteering();
    root.hidden = false;
    document.body.classList.add('show-race');
    window.scrollTo(0, 0);
    el('raceTitle').focus({ preventScroll: true });
    render();
  }
  // Keep the shared-plan fragment and copy query intact. Store no worksheet
  // contents in browser history. Back returns to the planner without a reload.
  let editTarget;
  let launcher = el('planRace');
  function visit(event) {
    if (!ready || !root.hidden) return;
    if (event.currentTarget !== returnButton) launcher = event.currentTarget;
    if (!history.state?.raceBudget) history.pushState({ raceBudget: true }, '');
    open();
  }
  function edit(id, gear) {
    const invalid = invalidField();
    if (invalid) {
      if (invalid.closest('details')) invalid.closest('details').open = true;
      invalid.reportValidity();
      return;
    }
    editTarget = { id, gear };
    if (history.state?.raceBudget) history.back();
    else closeReport();
  }
  function closeReport() {
    cancelAnimationFrame(frame);
    // Browser Back can bypass edit()'s validation. An unfinished meter
    // entry must not prevent sharing after its device is switched off.
    if (root.querySelector('[data-meter]:invalid')) {
      status('An invalid reading was skipped. Check your measured watts before sharing.', true);
    }
    root.hidden = true;
    document.body.classList.remove('show-race');
    document.title = previousTitle;
    const { id, gear } = editTarget || {};
    editTarget = null;
    const target = id ? el(id) : launcher;
    const card = gear && el('slider-' + gear)?.closest('.load-card');
    if (card) {
      card.closest('.load-group').open = true;
      card.before(returnButton);
    } else if (id) {
      if (id === 'radio') target.closest('.load-group').open = true;
      target.prepend(returnButton);
    }
    if (id) target.tabIndex = -1;
    // Let native scroll restoration finish before heading to an edit field.
    requestAnimationFrame(() => {
      if (!root.hidden) return;
      if (card) {
        card.scrollIntoView({ block: 'center' });
        card.querySelector('.device-toggle').focus({ preventScroll: true });
      } else {
        target.scrollIntoView({ block: id ? 'start' : 'center' });
        target.focus({ preventScroll: true });
      }
    });
  }
  window.addEventListener('popstate', (event) => {
    if (event.state?.raceBudget && root.hidden) open();
    else if (!event.state?.raceBudget && !root.hidden) closeReport();
  });
  for (const button of openButtons) button.onclick = visit;
  el('moreFlags').onclick = (event) =>
    expandFlags(event.currentTarget.getAttribute('aria-expanded') !== 'true');
  el('raceFlags').onclick = (event) => {
    const target = event.target.closest('[data-fix]')?.dataset.fix;
    if (!target) return;
    if (['battery', 'charging', 'radio'].includes(target)) return edit(target);
    if (target.startsWith('meter-') || target.startsWith('note-')) {
      const field = target.startsWith('meter-')
        ? root.querySelector(`[data-meter="${target.slice(6)}"]`)
        : el(target);
      field.scrollIntoView({ block: 'center' });
      field.focus({ preventScroll: true });
      return;
    }
    edit('gear', target);
  };
  el('editSail').onclick = () => edit('passage');
  el('raceLength').onclick = () => edit('passage');
  el('editGear').onclick = () => edit('gear');
  el('raceTop').onclick = () => {
    window.scrollTo(0, 0);
    el('raceTitle').focus({ preventScroll: true });
  };
  for (const link of root.querySelectorAll('[data-jump]'))
    link.onclick = () => {
      const target = el(link.dataset.jump);
      target.scrollIntoView({ block: 'start' });
      target.focus({ preventScroll: true });
    };
  root.addEventListener('input', ({ target }) => {
    const { log: key, meter: id } = target.dataset;
    if (!key && !id) return;
    const changesLoads = target === edition || target === crew || target === pilot;
    // Never hide a bad meter value by switching races or disabling its load.
    const invalid = changesLoads && root.querySelector('[data-meter]:invalid');
    if (invalid) {
      if (target === pilot) pilot.checked = log.autopilot === 'plan';
      else target.value = log[key];
      invalid.reportValidity();
      return;
    }
    setDirty(true);
    clearLink();
    status('');
    if (target === edition && races[log.race].crews.length === 1) log.crew = previousCrew;
    if (target === pilot) log.autopilot = pilot.checked ? 'plan' : 'off';
    else if (key) log[key] = target.value;
    if (target === edition) setEdition();
    if (target === crew && log.crew !== 'solo') previousCrew = log.crew;
    if (id && target.validity.valid) {
      if (target.value === '') delete log.meters[id];
      else log.meters[id] = target.value;
    }
    if (changesLoads) setSteering();
    if (typeof fields[key] === 'number' && key !== 'boat' && key !== 'trialDay') {
      syncPrint();
      return;
    }
    if (frame) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(render);
  });
  window.addEventListener('beforeprint', () => {
    if (!root.hidden) render();
  });
  function warnOnExit(event) {
    event.preventDefault();
    event.returnValue = true;
  }
  function setDirty(value) {
    dirty = value;
    if (value) window.addEventListener('beforeunload', warnOnExit);
    else window.removeEventListener('beforeunload', warnOnExit);
  }
  window.addEventListener('resize', () => {
    if (!root.hidden && last) updateChart(last);
  });
  el('racePrint').onclick = () => {
    render();
    if (!el('racePrint').disabled) window.print();
  };
  el('shareRace').onclick = () => {
    render();
    if (!ready || el('shareRace').disabled) return;
    status('');
    try {
      copySnapshot(
        'race',
        encodeRaceLink(data, log),
        link,
        shareStatus,
        'Link copied. Your crew will see this version. Copy a new link after making changes.'
      );
    } catch (error) {
      clearLink();
      shareStatus(error.message, true);
    }
  };
  el('raceSave').onclick = () => {
    render();
    if (el('raceSave').disabled) return;
    const value = raceFile(data, log);
    const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
    if (blob.size > maxFileBytes)
      return status('This budget is too large for a file. Print to PDF to keep the report.', true);
    try {
      readRaceFile(value);
    } catch {
      return status('Check the values before saving the report.', true);
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'race-power-budget.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 15000);
    setDirty(false);
    status('Download requested. Reopen this file here to continue editing the plan and notes.');
  };
  function loadBudget(next) {
    applySailing(next.sailing);
    log = next.log;
    previousCrew = log.crew === 'solo' ? 'full' : log.crew;
    setDirty(false);
    open();
  }
  el('raceImport').onclick = () => el('raceFile').click();
  el('raceFile').onchange = async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      if (file.size > maxFileBytes) throw new Error('File is too large.');
      const next = readRaceFile(JSON.parse(await file.text()));
      if (!confirm('Replace the current plan and trial notes with this file?')) return;
      loadBudget(next);
      status('Opened ' + file.name + '. Save a new file to keep any changes.');
    } catch (error) {
      status(
        'Couldn’t open this file. Choose a planner export or a saved race budget. Your entries are unchanged.',
        true
      );
    } finally {
      event.target.value = '';
    }
  };
  return {
    hasChanges: () => dirty,
    showShared(fragment) {
      const snapshot = decodeRaceLink(fragment);
      el('crewPreview').hidden = false;
      loadBudget(snapshot);
    },
    update(next) {
      clearLink();
      ready = !!next;
      // Keep the last valid snapshot while a sailor clears and retypes a field.
      if (next) {
        // Preserve readouts on edits, but don't transfer them to reused IDs.
        for (const id of Object.keys(log.meters)) {
          if (!next.gear.some((d) => d.id === id && d.name === data?.gear.find((old) => old.id === id)?.name))
            delete log.meters[id];
        }
      }
      if (next) data = next;
      for (const button of openButtons) button.disabled = !ready;
    },
    resetLog() {
      returnButton.remove();
      log = newLog();
      previousCrew = 'full';
      setDirty(false);
      status('');
    }
  };
}
