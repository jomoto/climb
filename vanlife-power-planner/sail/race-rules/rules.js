// Page numbers are the PDF viewer's (one-based), not the printed folios.
// Pin editions. A different season can change both the rule and its page.
export const sources = {
  tp: [
    'Transpac 2027 Notice of Race',
    'https://assets.nautical-cloud.com/customerspublic/Transpacific%20Yacht%20Club_38dc3e50-971e-48d0-ac70-06e7ed2d9337/races/raceid_7a891f66-32fc-47a3-8280-7abef5eb1152/documents/Notice%20of%20Race.pdf'
  ],
  ocean: [
    'US Sailing Ocean Safety Equipment Requirements 2027 · Monohull',
    'https://www.ussailing.org/wp-content/uploads/2026/10/SER-2027.0-Mo-Ocean.pdf'
  ],
  oceanMulti: [
    'US Sailing Ocean Safety Equipment Requirements 2027 · Multihull',
    'https://www.ussailing.org/wp-content/uploads/2026/10/SER-2027.0-Mu-Ocean.pdf'
  ],
  si: [
    'Pacific Cup 2026 Sailing Instructions',
    'https://admin.pacificcup.org/sites/default/files/2026%20Pacific%20Cup%20Sailing%20Instructions.pdf'
  ],
  pcer: [
    'Pacific Cup 2026 Equipment Requirements · Monohull',
    'https://admin.pacificcup.org/sites/default/files/PCER%202026%20ver.2.pdf'
  ],
  pcerMulti: [
    'Pacific Cup 2026 Equipment Requirements · Multihull',
    'https://admin.pacificcup.org/sites/default/files/PacCup2026-Multihull-PCER.pdf'
  ],
  solo: [
    'Singlehanded Transpac 2027 Safety Equipment Requirements',
    'https://www.jibeset.net/racedoc/JACKY/T006143678/nbrd_1.pdf'
  ],
  soloNotice: [
    'Singlehanded Transpac 2027 Notice of Race',
    'https://www.jibeset.net/racedoc/JACKY/T006143678/nr.pdf'
  ],
  rrs: [
    'World Sailing · Racing Rules of Sailing 2025–2028',
    'https://media.sailing.org/sailing/wp-content/uploads/2025/07/29083752/2025-2028-RRS-with-Changes-and-Corrections.pdf'
  ]
};

export const editions = [
  {
    id: 'transpac-2027',
    name: 'Transpac',
    year: 2027,
    route: 'Los Angeles → Honolulu',
    list: sources.tp[1],
    label: 'Notice of Race'
  },
  {
    id: 'pacific-cup-2026',
    name: 'Pacific Cup',
    year: 2026,
    route: 'San Francisco → Kāneʻohe',
    list: 'https://admin.pacificcup.org/docs',
    label: 'Race documents'
  },
  {
    id: 'singlehanded-2027',
    name: 'Singlehanded Transpac',
    year: 2027,
    route: 'San Francisco → Hanalei Bay',
    list: 'https://www.jibeset.net/JACKY000.php?RG=T006143678',
    label: 'Race documents'
  }
];

