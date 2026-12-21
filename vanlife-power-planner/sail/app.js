import { equipment, planPassage, savedGear } from './passage.js?v=hours';
import { clock, elapsed, percent, renderChart } from './chart.js';

const byId = id => document.getElementById(id);
const setText = (id, value) => { byId(id).textContent = value; };
const storageKey = 'sailboat-power-plan-v1';
const settings = [...document.querySelectorAll('.planning-fields input, .planning-fields select, #solar')];
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const format = n => number.format(n);
const energy = wh => wh >= 1000 ? Number((wh / 1000).toFixed(2)) + ' kWh' : format(wh) + ' Wh';
const ampHours = (wh, voltage) => format(wh / voltage) + ' Ah';
const bankSize = ah => ah == null ? 'over 20,000 Ah' : format(ah) + ' Ah';
const groups = [...Object.keys(equipment), 'custom'];
const rows = new Map();
let customId = 0;

function hoursMenu(select, value) {
  for (let hour = 0; hour < 24; hour++) select.add(new Option(clock(hour), hour));
  select.value = value ?? '';
}

function addRow(group, load) {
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
    watts.disabled = hours.disabled = slider.disabled = !enabled;
    details.hidden = hours.valueAsNumber === 24 || hours.valueAsNumber === 0;
    start.disabled = !enabled || details.hidden;
    if (standby) standby.disabled = !enabled;
    slider.value = hours.value;
    slider.style.setProperty('--progress', slider.valueAsNumber / 24 * 100 + '%');
  }
  toggle.onclick = () => {
    toggle.setAttribute('aria-checked', toggle.getAttribute('aria-checked') !== 'true');
    sync();
    recalculate();
  };
  slider.oninput = () => { hours.value = slider.value; sync(); };
  hours.oninput = sync;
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

function loadPlan() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch {}
  hoursMenu(byId('departure'), 8);
  for (const field of settings) {
    const value = saved?.plan?.[field.id];
    if (value == null) continue;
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
      addRow(group, { ...item, ...prefs, name: item.name });
    }
  }
  for (const item of previous) {
    if (typeof item?.name === 'string' && /^custom-\d+$/.test(item.id)) {
      addRow('custom', { ...item, id: 'custom-' + ++customId });
    }
  }
}

