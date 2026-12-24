import { equipment, planPassage, savedGear, marginCase } from './passage.js?v=20261221-race';
import { sailingPlan } from './plan-file.js?v=20261221-crew';
import { setupSharing } from './sharing.js?v=20261221-crew';
import { clock, elapsed, percent, renderChart } from './chart.js?v=passage-limits';

const byId = id => document.getElementById(id);
const setText = (id, value) => { byId(id).textContent = value; };
const settings = [...document.querySelectorAll('.planning-fields input, .planning-fields select, #solar')];
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const sourceList = new Intl.ListFormat('en-US');
const format = n => number.format(n);
const energy = wh => wh >= 1000 ? Number((wh / 1000).toFixed(2)) + ' kWh'
  : wh > 0 && wh < 0.05 ? '<0.1 Wh' : format(wh) + ' Wh';
const ampHours = (wh, voltage) => format(wh / voltage) + ' Ah';
function bankSize(ah, available = Infinity) {
  if (ah == null) return 'over 20,000 Ah';
  // Rounding shouldn't suggest a bigger bank when the installed one already works.
  const rounded = ah < 100 ? ah : Math.ceil(ah / 10) * 10;
  return format(available >= ah && available < rounded ? ah : rounded) + ' Ah';
}
const defaultDeparture = 8;
const groups = [...Object.keys(equipment), 'custom'];
const rows = new Map();
let customId = 0;

function hoursMenu(select, value) {
  for (let hour = 0; hour < 24; hour++) select.add(new Option(clock(hour), hour));
  select.value = value ?? '';
}

function addRow(group, load, defaults = { watts: 10, hours: 1 }) {
  const row = byId('gearRow').content.firstElementChild.cloneNode(true);
  const find = selector => row.querySelector(selector);
  const toggle = find('.device-toggle');
  const watts = find('.watts input');
  const hours = find('.runtime input');
  const slider = find('.slider');
  const details = find('.load-details');
  const start = find('select');
  const total = find('.device-total');
  find('.name').textContent = load.name;
  toggle.setAttribute('aria-checked', load.enabled);
  hoursMenu(start, load.startHour);
  watts.value = load.watts;
  hours.value = load.hours;
  // Older plans could contain a blank or invalid value for switched-off gear.
  if (!watts.validity.valid) watts.value = defaults.watts;
  if (!hours.validity.valid) hours.value = defaults.hours;
  if (start.selectedIndex < 0) start.value = '';
  watts.setAttribute('aria-label', load.name + ' watts');
  hours.setAttribute('aria-label', load.name + ' hours per day');
  slider.id = 'slider-' + load.id;
  find('.hours-label').htmlFor = slider.id;
  slider.setAttribute('aria-label', 'Adjust ' + load.name + ' hours per day');
  find('summary').setAttribute('aria-label', 'Details for ' + load.name);
  start.setAttribute('aria-label', load.name + ' start time (optional)');

  let standby;
  if (load.id === 'iridium') {
    const label = document.createElement('label');
    label.className = 'checkbox-field';
    standby = document.createElement('input');
    standby.type = 'checkbox';
    standby.checked = load.standby;
    label.append(standby, 'Stay on standby at 5 W between transfers');
    row.append(label);
  }
  if (group === 'custom') {
    const remove = document.createElement('button');
    remove.className = 'text-btn';
    remove.type = 'button';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', 'Remove ' + load.name);
    remove.onclick = () => {
      rows.delete(load.id);
      row.remove();
      byId('extraGroup').hidden = !byId('custom').childElementCount;
      byId('customLoadName').focus();
      recalculate();
    };
    row.append(remove);
    byId('extraGroup').hidden = false;
    byId('extraGroup').open = true;
  }
  function sync() {
    const enabled = toggle.getAttribute('aria-checked') === 'true';
    row.classList.toggle('disabled', !enabled);
    // Keep the last usable entry when switching off a half-edited device.
    for (const input of [watts, hours]) {
      if (input.validity.valid) input.defaultValue = input.value;
      else if (!enabled) input.value = input.defaultValue;
      input.disabled = !enabled;
    }
    slider.disabled = !enabled;
    details.hidden = hours.valueAsNumber === 24 || hours.valueAsNumber === 0;
    start.disabled = !enabled || details.hidden;
    if (standby) standby.disabled = !enabled;
    // Keep exact runtimes (such as 0.1 h on the VHF) on the slider too.
    // Clearing the number while typing must not move the thumb to 12 h.
    if (hours.validity.valid) slider.value = hours.value;
    slider.style.setProperty('--progress', slider.valueAsNumber / 24 * 100 + '%');
  }
  toggle.onclick = () => {
    toggle.setAttribute('aria-checked', toggle.getAttribute('aria-checked') !== 'true');
    sync();
    recalculate();
  };
  // Only slider gestures snap to quarter hours. Arrow keys move to the
  // next tick in either direction, including from an exact typed value.
  slider.oninput = () => {
    hours.value = String(Math.round(slider.valueAsNumber * 4) / 4);
    sync();
  };
  slider.onkeydown = event => {
    const direction = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
    if (!direction) return;
    event.preventDefault();
    const ticks = slider.valueAsNumber * 4;
    slider.value = String((direction > 0 ? Math.floor(ticks) + 1 : Math.ceil(ticks) - 1) / 4);
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  };
  watts.oninput = hours.oninput = sync;
  sync();
  rows.set(load.id, { group, total, read: () => ({
    id: load.id, name: load.name, enabled: !watts.disabled,
    watts: watts.valueAsNumber, hours: hours.valueAsNumber,
    startHour: start.value === '' ? null : Number(start.value),
    standby: standby?.checked
  }) });
  byId(group).append(row);
  return watts;
}