export function comparison(hull) {
  const multi = hull === 'multi';
  function cite(source, rule, page) {
    const [document, url] = sources[source];
    return { document, rule, page, href: url + '#page=' + page };
  }
  const nor = (rule, page) => cite('tp', 'NOR ' + rule, page);
  const ocean = (rule, page = 4) => cite(multi ? 'oceanMulti' : 'ocean', 'SER ' + rule, page);
  const si = (rule, page) => cite('si', 'SI ' + rule, page);
  const pcer = (rule, monoPage, multiPage) =>
    cite(multi ? 'pcerMulti' : 'pcer', 'PCER ' + rule, multi ? multiPage : monoPage);
  const solo = (rule, page = 5) => cite('solo', 'SER ' + rule, page);
  const cell = (lead, detail, ...refs) => ({ lead, detail, refs });

  return [
    {
      topic: 'Power',
      title: 'Autopilot',
      icon: 'helm',
      cells: [
        cell('Doublehanded only', 'Fully crewed boats must steer without an autopilot.', nor('1.9', 2)),
        cell(
          'Allowed for all crews',
          'Fully crewed and doublehanded boats may use an electric autopilot.',
          si('1.8', 2)
        ),
        cell(
          'Confirm with the organizer',
          'Ask whether the race makes an exception to the manual power rule for autopilots.',
          cite('soloNotice', 'NOR 5.1', 3),
          cite('rrs', 'RRS 52', 39)
        )
      ]
    },
    {
      topic: 'Power',
      title: 'Battery requirements',
      icon: 'battery',
      cells: [
        cell(
          'Main power or a spare',
          'Connect the phone system to main power or carry a spare battery.',
          nor('14.1.2', 15)
        ),
        cell(
          'Backup for communications',
          'Use the engine starting battery as backup. If you don’t have one, provide a separate battery of at least 12 Ah.',
          pcer(multi ? '3.9.d' : '3.9.4', 8, 10)
        ),
        cell(
          '120 Ah total minimum',
          'Count all batteries together. Separate banks are recommended.',
          solo('3.3.2', 4)
        )
      ]
    },
    {
      topic: 'Power',
      title: 'Charging & reserves',
      icon: 'charge',
      cells: [
        cell(
          '10 hours of propulsion',
          'Plan for the required speed. Outboards also need separate, permanently installed generation and storage.',
          ocean('2.7.1', multi ? 2 : 3),
          nor('8.6(c)', 12)
        ),
        cell(
          '8 h inboard or 4 h outboard',
          'Carry enough fuel for propulsion at the required speed, plus fuel for daily charging.',
          pcer('2.7.1.1', 5, 5)
        ),
        cell(
          'Energy budget at inspection',
          'Submit a list of all energy storage, charging sources and electrical loads underway.',
          solo('3.3.3', 4)
        )
      ]
    },
    {
      topic: 'Navigation',
      title: 'AIS transponder',
      icon: 'ais',
      cells: [
        cell(
          'Keep AIS on while racing',
          'Plan for continuous use under RRS 56.3. Check the sailing instructions for changes.',
          ocean('3.9'),
          cite('rrs', 'RRS 56.3', 40)
        ),
        cell(
          'Nights, start and finish',
          'Transmit and receive overnight and within 100 miles of the start and finish. Stay on until docked. No satellite AIS feeds.',
          si('1.15–1.16', 3),
          si('11.2', 6)
        ),
        cell(
          'Transmit throughout the race',
          'Keep the Class B transponder transmitting. The receiver must show range and bearing.',
          solo('3.9')
        )
      ]
    },
    {
      topic: 'Navigation',
      title: 'Navigation lights',
      icon: 'light',
      cells: [
        cell(
          'Second set required',
          'The spare lights must be able to run from a different power source.',
          ocean('3.3.2')
        ),
        cell(
          'Second set required',
          'With a masthead tricolor, bow and stern backups need a separate battery and wiring.',
          pcer('3.3.2–3.3.2.1', 6, 8)
        ),
        cell(
          'Power for every night',
          'Your charging system must keep the lights running from sunset to sunrise every night.',
          solo('3.3.1–3.3.2', 4)
        )
      ]
    },
    {
      topic: 'Navigation',
      title: 'GPS receivers',
      icon: 'gps',
      cells: [
        cell(
          'One receiver required',
          'Mark an overboard position within 10 seconds. Doublehanded crews need access from the deck.',
          ocean('3.14–3.15')
        ),
        cell(
          'One receiver required',
          'Mark an overboard position within 10 seconds. Doublehanded crews need access from the deck.',
          pcer('3.14–3.15', 8, 10)
        ),
        cell(
          'Two receivers required',
          'One must operate independently of the boat’s primary electrical system.',
          solo('3.14')
        )
      ]
    },
    {
      topic: 'Communications',
      title: 'VHF radio',
      icon: 'radio',
      cells: [
        cell(
          'Channel 16 throughout',
          'Keep watch while racing. Carry a 25 W fixed radio, a DSC/GPS handheld and an emergency antenna.',
          nor('14.1.1', 15),
          ocean('3.8.1–3.8.4')
        ),
        cell(
          'Start on 69, finish on 71',
          'Monitor 69 from 1 h before the warning to 1 h after the start. Monitor 71 after the 5-mile call. Carry fixed and handheld radios.',
          si('2.3, 4.5', 3),
          si('11.4', 6),
          pcer('3.8.1–3.8.2', 7, 9)
        ),
        cell(
          'Fixed and handheld',
          'Carry a 25 W fixed radio, a DSC/GPS handheld and an emergency antenna.',
          solo('3.8.1–3.8.3')
        )
      ]
    },
    {
      topic: 'Communications',
      title: 'Voice calls',
      icon: 'phone',
      cells: [
        cell(
          'Reachable below deck',
          'Provide full-route voice coverage. Be able to make and take calls below deck at any time.',
          nor('14.1.2', 15)
        ),
        multi
          ? cell(
              'Satellite voice below deck',
              'Use Iridium, Inmarsat or Starlink with internet calling. Provide an external antenna and onboard power or charging.',
              pcer('3.9.c', 8, 10)
            )
          : cell(
              'Satellite voice below deck',
              'Cover the whole course with an external antenna and onboard power or charging. Options include satphones and Starlink.',
              pcer('3.9.3', 8, 10)
            ),
        cell(
          'Phone for the finish',
          'Carry a cell phone in a waterproof container. Have it charged or ready to recharge in Hawaiian waters.',
          solo('3.10')
        )
      ]
    },
    {
      topic: 'Communications',
      title: 'Messages & reports',
      icon: 'message',
      cells: [
        cell(
          'Continuous two-way texting',
          'Also send and receive email. Test position reporting before the start and check daily roll call instructions.',
          nor('14.1–14.2', 15),
          nor('4.3.3', 6)
        ),
        cell(
          'Report by noon PDT',
          'Send a crew-written report by email or SMS with the 0800 position. Daily two-way email capability is required.',
          si('6.1', 5),
          pcer(multi ? '3.9.b' : '3.9.2', 8, 10)
        ),
        cell(
          'At least once a day',
          'Report your position using a method specified in the race communications plan.',
          solo('3.8')
        )
      ]
    }
  ];
}
