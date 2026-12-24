// All energy is Wh at the battery bus; component power is rated output power.
// This is a deterministic planning model, not a weather forecast or wiring design.
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function pickSize(required, tiers) {
  if (required <= 0) return { value: 0, required: 0, exceeds: false };
  const rounded = Math.ceil(required);
  const value = [...tiers].sort((a, b) => a - b).find(tier => tier >= required);
  return { value: value ?? rounded, required: rounded, exceeds: value === undefined };
}

// Planning approximations only. An entered temperature capacity takes priority.
const CAPACITY_CURVES = {
  lifepo4: [[-4, 0.5], [32, 0.8], [77, 1]],
  agm: [[0, 0.5], [80, 1]],
  nmc: [[-4, 0.5], [14, 0.75], [32, 0.85], [77, 1]]
};

export function temperatureCapacity(tempF, chemistry = 'lifepo4') {
  const points = CAPACITY_CURVES[chemistry];
  if (tempF <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [start, a] = points[i - 1], [end, b] = points[i];
    if (tempF <= end) return a + (tempF - start) / (end - start) * (b - a);
  }
  return 1;
}

// Representative day (15th), apparent sunrise/sunset at -0.833 degrees.
export function daylightForMonth(latitude, month) {
  const day = [15,46,74,105,135,166,196,227,258,288,319,349][month - 1];
  const rad = Math.PI / 180;
  const declination = 23.44 * rad * Math.sin(2 * Math.PI * (day - 80) / 365);
  const lat = latitude * rad;
  const cosHour = (Math.sin(-0.833 * rad) - Math.sin(lat) * Math.sin(declination))
    / (Math.cos(lat) * Math.cos(declination));
  return Math.round(240 / Math.PI * Math.acos(clamp(cosHour, -1, 1))) / 10;
}

export const MIN_FRIDGE_TEMP_F = -100;
export const MAX_FRIDGE_TEMP_F = 150;
export const LATEST_START_HOUR = 23.9999;
export const MAX_BANK_AH = 20000;
export const MAX_CHARGER_WATTS = 20000;
// Renogy RBC40D1U-G2, manual §§6.3 and 10.2 and US product specifications.
// 90% is a planning assumption for boost conversion, not a guaranteed output.
export const RENOGY_40 = Object.freeze({
  amps: 40, outputWatts: 584, inputWatts: 600, efficiency: 0.90
});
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
    segments.push({ start, end, watts, batteryRunning, batteryPeak });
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

// Invert the sine curve integrated by daylightFraction. Split at changes
// between charging, discharging and clipping so one can't mask another.
function solarCrossings(dailyWh, daylight, levels) {
  const peak = dailyWh * Math.PI / (2 * daylight);
  const times = [];
  for (const watts of new Set(levels)) {
    if (watts <= 0 || watts >= peak) continue;
    const fromNoon = Math.acos(watts / peak) * daylight / Math.PI;
    times.push(12 - fromNoon, 12 + fromNoon);
  }
  return times;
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
    ? temperatureCapacity(config.batteryTempF, config.chemistry)
    : config.batteryTempCapacityPct / 100;
  return temperatureFactor * config.healthPct / 100;
}

function canCharge(config) {
  return (config.chemistry === 'agm' || config.batteryTempF >= (config.chargeCutoffF ?? -Infinity))
    && config.batteryTempF <= (config.chargeMaxTempF ?? Infinity);
}

export function canDischarge(config) {
  return config.batteryTempF >= (config.dischargeMinTempF ?? -Infinity)
    && config.batteryTempF <= (config.dischargeMaxTempF ?? Infinity);
}

// Approximate AGM rate losses above C20. Do not credit extra capacity below C20.
function rateFactor(config, watts, capacityWh) {
  if (config.chemistry !== 'agm' || capacityWh <= 0) return 1;
  return Math.max(1, 20 * watts / capacityWh) ** ((config.peukertExponent ?? 1.25) - 1);
}

export function backupDemand(config, profile, batteryAh, days) {
  const capacity = batteryAh * config.nominalVoltage * batteryCapacityFactor(config);
  const fullDays = Math.floor(days);
  const remainder = (days - fullDays) * 24;
  let total = 0;
  for (const { start, end, watts } of profile.segments) {
    const hours = (end - start) * fullDays + clamp(remainder - start, 0, end - start);
    total += watts * hours * rateFactor(config, watts, capacity);
  }
  return total;
}