function savePlan(plan, gear) {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ version: 2, plan, gear }));
    setText('saveStatus', 'Sailing plan saved on this device.');
  } catch {
    setText('saveStatus', 'Storage unavailable. Print your plan to keep it.');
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

function showGear({ entries, duration, nominalVoltage }, gear) {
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

function showForecast(result, plan) {
  const { trip, requiredAh, arrival, duration, nominalVoltage, loadWh, generatedWh, lowHour } = result;
  const reserve = percent(trip.reservePct);
  const bank = format(plan.batteryAh) + ' Ah';
  const charge = percent(arrival);
  const atStart = trip.firstReserveHour === 0;
  const size = bankSize(requiredAh);
  const insufficientStart = plan.startSocPct <= trip.reservePct && !trip.passes;
  let headline = charge + ' left at landfall';
  const sources = [
    result.solarWh && plan.panels + ' W of solar',
    plan.wind && 'wind',
    plan.hydro && 'hydro'
  ].filter(Boolean);
  let advice = `Your gear uses ${energy(loadWh)}. `;
  advice += generatedWh > 0
    ? `With ${sources.join(' + ')}, you could generate ${energy(generatedWh)} on this passage.`
    : 'Your house bank supplies all of it.';
  if (!loadWh) {
    headline = 'No gear running this passage';
    advice = 'Check which devices are on and their hours per day.';
  }
  if (!trip.passes) {
    headline = atStart ? 'Check your starting charge' : 'Below reserve after ' + elapsed(trip.firstReserveHour);
    if (plan.startSocPct < trip.reservePct) {
      advice = `You leave with ${plan.startSocPct}% charge, below the ${reserve} reserve.`;
    } else if (trip.hasUnservedLoad) {
      advice = `The bank runs empty after ${elapsed(lowHour)}, leaving ${energy(trip.unservedWh)} of demand unmet.`;
    } else {
      advice = `Charge falls to ${percent(trip.minimumSocPct)} during the passage. Your target is ${reserve}.`;
    }
  }
  setText('bankLabel', bank + ' · ' + nominalVoltage + ' V');
  setText('tripVerdict', headline);
  setText('tripAdvice', advice);
  setText('navUse', energy(loadWh));
  setText('navSize', insufficientStart ? 'Check start' : requiredAh === 0 ? '—' : size);
  showNavWarning(trip.firstReserveHour == null ? '' : `Below ${reserve} reserve`);
  byId('forecast').classList.toggle('trip-fails', !trip.passes);
  setText('low', percent(trip.minimumSocPct));
  setText('arrival', charge);
  setText('reserve', reserve);
  renderChart(result, plan.departure);

  let label = 'House bank estimate · ' + size;
  let goal = `Starting at ${plan.startSocPct}% charge, this keeps ${reserve} in reserve at ${nominalVoltage} V.`;
  if (insufficientStart) {
    label = 'Start with more charge';
    goal = `There’s no usable charge above your ${reserve} reserve at departure. Increasing bank size alone won’t cover that gap.`;
  } else if (requiredAh === 0) {
    label = loadWh ? 'Charging covers the scheduled draw' : 'No battery draw';
    goal = 'Allow a backup margin for changing conditions and equipment you haven’t included.';
  } else if (requiredAh === null) {
    label = 'More than 20,000 Ah needed';
    goal = 'This plan exceeds the sizing range. Check your equipment hours, available charging and starting charge.';
  }
  if (result.batteryOnlyAh !== requiredAh && !insufficientStart) {
    goal += ` Without charging, you’d need ${bankSize(result.batteryOnlyAh)}.`;
  }
  setText('bankSize', label);
  setText('goalStatus', goal);
  setText('batteryNote', `At ${nominalVoltage} V, the model uses the higher of your reserve and ${plan.chemistry === 'agm' ? 50 : 10}%. The forecast uses ${reserve}.`);
  setText('chargeNote', `Solar ${energy(result.solarWh)} · Wind ${energy(plan.wind * duration)} · Hydro ${energy(plan.hydro * duration)}`);
}

function showBudget({ duration, entries, loadWh, nominalVoltage, generatedWh, usedWh, dailyWh, trip }, plan) {
  const combined = wh => energy(wh) + ' · ' + ampHours(wh, nominalVoltage);
  setText('dailyUse', combined(dailyWh));
  setText('elapsed', elapsed(duration) + ' from ' + clock(plan.departure));
  setText('totalUse', combined(loadWh));
  setText('generation', energy(generatedWh));
  setText('delivered', energy(usedWh));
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

function recalculate() {
  const plan = {};
  for (const field of settings) {
    if (field.type === 'checkbox') plan[field.id] = field.checked;
    else plan[field.id] = field.id === 'chemistry' ? field.value : Number(field.value);
  }
  const duration = plan.days * 24 + plan.hours;
  for (const button of document.querySelectorAll('[data-duration]')) {
    const active = duration === Number(button.dataset.duration);
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active);
  }
  byId('solarFields').hidden = !plan.solar;
  for (const input of byId('solarFields').querySelectorAll('input')) input.disabled = !plan.solar;

  const invalid = byId('planner-controls').querySelector('input[type=number]:invalid');
  const issue = invalid ? (invalid.getAttribute('aria-label') || invalid.labels[0].textContent) +
    ` must be ${invalid.step === 'any' ? 'a number' : 'a whole number'} between ${invalid.min} and ${invalid.max}.`
    : !duration ? 'Enter at least one hour under Passage.' : '';
  byId('results').classList.toggle('paused', !!issue);
  byId('printPlan').disabled = !!issue;
  byId('inputIssue').hidden = !issue;
  setText('inputIssue', issue);
  if (issue) {
    byId('satBudget').hidden = true;
    for (const id of ['navUse', 'navSize', 'chargeNote', 'batteryNote']) setText(id, '—');
    for (const group of groups) setText(group + 'Total', '—');
    for (const { total } of rows.values()) total.textContent = '—';
    setText('arrivalTime', issue);
    showNavWarning('Check inputs');
    setText('saveStatus', 'Fix the highlighted fields to resume saving.');
    return;
  }

  const gear = [...rows.values()].map(row => row.read());
  const result = planPassage(plan, gear);
  const daysLater = Math.floor((plan.departure + duration) / 24);
  const day = daysLater === 0 ? 'the same day' : daysLater === 1 ? 'the next day' : daysLater + ' days later';
  setText('arrivalTime', `Landfall at ${clock(plan.departure + duration)} ${day} · ${duration} ${duration === 1 ? 'hour' : 'hours'} under sail`);
  showGear(result, gear);
  showForecast(result, plan);
  showBudget(result, plan);
  savePlan(plan, gear);
}

loadPlan();
byId('planner-controls').addEventListener('input', event => {
  if (event.target.id !== 'customLoadName') recalculate();
});
for (const button of document.querySelectorAll('[data-duration]')) {
  button.onclick = () => {
    byId('days').value = Math.floor(button.dataset.duration / 24);
    byId('hours').value = button.dataset.duration % 24;
    recalculate();
  };
}
byId('addGear').onsubmit = event => {
  event.preventDefault();
  const field = byId('customLoadName');
  const name = field.value.trim();
  if (!name) return field.focus();
  const input = addRow('custom', { id: 'custom-' + ++customId, name, enabled: true,
    watts: 10, hours: 1, startHour: null });
  field.value = '';
  recalculate();
  input.focus();
  input.select();
};
byId('resetPlan').onclick = () => {
  if (!confirm('Reset this sailing plan and remove custom gear?')) return;
  try { localStorage.removeItem(storageKey); } catch {}
  location.replace(location.pathname);
};
byId('printPlan').onclick = () => window.print();
let breakdownOpen;
window.addEventListener('beforeprint', () => {
  breakdownOpen = byId('breakdown').open;
  byId('breakdown').open = true;
});
window.addEventListener('afterprint', () => { byId('breakdown').open = breakdownOpen; });

const links = [...document.querySelectorAll('.planner-links a')];
function updateNav() {
  let current = links.findLast(link => document.querySelector(link.hash).getBoundingClientRect().top <= 112) || links[0];
  const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
  if (matchMedia('(min-width: 861px)').matches) {
    if (atEnd) current = location.hash === '#charging' ? links[2] : links[3];
  } else if (byId('results').getBoundingClientRect().top <= 112) {
    current = null;
  }
  for (const link of links) {
    if (link === current) link.setAttribute('aria-current', 'step');
    else link.removeAttribute('aria-current');
  }
}
window.addEventListener('scroll', updateNav, { passive: true });
window.addEventListener('resize', updateNav);
window.addEventListener('hashchange', updateNav);
document.querySelector('.results-link').addEventListener('click', () => {
  byId('results').scrollTop = 0;
});
recalculate();
updateNav();