function loadPlan(saved) {
  rows.clear();
  customId = 0;
  for (const group of groups) byId(group).replaceChildren();
  byId('extraGroup').hidden = true;
  byId('customLoadName').value = '';
  for (const field of settings) {
    const value = saved?.plan?.[field.id];
    if (value === undefined) continue;
    if (value === null && !field.required) {
      field.value = '';
      continue;
    }
    if (field.type === 'checkbox') field.checked = value;
    else {
      const fallback = field.value;
      field.value = value;
      if (!field.value || !field.validity.valid) field.value = fallback;
    }
  }
  const previous = savedGear(saved);
  for (const [group, items] of Object.entries(equipment)) {
    for (const item of items) {
      const prefs = previous.find(load => load?.id === item.id);
      addRow(group, { ...item, ...prefs, name: item.name }, item);
    }
  }
  for (const item of previous) {
    if (typeof item?.name === 'string' && /^custom-\d+$/.test(item.id)) {
      addRow('custom', { ...item, id: 'custom-' + ++customId });
    }
  }
}

function usageTime(hours) {
  if (hours > 0 && hours < 1) {
    const minutes = Math.round(hours * 60);
    return minutes ? minutes + ' min' : 'Under 1 min';
  }
  const rounded = Number(hours.toFixed(2));
  return rounded + (rounded === 1 ? ' hour' : ' hours');
}

