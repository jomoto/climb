// Edition IDs are part of exported budgets and crew links. Keep prior editions
// distinct when adding new rules so an existing link retains its meaning.
export const defaultRace = 'transpac-2027';
export const crewNames = { full: 'Fully crewed', double: 'Doublehanded', solo: 'Singlehanded' };
export const races = {
  [defaultRace]: {
    name: 'Transpac 2027',
    route: 'Los Angeles to Honolulu',
    crews: ['full', 'double']
  },
  'pacific-cup-2026': {
    name: 'Pacific Cup 2026',
    route: 'San Francisco to Kāneʻohe',
    crews: ['full', 'double']
  },
  'singlehanded-2027': {
    name: 'Singlehanded Transpac 2027',
    route: 'San Francisco to Hanalei Bay',
    crews: ['solo']
  },
  other: {
    name: 'Other offshore race',
    route: '',
    crews: ['full', 'double', 'solo']
  }
};

export const pilotRestricted = (log) => log.race === 'transpac-2027' && log.crew === 'full';

// These prompts are for planning, not a verdict on a boat's eligibility.
// Keep each note associated with the same equipment or task across races.
export const reviewKeys = ['helm', 'radio', 'text', 'voice', 'email', 'lights', 'nav', 'power'];

// Only the standard rows have known equipment types. A missing entry says
// nothing about a separately powered device or what a custom row represents.
function planFlags(r, plan, log, load, satellites) {
  if (log.race === 'other') return [];
  const transpac = log.race === 'transpac-2027';
  const cup = log.race === 'pacific-cup-2026';
  const solo = log.race === 'singlehanded-2027';
  const flags = [];
  const add = (kind, topic, title, message, target) => flags.push({ kind, topic, title, message, target });
  const hours = (n) => Number(n.toFixed(3)) + ' h/day';

  // Inspect the original request, even though the forecast has removed the
  // prohibited use. A deliberate opt-out in the report is different.
  if (pilotRestricted(log) && log.autopilot === 'plan' && r.omitted?.hours) {
    add(
      'restricted',
      'helm',
      'Autopilot steering',
      `Your plan includes ${hours(r.omitted.hours)}. Only doublehanded boats may use autopilot, so this forecast excludes it.`,
      'pilot'
    );
  }

  function device(id, topic, title, guidance, continuous = false) {
    const entry = load(id);
    if (!entry?.hours) {
      add('missing', topic, title, guidance, id);
    } else if (continuous && entry.hours < 24) {
      const extra = (24 - entry.hours) * entry.watts;
      const wh = extra < 0.1 ? '<0.1' : extra.toLocaleString('en-US', { maximumFractionDigits: 1 });
      const cost = extra ? ` That adds ${wh} Wh/day.` : '';
      add('short', topic, title, `You’ve planned ${hours(entry.hours)}. ${guidance}${cost}`, id);
    } else if (!entry.watts) {
      const metered = log.meters[id] != null;
      add(
        'verify',
        topic,
        title,
        `The ${metered ? 'meter reading' : 'plan'} shows 0 W for ${hours(entry.hours)}. Check the draw or confirm a separate power source.`,
        metered ? 'meter-' + id : id
      );
    } else if (cup && id === 'ais' && entry.hours < 24) {
      add(
        'verify',
        topic,
        'AIS schedule',
        `You’ve budgeted ${hours(entry.hours)}. Check coverage overnight, within 100 miles of the start and finish, and until you dock.`,
        id
      );
    }
  }

  device(
    'vhf',
    'radio',
    'VHF listening',
    transpac ? 'Monitor Channel 16 throughout the race.' : 'Include power for the VHF radio.',
    transpac
  );
  device(
    'ais',
    'nav',
    'AIS transponder',
    solo ? 'Keep AIS transmitting throughout the race.' : 'Include power for AIS transmission and reception.',
    solo
  );
  device('lights', 'lights', 'Navigation lights', 'Allow for the lights to run from dusk to dawn.');
  device(
    'plotter',
    'nav',
    'GPS',
    solo
      ? 'Check power for both GPS receivers. One must work independently of the main supply.'
      : 'Include GPS power or confirm that another device provides it.'
  );

  if (transpac || cup) {
    const active = satellites.filter((d) => (d.hours && d.watts > 0) || (d.standby && d.hours < 24));
    if (!active.length && satellites.length) {
      const { id } = satellites[0];
      add(
        'verify',
        transpac ? 'text' : 'voice',
        'Satellite power',
        'Your satellite gear shows 0 W. Check the reading or account for a separate power source.',
        log.meters[id] != null ? 'meter-' + id : id
      );
    } else if (!active.length) {
      if (transpac)
        add(
          'missing',
          'text',
          'Offshore communications',
          'No satellite power is budgeted. Allow for continuous two-way texting, calls from below deck and email.',
          'radio'
        );
      else
        add(
          'missing',
          'voice',
          'Satellite calls',
          'Budget power for a satellite voice system you can use below deck.',
          'radio'
        );
    } else if (transpac && !active.some((d) => d.hours === 24 || d.standby)) {
      // Hours from several devices may overlap. Even 24 combined hours
      // cannot establish a continuous connection.
      const total = active.reduce((sum, d) => sum + d.hours, 0);
      const system = active.length === 1 ? active[0].name : 'satellite gear';
      const detail =
        total < 24
          ? `You’ve budgeted ${hours(total)} for ${system}. How will you send and receive texts the rest of the day?`
          : 'Satellite sessions may overlap. Check that you can send and receive texts between sessions.';
      add('verify', 'text', 'Continuous texting', detail, active[0].id);
    } else if (cup && !active.some((d) => d.id === 'iridium')) {
      add(
        'verify',
        'voice',
        'Satellite calls',
        'You’ve included Starlink. Test voice calls below deck with the external antenna and check coverage along the route.',
        'note-voice'
      );
    }
  }
  if (solo) {
    if (plan.batteryAh < 120)
      add(
        'verify',
        'power',
        '120 Ah total capacity',
        `Your house bank is ${plan.batteryAh} Ah. Check that all batteries together provide at least 120 Ah.`,
        'battery'
      );
    if (!r.generatedWh)
      add(
        'missing',
        'power',
        'Charging at sea',
        'No charging appears in the forecast. Check whether you can power the lights each night.',
        'charging'
      );
  }
  const priority = ['restricted', 'missing', 'short', 'verify'];
  return flags.sort((a, b) => priority.indexOf(a.kind) - priority.indexOf(b.kind));
}

