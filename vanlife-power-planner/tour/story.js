// Instantaneous DC examples, independent of the user's scheduled trip.
// Numbers are measured at the house bus, before battery storage losses.
export const duration = 68;
const chargerWatts = 20 * 14.2;
export const chapters = [
  {
    at: 0, focus: 'battery', title: 'Meet the house battery',
    copy: 'The engine is off, but the lights are on. A second battery under the bed powers the cabin, leaving the starter battery ready for morning.'
  },
  {
    at: 7, focus: 'lights', title: 'What’s a watt? What’s an amp?',
    copy: 'Amps (A) tell you how much charge flows each second. Watts (W) tell you how fast you use energy. For DC lights, volts × amps gives you watts.'
  },
  {
    at: 15, focus: 'hours', title: 'How long are the lights on?',
    copy: 'Find running watts on the label. Multiply by hours of use per day to get watt-hours (Wh). If you read for four hours at 12 W, you’ll use 48 Wh.'
  },
  {
    at: 22, focus: 'fridge', title: 'The fridge takes breaks',
    copy: 'This fridge draws 45 W when the compressor runs. It runs more often in a warm van. Enter watts and van temperature so the planner can estimate its hours.'
  },
  {
    at: 30, focus: 'fan', title: 'What runs at the same time?',
    copy: 'The vent fan draws 28 W on this setting. When the fridge kicks back on, the two pull 73 W together. Count only the hours you actually run the fan.'
  },
  {
    at: 37, focus: 'sun', title: 'Where does extra solar power go?',
    copy: 'The roof panels now deliver 180 W. The fridge and fan use 73 W first. That leaves 107 W to charge the battery.'
  },
  {
    at: 44, focus: 'shade', title: 'Watch the cloud cross the sun',
    copy: 'The fridge and fan still need 73 W. When solar drops to 20 W, the battery switches from charging to supplying the missing 53 W.'
  },
  {
    at: 51, focus: 'drive', title: 'Why use a DC-to-DC charger?',
    copy: 'The charger regulates direct current (DC) from the engine’s alternator. At this rate, the fridge and fan use 73 Wh in an hour, leaving 211 Wh for charging before losses.'
  },
  {
    at: 60, focus: 'both', title: 'Two ways to charge at once',
    copy: 'Sun’s back. The roof adds 180 W to the charger’s 284 W. After the fridge and fan take 73 W, there’s 391 W left to charge the battery.'
  }
];

export const clamp = x => Math.max(0, Math.min(1, x));
export function ease(t, start, end) {
  const u = clamp((t - start) / (end - start));
  return u * u * (3 - 2 * u);
}

export function power({ lights, fridge, fan, solar, driving }) {
  const input = solar + (driving ? chargerWatts : 0);
  const use = (lights ? 12 : 0) + (fridge ? 45 : 0) + (fan ? 28 : 0);
  return { input, use, net: input - use };
}

export function frameAt(t) {
  const index = chapters.findLastIndex(c => t >= c.at);
  const chapter = chapters[index];
  const dawn = ease(t, 27, 38.6);
  const cloud = ease(t, 45.1, 47.6) - ease(t, 60.2, 62.8);
  const solar = Math.round(180 * ease(t, 37, 38.8) - 160 * cloud
    - 20 * (ease(t, 51, 52.2) - ease(t, 60.2, 62.8)));
  const speed = ease(t, 51, 53);
  // Integral of the acceleration curve, so tyre rotation stays locked to the road when seeking.
  const u = clamp((t - 51) / 2);
  const miles = (2 * u ** 3 - u ** 4) + Math.max(0, t - 53);
  return {
    index, focus: chapter.focus, t, dawn, cloud, solar, speed, miles,
    lights: t < 22, fridge: (t >= 22 && t < 27.5) || t >= 32.8, fan: t >= 30,
    driving: t >= 52.2, hours: Math.min(4, Math.floor(Math.max(0, t - 15) / 1.28)),
    zoom: 0.03 * ease(t, 0, 6) + 0.10 * ease(t, 6, 12) + 0.05 * ease(t, 14, 19)
      - 0.18 * ease(t, 26, 36) - 0.05 * ease(t, 48, 54) + 0.05 * ease(t, 59, 68),
  };
}

export function tip(frame) {
  const { focus, solar, hours, fridge, driving } = frame;
  const tips = {
    battery: ['battery', 'House battery', '12 W to the lights'],
    lights: ['lights', 'Cabin lights', '12 V × 1 A = 12 W'],
    hours: ['clock', 'Cabin lights', `12 W × ${hours} h = ${12 * hours} Wh`],
    fridge: ['fridge', 'Fridge', fridge ? 'Compressor on · 45 W' : 'Resting · 0 W'],
    fan: ['fan', 'Vent fan', '28 W'],
    sun: ['sun', 'Roof solar', `${solar} W`],
    shade: ['shade', 'Roof solar', `${solar} W`],
    drive: ['drive', 'DC–DC charger', driving
      ? `20 A × 14.2 V = ${chargerWatts} W\n${chargerWatts / 2} Wh in 30 min · ${chargerWatts} Wh in 1 hr`
      : 'Engine starting…'],
    both: ['sun', 'Solar + driving', `${solar} W + ${chargerWatts} W`],
  };
  return tips[focus];
}
