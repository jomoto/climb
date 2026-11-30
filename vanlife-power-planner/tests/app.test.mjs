import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as model from '../model.js';

// Exercise the real app adapter and serialization with a minimal rendering surface.
// The numerical engine is tested independently; this catches disconnected inputs.
function app() {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) {
      const item = { textContent: '', innerHTML: '', value: '', disabled: false,
        classList: { toggle() {}, add() {}, remove() {} }, setAttribute() {}, querySelectorAll() { return []; } };
      item.closest = () => item;
      elements.set(id, item);
    }
    return elements.get(id);
  };
  const context = vm.createContext({ ...model, structuredClone, URLSearchParams, AbortController,
    document: { addEventListener() {}, getElementById: element }, window: {},
    setTimeout() { return 0; }, clearTimeout() {} });
  const source = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8').replace(/^import [\s\S]*?;\n/, '');
  vm.runInContext(source, context);
  const run = code => vm.runInContext(code, context);
  run(`initStateFromLibrary();
    for (const name of ['renderTripControls','refreshAssumptionUi','updateMapSelectionLabel','buildManualSelectOptions','refreshRechargeVisibility','refreshSolarPrecisionUi','updateLoadCard']) eval(name + ' = () => {}');
    Object.assign(uiSetters, {solarWatts(){},solarEfficiency(){},altPower(){},driveHoursDay(){},autonomyDays(){},installedAh(){}});
    addCustomLoad = load => { DEVICE_LIBRARY.push({id:load.id,name:load.name,watts:load.watts,dutyFactor:1}); state.loads[load.id] = load; };`);
  return { run, element, plain: code => JSON.parse(JSON.stringify(run(code))) };
}