export function backupRuntime(config, profile, capacityWh, availableWh) {
  if (config.chemistry !== 'agm') return timeToReserveWithoutCharging(profile, availableWh);
  const segments = profile.segments.map(s => ({...s, watts: s.watts * rateFactor(config, s.watts, capacityWh)}));
  return timeToReserveWithoutCharging({segments, dailyWh: backupDemand(config, profile, config.batteryAh, 1)}, availableWh);
}

export function backupCurrentLimited(config, profile) {
  const continuous = config.nominalVoltage * (config.maxDischargeAmps ?? Infinity);
  const surge = config.nominalVoltage * (config.batterySurgeAmps ?? config.maxDischargeAmps ?? Infinity);
  return profile.continuousBatteryWatts > continuous + EPSILON || profile.peakBatteryWatts > surge + EPSILON ||
    (profile.peakBatteryWatts > continuous && config.startupSeconds != null && config.surgeRatingSeconds != null &&
      config.startupSeconds > config.surgeRatingSeconds);
}

export function sizeBackup(config, profile, days, usableWhPerAh) {
  if (!profile.dailyWh) return 0;
  if (usableWhPerAh <= 0 || !canDischarge(config) || backupCurrentLimited(config, profile)) return Infinity;
  const enough = ah => ah * usableWhPerAh + EPSILON >= backupDemand(config, profile, ah, days);
  if (!enough(MAX_BANK_AH)) return Infinity;
  let low = 0, high = MAX_BANK_AH;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (enough(mid)) high = mid; else low = mid;
  }
  return high;
}

// The label can specify a current or a power rating. A second watt rating
// caps the output even when the selected charging voltage would imply more.
export function chargerOutput(charger, chargeVoltage) {
  const amps = charger.outputAmps ?? Number((charger.powerWatts / chargeVoltage).toPrecision(15));
  const watts = charger.outputAmps == null ? charger.powerWatts : Number((amps * chargeVoltage).toPrecision(15));
  const inputCap = charger.example === 'renogy40' ? RENOGY_40.inputWatts * RENOGY_40.efficiency : Infinity;
  return { amps, watts, outputWatts: Math.min(watts, charger.maxOutputWatts ?? Infinity, inputCap) };
}

export function availableDriveWatts(config) {
  return Math.min(config.alternatorWatts, (config.vehicleMaxWatts ?? Infinity) * (config.alternatorEfficiency ?? 1));
}

export function prepareTrip(config, profile, days) {
  const sourcesEnabled = canCharge(config) || config.powerLoadsDuringLockout;
  const driveWatts = availableDriveWatts(config);
  const panelWatts = config.solarWatts * config.solarEfficiency;
  const controllerWatts = config.solarChargerAmps * config.chargeVoltage;
  const daylight = config.daylightHours ?? 12;
  const sunWindow = [[12 - daylight / 2, 12 + daylight / 2]];
  const loadSegments = profile.segments ?? profile.hourlyWh.map((watts, start) => ({ start, end: start + 1, watts }));
  const loadWindows = loadSegments.map(({ start, end }) => [start, end]);
  return days.map((day, index) => {
    const daySolarWh = sourcesEnabled && daylight > 0 ? panelWatts * config.sunHours * day.solarFactor : 0;
    const driving = sourcesEnabled && driveWatts > 0 ? sourceWindows(days, index, 'drive', 10) : [];
    const shore = sourcesEnabled && config.shoreAmps > 0 ? sourceWindows(days, index, 'shore', 18) : [];
    const solar = daySolarWh > 0 ? sunWindow : [];
    const crossings = solar.length && day.solarLevels
      ? solarCrossings(daySolarWh, daylight, [...day.solarLevels, panelWatts, controllerWatts]) : [];
    const boundaries = timeBoundaries(solar.length ? (config.solarStepHours ?? 0.25) : 1,
      solar, crossings, driving, shore, loadWindows);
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
        runningWatts: loadSegments[loadIndex].batteryRunning ?? loadSegments[loadIndex].watts,
        peakWatts: loadSegments[loadIndex].batteryPeak ?? loadSegments[loadIndex].watts,
        panelClippedWh: rawSolarWh - panelWh, controllerClippedWh: panelWh - solarWh,
        alternatorWh: isActive(driving, start) ? driveWatts * duration : 0,
        shoreWh: isActive(shore, start) ? config.shoreAmps * config.chargeVoltage * duration : 0
      };
    });
  });
}

