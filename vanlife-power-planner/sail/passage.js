import { buildLoadProfile, prepareTrip, simulateTrip, sizeBatteryForTrip, MAX_BANK_AH } from '../model.js?v=passage-limits';

function device(id, name, watts, hours, enabled = true) {
  return { id, name, watts, hours, startHour: null, enabled };
}

// Estimates at the house bank. Intermittent devices use an average over their on-time.
export const equipment = {
  radio: [
    device('mini', 'Starlink Mini', 30, 2),
    device('standard', 'Starlink Standard 4', 90, 2, false),
    { ...device('iridium', 'Iridium GO! exec', 15, 0.5, false), standby: false },
    device('vhf', 'VHF radio · listening', 5, 24),
    device('talk', 'VHF · extra draw while transmitting', 65, 0.1, false)
  ],
  nav: [
    device('pilot', 'Autopilot', 24, 18),
    device('plotter', 'Chartplotter / GPS', 16, 24),
    device('instruments', 'Wind, speed & depth', 5, 24),
    device('ais', 'AIS transponder', 5, 24),
    device('lights', 'LED navigation lights', 4, 12),
    device('radar', 'Radar', 17, 4, false)
  ],
  cabin: [
    device('fridge', 'Fridge · cycle average', 18, 24),
    device('cabin', 'LED cabin lights', 6, 4),
    device('phone', 'Phone / tablet charging', 12, 2),
    device('laptop', 'Laptop', 55, 3, false),
    device('fan', 'Cabin fans', 8, 8, false),
    device('inverter', 'Inverter · idle draw', 8, 6, false)
  ],
  water: [
    device('fresh', 'Freshwater pump', 48, 0.25),
    device('bilge', 'Bilge pump', 60, 0.1, false),
    device('maker', 'Watermaker', 180, 2, false)
  ]
};

// The original form autosaved a suggested start for every device, even untouched
// ones. Keep times that differ from those suggestions, including midnight.
const originalStarts = {
  mini: 10, standard: 10, iridium: 9, vhf: 8, talk: 9, pilot: 14, plotter: 8,
  instruments: 8, ais: 8, lights: 18, radar: 20, fridge: 8, cabin: 18,
  phone: 10, laptop: 10, fan: 21, inverter: 8, fresh: 12, bilge: 8, maker: 11
};

export function savedGear(saved) {
  if (!Array.isArray(saved?.gear)) return [];
  if (saved.version >= 2) return saved.gear;
  return saved.gear.map(load => {
    const suggestion = originalStarts[load?.id] ?? saved.plan?.departure;
    return load && load.startHour === suggestion ? { ...load, startHour: null } : load;
  });
}

// Flexible use is a daily average. A specific start runs one repeating block,
// including any part of that block already underway at departure.
export function hoursOn(load, departure, duration) {
  if (load.startHour == null) return duration * load.hours / 24;
  const elapsed = (departure - load.startHour + 24) % 24;
  const cumulative = t => Math.floor(t / 24) * load.hours + Math.min(t % 24, load.hours);
  return cumulative(elapsed + duration) - cumulative(elapsed);
}

// A sensitivity check, not a prediction of the weather. Apply the generation
// factor to delivered power (after the solar controller), before loads/storage.
export const marginCase = { draw: 1.2, supply: 0.5 };

// Repeat the daily schedule from departure to landfall. Split exactly where
// sunlight starts/stops covering demand, even in the first minutes after dawn.
function passageFlow(config, profile, plan, { draw = 1, supply = 1 } = {}) {
  const duration = plan.days * 24 + plan.hours;
  const otherWatts = plan.wind + plan.hydro;
  const solarLevels = profile.segments.map(s => s.watts * draw / supply - otherWatts);
  const run = config.alternatorWatts > 0;
  if (run) solarLevels.push(...solarLevels.map(level => level - config.alternatorWatts));
  const schedule = { solarFactor: 1, solarLevels, driveStartHour: config.runStart, driveHours: config.runHours };
  // Include a previous day's run so a daily charge session can cross midnight.
  const day = run ? prepareTrip(config, profile, [schedule, schedule])[1]
    : prepareTrip(config, profile, [schedule])[0];
  const offset = run ? 24 : 0;
  const flow = [];
  for (let midnight = -plan.departure; midnight < duration; midnight += 24) {
    const segments = [];
    for (const segment of day) {
      const start = midnight + segment.start - offset;
      if (start < 0 || start >= duration) continue;
      segments.push({
        ...segment, start, end: midnight + segment.end - offset, loadWh: segment.loadWh * draw,
        solarWh: segment.solarWh * supply, alternatorWh: segment.alternatorWh * supply,
        otherWh: otherWatts * segment.duration * supply
      });
    }
    flow.push(segments);
  }
  return flow;
}

// Search total panel watts, not average daily energy. More panels cannot
// rescue a bank that runs short before sunrise, even with plenty of sun later.
function solarTarget(config, profile, plan, scenario) {
  if (!config.sunHours || !config.solarEfficiency) return null;
  const step = 50;
  let low = Math.floor(config.solarWatts / step);
  let high = 10000 / step;
  const coversTrip = steps => {
    const trial = { ...config, solarWatts: steps * step };
    return simulateTrip(trial, profile, [], passageFlow(trial, profile, plan, scenario)).passes;
  };
  if (low >= high || !coversTrip(high)) return null;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (coversTrip(mid)) high = mid;
    else low = mid;
  }
  return high * step;
}

