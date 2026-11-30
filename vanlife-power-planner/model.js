// All energy is Wh at the battery bus; component power is rated output power.
// This is a deterministic planning model, not a weather forecast or wiring design.
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function pickSize(required, tiers) {
  if (required <= 0) return { value: 0, required: 0, exceeds: false };
  const rounded = Math.ceil(required);
  const value = [...tiers].sort((a, b) => a - b).find(tier => tier >= required);
  return { value: value ?? rounded, required: rounded, exceeds: value === undefined };
}

export function temperatureCapacity(tempF) {
  const c = (tempF - 32) * 5 / 9;
  // Generic interpolation; actual capacity depends on battery model and discharge rate.
  if (c <= -20) return 0.5;
  if (c <= 0) return 0.5 + (c + 20) * 0.015;
  return clamp(0.8 + c * 0.008, 0.8, 1);
}

export const MIN_FRIDGE_TEMP_F = -100;
export const MAX_FRIDGE_TEMP_F = 150;
export const LATEST_START_HOUR = 23.9999;
export const MAX_BANK_AH = 20000;
export const STORAGE_EFFICIENCY_PCT = { lifepo4: 92, agm: 85, nmc: 95 };
const HOURS_PER_DAY = 24;
const EPSILON = 1e-7;

function dailyWindows(start, hours) {
  if (hours <= 0) return [];
  if (hours >= HOURS_PER_DAY) return [[0, HOURS_PER_DAY]];
  const end = start + hours;
  return end <= HOURS_PER_DAY ? [[start, end]] : [[0, end - HOURS_PER_DAY], [start, HOURS_PER_DAY]];
}

function isActive(windows, hour) {
  return windows.some(([start, end]) => start <= hour && hour < end);
}

function timeBoundaries(step, ...windows) {
  const regular = Array.from({ length: HOURS_PER_DAY / step + 1 }, (_, index) => index * step);
  return [...new Set([...regular, ...windows.flat(2)])].sort((a, b) => a - b);
}

export function buildLoadProfile(loads, options = {}) {
  const efficiency = options.inverterEfficiency ?? 0.92;
  const dcEfficiency = options.dcEfficiency ?? 0.95;
  const idleWatts = options.inverterIdleWatts ?? 8;
  const inverterWindows = dailyWindows(0, options.inverterOnHours ?? 0);
  const hourlyWh = Array(HOURS_PER_DAY).fill(0);
  const activeLoads = loads.filter(load => load.enabled).map(load => {
    const quantity = load.quantity ?? 1;
    const path = load.powerPath ?? 'dc';
    const conversion = path === 'ac' ? efficiency : path === 'usb' ? dcEfficiency : 1;
    const hours = load.measuredWh > 0 && load.hours === 0 ? HOURS_PER_DAY : load.hours;
    const windows = load.hourlyWh ? [[0, HOURS_PER_DAY]] : dailyWindows(load.startHour ?? 9, hours);
    const watts = load.measuredWh != null
      ? (hours > 0 ? load.measuredWh / hours : 0)
      : load.watts * (load.dutyFactor ?? 1);
    return { load, quantity, path, conversion, windows, watts, entry: { id: load.id, name: load.name, wh: 0 } };
  });
  const boundaries = timeBoundaries(1, inverterWindows, ...activeLoads.map(device => device.windows));
  const segments = [];
  let overheadWh = 0;
  let acEnergyWh = 0;
  let continuousAcWatts = 0;
  let peakAcWatts = 0;
  let continuousBatteryWatts = 0;
  let peakBatteryWatts = 0;
  for (let i = 1; i < boundaries.length; i++) {
    const start = boundaries[i - 1];
    const end = boundaries[i];
    const hour = Math.floor(start);
    const duration = end - start;
    let watts = 0;
    let acRunning = 0;
    let acPeak = 0;
    let batteryRunning = 0;
    let batteryPeak = 0;
    for (const device of activeLoads) {
      if (!isActive(device.windows, start)) continue;
      const { load, path, quantity, conversion, entry } = device;
      const average = load.hourlyWh ? load.hourlyWh[hour] : device.watts;
      if (average <= 0) continue;
      const deviceWh = average * quantity * duration;
      const running = Math.max(load.watts, average) * quantity;
      const peak = Math.max(running, (load.surgeWatts ?? 0) * quantity);
      entry.wh += deviceWh;
      watts += average * quantity / conversion;
      overheadWh += deviceWh * (1 / conversion - 1);
      batteryRunning += running / conversion;
      batteryPeak += peak / conversion;
      if (path === 'ac') {
        acEnergyWh += deviceWh;
        acRunning += running;
        acPeak += peak;
      }
    }
    if (acRunning > 0 || isActive(inverterWindows, start)) {
      watts += idleWatts;
      batteryRunning += idleWatts;
      batteryPeak += idleWatts;
      overheadWh += idleWatts * duration;
    }
    continuousAcWatts = Math.max(continuousAcWatts, acRunning);
    peakAcWatts = Math.max(peakAcWatts, acPeak);
    continuousBatteryWatts = Math.max(continuousBatteryWatts, batteryRunning);
    peakBatteryWatts = Math.max(peakBatteryWatts, batteryPeak);
    hourlyWh[hour] += watts * duration;
    segments.push({ start, end, watts });
  }
  const entries = activeLoads.map(device => device.entry);
  if (overheadWh > 0) entries.push({ id: 'conversion-overhead', name: 'Conversion & inverter self-draw', wh: overheadWh });
  return {
    hourlyWh, segments, entries, acEnergyWh, continuousAcWatts, peakAcWatts, continuousBatteryWatts, peakBatteryWatts,
    dailyWh: hourlyWh.reduce((sum, wh) => sum + wh, 0)
  };
}