function showGear({ entries, duration, nominalVoltage, extraFlexibleWh, loadWh }, gear) {
  setText('partialNote', extraFlexibleWh > 0.05
    ? `Untimed gear is averaged over 24 hours. If those sessions fall inside your trip, use could reach ${energy(loadWh + extraFlexibleWh)}. Set start times to check.`
    : '');
  const energyById = new Map(entries.map(item => [item.id, item.wh]));
  const totals = Object.fromEntries(groups.map(group => [group, 0]));
  for (const [id, { group, total }] of rows) {
    const wh = energyById.get(id);
    total.textContent = wh == null ? 'Off' : energy(wh);
    totals[group] += wh || 0;
  }
  for (const group of groups) setText(group + 'Total', energy(totals[group]));

  const satellites = gear.filter(load => load.enabled && ['mini', 'standard', 'iridium'].includes(load.id));
  byId('satBudget').hidden = !satellites.length;
  if (!satellites.length) return;

  const single = satellites.length === 1 ? satellites[0] : null;
  const period = duration % 24 ? `${duration}-hour` : `${duration / 24}-day`;
  setText('satCaption', `${single?.name ?? 'Satellite total'} for your ${period} passage`);
  const plannedWh = satellites.reduce((sum, load) => sum + energyById.get(load.id), 0);
  const starlink = satellites.filter(load => load.id !== 'iridium');
  const unit = starlink.length === 1 ? starlink[0] : null;
  // Keep Iridium's draw fixed in both totals when both devices are aboard.
  const extraWh = unit ? duration * unit.watts - energyById.get(unit.id) : 0;
  function displayRow(id, label, wh) {
    const [name, energyCell, chargeCell] = byId(id).cells;
    name.textContent = label;
    // Use a single energy unit across both rows, even if only one exceeds 1 kWh.
    energyCell.textContent = plannedWh >= 1000 ? energy(wh) : format(wh) + ' Wh';
    chargeCell.textContent = ampHours(wh, nominalVoltage);
  }
  let planLabel = 'Your plan';
  if (single && unit) {
    const runtime = entries.find(entry => entry.id === unit.id).runtime;
    planLabel = duration % 24 ? usageTime(runtime) + ' total' : usageTime(unit.hours) + ' a day';
  }
  displayRow('satPlan', planLabel, plannedWh);
  byId('satAlways').hidden = extraWh < 0.01;
  if (extraWh >= 0.01) displayRow('satAlways', single ? 'Always on' : unit.name + ' always on', plannedWh + extraWh);
}

function showNavWarning(message) {
  setText('navWarningText', message);
  byId('navWarning').hidden = !message;
}

function passageLength(hours) {
  const days = Math.floor(hours / 24);
  const extra = hours % 24;
  return [days && days + (days === 1 ? ' day' : ' days'),
    extra && extra + (extra === 1 ? ' hour' : ' hours')].filter(Boolean).join(' and ');
}

function whenDuringTrip(hours) {
  if (hours < 1 / 60) return 'in the first minute';
  return 'after about ' + elapsed(hours);
}

function showForecast(result, plan) {
  const { trip, margin, arrival, duration, nominalVoltage, loadWh, lowHour } = result;
  const reserve = percent(trip.reservePct);
  const bank = format(plan.batteryAh) + ' Ah';
  const low = Math.round(trip.minimumSocPct);
  let headline = 'Above reserve for ' + passageLength(duration);
  let advice = `Your lowest charge is ${percent(trip.minimumSocPct)} with the use and charging you entered.`;
  if (!trip.passes) {
    headline = trip.reservePct === 100 ? 'Check your reserve'
      : trip.firstReserveHour === 0 ? 'Check your starting charge'
      : 'Below reserve ' + whenDuringTrip(trip.firstReserveHour);
    if (plan.startSocPct < trip.reservePct) {
      advice = `You’d leave with ${plan.startSocPct}% charge, already below your ${reserve} reserve.`;
    } else if (trip.hasUnservedLoad) {
      advice = `Your batteries could run out ${whenDuringTrip(lowHour)}.`;
    } else if (low === trip.reservePct) {
      advice = `Your charge could dip just below your ${reserve} reserve.`;
    } else {
      advice = `Your charge could drop to ${percent(trip.minimumSocPct)}. Your reserve is ${reserve}.`;
    }
  } else if (!loadWh) {
    headline = 'No gear running on this trip';
    advice = 'Check which devices are on and their hours per day.';
  } else if (low === trip.reservePct) {
    headline = 'Close to reserve';
    advice = `Your charge could reach your ${reserve} reserve, leaving little room for extra use.`;
  } else if (!margin.trip.passes) {
    headline = 'Above reserve as planned';
    advice = `Your forecast low is ${percent(trip.minimumSocPct)}. In the stress test, you’d drop below ${reserve} ${whenDuringTrip(margin.trip.firstReserveHour)}.`;
  }
  setText('bankLabel', bank + ' · ' + nominalVoltage + ' V');
  setText('tripVerdict', headline);
  setText('tripAdvice', advice);
  setText('navUse', energy(loadWh));
  const noHeadroom = plan.startSocPct <= trip.reservePct && margin.requiredAh == null;
  setText('navSize', noHeadroom || margin.requiredAh === 0 ? '—' : bankSize(margin.requiredAh, plan.batteryAh));
  showNavWarning(!trip.passes ? `Below ${reserve} reserve` : !margin.trip.passes ? 'Tight margin' : '');
  byId('forecast').classList.toggle('trip-fails', !trip.passes);
  setText('low', percent(trip.minimumSocPct, trip.reservePct));
  setText('arrival', percent(arrival, trip.reservePct));
  setText('reserve', reserve);
  renderChart(result, plan.departure);

  showSizing(result, plan);
  const usable = energy(Math.max(0, trip.startWh - trip.reserveWh));
  setText('batteryNote', `At ${nominalVoltage} V, your full bank holds ${ampHours(trip.capacityWh, nominalVoltage)}. You leave with ${usable} above the ${reserve} reserve. The minimum reserve setting for this battery type is ${plan.chemistry === 'agm' ? 50 : 10}%.`);
  setText('chargeLimitNote', `The forecast allows up to ${format(trip.chargeLimitAmps)} A into this bank. Charging slows near full.`);
  let sources = `Solar ${energy(result.solarWh)} · Wind ${energy(plan.wind * duration)} · Hydro ${energy(plan.hydro * duration)}`;
  const clipped = trip.daily.reduce((sum, day) => sum + day.panelClippedWh + day.controllerClippedWh, 0);
  if (clipped >= 0.05) sources += `. Panel and controller limits cut solar by ${energy(clipped)}.`;
  setText('chargeNote', sources);
}