export function planPassage(plan, gear, run = null) {
  const { days, hours, departure, chemistry, voltage, batteryAh, startSocPct, reservePct } = plan;
  const duration = days * 24 + hours;
  const lithium = chemistry === 'lifepo4';
  const nominalVoltage = (lithium ? 12.8 : 12) * (voltage / 12);
  const config = {
    batteryAh, nominalVoltage, chemistry, startSocPct, reservePct, dod: lithium ? 0.9 : 0.5,
    healthPct: plan.capacityPct ?? 100, batteryTempCapacityPct: 100, batteryTempF: 77,
    // Use a conservative fixed charging voltage for converting delivered Wh
    // to Ah. The battery's rate limit scales with each candidate's capacity.
    chargeVoltage: (lithium ? 14.2 : 14.4) * (voltage / 12),
    maxChargeRate: lithium ? 0.5 : 0.2, taperStartPct: lithium ? 95 : 80,
    maxChargeAmps: plan.maxChargeAmps ?? Infinity, solarChargerAmps: plan.solarChargerAmps ?? Infinity,
    solarStepHours: 1 / 12,
    solarWatts: plan.solar ? plan.panels : 0, solarEfficiency: plan.yieldPct / 100,
    sunHours: plan.sunHours, daylightHours: 12, shoreAmps: 0,
    alternatorWatts: run?.watts ?? 0, runHours: run?.hours, runStart: run?.start
  };
  const loads = gear.filter(load => load.enabled);
  let extraFlexibleWh = 0;
  const entries = loads.map(load => {
    const runtime = hoursOn(load, departure, duration);
    const standby = load.id === 'iridium' && load.standby ? 5 : 0;
    // A pro-rated partial day may omit most of a short daily session. Bound
    // the extra use if every untimed load overlaps as much as possible.
    if (load.startHour == null && hours) {
      const activeHours = load.watts >= standby ? load.hours : 24 - load.hours;
      extraFlexibleWh += Math.abs(load.watts - standby) *
        (Math.min(activeHours, hours) - activeHours * hours / 24);
    }
    return {
      id: load.id, name: load.name, runtime,
      wh: load.watts * runtime + standby * (duration - runtime)
    };
  });
  const iridium = loads.find(load => load.id === 'iridium');
  if (iridium?.standby) {
    loads.push({
      ...device('standby', 'Iridium standby', 5, 24 - iridium.hours),
      startHour: iridium.startHour == null ? null : (iridium.startHour + iridium.hours) % 24
    });
  }
  const profile = buildLoadProfile(loads.map(load => load.startHour == null
    ? { ...load, hours: 24, dutyFactor: load.hours / 24 }
    : load));
  const flow = passageFlow(config, profile, plan);
  const trip = simulateTrip(config, profile, [], flow);
  const fullChargeEnough = !trip.passes && startSocPct < 100 &&
    simulateTrip({ ...config, startSocPct: 100 }, profile, [], flow).passes;
  const suggestedSolarW = !trip.passes && !fullChargeEnough && startSocPct > trip.reservePct
    ? solarTarget(config, profile, plan) : null;
  const required = sizeBatteryForTrip(config, profile, [], MAX_BANK_AH, flow);
  const loadWh = entries.reduce((total, item) => total + item.wh, 0);
  const solarWh = trip.daily.reduce((total, day) => total + day.solarWh, 0);
  const alternatorWh = trip.daily.reduce((sum, day) => sum + day.alternatorWh, 0);
  const generatedWh = solarWh + alternatorWh + (plan.wind + plan.hydro) * duration;
  const usedWh = trip.daily.reduce((total, day) => total + day.directWh + day.acceptedWh, 0);
  // Reuse the identical schedule for a no-generation comparison, including
  // any part of a run that straddles the beginning or end of the sail.
  const batteryOnlyAh = generatedWh > 0
    ? sizeBatteryForTrip(config, profile, [], MAX_BANK_AH,
        flow.map(day => day.map(s => ({ ...s, solarWh: 0, alternatorWh: 0, otherWh: 0 })))).value
    : required.value;
  const marginFlow = passageFlow(config, profile, plan, marginCase);
  const marginTrip = simulateTrip(config, profile, [], marginFlow);
  const margin = {
    trip: marginTrip,
    requiredAh: sizeBatteryForTrip(config, profile, [], MAX_BANK_AH, marginFlow).value,
    suggestedSolarW: solarWh > 0 && !marginTrip.passes && startSocPct > trip.reservePct
      ? solarTarget(config, profile, plan, marginCase) : null
  };
  const arrival = trip.samples.at(-1).socPct;
  const lowest = trip.samples.find(point => point.socPct === trip.minimumSocPct);
  return {
    duration, nominalVoltage, entries, dailyWh: profile.dailyWh, loadWh, solarWh, alternatorWh, generatedWh,
    usedWh, trip, requiredAh: required.value, batteryOnlyAh, arrival, lowHour: lowest.hour,
    fullChargeEnough, suggestedSolarW, margin, extraFlexibleWh
  };
}
