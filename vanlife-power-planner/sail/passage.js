import { buildLoadProfile, prepareTrip, simulateTrip, sizeBatteryForTrip, MAX_BANK_AH } from '../model.js?v=20261221-sail';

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

// Repeat the daily schedule from departure to landfall. Use the same daylight
// and load windows for the forecast and for each alternative solar array.
function passageFlow(config, profile, plan) {
  const [day] = prepareTrip(config, profile, [{ solarFactor: 1 }]);
  const duration = plan.days * 24 + plan.hours;
  const otherWatts = plan.wind + plan.hydro;
  const flow = [];
  for (let midnight = -plan.departure; midnight < duration; midnight += 24) {
    const segments = [];
    for (const segment of day) {
      const start = midnight + segment.start;
      if (start < 0 || start >= duration) continue;
      segments.push({ ...segment, start, end: midnight + segment.end, otherWh: otherWatts * segment.duration });
    }
    flow.push(segments);
  }
  return flow;
}

// Search total panel watts, not average daily energy. More panels cannot
// rescue a bank that runs short before sunrise, even with plenty of sun later.
function solarTarget(config, profile, plan) {
  if (!config.sunHours || !config.solarEfficiency) return null;
  const step = 50;
  let low = Math.floor(config.solarWatts / step);
  let high = 10000 / step;
  const coversTrip = steps => {
    const trial = { ...config, solarWatts: steps * step };
    return simulateTrip(trial, profile, [], passageFlow(trial, profile, plan)).passes;
  };
  if (low >= high || !coversTrip(high)) return null;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (coversTrip(mid)) high = mid;
    else low = mid;
  }
  return high * step;
}

export function planPassage(plan, gear) {
  const { days, hours, departure, chemistry, voltage, batteryAh, startSocPct, reservePct } = plan;
  const duration = days * 24 + hours;
  const lithium = chemistry === 'lifepo4';
  const nominalVoltage = (lithium ? 12.8 : 12) * (voltage / 12);
  const config = {
    batteryAh, nominalVoltage, chemistry, startSocPct, reservePct, dod: lithium ? 0.9 : 0.5,
    healthPct: 100, batteryTempCapacityPct: 100, batteryTempF: 77,
    chargeVoltage: nominalVoltage, maxChargeAmps: Infinity, solarChargerAmps: Infinity,
    solarWatts: plan.solar ? plan.panels : 0, solarEfficiency: plan.yieldPct / 100,
    sunHours: plan.sunHours, daylightHours: 12, alternatorWatts: 0, shoreAmps: 0
  };
  const loads = gear.filter(load => load.enabled);
  const entries = loads.map(load => {
    const runtime = hoursOn(load, departure, duration);
    const standby = load.id === 'iridium' && load.standby ? 5 : 0;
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
  const loadWh = trip.daily.reduce((total, day) => total + day.loadWh, 0);
  const solarWh = trip.daily.reduce((total, day) => total + day.solarWh, 0);
  const generatedWh = solarWh + (plan.wind + plan.hydro) * duration;
  const usedWh = trip.daily.reduce((total, day) => total + day.directWh + day.acceptedWh, 0);
  // Reuse the identical schedule for a no-generation comparison, including
  // any part of a run that straddles the beginning or end of the sail.
  const batteryOnlyAh = generatedWh > 0
    ? sizeBatteryForTrip(config, profile, [], MAX_BANK_AH,
        flow.map(day => day.map(s => ({ ...s, solarWh: 0, otherWh: 0 })))).value
    : required.value;
  const arrival = trip.samples.at(-1).socPct;
  const lowest = trip.samples.find(point => point.socPct === trip.minimumSocPct);
  return {
    duration, nominalVoltage, entries, dailyWh: profile.dailyWh, loadWh, solarWh, generatedWh,
    usedWh, trip, requiredAh: required.value, batteryOnlyAh, arrival, lowHour: lowest.hour,
    fullChargeEnough, suggestedSolarW
  };
}