function stressConditions(result) {
  const demand = Math.round((marginCase.draw - 1) * 100) + '% more use';
  return result.generatedWh ? demand + ' and half the generation' : demand;
}

function showSizing(result, plan) {
  const { trip, requiredAh, batteryOnlyAh, suggestedSolarW, fullChargeEnough, margin } = result;
  const reserve = percent(trip.reservePct);
  const size = bankSize(requiredAh, plan.batteryAh);
  let label, goal;
  if (fullChargeEnough) {
    label = 'Start with a full charge';
    goal = 'At 100% starting charge, the forecast stays at or above reserve with your current equipment.';
  } else if (!trip.passes && trip.reservePct === 100) {
    label = 'Your reserve is set to 100%';
    goal = 'That leaves no stored energy for your gear. Check how much charge you want to keep in reserve.';
  } else if (!trip.passes && plan.startSocPct <= trip.reservePct && requiredAh == null) {
    label = 'No charge to spare at departure';
    goal = `Your starting charge needs to be above ${reserve} before you can draw on the battery. Check your starting charge and reserve.`;
  } else if (!trip.passes) {
    const battery = requiredAh == null ? '' : `${size} of battery capacity`;
    const solar = suggestedSolarW == null ? '' : `${format(suggestedSolarW)} W of solar in total`;
    const options = [battery, solar].filter(Boolean);
    label = options.length === 2 ? 'Two ways to cover this trip' : 'What could help?';
    goal = options.length ? `For the conditions entered, keeping ${reserve} in reserve takes about ${options.join(' or ')}.`
      : 'Try reducing power use or shortening the trip. The planner couldn’t find a battery or solar option that covers it.';
    if (solar && !plan.solar) {
      goal += ` That assumes ${plan.sunHours} peak sun ${plan.sunHours === 1 ? 'hour' : 'hours'} a day and ${plan.yieldPct}% output.`;
    } else if (!solar && battery && !result.solarWh) {
      goal += ' The forecast includes no solar charging during this trip.';
    }
  } else {
    const sources = [result.solarWh && format(plan.panels) + ' W of solar', plan.wind && 'wind', plan.hydro && 'hydro'].filter(Boolean);
    label = 'Battery capacity as planned';
    const charging = sources.length ? 'With ' + sourceList.format(sources) : 'Without charging';
    goal = requiredAh ? `${charging}, the estimated minimum is ${size}.` :
      result.loadWh ? 'Generation covers the modeled average draw. Allow battery capacity for short bursts and interruptions.' : 'Turn on your gear to estimate battery capacity.';
    const withoutCharging = bankSize(batteryOnlyAh, plan.batteryAh);
    if (withoutCharging !== size) {
      goal += plan.startSocPct <= trip.reservePct ? ' Without charging, you’d draw on reserve immediately when gear runs.'
        : ` Without charging, you’d need ${batteryOnlyAh == null ? '' : 'about '}${withoutCharging}.`;
    }
  }
  setText('bankSize', label);
  setText('goalStatus', goal);

  const stress = byId('marginStatus');
  stress.hidden = !result.loadWh || plan.startSocPct < trip.reservePct || trip.reservePct === 100 && !margin.trip.passes;
  stress.classList.toggle('at-risk', !margin.trip.passes);
  const stressLow = percent(margin.trip.minimumSocPct, trip.reservePct);
  const marginSize = margin.requiredAh == null && plan.startSocPct <= trip.reservePct ? 'Check starting charge'
    : margin.requiredAh === 0 ? 'Average draw covered' : bankSize(margin.requiredAh, plan.batteryAh);
  const panels = margin.suggestedSolarW == null ? '' : ` or ${format(margin.suggestedSolarW)} W of solar`;
  setText('marginSize', 'With margin · ' + marginSize + panels);
  setText('marginNote', `With ${stressConditions(result)}, your ${format(plan.batteryAh)} Ah bank ` +
    (margin.trip.hasUnservedLoad ? 'runs out before landfall.' : `reaches a low of ${stressLow}.`));
}