export function timeToReserveWithoutCharging(profile, usableWh) {
  if (profile.dailyWh === 0) return Infinity;
  if (usableWh <= 0) return 0;
  const wholeDays = Math.max(0, Math.ceil(usableWh / profile.dailyWh - 1e-12) - 1);
  let remainingWh = usableWh - wholeDays * profile.dailyWh;
  for (const { start, end, watts } of profile.segments) {
    if (watts === 0) continue;
    const energy = (end - start) * watts;
    if (remainingWh <= energy + EPSILON) {
      return wholeDays * HOURS_PER_DAY + Math.min(end, start + remainingWh / watts);
    }
    remainingWh -= energy;
  }
  return (wholeDays + 1) * HOURS_PER_DAY;
}

function daylightFraction(start, end, daylightHours) {
  if (daylightHours <= 0) return 0;
  const sunrise = 12 - daylightHours / 2;
  const angle = hour => Math.PI * clamp((hour - sunrise) / daylightHours, 0, 1);
  return (Math.cos(angle(start)) - Math.cos(angle(end))) / 2;
}

export function solarProfile(dailyWh, daylightHours = 12) {
  return Array.from({ length: HOURS_PER_DAY }, (_, hour) => dailyWh * daylightFraction(hour, hour + 1, daylightHours));
}

function sourceWindows(days, index, key, defaultStart) {
  const windows = [];
  for (let eventDay = Math.max(0, index - 1); eventDay <= index; eventDay++) {
    const day = days[eventDay];
    const offset = (eventDay - index) * HOURS_PER_DAY;
    const start = (day[`${key}StartHour`] ?? defaultStart) + offset;
    const end = Math.min(HOURS_PER_DAY, start + day[`${key}Hours`]);
    if (end > Math.max(0, start)) windows.push([Math.max(0, start), end]);
  }
  return windows;
}

export function batteryCapacityFactor(config) {
  const temperatureFactor = config.batteryTempCapacityPct == null
    ? temperatureCapacity(config.batteryTempF)
    : config.batteryTempCapacityPct / 100;
  return temperatureFactor * config.healthPct / 100;
}

function canCharge(config) {
  return (config.chemistry === 'agm' || config.batteryTempF >= (config.chargeCutoffF ?? -Infinity))
    && config.batteryTempF <= (config.chargeMaxTempF ?? Infinity);
}

