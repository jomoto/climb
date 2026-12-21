import { copySnapshot } from './sharing.js?v=20261221-crew';
import { daily, newLog, fields, raceForecast, readRaceFile, encodeRaceLink, decodeRaceLink } from './race-model.js?v=20261221-crew';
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
const crewName = (log) => (log.crew === 'full' ? 'Fully crewed' : 'Doublehanded');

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

function describe(r, plan, log) {
  const { trip, duration, margin, noCharge, nominalVoltage: v, generatedWh, loadWh, solarWh } = r;
  const days = duration / 24;
  const name = label(log.boat, 'Unnamed boat') + ' · ' + crewName(log) + ' · ' + length(duration);
  put(
    'paperTitle',
    name + ' · ' + el('raceMeta').querySelector('[data-log="drive"] option:checked').textContent
  );
  root.querySelectorAll('.identity').forEach((span) => (span.textContent = name));
  put('raceLength', length(duration) + ' · Edit');
  const hasPilot = r.loads.find((d) => d.id === 'pilot' && daily(d) > 0);
  put(
    'pilotNote',
    r.omitted
      ? `This report excludes the planner’s ${format(r.omitted.hours)} h/day of autopilot use. Transpac permits it only for doublehanded boats (NOR 1.9).`
      : log.crew === 'double' && !hasPilot
        ? 'Autopilot is off in the plan. Add it under Gear if you intend to use it.'
        : ''
  );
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
  if (r.requiredAh > plan.batteryAh)
    options.push(format(r.requiredAh, 0) + ' Ah of total battery capacity');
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
    solar +
      ` · ${format(plan.wind)} W wind · ${format(plan.hydro)} W hydro. Totals below cover the passage.`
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
  const prompts = [
    ['helm', 'Steering', 'NOR 1.9'],
    ['radio', 'VHF watch', 'NOR 14.1.1 · SER 3.8'],
    ['text', 'Continuous text', 'NOR 14.1.3'],
    ['voice', 'Voice from below', 'NOR 14.1.2'],
    ['email', 'Email & roll call', 'NOR 4.3.3, 14.1.4, 14.2'],
    ['lights', 'Night lighting', 'SER 3.3.1-2'],
    ['nav', 'Navigation', 'SER 3.9, 3.13-15'],
    ['power', 'Propulsion & power', 'NOR 8.6 · SER 2.7.1']
  ];
  for (const [key, title, ref] of prompts) {
    const row = document.createElement('div');
    row.className = 'review';
    row.innerHTML = `<div><h3>${title}</h3><small>${ref}</small></div><div><p id="check-${key}"></p>
      <input type="text" data-log="${key}" aria-label="${title} crew notes" placeholder="Equipment, backup or test result" /></div>`;
    el('reviewRows').append(row);
  }
}
function reviews(r, log) {
  const item = (id) => r.loads.find((d) => d.id === id && daily(d) > 0);
  const hours = (id) => item(id)?.hours || 0;
  const satellites = ['mini', 'standard', 'iridium'].map(item).filter(Boolean);
  const intermittent = !satellites.some((d) => d.hours === 24 || d.standby);
  put(
    'check-helm',
    log.crew === 'full'
      ? 'Only doublehanded boats can use autopilot steering. This budget excludes it. Check powered sail handling separately under NOR 1.7.'
      : `Autopilot use is allowed for doublehanded boats. ${format(hours('pilot'))} h/day budgeted. Check draw in a seaway and record the backup steering plan.`
  );
  put(
    'check-radio',
    `${format(hours('vhf'))} h/day of listening budgeted. ${hours('vhf') < 24 ? 'Resolve the gap in Channel 16 watch coverage.' : 'Verify a Channel 16 watch throughout the race.'} ${hours('talk') ? 'Check transmit draw.' : 'No extra transmit draw entered.'} Test the fixed and handheld sets.`
  );
  put(
    'check-text',
    !satellites.length
      ? 'No satellite load listed. Identify how the crew can send and receive texts throughout the race and budget its power.'
      : intermittent
        ? 'The budget shows intermittent satellite use. What can send and receive texts while that gear is off? Include its standby draw.'
        : 'Check that the system can send and receive texts throughout the race, including in standby. Verify service and power on board.'
  );
  put(
    'check-voice',
    'Test calls both ways below deck. Document full-route coverage, main power or a spare battery, and the number supplied to the committee.'
  );
  put(
    'check-email',
    'Use the race system for the position email and log the acknowledgment. The window opens June 1, 2027 and closes two days before your start. Check daily roll call instructions.'
  );
  put(
    'check-lights',
    `${format(hours('lights'))} h/day of navigation lights budgeted. Check the longest night. Confirm the second set can use a different power source.`
  );
  put(
    'check-nav',
    `AIS ${format(hours('ais'))} h/day · GPS/plotter ${format(hours('plotter'))} h/day. Verify both, weather reception beyond VHF and the crew-overboard position function.` +
      (log.crew === 'double' ? ' Check access from deck.' : '')
  );
  put(
    'check-power',
    log.drive === 'outboard'
      ? 'Review all five outboard conditions, including separate permanent generation and storage for electrical needs, lights and emergency communications. Check fuel and propulsion separately.'
      : 'Check 10 hours of propulsion at the SER speed for your waterline length. Keep that energy separate from house loads and charging fuel.'
  );
}