function showBudget({ duration, entries, loadWh, nominalVoltage, generatedWh, usedWh, dailyWh, trip }) {
  const combined = wh => energy(wh) + ' · ' + ampHours(wh, nominalVoltage);
  setText('dailyUse', combined(dailyWh));
  setText('elapsed', passageLength(duration));
  setText('totalUse', combined(loadWh));
  setText('generation', energy(generatedWh));
  setText('delivered', energy(usedWh));
  for (const [id, wh] of [['unused', trip.curtailedWh], ['loss', trip.chargeLossWh], ['rate', trip.rateLossWh]]) {
    byId(id + 'Row').hidden = wh < 0.05;
    setText(id, energy(wh));
  }
  byId('shortfallRow').hidden = !trip.hasUnservedLoad;
  setText('shortfall', energy(trip.unservedWh));

  const list = byId('consumers');
  list.replaceChildren();
  for (const item of entries.filter(item => item.wh > 0).sort((a, b) => b.wh - a.wh)) {
    const block = document.createElement('div');
    block.innerHTML = '<div class="break-top"><span></span><span></span></div><div class="break-track"><div class="break-fill"></div></div>';
    const [name, total] = block.querySelectorAll('span');
    name.textContent = item.name;
    total.textContent = energy(item.wh);
    block.querySelector('.break-fill').style.width = item.wh / loadWh * 100 + '%';
    list.append(block);
  }
  if (!loadWh) list.textContent = 'No power use during this passage.';
}

let invalidField;
const fieldIssue = byId('fieldIssue');
function showInputIssue(field, issue) {
  if (invalidField && invalidField !== field) {
    invalidField.removeAttribute('aria-invalid');
    invalidField.removeAttribute('aria-describedby');
  }
  invalidField = field;
  byId('inputIssue').hidden = fieldIssue.hidden = !field;
  setText('issueText', issue);
  fieldIssue.textContent = issue;
  if (!field) return;
  field.setAttribute('aria-invalid', 'true');
  field.setAttribute('aria-describedby', fieldIssue.id);
  const card = field.closest('.load-card');
  if (card) card.append(fieldIssue);
  else field.closest('.planning-fields').after(fieldIssue);
}

byId('fixInput').onclick = () => {
  if (!invalidField) return;
  for (let parent = invalidField.parentElement; parent; parent = parent.parentElement) {
    if (parent.tagName === 'DETAILS') parent.open = true;
  }
  invalidField.scrollIntoView({ block: 'center' });
  invalidField.focus({ preventScroll: true });
};