export function prepareTrip(config, profile, days) {
  const sourcesEnabled = canCharge(config) || config.powerLoadsDuringLockout;
  const panelWatts = config.solarWatts * config.solarEfficiency;
  const controllerWatts = config.solarChargerAmps * config.chargeVoltage;
  const daylight = config.daylightHours ?? 12;
  const sunWindow = [[12 - daylight / 2, 12 + daylight / 2]];
  const loadSegments = profile.segments ?? profile.hourlyWh.map((watts, start) => ({ start, end: start + 1, watts }));
  const loadWindows = loadSegments.map(({ start, end }) => [start, end]);
  return days.map((day, index) => {
    const daySolarWh = sourcesEnabled && daylight > 0 ? panelWatts * config.sunHours * day.solarFactor : 0;
    const driving = sourcesEnabled && config.alternatorWatts > 0 ? sourceWindows(days, index, 'drive', 10) : [];
    const shore = sourcesEnabled && config.shoreAmps > 0 ? sourceWindows(days, index, 'shore', 18) : [];
    const solar = daySolarWh > 0 ? sunWindow : [];
    const boundaries = timeBoundaries(solar.length ? 0.25 : 1, solar, driving, shore, loadWindows);
    let loadIndex = 0;
    const offset = index * HOURS_PER_DAY;
    return boundaries.slice(1).map((end, i) => {
      const start = boundaries[i];
      const duration = end - start;
      while (loadSegments[loadIndex].end <= start) loadIndex++;
      const rawSolarWh = daySolarWh * daylightFraction(start, end, daylight);
      const panelWh = Math.min(rawSolarWh, panelWatts * duration);
      const solarWh = Math.min(panelWh, controllerWatts * duration);
      return {
        start: offset + start, end: offset + end, duration,
        loadWh: loadSegments[loadIndex].watts * duration, solarWh,
        panelClippedWh: rawSolarWh - panelWh, controllerClippedWh: panelWh - solarWh,
        alternatorWh: isActive(driving, start) ? config.alternatorWatts * duration : 0,
        shoreWh: isActive(shore, start) ? config.shoreAmps * config.chargeVoltage * duration : 0
      };
    });
  });
}

function runTrip(config, flow, record = false) {
  const nominalWh = config.batteryAh * config.nominalVoltage;
  const capacityWh = nominalWh * batteryCapacityFactor(config);
  const reservePct = Math.max(config.reservePct, 100 - config.dod * 100);
  const reserveWh = capacityWh * reservePct / 100;
  const startWh = capacityWh * config.startSocPct / 100;
  let storedWh = startWh;
  let minimumWh = startWh;
  let firstReserveHour = config.startSocPct < reservePct ? 0 : null;
  let unservedWh = 0;
  let curtailedWh = 0;
  let chargeLossWh = 0;
  const chargeAllowed = canCharge(config);
  const maxChargeWatts = chargeAllowed ? config.maxChargeAmps * config.chargeVoltage : 0;
  const maxDischargeWatts = (config.maxDischargeAmps ?? Infinity) * config.nominalVoltage;
  const chargeEfficiency = config.chargeEfficiency ?? (STORAGE_EFFICIENCY_PCT[config.chemistry] ?? 92) / 100;
  const soc = wh => capacityWh ? wh / capacityWh * 100 : 0;
  const samples = record ? [{ hour: 0, socPct: soc(startWh) }] : null;
  const daily = record ? [] : null;

  if (!record && firstReserveHour != null) return false;
  for (const [index, segments] of flow.entries()) {
    const dayStartWh = storedWh;
    const summary = record ? {
      day: index + 1, loadWh: 0, solarWh: 0, alternatorWh: 0, shoreWh: 0, directWh: 0, acceptedWh: 0,
      curtailedWh: 0, unservedWh: 0, currentLimitedWh: 0, depletedWh: 0, panelClippedWh: 0, controllerClippedWh: 0
    } : null;
    for (const segment of segments) {
      const { start, end, duration, loadWh, solarWh, alternatorWh, shoreWh } = segment;
      const generationWh = solarWh + alternatorWh + shoreWh;
      const directWh = Math.min(generationWh, loadWh);
      const surplusWh = generationWh - directWh;
      const availableChargeWh = Math.min(surplusWh, maxChargeWatts * duration);
      const chargeInputWh = Math.min(availableChargeWh, (capacityWh - storedWh) / chargeEfficiency);
      const chargedWh = chargeInputWh * chargeEfficiency;
      const deficitWh = loadWh - directWh;
      const dischargeRequestWh = Math.min(deficitWh, maxDischargeWatts * duration);
      const dischargedWh = Math.min(storedWh, dischargeRequestWh);
      const missingWh = deficitWh - dischargedWh;
      const previousWh = storedWh;
      storedWh = clamp(storedWh + chargedWh - dischargedWh, 0, capacityWh);
      unservedWh += missingWh;
      if (!record) {
        if (storedWh < reserveWh - EPSILON || unservedWh >= EPSILON) return false;
        continue;
      }

      minimumWh = Math.min(minimumWh, storedWh);
      if (firstReserveHour == null && storedWh < reserveWh - EPSILON) {
        const fractionToReserve = clamp((previousWh - reserveWh) / dischargeRequestWh, 0, 1);
        firstReserveHour = start + duration * fractionToReserve;
      }
      const wastedWh = surplusWh - chargeInputWh;
      curtailedWh += wastedWh;
      chargeLossWh += chargeInputWh - chargedWh;
      summary.loadWh += loadWh;
      summary.solarWh += solarWh;
      summary.alternatorWh += alternatorWh;
      summary.shoreWh += shoreWh;
      summary.directWh += directWh;
      summary.acceptedWh += chargedWh;
      summary.curtailedWh += wastedWh;
      summary.unservedWh += missingWh;
      summary.currentLimitedWh += deficitWh - dischargeRequestWh;
      summary.depletedWh += dischargeRequestWh - dischargedWh;
      summary.panelClippedWh += segment.panelClippedWh;
      summary.controllerClippedWh += segment.controllerClippedWh;
      if (previousWh > 0 && dischargeRequestWh > previousWh) {
        samples.push({ hour: start + duration * previousWh / dischargeRequestWh, socPct: 0 });
      }
      if (previousWh < capacityWh && availableChargeWh > chargeInputWh) {
        samples.push({ hour: start + duration * chargeInputWh / availableChargeWh, socPct: 100 });
      }
      samples.push({ hour: end, socPct: soc(storedWh) });
    }
    if (record) {
      summary.netWh = storedWh - dayStartWh;
      summary.endSocPct = soc(storedWh);
      daily.push(summary);
    }
  }
  if (!record) return true;
  const hasUnservedLoad = unservedWh >= EPSILON;
  return {
    samples, daily, reservePct, nominalWh, capacityWh, startWh, storedWh, reserveWh,
    minimumSocPct: soc(minimumWh), firstReserveHour, unservedWh, curtailedWh, chargeLossWh, chargeAllowed,
    hasUnservedLoad, passes: firstReserveHour == null && !hasUnservedLoad
  };
}