test('manual battery and removed chargers drive actual recharge and reserve results', () => {
  const { run, element } = app();
  run(`state.componentMode='manual'; Object.assign(state.manualComponents,{batteryAh:'100',solarWatts:'0',alternatorWatts:'0'}); calculate();`);
  assert.equal(element('dailyRecharge').textContent, '0 Wh/day');
  assert.match(element('componentBattery').textContent, /^100 Ah/);
  assert.doesNotMatch(element('runtimeWithRecharge').textContent, /Continuous|Not within/);
  assert.match(element('tripVerdict').textContent, /unpowered|reserve/);
});
test('all-DC setup needs no inverter; a removed inverter with AC loads reports a fault', () => {
  const { run, element } = app();
  run(`Object.values(state.loads).forEach(load=>load.powerPath='dc'); calculate();`);
  assert.equal(element('componentInverter').textContent, 'No inverter');
  run(`state.loads.laptop.powerPath='ac'; state.componentMode='manual'; state.manualComponents.inverterWatts='0'; calculate();`);
  assert.equal(element('tripVerdict').textContent, 'Equipment needs attention');
});
test('battery temperature is independent of fridge ambient temperature', () => {
  const { run } = app();
  run('calculate();');
  const capacity = run('lastPlan.trip.capacityWh');
  run('state.fridgeAverageTempF=15; calculate();');
  assert.equal(run('lastPlan.trip.capacityWh'), capacity);
  assert.equal(run('lastPlan.trip.chargeAllowed'), true);
});
test('estimated and measured fridge energy agree with the own device readout and quantity', () => {
  const { run } = app();
  run(`Object.values(state.loads).forEach(load => load.enabled = false);
    Object.assign(state.loads.fridge, { enabled: true, quantity: 2, customWatts: 37.5 });
    state.fridgeAverageTempF = 86; state.fridgeNightTempF = 50;`);
  for (const weight of [0, 0.29, 0.62, 0.95, 1]) {
    run(`state.assumptions.fridgeDayWeight = ${weight}; calculate();`);
    assert.ok(Math.abs(run('lastPlan.profile.dailyWh - computeFridgeThermalModel().dailyWh * 2')) < 1e-7);
  }
  run(`state.loads.fridge.measuredWh = 123.75; state.loads.fridge.powerPath = 'usb';
    state.assumptions.dcEfficiencyPct = 80; calculate();`);
  assert.ok(Math.abs(run('lastPlan.profile.dailyWh') - 123.75 * 2 / 0.8) < 1e-7);
});
test('Fahrenheit and Celsius select the same physical temperatures and preserve manual climate', () => {
  const { run } = app();
  run(`state.fridgeTempUnit = 'c'; state.fridgeAverageTempF = parseFridgeTempSliderValue(27.5);
    state.fridgeNightTempF = parseFridgeTempSliderValue(15.5);`);
  assert.equal(run('state.fridgeAverageTempF'), 81.5);
  assert.equal(run('state.fridgeNightTempF'), 59.9);
  assert.equal(run('getFridgeTempSliderValue(state.fridgeAverageTempF)'), 27.5);
  run(`Object.assign(state.fridgePrecision, {enabled: true, hasPinned: true, elevationFt: -100});
    fridgeClimateStatus = 'ready'; fridgeClimateDayTempF = 95; fridgeClimateNightTempF = 80;`);
  assert.equal(run('computeFridgeThermalModel().dayTempF'), 95);
  run(`state.fridgePrecision.enabled = false; resetFridgeClimateState();`);
  assert.equal(run('computeFridgeThermalModel().dayTempF'), 81.5);
  assert.equal(run('computeFridgeThermalModel().nightTempF'), 59.9);
});
test('gross generation can be unused while the battery net is zero', () => {
  const { run, element } = app();
  run(`Object.values(state.loads).forEach(load => load.enabled = false);
    state.solar.enabled = false;
    state.alternator.powerWatts = 100; state.alternator.driveHoursDay = 0.5;
    state.trip.startSocPct = 100; calculate();`);
  assert.equal(element('dailyRecharge').textContent, '50 Wh/day');
  assert.equal(element('netFromBattery').textContent, '0 Wh/day');
  assert.equal(run('lastPlan.trip.curtailedWh'), 350);
});
test('inverter continuous and surge checks use the matching rating', () => {
  const { run, element } = app();
  run(`Object.values(state.loads).forEach(load => load.enabled = false);
    Object.assign(state.loads.laptop, { enabled: true, customWatts: 300, surgeWatts: 900 });
    state.componentMode = 'manual'; state.manualComponents.inverterWatts = '500'; calculate();`);
  assert.match(element('tripAdvice').textContent, /startup peak/);
  run(`state.trip.inverterSurgeWatts = 1000; calculate();`);
  assert.doesNotMatch(element('tripVerdict').textContent, /Equipment/);
  run(`state.loads.laptop.customWatts = 501; calculate();`);
  assert.match(element('tripAdvice').textContent, /continuous rating/);
});
test('battery voltage presets distinguish nominal energy and charger output voltage', () => {
  const { run, element } = app();
  run(`setBatteryDefaults('agm', 24); state.trip.schedule = [];
    state.trip.days = 1; ensureTripSchedule(); state.trip.schedule[0].shoreHours = 0.5; calculate();`);
  assert.equal(run('lastPlan.config.nominalVoltage'), 24);
  assert.equal(run('lastPlan.config.chargeVoltage'), 28.8);
  assert.equal(run('lastPlan.trip.daily[0].shoreWh'), 288);
  assert.match(element('componentShoreNote').textContent, /576 W/);
});
test('custom watts, duty, custom appliances, manual sizes, and trip schedule survive export/import', () => {
  const { run, plain } = app();
  run(`state.loads.fridge.customWatts=55; state.loads.laptop.customWatts=120;
    state.loads.induction.customDutyFactor=0.8; state.trip.days=3; ensureTripSchedule(); state.trip.schedule[1].driveHours=2.5;
    state.componentMode='manual'; state.manualComponents.batteryAh='230';
    addCustomLoad({id:'custom-pump',name:'Water pump',watts:30,enabled:true,hours:0.5,powerPath:'dc',quantity:1,startHour:18,measuredWh:null,customWatts:null});
    var saved = buildSettingsPayload(); state.loads.fridge.customWatts=null; state.loads.laptop.customWatts=null;
    state.trip.schedule[1].driveHours=0; state.manualComponents.batteryAh='auto'; applySettingsFromPayload(saved);`);
  assert.equal(run('state.loads.fridge.customWatts'), 55);
  assert.equal(run('state.loads.laptop.customWatts'), 120);
  assert.equal(run('state.loads.induction.customDutyFactor'), 0.8);
  assert.equal(run('state.trip.schedule[1].driveHours'), 2.5);
  assert.equal(run('state.manualComponents.batteryAh'), '230');
  assert.equal(run(`state.loads['custom-pump'].hours`), 0.5);
  assert.deepEqual(plain('buildSettingsPayload()'), plain('saved'));
});
test('invalid settings are rejected without partially changing the active plan', () => {
  const { run, plain } = app();
  const before = plain('buildSettingsPayload()');
  assert.throws(() => run(`applySettingsFromPayload({assumptions:{ledWatts:30,fridgeDutyFactor:'bad'}});`));
  assert.deepEqual(plain('buildSettingsPayload()'), before);
});
test('legacy version 1 settings remain compatible', () => {
  const { run } = app();
  const old = fs.readFileSync(new URL('./fixtures/v1-plan.json', import.meta.url), 'utf8');
  run(`applySettingsFromPayload(${old});`);
  assert.equal(run('state.installedAh'), 400);
  assert.equal(run('state.loads.laptop.hours'), 3);
});
test('valid zero solar irradiation is used instead of a sunny fallback', () => {
  const { run } = app();
  run(`Object.assign(state.solarPrecision,{enabled:true,hasPinned:true,monthlySunHours:Array(12).fill(0),status:'ready'});`);
  assert.equal(run('getSolarSunHoursModel().adjustedHours'), 0);
  assert.equal(run('getSolarSunHoursModel().usingPvWatts'), true);
});
test('settings support zero exposure, fractional schedules, and negative elevation without resetting an exact voltage', () => {
  const { run, plain } = app();
  run(`state.trip.nominalVoltage = 13.15;
    applySettingsFromPayload({ assumptions: { exposureMultipliers: { minimal: 0 }},
      defaults: { solar: { exposure: 'minimal' }, fridge: { nightTempF: 60.75, precision: { elevationFt: -280 }},
        loads: { laptop: { startHour: 23.75, hours: 0.125, measuredWh: 3.25, surgeWatts: null }}}});`);
  assert.equal(run('getSolarSunHoursModel().adjustedHours'), 0);
  const saved = plain('buildSettingsPayload()');
  assert.equal(saved.defaults.trip.nominalVoltage, 13.15);
  assert.equal(saved.defaults.fridge.precision.elevationFt, -280);
  assert.equal(saved.defaults.fridge.nightTempF, 60.75);
  assert.equal(saved.defaults.loads.laptop.startHour, 23.75);
  assert.equal(saved.defaults.loads.laptop.measuredWh, 3.25);
});
test('shortening a trip excludes later days from simulation and extending it restores their inputs', () => {
  const { run } = app();
  run(`ensureTripSchedule(); state.trip.schedule[2].driveHours = 5.25; state.trip.days = 1; calculate();`);
  assert.equal(run('lastPlan.trip.daily.length'), 1);
  run(`state.trip.days = 3; calculate();`);
  assert.equal(run('state.trip.schedule[2].driveHours'), 5.25);
  assert.equal(run('lastPlan.trip.daily.length'), 3);
});
test('missing climate samples do not turn into freezing temperatures', () => {
  const { run } = app();
  assert.throws(() => run(`parseFridgeClimatePayload({daily:{time:Array(10).fill('2025-07-01'),temperature_2m_max:Array(10).fill(null),temperature_2m_min:Array(10).fill(null)}},7,2016,2025);`));
});
test('historical climate excludes duplicate, nonnumeric, and inverted daily samples', () => {
  const { run, plain } = app();
  const climate = plain(`parseFridgeClimatePayload({ daily: {
    time: [...Array.from({length: 10}, (_, index) => '2025-07-' + String(index + 1).padStart(2, '0')),
      '2025-07-01', '2025-07-12', '2025-07-13', '2027-07-14'],
    temperature_2m_max: [...Array(10).fill(82.5), 180, 25, '84', 120],
    temperature_2m_min: [...Array(10).fill(68.25), 10, 40, 63, 95]
  }}, 7, 2016, 2025);`);
  assert.equal(climate.dayTempF, 82.5);
  assert.equal(climate.nightTempF, 68.25);
  assert.equal(climate.sampleCount, 10);
});
test('exported and shared plans exclude the user API key', () => {
  const { run } = app();
  run(`state.assumptions.pvWattsApiKey='private-key';`);
  assert.equal(run('buildSettingsPayload().assumptions.pvWattsApiKey'), 'DEMO_KEY');
});