export function raceChecks(r, plan, log) {
  const load = (id) => r.loads.find((d) => d.id === id);
  const hours = (id) => load(id)?.hours || 0;
  const pilot = `${hours('pilot')} h/day of autopilot use in the budget.`;
  const radio = `VHF listening · ${hours('vhf')} h/day.`;
  const lights = `${hours('lights')} h/day of navigation lights in the budget.`;
  const nav = `AIS ${hours('ais')} h/day · GPS/plotter ${hours('plotter')} h/day.`;
  const satellites = ['mini', 'standard', 'iridium'].map(load).filter((d) => d && (d.hours || d.standby));
  const satellite = !satellites.length
    ? 'No satellite load listed.'
    : satellites.some((d) => d.hours === 24 || d.standby)
      ? 'Check coverage and power in standby.'
      : 'The budget shows intermittent satellite use.';
  const backupLights = `${lights} Check the longest night and a second set on a different power source.`;
  const checks = {};

  if (log.race === 'transpac-2027') {
    checks.helm = [
      'Steering',
      'NOR 1.9',
      pilotRestricted(log)
        ? 'Only doublehanded boats can use autopilot steering. This budget excludes it. Check powered sail handling separately under NOR 1.7.'
        : `Autopilot steering is allowed for doublehanded boats. ${pilot} Check draw in a seaway and test backup steering.`
    ];
    checks.radio = [
      'VHF watch',
      'NOR 14.1.1 · SER 3.8',
      `${radio} ${hours('vhf') < 24 ? 'Resolve the gap in Channel 16 watch coverage.' : 'Verify a Channel 16 watch throughout the race.'} ${hours('talk') ? 'Check transmit draw.' : 'No extra transmit draw entered.'} Test the fixed and handheld sets.`
    ];
    checks.text = [
      'Continuous text',
      'NOR 14.1.3',
      `${satellite} Confirm you can send and receive texts throughout the race, including when other devices are off.`
    ];
    checks.voice = [
      'Voice from below',
      'NOR 14.1.2',
      'Test calls both ways below deck. Document full-route coverage, main power or a spare battery, and the number supplied to the committee.'
    ];
    checks.email = [
      'Email & roll call',
      'NOR 4.3.3, 14.1.4, 14.2',
      'Send the position email from the race system between June 1, 2027 and two days before your start. Log the acknowledgment and check daily roll call instructions.'
    ];
    checks.lights = ['Night lighting', 'SER 3.3.1–2', backupLights];
    checks.nav = [
      'Navigation',
      'SER 3.9, 3.13–15',
      `${nav} Verify both, weather reception beyond VHF and the crew-overboard position function.` +
        (log.crew === 'double' ? ' Check access from deck.' : '')
    ];
    checks.power = [
      'Propulsion & power',
      'NOR 8.6 · SER 2.7.1',
      log.drive === 'outboard'
        ? 'Review all five outboard conditions, including separate permanent generation and storage for electrical needs, lights and emergency communications. Check fuel and propulsion separately.'
        : 'Check 10 hours of propulsion at the SER speed for your waterline length. Keep that energy separate from house loads and charging fuel.'
    ];
  } else if (log.race === 'pacific-cup-2026') {
    const fuel =
      log.drive === 'inboard'
        ? '8 hours for your inboard'
        : log.drive === 'outboard'
          ? '4 hours for your outboard'
          : '8 hours for an inboard or 4 for an outboard';
    checks.helm = [
      'Steering',
      'SI 1.8',
      `Electric self-steering is permitted. ${pilot} Check the average draw under load and how you’ll steer if it fails.`
    ];
    checks.radio = [
      'VHF watch',
      'PCER 3.8 · SI 4.5, 11.2–4',
      `${radio} Check the start channel and finish calls. Monitor VHF 71 and leave the phone on after the 5-mile check-in.`
    ];
    checks.text = [
      'Backup power for communications',
      'PCER 3.9.4 / 3.9.d',
      'Verify that the engine starting battery can power the communications gear. With no starting battery, provide a separate battery of at least 12 Ah.'
    ];
    checks.voice = [
      'Satellite voice',
      'PCER 3.9.3 / 3.9.c',
      `${satellite} Test calls below deck with the external antenna. Check shipboard power, charging and programmed numbers.`
    ];
    checks.email = [
      'Daily report',
      'SI 6.1 · PCER 3.9',
      'Test daily email both ways. Send a crew-written report by email or SMS by noon PDT using the 0800 position.'
    ];
    checks.lights = ['Night lighting', 'PCER 3.3', backupLights];
    checks.nav = [
      'AIS & navigation',
      'SI 1.15, 11.2 · PCER 3.9, 3.14',
      `${nav} Plan for AIS transmit and receive from sunset to sunrise and within 100 miles of the start and finish. Keep it active until docked.`
    ];
    checks.power = [
      'Fuel & charging',
      'PCER 2.7.1.1',
      `Allow fuel for ${fuel} at the required speed, in addition to daily charging fuel. Verify the rule for your propulsion system.`
    ];
  } else if (log.race === 'singlehanded-2027') {
    checks.helm = [
      'Solo steering',
      'Planning check',
      `${pilot} Test your main and backup steering in a seaway. Include any electrical load while you rest.`
    ];
    checks.radio = [
      'VHF backup',
      'SER 3.8.1–3',
      `${radio} Test the fixed radio, handheld DSC/GPS radio and emergency antenna. Include handheld charging.`
    ];
    checks.text = [
      'Offshore messages',
      'SER 3.8',
      `${satellite} Check the communications plan for accepted reporting methods. Test your primary and backup equipment offshore.`
    ];
    checks.voice = [
      'Finish phone',
      'SER 3.10',
      'Pack a cellular phone in a waterproof container. Check its charge or a way to recharge it for use in Hawaiian waters if VHF fails.'
    ];
    checks.email = [
      'Position reports',
      'SER 3.8',
      'Budget power for at least one position report each day. Confirm the method and timing with the race committee.'
    ];
    checks.lights = [
      'Night lighting',
      'SER 3.3.1–2',
      `${lights} Verify charging at sea can sustain the lights through the full period of darkness each night.`
    ];
    checks.nav = [
      'AIS & GPS',
      'SER 3.9, 3.14',
      `${nav} Check continuous Class B AIS transmission and two GPS receivers, one independent of primary electrical power.`
    ];
    checks.power = [
      'Energy budget',
      'SER 3.3.2–3',
      `House bank · ${plan.batteryAh} Ah. Verify at least 120 Ah total. Submit the budget at inspection with all storage, charging sources and loads underway.`
    ];
  } else {
    checks.helm = [
      'Steering',
      '',
      `${pilot} Check your class rules, steering draw in rough seas and backup steering.`
    ];
    checks.radio = ['VHF watch', '', `${radio} Check watch channels, transmit power and handheld charging.`];
    checks.text = [
      'Messaging',
      '',
      `${satellite} Check how you’ll send and receive messages between scheduled connections.`
    ];
    checks.voice = [
      'Voice calls',
      '',
      'Test your primary and backup calling methods under sail and check their power supplies.'
    ];
    checks.email = [
      'Position reports',
      '',
      'Confirm report times, communications windows and the energy needed to send weather and position updates.'
    ];
    checks.lights = ['Night lighting', '', `${lights} Check the longest night and backup power.`];
    checks.nav = [
      'Navigation',
      '',
      `${nav} Check AIS operating times, navigation backups and independent power.`
    ];
    checks.power = [
      'Charging & reserves',
      '',
      'Test each charging source at sea. Separate propulsion reserves from the fuel or battery capacity available for house loads.'
    ];
  }
  return { checks, flags: planFlags(r, plan, log, load, satellites) };
}
