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
        style: { setProperty() {} }, classList: { toggle() {}, add() {}, remove() {} }, setAttribute() {}, querySelectorAll() { return []; } };
      item.closest = () => item;
      elements.set(id, item);
    }
    return elements.get(id);
  };
  const context = vm.createContext({ ...model, structuredClone, URL, URLSearchParams, AbortController,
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
    setChargerRating('W', 100); state.alternator.driveHoursDay = 0.5;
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
test('replacement chargers use their own efficiency for the vehicle limit and preview', () => {
  const { run } = app();
  run(`applyPreset('weekender');
    for (const load of Object.values(state.loads)) load.enabled = false;
    Object.assign(state.loads.fan, {enabled:true, customWatts:90, hours:6, startHour:18});
    state.solar.enabled = false;
    state.installedAh = 100;
    state.autonomyDays = 1;
    state.trip.schedule = [];
    state.trip.vehicleMaxWatts = 560;
    state.alternator = {enabled:true, example:'renogy40', outputAmps:20, maxOutputWatts:584, driveHoursDay:1};
    calculate();`);
  // 560 W × 88% allows 492.8 W. The old charger's 90% would admit a 500 W upgrade.
  assert.equal(run('lastPlan.suggestion.alternatorWatts'), 284);
  assert.equal(run('lastPlan.suggestion.battery.value'), 300);
  run('state.trip.vehicleMaxWatts = 570; calculate()');
  // The new storage limit also rules out 100 Ah at 540 Wh/day. At 531 Wh/day
  // the same upgrade works only with enough vehicle input for the full 500 W.
  assert.ok(run('lastPlan.suggestion.battery.value > 100'));
  run('state.loads.fan.customWatts = 88.5; state.trip.vehicleMaxWatts = 560; calculate()');
  assert.equal(run('lastPlan.suggestion.alternatorWatts'), 284);
  run('state.trip.vehicleMaxWatts = 570; calculate()');
  assert.equal(run('lastPlan.suggestion.alternatorWatts'), 500);
  assert.equal(run('lastPlan.suggestion.battery.value'), 100);
  const predicted = run('lastPlan.suggestion.result.minimumSocPct');
  run(`setPlannedComponent('alternatorWatts', lastPlan.suggestion.alternatorWatts);
    calculate();`);
  assert.ok(run('lastPlan.trip.passes && lastPlan.backupOK'));
  assert.equal(run('lastPlan.trip.minimumSocPct'), predicted);
});

test('48 minutes at 50 A leaves a 200 Ah Weekender below reserve without solar', () => {
  const {run, element} = app();
  run(`applyPreset('weekender'); setChargerRating('A', 50);
    state.solar.enabled = false; state.installedAh = 200;
    state.trip.schedule.forEach(day => day.driveHours = 0.8);
    calculate();`);
  assert.equal(run('lastPlan.trip.passes'), false);
  assert.equal(run('lastPlan.trip.minimumSocPct.toFixed(1)'), '19.4');
  assert.equal(run('lastPlan.tripMinimum.value'), 202);
  assert.equal(run('lastPlan.minimumAh'), 174);
  assert.equal(run('lastPlan.minimumBank.value'), 300);
  assert.match(element('chargeEfficiencyNote').textContent, /90\.14%/);
  assert.match(element('driveEstimate').textContent, /568\sWh\/day/);
  assert.match(element('driveNote').textContent, /stores 441\sWh\/day/);
  run('state.trip.chargeEfficiencyPct = 80; calculate()');
  assert.match(element('chargeEfficiencyNote').textContent, /80%/);
  assert.ok(run('lastPlan.tripMinimum.value > 202'));
  run('state.trip.chargeEfficiencyPct = 100; calculate()');
  assert.equal(run('lastPlan.tripMinimum.value'), 202);
  assert.equal(run('buildSettingsPayload().defaults.trip.chargeEfficiencyPct'), 100);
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
test('the charger keeps the entered amps or watts fixed as the charging voltage changes', () => {
  const {run, element} = app();
  run("applyPreset('weekender'); state.trip.schedule = []; state.alternator.driveHoursDay = 2; calculate()");
  assert.equal(run('chargerUnit()'), 'A');
  assert.equal(run('lastPlan.config.alternatorWatts'), 710);
  assert.match(element('chargerConversion').textContent, /14.2 V.*710 W/);
  assert.match(element('driveEstimate').textContent, /1,420\sWh\/day.*2 hours/);
  assert.equal(run('lastPlan.trip.daily[0].alternatorWh'), 1420);
  run("setBatteryDefaults('lifepo4', 24); calculate()");
  assert.equal(run('lastPlan.config.alternatorWatts'), 1420);
  run("changeChargerUnit('W'); setBatteryDefaults('agm', 12); calculate()");
  assert.equal(run('lastPlan.config.alternatorWatts'), 1420);
  assert.match(element('chargerConversion').textContent, /14.4 V.*98.61 A/);
  run("setChargerRating('W', 700); for (let i=0; i<10; i++) { changeChargerUnit('A'); changeChargerUnit('W'); } calculate()");
  assert.equal(run('lastPlan.config.alternatorWatts'), 700);
});
test('the driving estimate reflects the charger cap, vehicle, schedule, overrides and temperature', () => {
  const { run, element } = app();
  run(`applyPreset('weekender'); state.trip.days=2; state.alternator.maxOutputWatts=700;
    state.trip.schedule[0].driveHours=2; state.trip.schedule[1].driveHours=0; calculate()`);
  assert.equal(run('lastPlan.config.alternatorWatts'), 700);
  assert.match(element('driveEstimate').textContent, /schedule.*700\sWh\/day/);
  assert.match(element('chargerConversion').textContent, /710 W.*700 W/);
  run("changeChargerUnit('W'); changeChargerUnit('A'); state.trip.vehicleMaxWatts=500; calculate()");
  assert.equal(run('state.alternator.outputAmps'), 50);
  assert.equal(run('lastPlan.trip.daily[0].alternatorWh'), 880);
  assert.match(element('driveEstimate').textContent, /440\sWh\/day/);
  assert.match(element('chargerConversion').textContent, /vehicle.*440 W/);
  run("state.componentMode='manual'; state.manualComponents.alternatorWatts='300'; calculate()");
  assert.match(element('driveEstimate').textContent, /300\sWh\/day/);
  run("state.trip.batteryTempF=25; calculate()");
  assert.match(element('driveEstimate').textContent, /0 Wh\/day.*temperature/);
  run("changeScenario('parked')");
  assert.match(element('driveEstimate').textContent, /No driving.*0 Wh\/day/);
});
test('amp ratings and the optional watt ceiling survive sharing, restoration and charger replacement', () => {
  const { run, plain } = app();
  run(`applyPreset('weekender'); setChargerRating('A', 42.75); state.alternator.maxOutputWatts=600;
    var original = buildSettingsPayload(); var shared = sharedPayload(false); setPlannedComponent('alternatorWatts',900); calculate()`);
  assert.equal(run('lastPlan.config.alternatorWatts'), 900);
  assert.equal(run('chargerUnit()'), 'W');
  assert.equal(run('original.defaults.alternator.powerWatts'), 600);
  for (const source of ['shared', 'original']) {
    run(`applySettingsFromPayload(${source})`);
    assert.equal(run('chargerUnit()'), 'A');
    assert.equal(run('state.alternator.outputAmps'), 42.75);
    assert.equal(run('lastPlan.config.alternatorWatts'), 600);
  }
  run("applySettingsFromPayload({version:2,defaults:{alternator:{powerWatts:700}}}); setBatteryDefaults('lifepo4',24); calculate()");
  assert.equal(run('chargerUnit()'), 'W');
  assert.equal(run('lastPlan.config.alternatorWatts'), 700);
  assert.equal(run('state.alternator.maxOutputWatts'), undefined);
  const before = plain('buildSettingsPayload()');
  for (const bad of [{ outputAmps: -1 }, { outputAmps: '30' }, { maxOutputWatts: -1 }]) {
    assert.throws(() => run(`applySettingsFromPayload({defaults:{alternator:${JSON.stringify(bad)}}})`));
    assert.deepEqual(plain('buildSettingsPayload()'), before);
  }
});

test('moving the driving slider updates the forecast and hour inspector without changing the plan', () => {
  const {run,plain,element} = app();
  run("applyPreset('weekender'); state.trip.schedule[0].shoreHours=2; calculate()");
  const saved = plain('buildSettingsPayload()');
  const original = element('batteryChart').innerHTML;
  const daily = element('dailyResults').innerHTML;
  element('driveGuide').open = true;
  element('driveSource').querySelector = () => element('renogy');
  element('driveSource').value = 'renogy';
  element('driveOutcome').parentElement = element('outcome');
  element('exampleCurrent').value = '40';
  element('previewDrive').value = '0';
  run('showDriving=true; inspectedHour=168; refreshDriveGuide()');
  assert.equal(run('lastPlan.drivingOnly'),true);
  assert.equal(run('lastPlan.trip.hasUnservedLoad'),true);
  assert.match(element('hourReadout').textContent,/0.0% left/);
  assert.equal(element('dailyRecharge').textContent,'0 Wh/day');
  assert.notEqual(element('batteryChart').innerHTML,original);
  const empty = element('batteryChart').innerHTML;
  element('previewDrive').value = '95';
  run('renderDriveTrial()');
  assert.notEqual(element('batteryChart').innerHTML,empty);
  assert.match(element('chartSummary').innerHTML,/86\.3%.*90\.9%/s);
  assert.match(element('driveCharge').textContent,/Stored 631 Wh\/day.*86\.3%.*90\.9%/);
  assert.match(element('hourReadout').textContent,/90\.9% left/);
  assert.equal(element('dailyRecharge').textContent,'855 Wh/day');
  assert.equal(run("sumDays(lastPlan.trip,'solarWh')+sumDays(lastPlan.trip,'shoreWh')"),0);
  assert.equal(run('lastPlan.flow.flat().some(s=>s.solarWh || s.shoreWh)'),false);
  assert.equal(run('lastPlan.config.alternatorWatts'),540);
  assert.notEqual(element('dailyResults').innerHTML,daily);
  assert.deepEqual(plain('buildSettingsPayload()'),saved);
  run('showDriving=false; renderDriveTrial()');
  assert.equal(element('batteryChart').innerHTML,original);
  assert.equal(element('dailyResults').innerHTML,daily);
  assert.equal(element('saveDriving').hidden,true);
  run('showDriving=true; renderDriveTrial()');
  assert.equal(element('dailyRecharge').textContent,'855 Wh/day');
  element('exampleCurrent').value='20';
  run('refreshDriveGuide()');
  assert.equal(element('dailyRecharge').textContent,'449.67 Wh/day');
  element('driveGuide').open=false;
  run('refreshDriveGuide()');
  assert.equal(element('batteryChart').innerHTML,original);
  assert.deepEqual(plain('buildSettingsPayload()'),saved);
});

test('the Renogy preview leaves the plan intact until saved and matches the resulting forecast', () => {
  const {run,plain,element} = app();
  run(`applyPreset('weekender'); state.trip.schedule[0].shoreHours=2; state.componentMode='manual';
    Object.assign(state.manualComponents,{solarWatts:'600', alternatorWatts:'900',batteryAh:'400'}); calculate();`);
  const previous = plain('buildSettingsPayload()');
  run('drivePreview=buildDrivePreview(lastPlan,true,40)');
  assert.deepEqual(plain('buildSettingsPayload()'),previous);
  assert.deepEqual(plain('[drivePreview.watts,drivePreview.tripMinutes,drivePreview.dailyMinutes]'),[540,35,95]);
  const end = run('drivingTrial(drivePreview.system,drivePreview.profile,drivePreview.days,95).trip.storedWh');
  element('previewDrive').value='95';
  run('applyDrivingPreview()');
  assert.equal(run('lastPlan.trip.storedWh'),end);
  assert.equal(run('lastPlan.config.solarWatts'),0);
  assert.equal(run('state.manualComponents.batteryAh'),'400');
  assert.equal(run('lastPlan.config.alternatorEfficiency'),.9);
  assert.equal(run('sumDays(lastPlan.trip,"shoreWh")'),0);
  assert.equal(run('lastPlan.config.alternatorWatts'),540);
  run("var driveFile=sharedPayload(false); applyPreset('remote'); applySettingsFromPayload(driveFile)");
  assert.equal(run('lastPlan.trip.storedWh'),end);
  assert.equal(run('state.alternator.example'),'renogy40');
  assert.equal(run('matchesDrivingPlan(buildDrivePreview(lastPlan,true,40),95)'),true);
  assert.equal(run('matchesDrivingPlan(buildDrivePreview(lastPlan,true,30),95)'),false);
  assert.equal(run('matchesDrivingPlan(buildDrivePreview(lastPlan,true,40),90)'),false);
  run('applySettingsFromPayload(undoPlan)');
  assert.deepEqual(plain('buildSettingsPayload()'),previous);
});

test('a previously selected 12 V example stops charging when the battery changes to 24 V', () => {
  const {run,element} = app();
  element('previewDrive').value='95';
  run(`applyPreset('weekender'); drivePreview=buildDrivePreview(lastPlan,true,40); applyDrivingPreview();
    setBatteryDefaults('lifepo4',24); calculate();`);
  assert.equal(run('lastPlan.config.alternatorWatts'),0);
  assert.equal(run('sumDays(lastPlan.trip,"alternatorWh")'),0);
  assert.match(element('tripAdvice').textContent,/12 V Renogy/);
  assert.match(run('buildDrivePreview(lastPlan,false,40).issue'),/12 V/);
  run("setBatteryDefaults('lifepo4',12); calculate()");
  assert.equal(run('lastPlan.config.alternatorWatts'),540);
});

test('the driving comparison checks available input, charge settings, lockouts and battery compatibility', () => {
  const {run} = app();
  run("applyPreset('weekender')");
  assert.equal(run('buildDrivePreview(lastPlan,true,20).watts'),284);
  assert.equal(run('buildDrivePreview(lastPlan,false,40).watts'),710);
  run('state.trip.vehicleMaxWatts=400; calculate()');
  assert.equal(run('buildDrivePreview(lastPlan,true,40).watts'),360);
  assert.equal(run('buildDrivePreview(lastPlan,false,40).watts'),352);
  run('state.trip.maxChargeAmps=20; calculate()');
  assert.match(run('buildDrivePreview(lastPlan,true,40).issue'),/20 A.*lower/);
  run("changeScenario('winter')");
  assert.match(run('buildDrivePreview(lastPlan,true,20).issue'),/temperature/);
  run("changeScenario(''); setBatteryDefaults('lifepo4',24); calculate()");
  assert.match(run('buildDrivePreview(lastPlan,true,20).issue'),/12 V/);
  assert.equal(run('buildDrivePreview(lastPlan,false,40).issue'),'');
  run("setBatteryDefaults('nmc',12); calculate()");
  assert.equal(run('renogyCompatible()'),false);
  assert.throws(()=>run("applySettingsFromPayload({defaults:{alternator:{example:'renogy40',outputAmps:90,maxOutputWatts:584}}})"));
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
test('legacy version 1 settings restore watts and daily driving hours over an existing schedule', () => {
  const { run } = app();
  run("applyPreset('weekender'); state.trip.schedule[0].driveHours = 2;");
  const old = fs.readFileSync(new URL('./fixtures/v1-plan.json', import.meta.url), 'utf8');
  run(`applySettingsFromPayload(${old});`);
  assert.equal(run('chargerUnit()'), 'W');
  assert.equal(run('lastPlan.config.alternatorWatts'), 700);
  assert.ok(run('lastPlan.trip.daily.every(day => day.alternatorWh === 700)'));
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

test('a cycling cooktop cannot pass a battery current limit on average watts alone', () => {
  const { run, element } = app();
  run(`Object.values(state.loads).forEach(l => l.enabled = false);
    state.loads.induction.enabled = true;
    state.trip.maxDischargeAmps = 80; state.installedAh = 800; calculate();`);
  assert.equal(run('lastPlan.trip.passes'), true);
  assert.match(element('tripAdvice').textContent, /111.* A .*80 A/);
  assert.equal(element('syncInstalled').disabled, true);
  assert.equal(run('lastPlan.suggestion'), null);
});

test('cloudy week sizes the retained bank for both targets and tests the proposed solar upgrade', () => {
  const { run, plain } = app();
  run("applyPreset('weekender'); changeScenario('cloudy');");
  assert.deepEqual(plain('[lastPlan.minimumAh,lastPlan.tripMinimum.value,lastPlan.minimumBank.value]'), [174,214,300]);
  assert.deepEqual(plain('[lastPlan.suggestion.battery.value,lastPlan.suggestion.solarWatts,lastPlan.suggestion.alternatorWatts]'), [200,400,710]);
  run("setPlannedComponent('batteryAh', lastPlan.minimumBank.value); calculate();");
  assert.ok(run('lastPlan.trip.passes && lastPlan.backupOK'));
});

test('recommendations pass both goals across presets and do not upsize a redundant DC-DC charger', () => {
  const {run} = app();
  for (const preset of ['weekender','remote','fulltime']) {
    run("applyPreset('" + preset + "'); state.trip.vehicleMaxWatts = 6000;");
    for (const scenario of ['sunny','cloudy','parked','winter']) {
      run("changeScenario('" + scenario + "')");
      assert.ok(run('lastPlan.suggestion.result.passes && lastPlan.suggestion.battery.value >= lastPlan.minimumAh'));
      assert.equal(run('lastPlan.suggestion.alternatorWatts'), run('lastPlan.config.alternatorWatts'));
    }
  }
});

test('weather tests start from the original trip and undo restores manual hours and temperatures', () => {
  const {run, plain} = app();
  run("applyPreset('weekender'); state.trip.daylightHours = 13; state.trip.batteryTempF = 64; calculate();");
  const original = plain('state.trip');
  run("changeScenario('winter'); changeScenario('parked');");
  assert.equal(run('state.trip.batteryTempF'),64);
  assert.equal(run('state.trip.schedule[0].driveHours'),0);
  run("changeScenario('')");
  assert.deepEqual(plain('state.trip'),original);
});

test('anonymous sharing preserves estimated inputs without precise location, elevation or API keys', () => {
  const {run, plain} = app();
  run(`Object.assign(state.solarPrecision, {enabled:true,hasPinned:true,lat:40.123,lon:-115.123,month:12,status:'ready',monthlySunHours:Array(12).fill(2.56)});
    Object.assign(state.fridgePrecision, {enabled:true,hasPinned:true,lat:40.123,lon:-115.123,elevationFt:7890});
    state.assumptions.pvWattsApiKey='secret'; state.trip.interiorOffsetF=12;
    fridgeClimateDayTempF=52; fridgeClimateNightTempF=30;`);
  const data = plain('sharedPayload(false)');
  assert.doesNotMatch(JSON.stringify(data), /40\.123|115\.123|7890|secret/);
  assert.equal(data.defaults.fridge.averageTempF,64);
  assert.equal(data.defaults.fridge.nightTempF,42);
  assert.equal(data.assumptions.baseSunHours,2.56);
  assert.equal(data.defaults.trip.daylightHours, model.daylightForMonth(40.123,12));
  assert.equal(data.defaults.trip.autoDaylight,false);
  assert.equal(plain('sharedPayload(true)').defaults.solar.precision.lat,40.123);
  model.validateSettings(data);
});

test('DC-DC upgrades use timed driving, respect input limits and stop at the first working tier', () => {
  const {run, plain} = app();
  run(`applyPreset('weekender'); state.solar.enabled = false; state.autonomyDays = 1;
    setChargerRating('W', 300);
    state.trip.schedule.forEach(day => Object.assign(day, {driveHours: 1, driveStartHour: 11}));`);
  for (const [limit, bank, output] of [[null,400,300], [900,200,700], [1200,100,900], [4000,100,900]]) {
    run('state.trip.vehicleMaxWatts = ' + limit + '; calculate()');
    assert.deepEqual(plain('[lastPlan.suggestion.battery.value, lastPlan.suggestion.alternatorWatts]'), [bank,output]);
  }
});

test('startup duration can block a surge that fits the stated wattage and current ratings', () => {
  const {run, element} = app();
  run(`Object.values(state.loads).forEach(l => l.enabled = false);
    Object.assign(state.loads.fan, {enabled:true, surgeWatts: 600});
    Object.assign(state.trip, {maxDischargeAmps: 30, batterySurgeAmps: 60, startupSeconds: 10, surgeRatingSeconds: 5});
    calculate();`);
  assert.match(element('tripAdvice').textContent, /Startup lasts longer/);
  assert.equal(run('lastPlan.minimumAh'), Infinity);
  run('state.trip.startupSeconds = 3; calculate()');
  assert.equal(run('lastPlan.faults.length'), 0);
  assert.ok(run('Number.isFinite(lastPlan.minimumAh)'));
});

test('an absent saved copy opens the original plan and keeps the section jump', async () => {
  const { run, element } = app();
  await run(`window.location = {href:'https://example.org/planner/?copy=1#battery'};
    const history = {replaceState(state, title, url) { window.location.href = url.href; }};
    window.localStorage = {
      getItem(key) { return key === PLAN_STORAGE_KEY ? JSON.stringify({ defaults: { trip: { days: 11 } } }) : null; }
    };
    loadInitialPlan();`);
  assert.equal(run('window.location.href'), 'https://example.org/planner/#battery');
  assert.equal(run('state.trip.days'), 11);
  assert.equal(run('activeStorageKey === PLAN_STORAGE_KEY && !previewingShare'), true);
  assert.match(element('sharedNote').textContent, /No saved copy/);
});

test('changing plans resets pin consent and discards the previous share link', () => {
  const { run, element } = app();
  element('includePins').checked = true;
  element('shareLink').value = '#plan=old';
  run(`shareRequest = {};
    applySettingsFromPayload({defaults: {trip: {days: 2}}});
    calculate();`);
  assert.equal(element('includePins').checked, false);
  assert.equal(element('shareLink').value, '');
  assert.equal(run('shareRequest'), null);
});

test('leaving a tab with no further edits preserves a newer plan saved by another tab', () => {
  const { run } = app();
  run(`applyPreset('weekender');
    initializing = false;
    window.localStorage = {
      setItem(key, value) { this[key] = value; },
      getItem(key) { return this[key]; }
    };
    state.trip.days = 3;
    savePlan();`);
  const storedDays = () => run('JSON.parse(window.localStorage.getItem(PLAN_STORAGE_KEY)).defaults.trip.days');
  assert.equal(storedDays(), 3);
  run(`const other = buildSettingsPayload();
    other.defaults.trip.days = 6;
    window.localStorage.setItem(PLAN_STORAGE_KEY, JSON.stringify(other));
    savePlan();`);
  assert.equal(storedDays(), 6);
  run('state.trip.days = 5; savePlan()');
  assert.equal(storedDays(), 5);
});

test('the forecast link keeps its label while reserve, equipment and backup warnings change', () => {
  const { run, element } = app();
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /id="navForecast">Battery forecast<\/span> <span aria-hidden="true">↓/);
  run("applyPreset('weekender')");
  assert.equal(element('navWarning').hidden, true);
  run('state.autonomyDays = 7; calculate()');
  assert.equal(element('navWarningText').textContent, 'Backup shortfall');
  run('state.trip.startSocPct = 15; calculate()');
  assert.equal(element('navWarning').hidden, false);
  assert.equal(element('navWarningText').textContent, 'Below 20% reserve');
  run("setBatteryDefaults('agm', 12); state.trip.startSocPct = 40; calculate()");
  assert.equal(element('navWarningText').textContent, 'Below 50% reserve');
  run(`state.trip.startSocPct = 90; applyPreset('weekender');
    state.componentMode = 'manual'; state.manualComponents.inverterWatts = '0';
    Object.assign(state.loads.laptop, { powerPath: 'ac', enabled: true }); calculate()`);
  assert.equal(element('navWarningText').textContent, 'Check equipment');
  run("applyPreset('weekender')");
  assert.equal(element('navWarning').hidden, true);
  assert.equal(element('navWarningText').textContent, '');
});

test('the forecast distinguishes the tested battery, reserve, trip length and backup sizing', () => {
  const { run, element } = app();
  run("applyPreset('weekender')");
  assert.match(element('testedBattery').textContent, /400 Ah/);
  assert.equal(element('navBattery').textContent, '200 Ah at 12 V');
  assert.match(element('sizeMath').textContent, /174 Ah.*200 Ah/);
  assert.match(element('goalStatus').textContent, /2-day backup/);
  assert.match(element('chartSummary').innerHTML, /Lowest charge.*88\.8%.*Day 1, 06:15/);
  assert.match(element('chartSummary').innerHTML, /Trip end.*93\.6%.*Left after 7 days/);
  assert.match(element('chartSummary').innerHTML, /Reserve.*20%.*Minimum to keep/);
  const originalLow = run('lastPlan.trip.minimumSocPct');
  run('state.autonomyDays = 4; calculate()');
  assert.equal(run('lastPlan.trip.minimumSocPct'), originalLow);
  assert.equal(element('navBattery').textContent, '400 Ah at 12 V');
  run("setBatteryDefaults('agm', 12); state.trip.days=1; calculate()");
  assert.match(element('lowestNote').textContent, /20% to 50%/);
  assert.match(element('chartSummary').innerHTML, /Left after 1 day</);
  assert.match(element('chartSummary').innerHTML, /Reserve.*50%/);
});

test('appliance subtotals use actual daily energy and account for conversion once', () => {
  const { run, element } = app();
  run(`Object.values(state.loads).forEach(load => load.enabled = false);
    Object.assign(state.loads.laptop, {enabled:true, measuredWh:100, quantity:2});
    Object.assign(state.loads.fan, {enabled:true, hours:1.25});
    addCustomLoad({id:'custom-pump', name:'Pump', watts:16, hours:0.5, quantity:2, enabled:true, powerPath:'dc'});
    calculate();`);
  assert.equal(element('total-electronics').textContent, '200 Wh/day');
  assert.equal(element('total-climate').textContent, '35 Wh/day');
  assert.equal(element('total-custom').textContent, '16 Wh/day');
  assert.equal(element('total-kitchen').textContent, '0 Wh/day');
  assert.equal(element('group-custom').hidden, false);
  assert.match(element('loadMath').textContent, /251 Wh\/day.*inverter/);
  assert.equal(element('loadTotal').textContent, run('dailyEnergy(lastPlan.profile.dailyWh)'));
  assert.ok(run('lastPlan.profile.dailyWh > 251'));
  run('Object.values(state.loads).forEach(load => load.enabled = false); calculate()');
  assert.equal(element('loadTotal').textContent, '0 Wh/day');
  assert.equal(element('navBattery').textContent, '—');
  assert.equal(element('applySuggested').hidden, true);
  assert.equal(element('syncInstalled').disabled, true);
});

test('the camper and readout track the selected hour, exact low and trip end', () => {
  const { run, element } = app();
  const range = element('chartHour');
  const readout = element('hourReadout');
  const cursor = element('cursorLayer');
  const camper = element('camper');
  for (const item of [range, cursor, camper]) {
    item.setAttribute = (name, value) => { item[name] = value; };
  }
  range.addEventListener = element('jumpLow').addEventListener = function (event, listener) {
    this[event] = listener;
  };
  run('wireChart(); calculate()');
  assert.match(element('batteryChart').innerHTML, /id="camper"/);
  assert.equal(cursor.transform, 'translate(542 0)');
  assert.match(readout.textContent, /^Trip end/);
  range.value = '84';
  range.valueAsNumber = 84;
  range.input();
  assert.equal(cursor.transform, 'translate(292 0)');
  assert.equal(camper.transform, 'translate(0 24)');
  assert.equal(readout.textContent, 'Day 4, 12:00 · 100.0% left');
  assert.equal(range['aria-valuetext'], readout.textContent);
  element('jumpLow').click();
  assert.equal(readout.textContent, 'Day 1, 06:15 · 88.8% left');
  assert.equal(cursor.transform, `translate(${42 + 6.25 / 168 * 500} 0)`);
  assert.notEqual(camper.transform, 'translate(0 24)');
});

test('hourly explanations follow actual timed sources and the charge curve', () => {
  const { run, element } = app();
  run(`applyPreset('weekender'); state.trip.days = 1; state.trip.startSocPct = 30;
    Object.assign(state.trip.schedule[0], {driveHours:1, driveStartHour:2, shoreHours:1, shoreStartHour:4});
    calculate();`);
  const reason = hour => {
    run('inspectedHour = ' + hour + '; refreshInspection()');
    return element('hourReason').textContent;
  };
  assert.match(reason(0), /start with/);
  assert.match(reason(1), /no charging/);
  assert.match(reason(3), /rose.*alternator/);
  assert.match(reason(5), /rose.*shore power/);
  assert.match(reason(11), /rose.*solar power/);
  assert.match(reason(24), /no charging/);
  assert.match(element('hourReadout').textContent, /Trip end/);
});

test('switching profiles leaves the weather test and restores original temperature and daylight', () => {
  const { run, element } = app();
  run(`applyPreset('weekender'); Object.assign(state.trip, {batteryTempF:68, daylightHours:13, autoDaylight:false});
    changeScenario('winter'); applyPreset('remote');`);
  assert.equal(run('state.trip.batteryTempF'), 68);
  assert.equal(run('state.trip.daylightHours'), 13);
  assert.equal(run('activeScenario'), '');
  assert.equal(run('scenarioBaseline'), null);
  assert.equal(run('state.trip.schedule[0].driveHours'), 0.6);
  assert.match(element('tripAdvice').textContent, /fall short.*3-day/);
});

test('forecast explains a shortfall and does not recommend a size with equipment faults', () => {
  const { run, element } = app();
  run(`applyPreset('weekender'); state.solar.enabled=false; state.alternator.enabled=false;
    state.installedAh=60; calculate();`);
  assert.match(element('tripAdvice').textContent, /runs out on day 1/);
  assert.match(element('lowestNote').textContent, /Below reserve on Day 1/);
  run("state.componentMode='manual'; Object.assign(state.manualComponents, {batteryAh:'125',inverterWatts:'0'}); calculate()");
  assert.match(element('installedAhOverride').textContent, /125 Ah/);
  assert.equal(element('navBattery').textContent, 'Check setup');
  assert.equal(element('applySuggested').hidden, true);
});
