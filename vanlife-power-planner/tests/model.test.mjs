import test from 'node:test';
import assert from 'node:assert/strict';
import { backupDemand, sizeBackup, daylightForMonth, chargerOutput, prepareTrip, currentDemand, buildLoadProfile, simulateTrip, sizeBatteryForTrip, timeToReserveWithoutCharging, pickSize, temperatureCapacity, solarProfile, validateSettings, drivingTrial, drivingTargets } from '../model.js';

const config = {
  batteryAh: 100, nominalVoltage: 12.8, chargeVoltage: 14.2, chemistry: 'lifepo4', dod: 0.9,
  batteryTempF: 77, healthPct: 100, startSocPct: 90, reservePct: 20,
  solarWatts: 0, solarChargerAmps: 30, alternatorWatts: 0, shoreAmps: 0,
  sunHours: 4.8, solarEfficiency: 0.75, daylightHours: 12, maxChargeAmps: 100, chargeCutoffF: 41
};
const days = (n = 7, overrides = {}) => Array.from({ length: n }, () => ({ solarFactor: 1, driveHours: 0, driveStartHour: 10, shoreHours: 0, shoreStartHour: 18, ...overrides }));
const load = (overrides = {}) => ({ id: 'light', name: 'Light', enabled: true, watts: 12, hours: 4, startHour: 18, powerPath: 'dc', ...overrides });
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} != ${expected}`);

test('DC-DC charger ratings use charging voltage, with independent power and battery current limits', () => {
  for (const [outputAmps, watts] of [[0,0], [20,284], [30,426], [40,568], [50,710], [60,852]]) {
    assert.equal(chargerOutput({outputAmps}, 14.2).outputWatts, watts);
    close(chargerOutput({powerWatts: watts}, 14.2).amps, outputAmps);
  }
  const charger = {outputAmps:50, maxOutputWatts:700};
  assert.equal(chargerOutput(charger, 13).outputWatts, 650);
  const system = {...config, alternatorWatts:chargerOutput(charger, 14.2).outputWatts,
    startSocPct:30, maxChargeAmps:10, chargeEfficiency:1, taperStartPct:100};
  const result = simulateTrip(system, buildLoadProfile([], {inverterIdleWatts:0}), days(1, {driveHours:2}));
  close(result.daily[0].alternatorWh, 1400);
  close(result.storedWh - result.startWh, 10 * 2 * 12.8);
  close(result.chargeLossWh, 284 - 256);
  close(result.curtailedWh, 1400 - 284);
  assert.throws(() => validateSettings({defaults:{alternator:{outputAmps:1000},trip:{chargeVoltage:28.4}}}), /DC-DC output/);
});

test('stored Ah never exceed incoming Ah and lower energy efficiencies still apply', () => {
  for (const [chemistry, nominalVoltage, chargeVoltage] of [
    ['lifepo4', 12.8, 14.2], ['lifepo4', 25.6, 28.4], ['agm', 12, 14.4], ['nmc', 12, 14.2]
  ]) {
    const system = { ...config, chemistry, nominalVoltage, chargeVoltage, startSocPct:20,
      batteryTempF:80, alternatorWatts:50 * chargeVoltage };
    const schedule = days(1, {driveHours:1});
    const empty = buildLoadProfile([]);
    const trip = simulateTrip(system, empty, schedule);
    close(trip.daily[0].alternatorWh, 50 * chargeVoltage);
    close(trip.daily[0].acceptedWh, 50 * nominalVoltage);
    close(trip.daily[0].endSocPct, 70);
    close(trip.chargeLossWh, 50 * (chargeVoltage - nominalVoltage));
    const lower = simulateTrip({...system, chargeEfficiency:.8}, empty, schedule);
    close(lower.daily[0].acceptedWh, 50 * chargeVoltage * .8);
  }
});

test('when the battery fills, only accepted input incurs charging losses', () => {
  const system = {...config, startSocPct:90, alternatorWatts:710, taperStartPct:100};
  const trip = simulateTrip(system, buildLoadProfile([]), days(1, {driveHours:1}));
  // The last 10 Ah take 12 minutes at 50 A. The rest of the hour is unused.
  close(trip.daily[0].acceptedWh, 128);
  close(trip.chargeLossWh, 142 - 128);
  close(trip.curtailedWh, 710 - 142);
  close(trip.samples.find(point => point.socPct === 100).hour, 10.2);
});

test('the Ah limit applies once to combined surplus after simultaneous demand', () => {
  const system = {...config, startSocPct:20, solarWatts:100, sunHours:2, solarEfficiency:1,
    alternatorWatts:284, shoreAmps:10, chargeEfficiency:1};
  const profile = buildLoadProfile([load({watts:142, startHour:10, hours:1})]);
  const trip = simulateTrip(system, profile, days(1, {driveHours:1, shoreStartHour:10, shoreHours:1}));
  const day = trip.daily[0];
  close(day.directWh, 142);
  close(day.solarWh, 200);
  close(day.acceptedWh, (200 + 284 + 142 - 142) / 14.2 * 12.8);
  close(day.curtailedWh, 0);
  close(day.directWh + day.acceptedWh + trip.chargeLossWh, 200 + 284 + 142);
});

test('driving targets distinguish stored energy from the time needed to replenish a day', () => {
  // Match voltages to isolate ideal, loss-free charging in this example.
  const system = { ...config, startSocPct:100, chargeVoltage:config.nominalVoltage, chargeEfficiency:1, taperStartPct:100,
    alternatorWatts:100, solarWatts:2000, shoreAmps:100 };
  const profile = buildLoadProfile([load({watts:20, hours:24})], {dcEfficiency:1, inverterIdleWatts:0});
  const trip = days(1,{shoreHours:24});
  // 480 Wh/day at 100 W takes 288 minutes, rounded up to the next five.
  assert.deepEqual(drivingTargets(system,profile,trip), {tripMinutes:0, dailyMinutes:290});
  const trial = drivingTrial(system,profile,trip,60);
  close(trial.trip.daily[0].solarWh, 0);
  close(trial.trip.daily[0].shoreWh, 0);
  close(trial.trip.daily[0].alternatorWh, 100);
  assert.equal(trip[0].shoreHours,24);
  assert.equal(system.solarWatts,2000);
  // An overnight drive includes its previous day's tail only in the repeated cycle.
  const overnight = days(1,{driveStartHour:22});
  assert.equal(drivingTargets(system,profile,overnight).dailyMinutes,290);
  close(drivingTrial(system,profile,overnight,290).trip.daily[0].alternatorWh,200);
  assert.equal(drivingTargets({...system,vehicleMaxWatts:100,alternatorEfficiency:.8},profile,trip).dailyMinutes,360);
  assert.equal(drivingTargets({...system,chargeVoltage:10,maxChargeAmps:5},profile,trip).dailyMinutes,415);
  assert.equal(drivingTargets({...system,chargeEfficiency:.5},profile,trip).dailyMinutes,480);
});

test('a repeatable drive can use the full range down to reserve every night', () => {
  const system = { ...config, reservePct:25, alternatorWatts:710, maxDischargeAmps:200, taperStartPct:95 };
  // 960 Wh overnight uses exactly 75% of 1,280 Wh. The cycle starts
  // at 55% at midnight, bottoms at 25%, recharges and ends back at 55%.
  const profile = buildLoadProfile([load({ watts:96, hours:10, startHour:18 })]);
  const cycle = drivingTrial({ ...system, startSocPct:55 }, profile, days(), 95);
  assert.ok(cycle.passes);
  close(cycle.trip.minimumSocPct, 25);
  close(cycle.trip.storedWh, cycle.trip.startWh);
  assert.equal(drivingTrial(system, profile, days(), 90).passes, false);
  assert.deepEqual(drivingTargets(system, profile, days()), { tripMinutes:95, dailyMinutes:95 });
  // A real shortfall still requires some driving during the evening load.
  const heavier = buildLoadProfile([load({ watts:96.01, hours:10, startHour:18 })]);
  assert.equal(drivingTargets(system, heavier, days()).dailyMinutes, 485);
});

test('driving targets handle a deadline before departure, insufficient output and cold lockout', () => {
  const profile = buildLoadProfile([load({watts:20,hours:24})], {dcEfficiency:1,inverterIdleWatts:0});
  const system = {...config,alternatorWatts:100};
  assert.deepEqual(drivingTargets({...system,startSocPct:21},profile,days(1)), {tripMinutes:null,dailyMinutes:null});
  assert.deepEqual(drivingTargets({...system,alternatorWatts:10},profile,days(1)), {tripMinutes:0,dailyMinutes:null});
  assert.equal(drivingTargets({...system,batteryTempF:25},profile,days(1)).dailyMinutes,null);
  const targets = drivingTargets(system,profile,days(7));
  assert.ok(targets.tripMinutes > 0 && targets.dailyMinutes > targets.tripMinutes);
  assert.equal(drivingTrial(system,profile,days(7),targets.tripMinutes).passes,true);
  assert.equal(drivingTrial(system,profile,days(7),targets.tripMinutes - 5).passes,false);
});

test('fractional runtime, quantity, duty, and a midnight-spanning load conserve energy', () => {
  const profile = buildLoadProfile([load({ watts: 80, hours: 2.25, quantity: 2, dutyFactor: 0.5, startHour: 23 })], { inverterIdleWatts: 0 });
  close(profile.dailyWh, 180);
  close(profile.hourlyWh[23], 80); close(profile.hourlyWh[0], 80); close(profile.hourlyWh[1], 20);
});
test('measured daily energy overrides nameplate energy and still includes conversion losses', () => {
  const profile = buildLoadProfile([load({ watts: 100, measuredWh: 200, powerPath: 'ac' })], { inverterEfficiency: 0.8, inverterIdleWatts: 0 });
  close(profile.dailyWh, 250); close(profile.entries[0].wh, 200);
});
test('inverter idle time is the union of separate AC schedules', () => {
  const profile = buildLoadProfile([load({ powerPath: 'ac', startHour: 8 }), load({ id: 'second', powerPath: 'ac', startHour: 18 })], { inverterEfficiency: 1, inverterIdleWatts: 10 });
  close(profile.dailyWh, 176);
});
test('short AC loads and explicit inverter on-time are combined by exact overlap', () => {
  const profile = buildLoadProfile([
    load({ watts: 100, powerPath: 'ac', startHour: 0.125, hours: 0.25 }),
    load({ watts: 80, powerPath: 'ac', startHour: 0.5, hours: 0.125 })
  ], { inverterEfficiency: 0.8, inverterIdleWatts: 8, inverterOnHours: 0.25 });
  close(profile.dailyWh, (25 + 10) / 0.8 + (0.375 + 0.125) * 8);
  assert.equal(profile.peakAcWatts, 100);
});
test('measured power can exceed nameplate, while zero use adds no running draw or self-draw', () => {
  const measured = load({ watts: 20, surgeWatts: 100, measuredWh: 30.25, hours: 0.5, powerPath: 'ac' });
  const off = load({ watts: 500, powerPath: 'ac', hours: 24, measuredWh: 0 });
  const profile = buildLoadProfile([measured, off], { inverterEfficiency: 0.8, inverterIdleWatts: 8 });
  close(profile.dailyWh, 30.25 / 0.8 + 4);
  close(profile.continuousAcWatts, 60.5);
  close(profile.peakAcWatts, 100);
  close(profile.peakBatteryWatts, 133);
  close(buildLoadProfile([load({ dutyFactor: 0, powerPath: 'ac' })]).dailyWh, 0);
  const spread = buildLoadProfile([{ ...measured, hours: 0, powerPath: 'dc' }]);
  spread.hourlyWh.forEach(wh => close(wh, 30.25 / 24));
});
test('peak sizing follows overlap and quantities, independent of average duty', () => {
  const a = load({ watts: 100, surgeWatts: 300, quantity: 2, dutyFactor: 0.2, powerPath: 'ac', startHour: 8 });
  const b = load({ id: 'b', watts: 500, powerPath: 'ac', startHour: 18 });
  assert.equal(buildLoadProfile([a, b]).peakAcWatts, 600);
  assert.equal(buildLoadProfile([a, { ...b, startHour: 8 }]).peakAcWatts, 1100);
});
test('battery tier overflow never returns an undersized component', () => {
  assert.deepEqual(pickSize(5000, [600, 2000, 4000]), { value: 5000, required: 5000, exceeds: true });
  assert.equal(pickSize(140.2, [100, 200]).value, 200);
  assert.equal(pickSize(0, [100, 200]).value, 0);
  assert.equal(pickSize(19.1, [19.5, 20]).value, 19.5);
});
test('temperature curve is continuous through freezing', () => {
  close(temperatureCapacity(32), 0.8);
  assert.ok(Math.abs(temperatureCapacity(32.001) - temperatureCapacity(31.999)) < 0.0001);
});
test('a night-only load requires storage even with a positive daily solar balance', () => {
  const profile = buildLoadProfile([load({ watts: 200, startHour: 20 })]);
  const system = { ...config, batteryAh: 10, solarWatts: 1000, solarChargerAmps: 100 };
  assert.equal(simulateTrip(system, profile, days()).passes, false);
  const size = sizeBatteryForTrip(system, profile, days());
  assert.ok(size.value > 10); assert.equal(simulateTrip({ ...system, batteryAh: size.value }, profile, days()).passes, true);
});
test('driving on a later day cannot rescue an earlier reserve failure', () => {
  const profile = buildLoadProfile([load({ watts: 200, hours: 8, startHour: 18 })]);
  const schedule = days(3); schedule[2].driveHours = 4;
  const trip = simulateTrip({ ...config, alternatorWatts: 700 }, profile, schedule);
  assert.ok(trip.firstReserveHour < 48);
});
test('late charging in the same hour cannot cover an earlier load retroactively', () => {
  const profile = buildLoadProfile([load({ watts: 400, hours: 0.25, startHour: 10, powerPath: 'dc' })]);
  const system = { ...config, batteryAh: 10, startSocPct: 50, alternatorWatts: 400, chargeEfficiency: 1 };
  const trip = simulateTrip(system, profile, days(1, { driveStartHour: 10.75, driveHours: 0.25 }));
  close(trip.firstReserveHour, 10 + (64 - 25.6) / 400);
  close(trip.daily[0].directWh, 0);
  close(trip.daily[0].depletedWh, 36);
  close(trip.storedWh, 100 * 12.8 / 14.2);
  assert.equal(trip.passes, false);
  assert.ok(trip.samples.some(sample => sample.hour === 10.16 && sample.socPct === 0));
});
test('charging events crossing midnight carry forward, never backward to departure', () => {
  const profile = buildLoadProfile([]);
  const schedule = days(2); schedule[0].driveHours = 2; schedule[0].driveStartHour = 23;
  const trip = simulateTrip({ ...config, alternatorWatts: 100 }, profile, schedule);
  close(trip.daily[0].alternatorWh, 100); close(trip.daily[1].alternatorWh, 100);
  close(trip.samples[1].socPct, 90);
});
test('overlapping drive windows never count the same charger twice', () => {
  const schedule = days(2, { driveHours: 2, driveStartHour: 23.5 });
  schedule[1].driveStartHour = 0.25;
  const trip = simulateTrip({ ...config, alternatorWatts: 100 }, buildLoadProfile([]), schedule);
  close(trip.daily[0].alternatorWh, 50);
  close(trip.daily[1].alternatorWh, 225);
});
test('cold charging lockout prevents modeled solar, alternator, and shore recharge', () => {
  const trip = simulateTrip({ ...config, batteryTempF: 32, solarWatts: 500, alternatorWatts: 700, shoreAmps: 30 }, buildLoadProfile([load()]), days(1, { driveHours: 2, shoreHours: 4 }));
  assert.equal(trip.chargeAllowed, false);
  assert.equal(trip.daily[0].solarWh + trip.daily[0].alternatorWh + trip.daily[0].shoreWh, 0);
});
test('temperature lockout can allow direct source power without storing energy', () => {
  const profile = buildLoadProfile([load({ watts: 100, hours: 1, startHour: 10 })]);
  const schedule = days(1, { driveHours: 1 });
  const system = { ...config, batteryTempF: 123, chargeMaxTempF: 122, alternatorWatts: 200, maxDischargeAmps: 0 };
  const locked = simulateTrip(system, profile, schedule);
  close(locked.daily[0].alternatorWh, 0);
  close(locked.unservedWh, 100);
  const direct = simulateTrip({ ...system, powerLoadsDuringLockout: true }, profile, schedule);
  close(direct.daily[0].directWh, 100);
  close(direct.daily[0].acceptedWh, 0);
  close(direct.daily[0].curtailedWh, 100);
  assert.equal(direct.chargeAllowed, false);
  assert.equal(direct.passes, true);
  assert.equal(simulateTrip({ ...system, batteryTempF: 122 }, profile, schedule).chargeAllowed, true);
});
test('battery temperature capacity, health, charge voltage, and efficiency are separate factors', () => {
  const system = { ...config, chemistry: 'agm', batteryTempCapacityPct: 60, healthPct: 90,
    chargeVoltage: 14.4, startSocPct: 0, shoreAmps: 10, maxChargeAmps: 5 };
  const trip = simulateTrip(system, buildLoadProfile([]), days(1, { shoreHours: 0.5 }));
  close(trip.capacityWh, 100 * 12.8 * 0.6 * 0.9);
  close(trip.daily[0].shoreWh, 10 * 14.4 * 0.5);
  close(trip.daily[0].acceptedWh, 5 * 14.4 * 0.5 * 0.85);
  close(trip.chargeLossWh, 5 * 14.4 * 0.5 * 0.15);
});
test('discharge current caps battery output after concurrent generation is applied', () => {
  const system = { ...config, maxDischargeAmps: 5, alternatorWatts: 50 };
  const profile = buildLoadProfile([load({ watts: 200, startHour: 10, hours: 0.5 })]);
  const schedule = days(1, { driveHours: 0.25 });
  const trip = simulateTrip(system, profile, schedule);
  close(trip.daily[0].directWh, 12.5);
  close(trip.daily[0].currentLimitedWh, 55.5);
  close(trip.daily[0].depletedWh, 0);
  close(trip.daily[0].netWh, -32);
  assert.equal(trip.passes, false);
  assert.deepEqual(sizeBatteryForTrip(system, profile, schedule), { value: null, possible: false });
});
test('full batteries clip generation and current limits cap charge acceptance', () => {
  const trip = simulateTrip({ ...config, batteryAh: 10, startSocPct: 100, solarWatts: 1000 }, buildLoadProfile([]), days(1));
  assert.ok(trip.curtailedWh > 0); close(trip.storedWh, trip.capacityWh);
  assert.ok(trip.samples.every(sample => sample.socPct <= 100));
  const limited = simulateTrip({ ...config, startSocPct: 0, alternatorWatts: 1000, maxChargeAmps: 1 }, buildLoadProfile([]), days(1, { driveHours: 1 }));
  close(limited.daily[0].acceptedWh, 12.8);
});
test('MPPT output limit is applied and no MPPT means no solar', () => {
  const profile = buildLoadProfile([]);
  assert.equal(simulateTrip({ ...config, solarWatts: 500, solarChargerAmps: 0 }, profile, days(1)).daily[0].solarWh, 0);
  const trip = simulateTrip({ ...config, solarWatts: 5000, solarChargerAmps: 1 }, profile, days(1));
  close(trip.daily[0].solarWh, 14.2 * 12);
  assert.ok(trip.daily[0].controllerClippedWh > 0);
});
test('short daylight conserves the irradiance integral and caps solar by available time and output', () => {
  close(solarProfile(720, 0.2).reduce((a, b) => a + b), 720);
  const profile = buildLoadProfile([]);
  const system = { ...config, solarWatts: 300, sunHours: 4, daylightHours: 0.2 };
  const trip = simulateTrip(system, profile, days(1));
  close(trip.daily[0].solarWh, 300 * 0.75 * 0.2);
  close(trip.daily[0].panelClippedWh, 300 * 0.75 * (4 - 0.2));
  close(simulateTrip({ ...system, daylightHours: 0 }, profile, days(1)).daily[0].solarWh, 0);
});
test('zero irradiation and zero loads are valid', () => {
  assert.ok(solarProfile(0).every(value => value === 0));
  assert.equal(simulateTrip(config, buildLoadProfile([]), days()).passes, true);
  assert.deepEqual(sizeBatteryForTrip(config, buildLoadProfile([]), days()), { value: 0, possible: true });
});
test('starting below reserve is a failure even with no consumption', () => {
  assert.equal(simulateTrip({ ...config, startSocPct: 10 }, buildLoadProfile([]), days()).firstReserveHour, 0);
});
test('chemistry reserve floors and starting state are included', () => {
  const trip = simulateTrip({ ...config, chemistry: 'agm', dod: 0.5 }, buildLoadProfile([load()]), days(1));
  assert.equal(trip.reservePct, 50);
  assert.deepEqual(sizeBatteryForTrip({ ...config, startSocPct: 20 }, buildLoadProfile([load()]), days()), { value: null, possible: false });
});
test('battery sizing is exact at whole-Ah boundaries and can start at reserve with direct power', () => {
  const system = { ...config, nominalVoltage: 10, startSocPct: 90, reservePct: 20 };
  const profile = buildLoadProfile([load({ watts: 70, startHour: 10, hours: 10 })]);
  assert.deepEqual(sizeBatteryForTrip(system, profile, days(1)), { value: 100, possible: true });
  assert.equal(simulateTrip({ ...system, batteryAh: 99 }, profile, days(1)).passes, false);
  const direct = { ...system, chemistry: 'nmc', dod: 0.85, reservePct: 10, startSocPct: 15, alternatorWatts: 70 };
  assert.deepEqual(sizeBatteryForTrip(direct, profile, days(1, { driveHours: 10 })), { value: 0, possible: true });
});
test('the no-charge runway follows the schedule instead of averaging away idle hours', () => {
  const profile = buildLoadProfile([load({ watts: 100, hours: 1, startHour: 21.25 })]);
  close(timeToReserveWithoutCharging(profile, 25), 21.5);
  close(timeToReserveWithoutCharging(profile, 200), 46.25);
});
test('equivalent energy at 12.8 and 25.6 V gives equivalent no-charge runtime', () => {
  const profile = buildLoadProfile([load()]);
  const a = simulateTrip(config, profile, days());
  const b = simulateTrip({ ...config, nominalVoltage: 25.6, batteryAh: 50 }, profile, days());
  close(a.minimumSocPct, b.minimumSocPct);
});
test('energy is conserved across varied charge, weather, and battery conditions', () => {
  for (let i = 0; i < 50; i++) {
    const system = { ...config, batteryAh: 20 + i * 7, solarWatts: i * 30, alternatorWatts: i * 10,
      startSocPct: i * 2, maxChargeAmps: i, maxDischargeAmps: i, daylightHours: 5.2 + i / 5 };
    const profile = buildLoadProfile([load({ watts: 100 + i, hours: 8 })]);
    const trip = simulateTrip(system, profile, days(3, { solarFactor: i / 50, driveHours: 1.25 }));
    const generated = trip.daily.reduce((sum, day) => sum + day.solarWh + day.alternatorWh + day.shoreWh, 0);
    const initial = trip.capacityWh * system.startSocPct / 100;
    close(initial + generated + trip.unservedWh, trip.storedWh + profile.dailyWh * 3 + trip.curtailedWh + trip.chargeLossWh);
  }
});
test('settings reject missing, nonfinite, out-of-range, and wrong-type values', () => {
  for (const value of [null, 'oops', NaN, Infinity, -1, 2]) assert.throws(() => validateSettings({ assumptions: { fridgeDutyFactor: value } }));
  assert.throws(() => validateSettings({ defaults: { battery: { installedAh: null } } }));
  assert.throws(() => validateSettings({ defaults: { trip: { nominalVoltage: 0 } } }));
  assert.throws(() => validateSettings({ defaults: { solar: { enabled: 'false' } } }));
  assert.throws(() => validateSettings({ defaults: { trip: { days: 1.2 } } }));
  assert.throws(() => validateSettings({ defaults: [] }));
});
test('settings permit zero generation and nullable measured/custom power overrides', () => {
  const plan = { version: 2, assumptions: { baseSunHours: 0 }, defaults: { solar: { watts: 0 }, loads: { fridge: { customWatts: null, measuredWh: null, customDutyFactor: null } } } };
  assert.equal(validateSettings(plan), plan);
});
test('unsupported versions and duplicate custom IDs are rejected', () => {
  assert.throws(() => validateSettings({ version: 3 }));
  assert.throws(() => validateSettings({ defaults: { customLoads: [{ id: 'custom-a', name: 'A' }, { id: 'custom-a', name: 'B' }] } }));
});

test('running current uses coincident watts, with credit only during a matching drive', () => {
  const profile = buildLoadProfile([load({watts: 1280, dutyFactor: .5, surgeWatts: 1536, hours: 1, startHour: 10.5})]);
  close(profile.dailyWh, 640);
  const system = {...config, alternatorWatts: 700, vehicleMaxWatts: 400, alternatorEfficiency: .8};
  const concurrent = prepareTrip(system, profile, days(1, {driveStartHour: 10.5, driveHours: 1}));
  const partial = prepareTrip(system, profile, days(1, {driveStartHour: 10, driveHours: 1}));
  close(currentDemand(concurrent, 12.8).running, 75);
  close(currentDemand(concurrent, 12.8).peak, 95);
  close(currentDemand(partial, 12.8).running, 100);
  close(currentDemand(partial, 12.8).hour, 11);
  close(simulateTrip(system, profile, days(1), concurrent).daily[0].alternatorWh, 320);
});

test('autonomy includes only scheduled loads in the fractional last day', () => {
  const profile = buildLoadProfile([load({watts: 100, startHour: 11.5, hours: 1}), load({id: 'evening', watts: 200, hours: 1})]);
  close(backupDemand(config, profile, 100, 1.5), 350);
  assert.equal(sizeBackup(config, profile, 1.5, 10), 35);
  assert.equal(sizeBackup({...config, maxDischargeAmps: 5}, profile, 1.5, 10), Infinity);
});

test('mid-month daylight handles opposite hemispheres and polar night', () => {
  close(daylightForMonth(85, 12), 0);
  close(daylightForMonth(85, 6), 24);
  assert.ok(daylightForMonth(38, 6) > 14 && daylightForMonth(38, 12) < 10);
  assert.ok(daylightForMonth(-38, 6) < 10 && daylightForMonth(-38, 12) > 14);
});

test('battery temperature estimates vary by chemistry and respect an independent discharge cutoff', () => {
  close(temperatureCapacity(32, 'lifepo4'), .8);
  close(temperatureCapacity(32, 'agm'), .7);
  close(temperatureCapacity(32, 'nmc'), .85);
  const profile = buildLoadProfile([load()]);
  const frozen = simulateTrip({...config, batteryTempF: -6, dischargeMinTempF: -4}, profile, days(1));
  assert.equal(frozen.dischargeAllowed, false);
  close(frozen.unservedWh, 48);
  close(frozen.startWh, frozen.storedWh);
});

test('AGM rate losses increase at higher discharge and reconcile the daily energy budget', () => {
  const system = {...config, chemistry: 'agm', peukertExponent: 1.25, batteryTempCapacityPct: 100};
  const heavy = buildLoadProfile([load({watts: 256, hours: 1})]);
  const trip = simulateTrip(system, heavy, days(1));
  close(trip.rateLossWh, 256 * (Math.pow(4, .25) - 1));
  close(trip.startWh - trip.storedWh, 256 + trip.rateLossWh);
  close(trip.daily[0].rateLossWh, trip.rateLossWh);
  close(backupDemand(system, heavy, 100, 1), 256 + trip.rateLossWh);
  close(simulateTrip({...system, peukertExponent: 1}, heavy, days(1)).rateLossWh, 0);
  close(simulateTrip(system, buildLoadProfile([load()]), days(1)).rateLossWh, 0);
});

test('charge taper constrains strong sources near full and conserves generated energy', () => {
  const system = {...config, shoreAmps: 100, taperStartPct: 80, chargeEfficiency: .9};
  const schedule = days(1, {shoreHours: .05});
  const trip = simulateTrip(system, buildLoadProfile([]), schedule);
  const day = trip.daily[0];
  assert.ok(day.acceptedWh > 0 && day.acceptedWh < day.shoreWh * .9);
  close(day.acceptedWh + day.curtailedWh + trip.chargeLossWh, day.shoreWh);
  close(day.acceptedWh, trip.storedWh - trip.startWh);
  close(simulateTrip({...system, taperStartPct: 100}, buildLoadProfile([]), schedule).daily[0].acceptedWh, 71 * .9);
  close(simulateTrip({...system, shoreAmps: 1}, buildLoadProfile([]), schedule).daily[0].acceptedWh, .71 * .9);
});

test('a voltage change with charging switched off preserves a saved amp rating', () => {
  const alternator = { enabled: false, outputAmps: 900, powerWatts: 25560 };
  const saved = { defaults: { alternator, trip: { chargeVoltage: 28.4 } } };
  assert.equal(validateSettings(saved), saved);
  alternator.enabled = true;
  assert.throws(() => validateSettings(saved));
  alternator.enabled = false;
  delete alternator.outputAmps;
  assert.throws(() => validateSettings(saved));
});

test('van imports distinguish sailing files and reject empty or unrelated updates', () => {
  for (const input of [{}, {version: 2}, {notes: 'Weather'}, {defaults: {}}, {defaults: {theme: 'dark'}}, {assumptions: {other: 1}}]) {
    assert.throws(() => validateSettings(input), /Vanlife/);
  }
  assert.throws(() => validateSettings({type: 'sailboat-power-plan', plan: {maxChargeAmps: null}}), /sailing plan/);
  assert.throws(() => validateSettings({type: 'race-power-budget'}), /race budget/);
  for (const input of [{componentMode: 'auto'}, {version: 1, defaults: {trip: {days: 2}}}, {assumptions: {baseSunHours: 5}}]) {
    assert.equal(validateSettings(input), input);
  }
});

test('new numeric limits and switches are validated before import', () => {
  for (const trip of [{autoDaylight: 1}, {peukertExponent: .9}, {vehicleMaxWatts: -1}, {taperStartPct: 110}, {startupSeconds: -1}]) {
    assert.throws(() => validateSettings({defaults: {trip}}));
  }
});