export function simulateTrip(config, profile, days, flow = prepareTrip(config, profile, days)) {
  return runTrip(config, flow, true);
}

export function sizeBatteryForTrip(config, profile, days, maxAh = MAX_BANK_AH, flow = prepareTrip(config, profile, days)) {
  const passes = batteryAh => runTrip({ ...config, batteryAh }, flow);
  if (passes(0)) return { value: 0, possible: true };
  let low = 0;
  let high = Math.floor(maxAh);
  if (!passes(high)) return { value: null, possible: false };
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (passes(middle)) high = middle;
    else low = middle;
  }
  return { value: high, possible: true };
}

// Validate before any mutation. Version 1 plans remain importable.
export function validateSettings(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Choose a settings object.');
  if (payload.version != null && ![1, 2].includes(payload.version)) throw new Error('This plan version is not supported.');
  const finite = (value, min, max, path) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error(`${path} must be a number from ${min} to ${max}.`);
  };
  const visit = (value, path = '') => {
    if (value == null) {
      if (['customWatts', 'customDutyFactor', 'measuredWh', 'lightType', 'surgeWatts', 'nightTempF',
        'inverterSurgeWatts', 'batteryTempCapacityPct', 'chargeMaxTempF', 'chargeEfficiencyPct', 'elevationFt'].includes(path.split('.').at(-1))) return;
      throw new Error(`${path || 'Settings'} cannot be empty.`);
    }
    if (typeof value === 'number') finite(value, -1000000, 1000000, path);
    if (typeof value === 'object') for (const [key, child] of Object.entries(value)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('Invalid settings key.');
      visit(child, path ? `${path}.${key}` : key);
    }
  };
  visit(payload);
  for (const key of ['assumptions', 'componentTiers', 'defaults', 'manualComponents']) {
    if (payload[key] !== undefined && (typeof payload[key] !== 'object' || Array.isArray(payload[key]))) throw new Error(`${key} must be an object.`);
  }
  for (const key of ['solar', 'alternator', 'fridge', 'battery', 'loads', 'trip']) {
    if (payload.defaults?.[key] !== undefined && (typeof payload.defaults[key] !== 'object' || Array.isArray(payload.defaults[key]))) throw new Error(`${key} must be an object.`);
  }
  const ranges = { temperatureBaselineF: [-40, 130], panelSystemEfficiencyPct: [1, 100], alternatorEfficiencyPct: [1, 100], inverterEfficiencyPct: [1, 100], dcEfficiencyPct: [1, 100], inverterIdleWatts: [0, 1000], baseSunHours: [0, 12], ledWatts: [0, 5000], halogenWatts: [0, 5000], fridgeDutyFactor: [0, 1], fridgeReferenceAmbientF: [MIN_FRIDGE_TEMP_F, MAX_FRIDGE_TEMP_F], fridgeClimateLookbackYears: [3, 30], fridgeDayWeight: [0, 1], fridgeWarmSlope: [0, 0.1], fridgeCoolSlope: [0, 0.1] };
  for (const [key, bounds] of Object.entries(ranges)) if (payload.assumptions?.[key] != null) finite(payload.assumptions[key], ...bounds, `assumptions.${key}`);
  const exposure = payload.assumptions?.exposureMultipliers;
  if (exposure !== undefined && (typeof exposure !== 'object' || Array.isArray(exposure))) throw new Error('exposureMultipliers must be an object.');
  for (const [key, value] of Object.entries(exposure ?? {})) finite(value, 0, 1.2, `exposureMultipliers.${key}`);
  for (const [key, tiers] of Object.entries(payload.componentTiers ?? {})) {
    if (!Array.isArray(tiers) || !tiers.length || tiers.length > 100) throw new Error(`${key} must contain component sizes.`);
    tiers.forEach(value => finite(value, 1, 100000, key));
  }
  const rules = {
    solar: { watts: [0, 20000], efficiencyPct: [1, 100], averageTempF: [MIN_FRIDGE_TEMP_F, MAX_FRIDGE_TEMP_F] },
    alternator: { powerWatts: [0, 20000], driveHoursDay: [0, 24] },
    fridge: { averageTempF: [MIN_FRIDGE_TEMP_F, MAX_FRIDGE_TEMP_F], nightTempF: [MIN_FRIDGE_TEMP_F, MAX_FRIDGE_TEMP_F] },
    battery: { autonomyDays: [1, 30], installedAh: [1, MAX_BANK_AH], voltage: [12, 24] },
    trip: { days: [1, 30], startSocPct: [0, 100], reservePct: [0, 99], batteryTempF: [-40, 130], healthPct: [10, 100], nominalVoltage: [1, 60], chargeVoltage: [1, 60], maxChargeAmps: [0, 1000], maxDischargeAmps: [0, 2000], chargeCutoffF: [-40, 130], daylightHours: [0, 24], inverterOnHours: [0, 24], shoreAmps: [0, 200], roofSolarMax: [0, 20000] }
  };
  for (const [section, fields] of Object.entries(rules)) for (const [key, bounds] of Object.entries(fields)) {
    if (payload.defaults?.[section]?.[key] != null) finite(payload.defaults[section][key], ...bounds, `${section}.${key}`);
  }
  const trip = payload.defaults?.trip;
  const optionalTripNumbers = {
    batteryTempCapacityPct: [0, 100], chargeMaxTempF: [-40, 130],
    chargeEfficiencyPct: [1, 100], inverterSurgeWatts: [0, 30000]
  };
  for (const [key, bounds] of Object.entries(optionalTripNumbers)) {
    if (trip?.[key] != null) finite(trip[key], ...bounds, `trip.${key}`);
  }
  if (trip?.powerLoadsDuringLockout !== undefined && typeof trip.powerLoadsDuringLockout !== 'boolean') {
    throw new Error('trip.powerLoadsDuringLockout must be true or false.');
  }
  if (payload.defaults?.battery?.chemistry !== undefined && !['lifepo4', 'agm', 'nmc'].includes(payload.defaults.battery.chemistry)) throw new Error('Unknown battery chemistry.');
  if (payload.defaults?.battery?.voltage !== undefined && ![12, 24].includes(payload.defaults.battery.voltage)) throw new Error('Bank voltage must be 12 or 24.');
  if (payload.defaults?.trip?.days !== undefined && !Number.isInteger(payload.defaults.trip.days)) throw new Error('Trip days must be a whole number.');
  if (payload.defaults?.solar?.exposure !== undefined && typeof payload.defaults.solar.exposure !== 'string') throw new Error('Solar exposure must be a name.');
  for (const section of ['solar', 'alternator', 'fridge']) {
    const config = payload.defaults?.[section];
    if (config?.enabled !== undefined && typeof config.enabled !== 'boolean') throw new Error(`${section}.enabled must be true or false.`);
    if (config?.precision !== undefined && (typeof config.precision !== 'object' || Array.isArray(config.precision))) throw new Error(`${section}.precision must be an object.`);
    if (config?.precision) {
      for (const [key, bounds] of Object.entries({ month: [1, 12], lat: [-85, 85], lon: [-180, 180], elevationFt: [-1600, 30000] })) if (config.precision[key] != null) finite(config.precision[key], ...bounds, `${section}.precision.${key}`);
      if (config.precision.month !== undefined && !Number.isInteger(config.precision.month)) throw new Error('Month must be a whole number.');
      for (const key of ['enabled', 'hasPinned']) if (config.precision[key] !== undefined && typeof config.precision[key] !== 'boolean') throw new Error(`${section}.precision.${key} must be true or false.`);
    }
  }
  const validateLoad = (load, name) => {
    if (!load || typeof load !== 'object' || Array.isArray(load)) throw new Error(`${name} must be an appliance.`);
    if (load.enabled !== undefined && typeof load.enabled !== 'boolean') throw new Error(`${name}.enabled must be true or false.`);
    for (const [key, bounds] of Object.entries({ hours: [0, 24], customWatts: [0, 20000], watts: [0, 20000], measuredWh: [0, 100000], quantity: [1, 20], startHour: [0, LATEST_START_HOUR], surgeWatts: [0, 30000], customDutyFactor: [0, 1] })) if (load[key] != null) finite(load[key], ...bounds, `${name}.${key}`);
    if (load.powerPath != null && !['ac', 'dc', 'usb'].includes(load.powerPath)) throw new Error(`${name}.powerPath must be AC, DC, or USB.`);
    if (load.quantity != null && !Number.isInteger(load.quantity)) throw new Error(`${name}.quantity must be a whole number.`);
  };
  for (const [id, load] of Object.entries(payload.defaults?.loads ?? {})) validateLoad(load, id);
  const custom = payload.defaults?.customLoads ?? [];
  if (!Array.isArray(custom) || custom.length > 30) throw new Error('Use at most 30 custom appliances.');
  const ids = new Set();
  for (const load of custom) {
    validateLoad(load, 'Custom appliance');
    if (typeof load.id !== 'string' || !/^custom-[a-z0-9-]+$/.test(load.id) || ids.has(load.id)) throw new Error('Custom appliance IDs must be unique.');
    ids.add(load.id);
    if (typeof load.name !== 'string' || !load.name.trim() || load.name.length > 80) throw new Error('Custom appliances need a name of up to 80 characters.');
  }
  if (payload.defaults?.trip?.schedule !== undefined && (!Array.isArray(payload.defaults.trip.schedule) || payload.defaults.trip.schedule.length > 30)) throw new Error('Trip schedule must contain at most 30 days.');
  for (const day of payload.defaults?.trip?.schedule ?? []) {
    for (const [key, bounds] of Object.entries({ solarFactor: [0, 1.2], driveHours: [0, 24], shoreHours: [0, 24], driveStartHour: [0, LATEST_START_HOUR], shoreStartHour: [0, LATEST_START_HOUR] })) finite(day[key], ...bounds, `Trip day ${key}`);
  }
  if (payload.componentMode != null && !['auto', 'manual'].includes(payload.componentMode)) throw new Error('Invalid component mode.');
  for (const [key, value] of Object.entries(payload.manualComponents ?? {})) if (value !== 'auto') finite(value, key === 'batteryAh' ? 1 : 0, 20000, key);
  return payload;
}
