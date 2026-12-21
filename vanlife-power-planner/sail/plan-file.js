import { equipment } from './passage.js?v=passage-limits';

const builtins = new Map(Object.values(equipment).flat().map(item => [item.id, item]));
export const maxFileBytes = 150000;
const maxLinkLength = 16000;

const within = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
const whole = (n, min, max) => Number.isInteger(n) && within(n, min, max);
const optional = (n, max) => n === null || within(n, 0, max);

export function sailingPlan(plan, gear) {
  return { type: 'sailboat-power-plan', version: 2, plan, gear };
}

// Validate the entire incoming file or link before touching the current inputs.
export function readPlan(data) {
  const p = data?.plan;
  if (data?.type !== 'sailboat-power-plan' || data.version !== 2 || !p || !Array.isArray(data.gear)) {
    throw new Error('Choose a file exported from the sailboat planner.');
  }
  if (!whole(p.days, 0, 90) || !whole(p.hours, 0, 23) || !(p.days || p.hours) ||
      !whole(p.departure, 0, 23) || ![12, 24, 48].includes(p.voltage) ||
      !['lifepo4', 'agm'].includes(p.chemistry) || !whole(p.batteryAh, 1, 20000) ||
      !whole(p.startSocPct, 0, 100) || !whole(p.reservePct, 0, 100) ||
      !whole(p.capacityPct, 1, 100) || !optional(p.maxChargeAmps, 10000) ||
      typeof p.solar !== 'boolean' || !whole(p.panels, 0, 10000) ||
      !within(p.sunHours, 0, 12) || !whole(p.yieldPct, 0, 100) ||
      !optional(p.solarChargerAmps, 5000) || !within(p.wind, 0, 5000) || !within(p.hydro, 0, 5000)) {
    throw new Error('Check the passage, battery and charging settings in the file.');
  }
  const seen = new Set();
  for (const load of data.gear) {
    const id = load?.id;
    const custom = typeof id === 'string' && /^custom-\d+$/.test(id);
    if ((!builtins.has(id) && !custom) || seen.has(id) ||
        (custom && (typeof load.name !== 'string' || !load.name.trim() || load.name.length > 60)) ||
        typeof load.enabled !== 'boolean' || !within(load.watts, 0, 20000) ||
        !within(load.hours, 0, 24) || !(load.startHour === null || whole(load.startHour, 0, 23)) ||
        (id === 'iridium' && typeof load.standby !== 'boolean')) {
      throw new Error('Check the equipment settings in the file.');
    }
    seen.add(id);
  }
  for (const id of builtins.keys()) {
    if (!seen.has(id)) throw new Error('The sailing gear list is incomplete.');
  }
  return data;
}

// Short rows keep typical URLs small. Synchronous encoding lets Safari copy
// directly in the button's click handler, while the user gesture is active.
export function encodePlan(data) {
  const gear = data.gear.map(({ id, enabled, watts, hours, startHour, standby, name }) =>
    [id, enabled, watts, hours, startHour, builtins.has(id) ? standby : name]);
  const bytes = new TextEncoder().encode(JSON.stringify({ ...data, gear }));
  if (bytes.length * 4 / 3 > maxLinkLength) throw new Error('This plan is too large for a link. Export it instead.');
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function decodePlan(value) {
  if (value.length > maxLinkLength) throw new Error('Link too long.');
  const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'));
  const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, c => c.charCodeAt(0))));
  data.gear = data.gear.map(([id, enabled, watts, hours, startHour, extra]) => ({
    id, enabled, watts, hours, startHour, name: builtins.get(id)?.name ?? extra,
    standby: id === 'iridium' ? extra : undefined
  }));
  return readPlan(data);
}