function makeRows(data, log) {
  const tbody = el('meterRows');
  tbody.replaceChildren();
  const sorted = data.gear
    .filter((d) => d.enabled && !(log.crew === 'full' && d.id === 'pilot'))
    .sort((a, b) => daily(b) - daily(a));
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
      log.crew,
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
      (field) =>
        !field.validity.valid && !(field.type === 'date' && !field.value && !field.validationMessage)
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
    reviews(last, log);
    syncPrint();
  }
  let ready = false;
  const returnButton = document.createElement('button');
  returnButton.type = 'button';
  returnButton.className = 'ghost-btn race-return';
  returnButton.dataset.raceOpen = '';
  returnButton.textContent = 'Return to race report';

  function open() {
    if (!ready) return;
    returnButton.remove();
    for (const [i, field] of controls.entries()) {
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
    makeRows(data, log);
    root.hidden = false;
    document.body.classList.add('show-race');
    document.title = 'Race power budget · Transpac 2027';
    window.scrollTo(0, 0);
    el('raceTitle').focus({ preventScroll: true });
    render();
  }
  // Keep the shared-plan fragment and copy query intact. Store no worksheet
  // contents in browser history. Back returns to the planner without a reload.
  let editTarget;
  function visit() {
    if (!ready || !root.hidden) return;
    if (!history.state?.raceBudget) history.pushState({ raceBudget: true }, '');
    open();
  }
  function edit(id) {
    const invalid = invalidField();
    if (invalid) {
      if (invalid.closest('details')) invalid.closest('details').open = true;
      invalid.reportValidity();
      return;
    }
    editTarget = id;
    if (history.state?.raceBudget) history.back();
    else closeReport();
  }
  function closeReport() {
    cancelAnimationFrame(frame);
    root.hidden = true;
    document.body.classList.remove('show-race');
    document.title = previousTitle;
    const id = editTarget || 'save-plan';
    editTarget = null;
    const target = el(id);
    if (id !== 'save-plan') target.prepend(returnButton);
    target.tabIndex = -1;
    // Let native scroll restoration finish before heading to an edit field.
    requestAnimationFrame(() => {
      if (!root.hidden) return;
      target.scrollIntoView({ block: 'start' });
      target.focus({ preventScroll: true });
    });
  }
  window.addEventListener('popstate', (event) => {
    if (event.state?.raceBudget && root.hidden) open();
    else if (!event.state?.raceBudget && !root.hidden) closeReport();
  });
  returnButton.onclick = visit;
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
  for (const button of document.querySelectorAll('[data-race-open]')) button.onclick = visit;
  root.addEventListener('input', ({ target }) => {
    const { log: key, meter: id } = target.dataset;
    if (!key && !id) return;
    setDirty(true);
    clearLink();
    status('');
    if (key) log[key] = target.value;
    if (id && target.value === '') delete log.meters[id];
    else if (id) log.meters[id] = target.value;
    if (key === 'crew') makeRows(data, log);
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
      copySnapshot('race', encodeRaceLink(data, log), link, shareStatus,
        'Link copied. Your crew will see this version. Copy a new link after making changes.');
    } catch (error) {
      clearLink();
      shareStatus(error.message, true);
    }
  };
  el('raceSave').onclick = () => {
    render();
    if (el('raceSave').disabled) return;
    const value = { type: 'race-power-budget', version: 1, sailing: data, log };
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
          if (
            !next.gear.some((d) => d.id === id && d.name === data?.gear.find((old) => old.id === id)?.name)
          )
            delete log.meters[id];
        }
      }
      if (next) data = next;
      returnButton.disabled = el('openRace').disabled = !ready;
    },
    resetLog() {
      returnButton.remove();
      log = newLog();
      setDirty(false);
      status('');
    }
  };
}