function recalculate() {
  const solar = byId('solar').checked;
  byId('solarFields').hidden = byId('solarNote').hidden = !solar;
  for (const input of byId('solarFields').querySelectorAll('input')) {
    // Hidden settings still inform solar upgrade estimates. Never carry an
    // invalid limit into the battery-only forecast or the saved plan.
    if (input.validity.valid) input.defaultValue = input.value;
    else if (!solar) input.value = input.defaultValue;
    input.disabled = !solar;
  }
  const plan = {};
  for (const field of settings) {
    if (field.type === 'checkbox') plan[field.id] = field.checked;
    else if (field.value === '' && !field.required) plan[field.id] = null;
    else plan[field.id] = field.id === 'chemistry' ? field.value : Number(field.value);
  }
  const duration = plan.days * 24 + plan.hours;
  const invalid = byId('planner-controls').querySelector('input[type=number]:invalid');
  const issue = invalid ? (invalid.getAttribute('aria-label') || invalid.labels[0].textContent) +
    ` must be ${invalid.step === 'any' ? 'a number' : 'a whole number'} between ${invalid.min} and ${invalid.max}.`
    : !duration ? 'Enter at least one hour under Passage.' : '';
  byId('results').classList.toggle('paused', !!issue);
  showInputIssue(invalid || (!duration ? byId('hours') : null), issue);
  setText('timingSummary', plan.departure === defaultDeparture ? 'Departure time (optional)' : 'Departure at ' + clock(plan.departure));
  if (issue) {
    byId('satBudget').hidden = true;
    for (const id of ['navUse', 'navSize', 'chargeNote', 'batteryNote', 'chargeLimitNote']) setText(id, '—');
    setText('partialNote', '');
    for (const group of groups) setText(group + 'Total', '—');
    for (const { total } of rows.values()) total.textContent = '—';
    setText('arrivalTime', '');
    showNavWarning('Check inputs');
    updateReport(null);
    sharing.changed(null);
    return;
  }

  const gear = [...rows.values()].map(row => row.read());
  const result = planPassage(plan, gear);
  const daysLater = Math.floor((plan.departure + duration) / 24);
  const day = daysLater === 0 ? 'the same day' : daysLater === 1 ? 'the next day' : daysLater + ' days later';
  setText('arrivalTime', `Landfall at ${clock(plan.departure + duration)} ${day}`);
  showGear(result, gear);
  showForecast(result, plan);
  showBudget(result);
  const current = sailingPlan(plan, gear);
  sharing.changed(current);
  updateReport(current);
}

hoursMenu(byId('departure'), defaultDeparture);
let race, reportPlan;
function updateReport(data) {
  reportPlan = data;
  race?.update(data);
}
function applyPlan(data) {
  loadPlan(data);
  recalculate();
}
const sharing = setupSharing(data => {
  race?.resetLog();
  if (data) applyPlan(data);
}, () => race?.hasChanges() ?? false);

// A failed or slow report download must never block the ordinary calculator.
import('./race.js?v=20261223-planners').then(({ setupRace }) => {
  race = setupRace(applyPlan);
  race.update(reportPlan);
  if (sharing.raceFragment !== null) {
    try {
      race.showShared(sharing.raceFragment);
      setText('sharedNote', 'You’re editing a shared race budget. Your saved plan is separate.');
      document.body.classList.remove('opening-crew');
    } catch {
      setText('sharedNote', 'This race budget link is incomplete or invalid. Ask the sender for a new link. Your saved plan is unchanged.');
    }
  }
}).catch(() => {
  const message = 'The race report couldn’t load. Reload the page to try again.';
  setText('planRace', message);
  setText(sharing.raceFragment === null ? 'raceHelp' : 'sharedNote', message);
});
loadPlan(sharing.initial);
byId('planner-controls').addEventListener('input', event => {
  if (event.target.id !== 'customLoadName' && !event.target.closest('#save-plan')) recalculate();
});
byId('addGear').onsubmit = event => {
  event.preventDefault();
  const field = byId('customLoadName');
  const name = field.value.trim();
  if (!name) {
    field.value = '';
    return field.reportValidity();
  }
  const input = addRow('custom', { id: 'custom-' + ++customId, name, enabled: true,
    watts: 10, hours: 1, startHour: null });
  field.value = '';
  recalculate();
  input.focus();
  input.select();
};
byId('printPlan').onclick = () => window.print();
let breakdownOpen;
window.addEventListener('beforeprint', () => {
  breakdownOpen = byId('breakdown').open;
  byId('breakdown').open = true;
});
window.addEventListener('afterprint', () => { byId('breakdown').open = breakdownOpen; });

recalculate();