// Integrate a linear current ceiling from the taper threshold to 10% of
// the charge-current limit at full. A weak source may never reach that ceiling.
function acceptedCharge(inputWh, hours, efficiency, roomWh, capacityWh, limitW, taperPct) {
  if (!inputWh || !roomWh) return 0;
  const normal = Math.min(inputWh * efficiency, roomWh);
  if (taperPct == null || taperPct >= 100 || inputWh <= limitW * hours * 0.1) return normal;
  const slope = 0.9 * limitW / (capacityWh * (1 - taperPct / 100));
  const offset = 0.1 * limitW / slope;
  const crossover = inputWh / hours / slope - offset;
  const linear = Math.max(0, roomWh - crossover);
  if (linear >= normal) return normal;
  const taperedHours = hours * (1 - linear / (inputWh * efficiency));
  return Math.min(normal, linear - (roomWh - linear + offset) * Math.expm1(-slope * efficiency * taperedHours));
}

// An adapter can add generation that doesn't use one of the built-in schedules.
function generation(segment) {
  return segment.solarWh + segment.alternatorWh + segment.shoreWh + (segment.otherWh ?? 0);
}

export function currentDemand(flow, voltage) {
  let running = 0, peak = 0, hour = 0;
  for (const day of flow) for (const s of day) {
    const supplied = generation(s) / s.duration;
    const amps = (s.runningWatts - supplied) / voltage;
    if (amps > running) { running = amps; hour = s.start; }
    peak = Math.max(peak, (s.peakWatts - supplied) / voltage);
  }
  return { running, peak, hour };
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
  // Recompute the chemistry limit for every bank tried during sizing.
  const rateLimitAmps = config.maxChargeRate == null ? Infinity
    : config.maxChargeRate * capacityWh / config.nominalVoltage;
  const chargeLimitAmps = chargeAllowed ? Math.min(config.maxChargeAmps, rateLimitAmps) : 0;
  const maxChargeWatts = chargeAllowed ? chargeLimitAmps * config.chargeVoltage : 0;
  const dischargeAllowed = canDischarge(config);
  const maxDischargeWatts = dischargeAllowed ? (config.maxDischargeAmps ?? Infinity) * config.nominalVoltage : 0;
  let rateLossWh = 0;
  const energyEfficiency = config.chargeEfficiency ?? (STORAGE_EFFICIENCY_PCT[config.chemistry] ?? 92) / 100;
  // Input Wh use charging voltage, while stored Wh use nominal voltage.
  // Credit at most one stored Ah per incoming Ah. Use the tighter limit
  // once, including during taper and when accounting for charging losses.
  const chargeEfficiency = Math.min(energyEfficiency, config.nominalVoltage / config.chargeVoltage);
  const soc = wh => capacityWh ? wh / capacityWh * 100 : 0;
  const samples = record ? [{ hour: 0, socPct: soc(startWh) }] : null;
  const daily = record ? [] : null;

  if (!record && firstReserveHour != null) return false;
  for (const [index, segments] of flow.entries()) {
    const dayStartWh = storedWh;
    const summary = record ? {
      day: index + 1, minimumSocPct: soc(storedWh), rateLossWh: 0, loadWh: 0, solarWh: 0, alternatorWh: 0, shoreWh: 0, directWh: 0, acceptedWh: 0,
      curtailedWh: 0, unservedWh: 0, currentLimitedWh: 0, depletedWh: 0, panelClippedWh: 0, controllerClippedWh: 0
    } : null;
    for (const segment of segments) {
      const { start, end, duration, loadWh, solarWh, alternatorWh, shoreWh } = segment;
      const generationWh = generation(segment);
      const directWh = Math.min(generationWh, loadWh);
      const surplusWh = generationWh - directWh;
      const availableChargeWh = Math.min(surplusWh, maxChargeWatts * duration);
      const chargedWh = acceptedCharge(availableChargeWh, duration, chargeEfficiency, capacityWh - storedWh,
        capacityWh, maxChargeWatts, config.taperStartPct);
      const chargeInputWh = chargedWh / chargeEfficiency;
      const deficitWh = loadWh - directWh;
      const dischargeRequestWh = Math.min(deficitWh, maxDischargeWatts * duration);
      const factor = rateFactor(config, dischargeRequestWh / duration, capacityWh);
      const dischargedWh = Math.min(storedWh / factor, dischargeRequestWh);
      const rateLoss = dischargedWh * (factor - 1);
      const missingWh = deficitWh - dischargedWh;
      const previousWh = storedWh;
      storedWh = clamp(storedWh + chargedWh - dischargedWh - rateLoss, 0, capacityWh);
      unservedWh += missingWh;
      if (!record) {
        if (storedWh < reserveWh - EPSILON || unservedWh >= EPSILON) return false;
        continue;
      }

      minimumWh = Math.min(minimumWh, storedWh);
      summary.minimumSocPct = Math.min(summary.minimumSocPct, soc(storedWh));
      summary.rateLossWh += rateLoss;
      rateLossWh += rateLoss;
      if (firstReserveHour == null && storedWh < reserveWh - EPSILON) {
        const fractionToReserve = clamp((previousWh - reserveWh) / (dischargeRequestWh * factor), 0, 1);
        firstReserveHour = start + duration * fractionToReserve;
      }
      const wastedWh = Math.max(0, surplusWh - chargeInputWh);
      curtailedWh += wastedWh;
      chargeLossWh += chargeInputWh - chargedWh;
      summary.loadWh += loadWh;
      summary.solarWh += solarWh;
      summary.alternatorWh += alternatorWh;
      summary.shoreWh += shoreWh;
      if (segment.otherWh != null) summary.otherWh = (summary.otherWh ?? 0) + segment.otherWh;
      summary.directWh += directWh;
      summary.acceptedWh += chargedWh;
      summary.curtailedWh += wastedWh;
      summary.unservedWh += missingWh;
      summary.currentLimitedWh += deficitWh - dischargeRequestWh;
      summary.depletedWh += dischargeRequestWh - dischargedWh;
      summary.panelClippedWh += segment.panelClippedWh;
      summary.controllerClippedWh += segment.controllerClippedWh;
      if (previousWh > 0 && dischargeRequestWh * factor > previousWh) {
        samples.push({ hour: start + duration * previousWh / (dischargeRequestWh * factor), socPct: 0 });
      }
      if (previousWh < capacityWh && storedWh === capacityWh && availableChargeWh > chargeInputWh && !(config.taperStartPct < 100)) {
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
    minimumSocPct: soc(minimumWh), firstReserveHour, unservedWh, curtailedWh, chargeLossWh, chargeAllowed, chargeEfficiency,
    chargeLimitAmps, dischargeAllowed, rateLossWh, hasUnservedLoad, passes: firstReserveHour == null && !hasUnservedLoad
  };
}

export function simulateTrip(config, profile, days, flow = prepareTrip(config, profile, days)) {
  return runTrip(config, flow, true);
}

// An initially full battery can coast through a short trip. To see if a
// schedule can repeat, try the lowest starting charge that serves every
// load and maintains reserve. Starting higher can only reduce the net gain
// (less room to charge, more taper). Include any overnight drive carry-in.
function canRepeat(config, flow) {
  const reserve = Math.max(config.reservePct, 100 - config.dod * 100);
  const passes = startSocPct => runTrip({ ...config, startSocPct }, flow);
  if (passes(reserve)) return true;
  // Resolve the starting charge to the same Wh tolerance used below.
  // A cycle that exactly reaches reserve can have just one valid start.
  const whPerPoint = config.batteryAh * config.nominalVoltage * batteryCapacityFactor(config) / 100;
  let low = reserve, high = 100;
  while ((high - low) * whPerPoint > EPSILON) {
    const mid = (low + high) / 2;
    if (mid === low || mid === high) break;
    if (passes(mid)) high = mid;
    else low = mid;
  }
  const cycle = runTrip({ ...config, startSocPct: high }, flow, true);
  return cycle.passes && cycle.storedWh + EPSILON >= cycle.startWh;
}

export function drivingSchedule(days, minutes) {
  return days.map(day => ({ ...day, shoreHours: 0, driveHours: minutes / 60 }));
}

export function drivingTrial(config, profile, days, minutes) {
  const system = { ...config, solarWatts: 0, shoreAmps: 0 };
  const schedule = drivingSchedule(days, minutes);
  const flow = prepareTrip(system, profile, schedule);
  const trip = simulateTrip(system, profile, schedule, flow);
  const current = currentDemand(flow, system.nominalVoltage);
  const overCurrent = current.running > system.maxDischargeAmps + EPSILON ||
    current.peak > (system.batterySurgeAmps ?? system.maxDischargeAmps) + EPSILON ||
    (current.peak > system.maxDischargeAmps && system.surgeRatingSeconds != null && system.startupSeconds > system.surgeRatingSeconds);
  return { trip, flow, schedule, overCurrent, passes: trip.passes && !overCurrent && trip.dischargeAllowed };
}

// Search whole five-minute increments using the same load windows, charger
// limits and battery model as the main forecast. Longer drives contain the
// windows of shorter drives, so a passing schedule bounds the search.
export function drivingTargets(config, profile, days) {
  const system = { ...config, solarWatts: 0, shoreAmps: 0 };
  const search = (passes, min = 0) => {
    let low = min / 5, high = 24 * 12;
    if (!passes(high * 5)) return null;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (passes(mid * 5)) high = mid;
      else low = mid + 1;
    }
    return low * 5;
  };
  const tripMinutes = search(minutes => drivingTrial(system, profile, days, minutes).passes);
  if (tripMinutes == null) return { tripMinutes, dailyMinutes: null };
  const dailyMinutes = search(minutes => {
    const schedule = drivingSchedule(days, minutes);
    const flow = prepareTrip(system, profile, [schedule.at(-1), ...schedule]).slice(1);
    return canRepeat(system, flow);
  }, tripMinutes);
  return { tripMinutes, dailyMinutes };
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
  if (payload.type === 'sailboat-power-plan') {
    throw new Error('This is a sailing plan. Open it in the Sailboat Power Planner.');
  }
  if (payload.type === 'race-power-budget') {
    throw new Error('This is a race budget. Use Open file in the Sailboat Power Planner’s race report.');
  }
  if (payload.version != null && ![1, 2].includes(payload.version)) throw new Error('This plan version is not supported.');
  const finite = (value, min, max, path) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error(`${path} must be a number from ${min} to ${max}.`);
  };
  const visit = (value, path = '') => {
    if (value == null) {
      if (['customWatts', 'customDutyFactor', 'measuredWh', 'lightType', 'surgeWatts', 'nightTempF',
        'inverterSurgeWatts', 'batteryTempCapacityPct', 'chargeMaxTempF', 'chargeEfficiencyPct', 'elevationFt',
        'vehicleMaxWatts', 'batterySurgeAmps', 'surgeRatingSeconds', 'startupSeconds'].includes(path.split('.').at(-1))) return;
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
  const groups = ['solar', 'alternator', 'fridge', 'battery', 'loads', 'trip'];
  for (const key of groups) {
    if (payload.defaults?.[key] !== undefined && (typeof payload.defaults[key] !== 'object' || Array.isArray(payload.defaults[key]))) throw new Error(`${key} must be an object.`);
  }
  const ranges = { temperatureBaselineF: [-40, 130], panelSystemEfficiencyPct: [1, 100], alternatorEfficiencyPct: [1, 100], inverterEfficiencyPct: [1, 100], dcEfficiencyPct: [1, 100], inverterIdleWatts: [0, 1000], baseSunHours: [0, 12], ledWatts: [0, 5000], halogenWatts: [0, 5000], fridgeDutyFactor: [0, 1], fridgeReferenceAmbientF: [MIN_FRIDGE_TEMP_F, MAX_FRIDGE_TEMP_F], fridgeClimateLookbackYears: [3, 30], fridgeDayWeight: [0, 1], fridgeWarmSlope: [0, 0.1], fridgeCoolSlope: [0, 0.1] };
  // Partial and legacy plans are supported. Unrelated JSON must not clear an
  // active scenario just because it has a section named "defaults".
  const components = ['batteryAh', 'solarWatts', 'solarChargerAmps', 'alternatorWatts', 'shoreAmps', 'inverterWatts'];
  if (payload.componentMode == null && payload.defaults?.customLoads == null &&
      !groups.some(key => Object.keys(payload.defaults?.[key] ?? {}).length) &&
      ![...Object.keys(ranges), 'exposureMultipliers', 'pvWattsApiKey'].some(key => payload.assumptions?.[key] != null) &&
      !components.some(key => payload.componentTiers?.[key] != null || payload.manualComponents?.[key] != null)) {
    throw new Error('Choose a plan exported from the Vanlife Power Planner.');
  }
  for (const [key, bounds] of Object.entries(ranges)) if (payload.assumptions?.[key] != null) finite(payload.assumptions[key], ...bounds, `assumptions.${key}`);
  const exposure = payload.assumptions?.exposureMultipliers;
  if (exposure !== undefined && (typeof exposure !== 'object' || Array.isArray(exposure))) throw new Error('exposureMultipliers must be an object.');
  for (const [key, value] of Object.entries(exposure ?? {})) finite(value, 0, 1.2, `exposureMultipliers.${key}`);
  for (const [key, tiers] of Object.entries(payload.componentTiers ?? {})) {
    if (!Array.isArray(tiers) || !tiers.length || tiers.length > 100) throw new Error(`${key} must contain component sizes.`);
    tiers.forEach(value => finite(value, 1, 100000, key));
  }
  const trip = payload.defaults?.trip;
  const charger = payload.defaults?.alternator;
  const amps = charger?.outputAmps;
  // A voltage change can push a switched-off charger's equivalent wattage
  // above the input limit. Keep its amp rating until the user turns it on.
  const inactiveAmps = charger?.enabled === false && amps != null;
  const maxWatts = inactiveAmps && trip?.chargeVoltage != null
    ? Math.max(MAX_CHARGER_WATTS, amps * trip.chargeVoltage + EPSILON) : MAX_CHARGER_WATTS;
  const rules = {
    solar: { watts: [0, 20000], efficiencyPct: [1, 100], averageTempF: [MIN_FRIDGE_TEMP_F, MAX_FRIDGE_TEMP_F] },
    alternator: { powerWatts: [0, maxWatts], outputAmps: [0, MAX_CHARGER_WATTS], maxOutputWatts: [0, MAX_CHARGER_WATTS], driveHoursDay: [0, 24] },
    fridge: { averageTempF: [MIN_FRIDGE_TEMP_F, MAX_FRIDGE_TEMP_F], nightTempF: [MIN_FRIDGE_TEMP_F, MAX_FRIDGE_TEMP_F] },
    battery: { autonomyDays: [1, 30], installedAh: [1, MAX_BANK_AH], voltage: [12, 24] },
    trip: { days: [1, 30], startSocPct: [0, 100], reservePct: [0, 99], batteryTempF: [-40, 130], healthPct: [10, 100], nominalVoltage: [1, 60], chargeVoltage: [1, 60], maxChargeAmps: [0, 1000], maxDischargeAmps: [0, 2000], chargeCutoffF: [-40, 130], daylightHours: [0, 24], inverterOnHours: [0, 24], shoreAmps: [0, 200], roofSolarMax: [0, 20000] }
  };
  for (const [section, fields] of Object.entries(rules)) for (const [key, bounds] of Object.entries(fields)) {
    if (payload.defaults?.[section]?.[key] != null) finite(payload.defaults[section][key], ...bounds, `${section}.${key}`);
  }
  if (charger?.example !== undefined && (charger.example !== 'renogy40' ||
      ![10, 20, 30, 40].includes(charger.outputAmps) || charger.maxOutputWatts !== RENOGY_40.outputWatts)) {
    throw new Error('Check the example charger rating and power limit.');
  }
  if (!inactiveAmps && amps != null && trip?.chargeVoltage != null && amps * trip.chargeVoltage > MAX_CHARGER_WATTS + EPSILON) {
    throw new Error(`DC-DC output at the selected charging voltage exceeds ${MAX_CHARGER_WATTS} W.`);
  }
  const optionalTripNumbers = {
    batteryTempCapacityPct: [0, 100], chargeMaxTempF: [-40, 130],
    chargeEfficiencyPct: [1, 100], inverterSurgeWatts: [0, 30000],
    batterySurgeAmps: [0, 10000], surgeRatingSeconds: [0, 3600], startupSeconds: [0, 3600],
    dischargeMinTempF: [-100, 150], dischargeMaxTempF: [-100, 180],
    peukertExponent: [1, 1.5], taperStartPct: [0, 100], vehicleMaxWatts: [0, 50000], interiorOffsetF: [-60, 80]
  };
  for (const [key, bounds] of Object.entries(optionalTripNumbers)) {
    if (trip?.[key] != null) finite(trip[key], ...bounds, `trip.${key}`);
  }
  for (const key of ['powerLoadsDuringLockout', 'autoDaylight', 'nmcVerified', 'linkClimate']) {
    if (trip?.[key] !== undefined && typeof trip[key] !== 'boolean') throw new Error('Invalid trip option ' + key);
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
