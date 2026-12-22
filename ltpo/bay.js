'use strict';

// A 2× print. Rebuild the sky and bank when the displayed minute changes,
// and reuse them while animating the surface, wildlife and reflections.
function createWharfScene(canvas, motion) {
  const screen = canvas.getContext('2d');
  const W = 800,
    H = 460,
    HZ = 161,
    PI = Math.PI,
    TAU = PI * 2,
    { sin, cos, pow, abs, sqrt } = Math;
  let minutes, day, colors, night, shine, sunX, sunY, moonX, moonY, moon, tideY;
  let tick = 0,
    displayedMinute,
    slots = [],
    selected,
    still = false,
    visible = true;
  const effects = [];
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(x, b)),
    mix = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => {
    let z = clamp((x - a) / (b - a));
    return z * z * (3 - 2 * z);
  };
  const random = (seed) => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  function blend(a, b, k) {
    a = parseInt(a.slice(1), 16);
    b = parseInt(b.slice(1), 16);
    let rgb = 0;
    for (const n of [0, 8, 16]) rgb |= Math.round(mix((a >> n) & 255, (b >> n) & 255, clamp(k))) << n;
    return '#' + rgb.toString(16).padStart(6, '0');
  }
  function layer() {
    const c = document.createElement('canvas');
    c.width = 1600;
    c.height = 920;
    const ctx = c.getContext('2d');
    ctx.scale(2, 2);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    return ctx;
  }
  const landscape = layer(),
    shore = layer(),
    paper = layer(),
    mist = layer();
  screen.scale(2, 2);
  screen.lineCap = 'round';
  screen.lineJoin = 'round';
  function poly(g, points, fill, outline, w = 1) {
    g.beginPath();
    g.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) g.lineTo(points[i][0], points[i][1]);
    if (fill) {
      g.closePath();
      g.fillStyle = fill;
      g.fill();
    }
    if (outline) {
      g.lineWidth = w;
      g.strokeStyle = outline;
      g.stroke();
    }
  }
  const line = (g, points, c, w) => poly(g, points, null, c, w);
  function stroke(g, x, y, x2, y2, c, w = 1) {
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x2, y2);
    g.strokeStyle = c;
    g.lineWidth = w;
    g.stroke();
  }
  function oval(g, x, y, rx, ry, c) {
    g.fillStyle = c;
    g.beginPath();
    g.ellipse(x, y, rx, ry, 0, 0, TAU);
    g.fill();
  }
  const dot = (g, x, y, r, c) => oval(g, x, y, r, r, c);
  function glow(g, x, y, rad, c, amount) {
    g.save();
    g.globalAlpha *= clamp(amount);
    const halo = g.createRadialGradient(x, y, 0, x, y, rad);
    halo.addColorStop(0, c);
    halo.addColorStop(0.36, c + '6d');
    halo.addColorStop(1, c + '00');
    g.fillStyle = halo;
    g.fillRect(x - rad, y - rad, 2 * rad, 2 * rad);
    g.restore();
  }
  function gradient(g, y, y2, stops) {
    const grd = g.createLinearGradient(0, y, 0, y2);
    stops.forEach(([t, c]) => grd.addColorStop(t, c));
    return grd;
  }
  function block(g, x, y, w, h, c) {
    g.fillStyle = c;
    g.fillRect(x, y, w, h);
  }
  // Each row follows the sun from night to twilight, sunrise or sunset,
  // golden hour and finally daylight. Interpolate across the whole scene.
  const inks = {
    zenith: ['#0e1d39', '#253763', '#7a829d', '#8ab3b5', '#75acbc'],
    sky: ['#233f6a', '#866891', '#f18f68', '#f7d09d', '#c8d7c4'],
    horizon: ['#92768b', '#f29870', '#ffdc8a', '#fce1ac', '#fae7bf'],
    far: ['#344e69', '#6a6682', '#a77971', '#bdaa87', '#acc0b0'],
    middle: ['#243f58', '#485673', '#7c6b69', '#8a9882', '#829e91'],
    near: ['#162f48', '#2a485c', '#48555d', '#62796e', '#537975'],
    surf: ['#32587a', '#917582', '#dc9d73', '#d2c5a6', '#bfd4ba'],
    bay: ['#1f4765', '#535c78', '#ac7e68', '#94ad98', '#8bb5a5'],
    deep: ['#122f4b', '#294966', '#4f6969', '#48857d', '#45877f'],
    bottom: ['#0b2439', '#10334b', '#214a56', '#236162', '#25636a'],
    dash: ['#709aa4', '#9fb2bb', '#dbc3a0', '#b9d2bb', '#aed5bf'],
    foam: ['#d6efe4', '#f9d5ac', '#ffedbd', '#fff0ce', '#f7efd0'],
    bridge: ['#bb5746', '#b94d41', '#a94030', '#b94c34', '#bd573e'],
    trim: ['#f1a060', '#ffae61', '#f7b75d', '#f0a360', '#ec9366'],
    ink: ['#122737', '#152d39', '#243e42', '#234b47', '#1a4144'],
    rock: ['#2f434c', '#455059', '#66675e', '#7e8271', '#7e8975'],
    sand: ['#52676a', '#747b7a', '#9d8c71', '#b4a487', '#bbae8c'],
    wood: ['#b29871', '#cfa57a', '#ebbd7c', '#edc187', '#d9b17d'],
    grain: ['#785e4f', '#8e6859', '#a66746', '#b87452', '#a36d4b'],
    light: ['#f8e4ae', '#ffd999', '#ffe099', '#fff2c9', '#fff0c0']
  };
  function lighting() {
    const gap = day.gap,
      stops = [-74, -26, 0, 55, 155];
    const m = clamp(gap, stops[0], stops[4]);
    let i = 0;
    while (i < 3 && m > stops[i + 1]) i++;
    const k = smooth(stops[i], stops[i + 1], m);
    colors = {};
    for (const [name, row] of Object.entries(inks)) colors[name] = blend(row[i], row[i + 1], k);
    if (minutes < 660) {
      const v = smooth(-60, 14, gap) * (1 - smooth(18, 155, gap));
      colors.sky = blend(colors.sky, '#dfaca6', v * 0.76);
      colors.horizon = blend(colors.horizon, '#f7e6c1', v * 0.85);
      colors.bay = blend(colors.bay, '#9aacaa', v * 0.65);
    }
    night = 1 - smooth(-55, 12, gap);
    const p = clamp((minutes - day.rise) / (day.set - day.rise));
    sunX = 86 + 604 * p + 59 * sin(p * PI);
    sunY = 104 - 67 * pow(sin(p * PI), 0.68) + Math.max(0, -gap) * 2.5;
    moon = smooth(11, 53, -gap);
    moonX = 620 + 61 * clamp((-gap + 144) / 450);
    moonY = 113 - 74 * sin((clamp((-gap + 144) / 465) * PI) / 2);
    shine = {
      x: moon > 0.2 && gap < -10 ? moonX : sunX,
      sun: smooth(-16, 10, gap) * (1 - smooth(20, 145, gap) * 0.58),
      lunar: moon * smooth(0, 0.88, night)
    };
  }
  function printGrain() {
    const r = random(1313),
      a = paper.createImageData(1600, 920),
      d = a.data;
    for (let j = 0; j < d.length; j += 4) {
      let warm = r() > 0.49;
      d[j] = warm ? 255 : 23;
      d[j + 1] = warm ? 244 : 32;
      d[j + 2] = warm ? 220 : 31;
      d[j + 3] = r() * 19;
    }
    paper.putImageData(a, 0, 0);
    for (let i = 0; i < 1600; i++) {
      const x = r() * W,
        y = r() * H;
      stroke(paper, x, y, x + 1 + r() * 7, y + r() * 0.6, '#fff4bc24', r() * 0.65 + 0.15);
    }
  }
  function sky(g) {
    const c = colors,
      r = random(704);
    block(
      g,
      0,
      0,
      W,
      HZ + 3,
      gradient(g, 0, HZ, [
        [0, c.zenith],
        [0.52, c.sky],
        [0.92, c.horizon],
        [1, c.horizon]
      ])
    );
    if (night > 0.1) {
      g.save();
      for (let i = 0; i < 92; i++) {
        const x = r() * W,
          y = 5 + r() * 107,
          d = r();
        g.globalAlpha = night * night * (0.25 + 0.72 * d);
        dot(g, x, y, 0.35 + d * 0.74, '#fffbd4');
        if (d > 0.945) {
          stroke(g, x - 2.1, y, x + 2.1, y, '#ffeeb988', 0.75);
          stroke(g, x, y - 2.8, x, y + 2.8, '#ffeeb9aa', 0.8);
        }
      }
      g.restore();
    }
    if (sunY < 163) {
      glow(g, sunX, sunY, 150, '#ffdb83', 0.55);
      const sun = blend('#fff3bf', '#ffcf75', smooth(35, 104, sunY));
      dot(g, sunX, sunY, 34, sun);
      for (let j = -32; j < 34; j += 2.9) {
        const side = sqrt(34 * 34 - j * j);
        stroke(g, sunX - side, sunY + j, sunX - side + side * (0.1 + 0.45 * r()), sunY + j, c.sky + '91', 0.8);
      }
    }
    if (moon > 0) {
      g.save();
      g.globalAlpha = moon * (0.23 + 0.77 * night);
      glow(g, moonX, moonY, 73, '#ffe5ac', 0.32);

      dot(g, moonX, moonY, 23.8, '#f8eac0');
      g.save();
      g.beginPath();
      g.arc(moonX, moonY, 23.8, 0, TAU);
      g.clip();
      oval(g, moonX - 4.8, moonY - 2.8, 25, 26, '#ffefc5');
      for (let j = 0; j < 29; j++) {
        const x = moonX - 23 + r() * 45,
          y = moonY - 23 + r() * 46;
        oval(g, x, y, r() * 4.8 + 1, r() * 1.4 + 0.4, '#dbb67c37');
      }
      for (let j = -22; j < 23; j += 2.6) {
        const d = sqrt(23.8 * 23.8 - j * j);
        stroke(g, moonX - d, moonY + j, moonX - 0.85 * d + r() * 2, moonY + j, '#65758191', 1.25);
      }
      g.restore();
      g.restore();
    }
    // Thin bands of cloud catch the last light.
    for (const [x, y, w, h] of [
      [-25, 51, 178, 11],
      [119, 72, 94, 6],
      [221, 36, 102, 5],
      [464, 96, 108, 8],
      [678, 80, 123, 8],
      [583, 104, 115, 6]
    ]) {
      const tint = blend(c.foam, c.sky, night * 0.55);
      for (let j = 0; j < 10; j++) {
        let yy = y - r() * h,
          frac = (y - yy) / h,
          s = x + frac * w * 0.28 + w * r() * 0.27;
        stroke(
          g,
          s,
          yy,
          s + w * (1 - frac * 0.85) * (0.34 + r() * 0.54),
          yy - 0.24,
          tint + (j % 2 ? '38' : '22'),
          0.7 + r() * 1.8
        );
      }
    }
  }
  function hills(g) {
    const c = colors,
      r = random(991);
    const ridges = [
      [
        [0, 87],
        [52, 78],
        [91, 94],
        [129, 81],
        [153, 78],
        [174, 66],
        [198, 70],
        [227, 88],
        [267, 95],
        [303, 113],
        [351, 109],
        [398, 119],
        [424, 126],
        [473, 118],
        [501, 96],
        [535, 110],
        [590, 102],
        [622, 115],
        [659, 104],
        [680, 92],
        [702, 89],
        [745, 68],
        [800, 79]
      ],
      [
        [0, 107],
        [43, 101],
        [94, 118],
        [144, 107],
        [166, 109],
        [216, 97],
        [253, 117],
        [281, 121],
        [312, 114],
        [335, 124],
        [388, 131],
        [412, 139],
        [459, 141],
        [492, 125],
        [543, 124],
        [574, 111],
        [598, 119],
        [634, 127],
        [672, 120],
        [708, 106],
        [744, 102],
        [792, 89],
        [800, 87]
      ],
      [
        [0, 140],
        [46, 126],
        [85, 132],
        [112, 121],
        [139, 118],
        [183, 134],
        [224, 143],
        [252, 128],
        [279, 140],
        [310, 132],
        [349, 145],
        [377, 152],
        [415, 158],
        [475, 160],
        [526, 154],
        [566, 144],
        [608, 141],
        [654, 142],
        [692, 134],
        [702, 131],
        [739, 125],
        [768, 116],
        [800, 112]
      ]
    ];
    ridges.forEach((coords, j) => {
      const pts = [];
      for (let i = 1; i < coords.length; i++) {
        const [a, b] = coords[i - 1],
          [x, y] = coords[i];
        for (let z = a; z < x; z += 2.25) pts.push([z, mix(b, y, (z - a) / (x - a)) + r() * 2.2 - 1]);
      }
      const tint = [c.far, c.middle, c.near][j];
      const edges = gradient(g, 78, HZ, [
        [0.17, tint],
        [1, blend(tint, c.horizon, 0.21 - j * 0.082)]
      ]);
      poly(g, [...pts, [802, coords.at(-1)[1]], [802, HZ + 1], [0, HZ + 1]], edges);
      g.save();
      g.clip();
      for (let i = 0; i < 170; i++) {
        let x = r() * 810,
          y = 74 + r() * 90;
        stroke(g, x, y, x + 4 + r() * 23, y - r() * 3, (i % 3 ? c.sky : c.ink) + '23', 0.6 + r());
      }
      g.restore();
    });
    for (let j = 0; j < 135; j++) {
      const x = j < 63 ? 105 + r() * 233 : 567 + r() * 249,
        y = 155 - r() * Math.max(4, (abs(x - 440) - 118) * 0.082),
        w = r() * 6 + 2;
      block(g, x, y, w, 2 + r() * 4, c.near);
      if (r() > 0.36 && night > 0.04) {
        g.save();
        g.globalAlpha = (0.35 + r() * 0.65) * night;
        if (j % 7 === 1) glow(g, x + 1, y + 1, 5, '#ffae62', 0.55);
        block(g, x + 1, y, 1 + r(), 1.2, j % 4 ? '#ffcc84' : '#ffedb0');
        g.restore();
      }
    }
  }
  const towers = [
      [376, 67],
      [537, 49]
    ],
    deck = (x) => 153 - (x - 257) * 0.045;
  function bridge(g) {
    const c = colors,
      lit = smooth(0.03, 0.84, night),
      shade = blend(c.bridge, c.ink, 0.48);
    const lamp = (x, y, rad) => {
      if (!lit) return;
      g.save();
      g.globalAlpha = lit;
      glow(g, x, y, rad * 4, '#ffb155', 0.4);
      dot(g, x, y, rad, '#ffdd92');
      g.restore();
    };
    for (let i = 0; i < 3; i++) {
      const [a, y1, b, y2, s] = [
          [256, 149, 376, 68, 12],
          [376, 68, 537, 50, 52],
          [537, 50, 676, 131, 21]
        ][i],
        cable = [];
      for (let n = 0; n <= 64; n++) {
        const z = n / 64,
          x = mix(a, b, z),
          y = mix(y1, y2, z) + 4 * s * z * (1 - z);
        cable.push([x, y]);
        if (n % 3 === 0 && y < deck(x)) stroke(g, x, y, x, deck(x), blend(c.bridge, c.trim, 0.14), 0.84);
      }
      line(g, cable, shade, 2.35);
      line(g, cable, c.bridge, 1.65);
      for (let j = 3; j < cable.length; j += 6) lamp(...cable[j], 0.9);
    }
    for (const [x, y] of towers) {
      const h = deck(x);
      block(g, x - 12, 154, 24, 7, c.near);
      block(g, x - 9, 151, 18, 5, blend(c.near, c.middle, 0.45));
      for (const d of [-1, 1]) {
        const xx = x + d * 5;
        poly(
          g,
          [
            [xx - 1.85, y],
            [xx + 1.85, y],
            [x + d * 6.7 + 2.8, 155],
            [x + d * 6.7 - 2.8, 155]
          ],
          c.bridge,
          shade,
          0.8
        );
        stroke(g, xx + 0.45, y + 2, x + d * 6.7 + 1.12, 151, c.trim, 1);
        stroke(g, xx - 1, y + 3, x + d * 6.7 - 1.42, 151, shade, 1.1);
        block(g, xx - 2.25, y - 2, 4.5, 3, c.bridge);
      }
      for (let yy = y + 4; yy < h - 4; yy += 14.5) {
        const width = 6 + (yy - y) / 120;
        block(g, x - width, yy, width * 2, 3.2, c.bridge);
        block(g, x - width, yy, width * 2, 0.85, c.trim);
        stroke(g, x - width, yy + 3.2, x + width, yy + 3.2, shade, 0.9);
      }
      block(g, x - 6, 145, 12, 3, c.bridge);
    }
    stroke(g, 256, deck(256), 677, deck(677), shade, 5);
    stroke(g, 256, deck(256) - 1.4, 677, deck(677) - 1.4, c.bridge, 3.6);
    for (let x = 261; x < 671; x += 7)
      line(
        g,
        [
          [x - 3, deck(x) - 1],
          [x, deck(x) + 1.5],
          [x + 3, deck(x) - 1]
        ],
        shade,
        0.72
      );
    stroke(g, 256, deck(256) - 3, 677, deck(677) - 3, blend(c.trim, c.light, 0.25), 0.9);
    for (let x = 264; x < 674; x += 10) lamp(x, deck(x) - 3.6, 1.16);
    for (const x of [294, 315, 600, 619, 638, 657]) {
      const y = deck(x);
      block(g, x - 1.7, y + 1, 3.5, HZ - y - 1, c.bridge);
    }
  }
  function fogBank(g) {
    g.clearRect(0, 0, W, H);
    const c = colors,
      r = random(985),
      color = blend(c.foam, c.middle, 0.12 + night * 0.41);
    for (let j = 0; j < 4; j++) {
      const x0 = 28 + r() * 116,
        y0 = 118 + j * 6,
        w = 250 + r() * 87,
        a = [];
      for (let x = 0; x <= w; x += 2) {
        const z = x / w;
        let depth = sin(z * PI) * (14 + 8 * sin(z * 11) + 3 * sin(z * 27) + 3 * sin(z * 44) + r());
        a.push([x0 + x, y0 - depth]);
      }
      poly(g, a, color + '28');
      for (let i = 0; i < 14; i++) {
        const x = x0 + r() * w * 0.78,
          y = y0 - 5 + r() * 10;
        stroke(g, x, y, x + 16 + r() * 82, y - 0.5, color + '29', 0.6 + r() * 1.5);
      }
    }
  }
  function distance() {
    const g = landscape,
      c = colors,
      r = random(200);
    sky(g);
    hills(g);
    bridge(g);
    block(
      g,
      0,
      HZ,
      W,
      H - HZ,
      gradient(g, HZ, H, [
        [0, c.surf],
        [0.22, c.bay],
        [0.66, c.deep],
        [1, c.bottom]
      ])
    );
    for (let i = 0; i < 230; i++) {
      const x = r() * W,
        reach = 8 + (26 * abs(x - 450)) / 450;
      const y = HZ + r() * reach;
      stroke(g, x, y, x + 7 + r() * 23, y - 0.22, c.near + '44', 0.42 + r() * 1.15);
    }
    for (const [x] of towers) {
      for (let i = 0; i < 43; i++) {
        const y = HZ + r() * 89,
          v = (y - HZ) / 89,
          dx = (r() - 0.5) * (16 + 24 * v);
        g.save();
        g.globalAlpha = (1 - v) * 0.55;
        stroke(g, x + dx - 4, y, x + dx + 4 + r() * 8, y - 0.1, i % 4 ? c.near : c.bridge, 0.6 + r() * 1.4);
        g.restore();
      }
    }
    stroke(g, 0, HZ, 800, HZ, c.dash, 1);
    fogBank(mist);
  }
  const sx = Wharf.stepX,
    sy = Wharf.stepY;
  const bank = (x) => 149 + 0.17 * x + Math.max(0, x - 165) * 0.352;
  function beach(g) {
    const c = colors,
      r = random(561);
    const edge = [
      [0, 142],
      [44, 150],
      [75, 142],
      [103, 151],
      [142, 154],
      [176, 173],
      [212, 183],
      [243, 202],
      [286, 216],
      [331, 250],
      [364, 261],
      [416, 298],
      [455, 302],
      [491, 330],
      [538, 355],
      [580, 390],
      [670, 432],
      [729, 460],
      [0, 460]
    ];
    poly(
      g,
      edge,
      gradient(g, 140, 420, [
        [0, c.sand],
        [0.64, c.rock],
        [1, blend(c.rock, c.ink, 0.64)]
      ]),
      c.ink,
      1.4
    );
    g.save();
    g.clip();
    const light = blend(c.sand, c.light, 0.42),
      base = blend(c.rock, c.ink, 0.47);
    for (let i = 0; i < 600; i++) {
      const x = r() * 590,
        y = 146 + r() * 302;
      line(
        g,
        [
          [x, y],
          [x + r() * 8 + 1, y - 1],
          [x + 8 + r() * 10, y - 0.62]
        ],
        (i % 4 ? base : light) + '5d',
        r() * 0.85 + 0.25
      );
    }
    for (let i = 0; i < 155; i++) {
      const x = r() * 563,
        y = bank(x) + r() * 206,
        d = r() ** 2 * (1 + (y - 110) / 110) + 0.65;
      oval(g, x, y, 1.7 * d, d, (i % 3 ? c.rock : base) + '99');
      stroke(g, x - 0.7 * d, y - d, x + 0.75 * d, y - d, light + 'aa', 0.9);
    }
    function rock(x, y, k) {
      g.save();
      g.translate(x, y);
      g.scale(k, k);
      const q = 4 + r() * 7,
        t = 12 + r() * 7;
      const a = [
        [-17, 2],
        [-12, -q],
        [-4, -q - 3],
        [11, -q + 2],
        [t, 1],
        [8, 4],
        [-12, 5]
      ];
      oval(g, -4, 4, 25, 3, base + '7a');
      poly(g, a, blend(c.ink, c.rock, r() * 0.5 + 0.1));
      poly(g, [a[1], a[2], a[3], [2, -q + 4], [-9, -1], a[0]], c.rock);
      line(g, [a[0], a[1], a[2], [2, -q + 4]], light + '86', 0.94);
      g.restore();
    }
    for (let i = 0; i < 47; i++) {
      const x = r() * 495;
      rock(x, bank(x) + 24 + r() * 155, 0.16 + r() * 0.61);
    }
    for (const pts of [
      [-5, 202, 1.8],
      [29, 215, 1.1],
      [57, 208, 0.7],
      [94, 241, 0.57],
      [144, 198, 0.7],
      [118, 214, 0.9],
      [14, 284, 1.7],
      [194, 333, 1.12],
      [235, 325, 0.65],
      [257, 345, 1],
      [353, 298, 0.85],
      [53, 388, 1.6],
      [23, 399, 2],
      [142, 357, 0.69],
      [294, 273, 0.72],
      [374, 361, 0.93]
    ])
      rock(...pts);
    g.restore();
    const veg = blend(c.ink, '#63844e', 0.68 * (1 - night) + 0.16);
    const leaves = blend(veg, c.sand, 0.5);
    poly(
      g,
      [
        [0, 133],
        [52, 140],
        [98, 145],
        [152, 156],
        [193, 175],
        [221, 185],
        [194, 184],
        [159, 180],
        [121, 184],
        [77, 173],
        [47, 179],
        [0, 172]
      ],
      veg,
      c.ink,
      1.2
    );
    for (let i = 0; i < 285; i++) {
      const x = r() * 204,
        y = 141 + x * 0.2 + r() * 22 - 12 * sin(x / 49),
        len = (4 + 22 * r()) * (1 - (0.68 * x) / 204);
      let t = r() * 0.42 - 0.25;
      const a = x - len * (0.42 + t),
        b = y - len;
      poly(
        g,
        [
          [x - 1.6, y],
          [x - 3, y - len * 0.5],
          [a, b],
          [x - 1, y - len * 0.55],
          [x + 1.5, y]
        ],
        i % 4 ? (i % 3 ? veg : c.ink) : leaves
      );
      if (i % 16 === 0) {
        oval(g, a, b, 1.6 + r(), 1.7, blend(c.light, '#ed8f46', 0.58));
        dot(g, a + 1.7, b - 1, 1.3, c.light);
      }
    }
  }
  function stairs(g) {
    const c = colors,
      r = random(368),
      beam = blend(c.grain, c.ink, 0.5),
      shine = blend(c.wood, c.light, 0.57);
    const wood = (p, f, w = 1.8) => poly(g, p, f, c.ink, w);
    // Piles and the diagonal stringer.
    for (const i of [0, 2, 4]) {
      const x = sx(i) + 13,
        y = sy(i) + 4,
        end = y + 84 - i * 4;
      wood(
        [
          [x, y],
          [x + 11, y],
          [x + 10, end],
          [x - 1, end + 5]
        ],
        beam
      );
      stroke(g, x + 8, y + 7, x + 7, end - 4, c.grain, 2);
      stroke(g, x + 2, y + 5, x + 1, end - 2, c.wood, 1.2);
    }
    wood(
      [
        [155, 185],
        [182, 182],
        [554, 375],
        [544, 387]
      ],
      beam
    );
    stroke(g, 182, 190, 540, 375, c.wood, 1.2);
    for (let i = 0; i < 5; i++) {
      const x = sx(i),
        y = sy(i);
      poly(
        g,
        [
          [x - 14, y + 14],
          [x + 63, y + 14],
          [x + 74, y + 9],
          [x + 33, y + 25],
          [x - 22, y + 19]
        ],
        c.ink + '52'
      );
      wood(
        [
          [x - 15, y + 5],
          [x + 65, y + 5],
          [x + 65, y + 15],
          [x - 16, y + 14]
        ],
        c.grain
      );
      wood(
        [
          [x - 15, y + 5],
          [x + 9, y - 6],
          [x + 89, y - 7],
          [x + 65, y + 5]
        ],
        c.wood
      );
      wood(
        [
          [x + 65, y + 5],
          [x + 89, y - 7],
          [x + 89, y + 2],
          [x + 65, y + 15]
        ],
        beam
      );
      stroke(g, x + 9, y - 4.8, x + 84, y - 5.9, shine, 1.7);
      stroke(g, x - 9, y + 7, x + 60, y + 7, c.wood, 0.9);
      for (let j = 0; j < 9; j++) {
        const xx = x - 9 + r() * 49 + j * 2.3;
        stroke(
          g,
          xx,
          y + 3 - j * 0.88,
          xx + 5 + r() * 18,
          y + 2.55 - j * 0.88,
          j % 4 ? c.grain + 'b3' : c.light,
          0.68
        );
      }
      dot(g, x + 2, y + 10, 1.65, c.ink);
      dot(g, x + 51, y + 10, 1.65, c.ink);
    }
    for (const i of [0, 2, 4]) {
      const x = sx(i) + 9,
        y = sy(i) - 6;
      wood(
        [
          [x - 5, y],
          [x + 2, y - 2],
          [x + 3, y - 69],
          [x - 6, y - 70]
        ],
        c.grain
      );
      stroke(g, x - 3, y - 5, x - 3.7, y - 65, c.wood, 1.8);
      stroke(g, x, y - 10, x + 0.5, y - 65, beam, 0.8);
    }
    wood(
      [
        [159, 91],
        [168, 87],
        [514, 262],
        [515, 270],
        [506, 271],
        [159, 96]
      ],
      c.wood,
      2.1
    );
    poly(
      g,
      [
        [161, 92],
        [168, 88],
        [511, 262],
        [505, 263]
      ],
      shine
    );
    stroke(g, 163, 95, 505, 268, c.grain, 2.4);
    for (let j = 0; j < 14; j++) {
      let x = 177 + r() * 280,
        y = 101 + (x - 175) * 0.506;
      stroke(g, x, y, x + 12, y + 6.25, c.grain, 0.73);
    }
  }
  const wet = layer();
  function cut() {
    wet.clearRect(0, 0, W, H);
    wet.drawImage(shore.canvas, 0, 0, W, H);
    wet.globalCompositeOperation = 'destination-in';
    block(
      wet,
      0,
      0,
      W,
      H,
      gradient(wet, tideY - 4, tideY + 155, [
        [0, '#ffffff94'],
        [0.23, '#ffffff53'],
        [0.79, '#ffffff32'],
        [1, '#ffffff2c']
      ])
    );
    wet.globalCompositeOperation = 'source-over';
  }
  function surface(x, t) {
    const rise = clamp(1 - x / 254);
    const nearest = clamp(Math.round((x - sx(0) - 48) / 75), 0, 4);
    const fromLetter = abs(x - sx(nearest) - 48);
    return (
      tideY +
      rise * rise * 86 +
      rise * (7 * sin(x / 21) + 6 * sin(x / 41)) +
      (2.4 * sin(x / 28 + t * 1.26) + 1.43 * sin(x / 14 - t * 1.85) + 0.95 * sin(x / 7 + t * 0.8)) *
        (0.25 + 0.85 * smooth(0, 34, fromLetter))
    );
  }
  function nearShore(g, t) {
    const c = colors,
      edge = [],
      wash = [];
    g.drawImage(wet.canvas, 0, 0, W, H);
    for (let x = -6; x <= W + 8; x += 3) {
      const y = surface(x, t);
      edge.push([x, y]);
      if (y > bank(x) - 2) wash.push([x, y]);
    }
    g.save();
    g.beginPath();
    g.moveTo(-6, -2);
    for (const pt of edge) g.lineTo(...pt);
    g.lineTo(W + 9, -2);
    g.closePath();
    g.clip();
    g.drawImage(shore.canvas, 0, 0, W, H);
    g.restore();
    if (wash.length > 1) {
      g.save();
      g.globalAlpha = 0.86;
      line(g, wash, c.foam, 2.25);
      g.globalAlpha = 0.35;
      line(
        g,
        wash.map(([x, y]) => [x, y + 6 + 2.5 * sin(x / 22 + t)]),
        c.dash,
        1.45
      );
      g.restore();
      for (let i = 1; i < wash.length; i += 7) {
        const [x, y] = wash[i],
          v = 0.5 + 0.5 * sin(i * 0.456 + t * 0.83);
        stroke(g, x - 6, y + 5 + v * 5, x + 2 + v * 8, y + 5 + v * 4, c.foam + '9a', 0.6 + v);
        dot(g, x - 2, y + 3, 1.15 * v, c.foam);
      }
    }
    for (let i = 0; i < 5; i++) {
      const x = sx(i),
        y = sy(i),
        post = x + 18;
      if (i % 2 === 0 && y < tideY && y + 88 - i * 4 > tideY) {
        for (let n = 0; n < 3; n++) {
          const p = (t * 0.29 + n / 3) % 1;
          g.save();
          g.strokeStyle = c.foam;
          g.globalAlpha = (1 - p) * 0.84;
          g.lineWidth = 1.6 - p * 0.9;
          g.beginPath();
          g.ellipse(post, surface(post, t) + p * 6, 8 + p * 26, 2.2 + 4 * p, 0, 0.12, PI - 0.06);
          g.stroke();
          g.restore();
        }
      }
      if (i % 2 === 0 && tideY < y - 6 && tideY > y - 69) {
        const s = surface(x + 8, t);
        line(
          g,
          [
            [x - 6, s],
            [x + 2, s + 1],
            [x + 11, s + 1.7],
            [x + 24, s - 0.7]
          ],
          c.foam,
          1.6
        );
      }
      if (abs(tideY - y - 6) < 12) {
        for (let j = 0; j < 4; j++) {
          const xx = x - 18 + 21 * j,
            yy = surface(xx, t);
          stroke(g, xx, yy, xx + 14, yy + 0.6 * sin(t + j), c.foam, 1.5);
        }
      }
    }
  }
  const r = random(771),
    ripples = [],
    sparkles = [];
  for (let i = 0; i < 610; i++) {
    const d = pow(r(), 1.57);
    ripples.push([
      r() * 850 - 25,
      HZ + 1 + d * (H - HZ),
      d,
      1 + r() * (11 + 23 * d),
      TAU * r(),
      0.58 + r() * 0.74
    ]);
  }
  for (let i = 0; i < 275; i++) {
    const d = pow(r(), 1.49);
    sparkles.push([d, r() + r() - 1, r() * TAU, 2 + r() * 9, r()]);
  }
  function waves(g, t) {
    const c = colors;
    g.save();
    for (let j = 0; j < ripples.length; j++) {
      const [x, y, d, w, p, rate] = ripples[j],
        phase = t * rate;
      const a = p + phase * 1.35 + y * 0.051,
        s = sin(a),
        b = sin(x * 0.048 - y * 0.066 + phase);
      const xx = x + (4 + d * 13) * b,
        yy = y + (0.18 + d * 2.4) * s;
      let size = w * (0.85 + sin(p + phase * 0.87) * 0.35);
      g.globalAlpha = (j % 4 ? 0.32 : 0.64) * (0.68 + 0.32 * cos(a + 0.8));
      g.strokeStyle = j % 6 === 0 ? c.foam : j % 3 === 0 ? c.dash : c.bottom;
      g.lineWidth = (0.75 + 0.7 * d) * rate;
      g.beginPath();
      g.moveTo(xx - size * 0.53, yy + 0.35 * b);
      g.lineTo(xx, yy + (0.5 + d * 0.48) * sin(a + 0.26));
      g.lineTo(xx + size * 0.5, yy - 0.49 * b);
      g.stroke();
    }
    // Reflected moonlight or sunlight breaks into irregular, travelling dashes.
    const strength = clamp(shine.sun + shine.lunar, 0, 1.3);
    if (strength > 0.01) {
      const col = blend('#ffda83', '#e9efcf', night);
      for (const [d, spread, p, w, power] of sparkles) {
        const phase = t * (0.88 + power * 0.92) + p;
        const pulse = 0.5 + 0.5 * sin(phase + d * 39);
        const x = shine.x + spread * (27 + 89 * d) + sin(d * 98 + t * 1.25) * (3 + 6 * d) + sin(phase * 1.38) * 4;
        const y = HZ + 1 + d * 302 + sin(phase) * (0.8 + 2 * d);
        const extent = (w + 7 * d) * (0.25 + 1.15 * pulse);
        g.globalAlpha = clamp(strength * (1 - abs(spread)) * (1 - d * 0.38) * (0.28 + pulse * 0.94));
        stroke(
          g,
          x - extent * 0.58,
          y,
          x + extent * 0.6,
          y + sin(phase) * 0.72,
          power > 0.78 ? '#fffadf' : col,
          0.45 + pulse * (0.92 + 1.65 * d)
        );
      }
    }
    if (night > 0.01) {
      for (let j = 0; j < 165; j++) {
        const x = j % 2 ? 376 : 537,
          d = (j % 31) / 31;
        const a = sin(j * 373.51 + t * 1.5),
          p = cos(t * 1.3 + j * 0.591);
        const xx = x + (7 + 21 * d) * sin(j * 117.39) + 5 * a,
          y = HZ + d * d * 115 + p * 1.2;
        g.globalAlpha = night * (0.29 + 0.27 * a) * (0.95 - 0.6 * d);
        stroke(g, xx, y, xx + 6 + 5.8 * p, y - 0.45 * a, j % 3 ? '#ffc464' : '#ef7447', 1.1 + 0.6 * p);
      }
      for (let j = 0; j < 76; j++) {
        const x = 258 + j * 5.7,
          y = HZ + 4 + 12 * sin(j * 146.3) ** 2;
        g.globalAlpha = night * (0.45 + 0.33 * cos(t * 1.15 + j * 52));
        stroke(g, x, y, x + 2.8 + 2 * sin(t + j), y - 0.23, '#ffe79c', 0.82);
      }
    }
    g.restore();
  }
  function boat(g, t) {
    const x = 872 - ((t * 10.8 + 160) % 906),
      y = 205 + 1.2 * sin(t * 1.68);
    if (x < 100 || x > 836) return;
    const c = colors;
    g.save();
    g.translate(x, y);
    for (let j = 0; j < 34; j++) {
      const m = (j / 34 + t * 0.24) % 1;
      const xx = m * 103 + 13,
        yy = m * 7 * sin(j * 4) - 3 * m;
      g.globalAlpha = (1 - m) * 0.88;
      stroke(g, xx, yy, xx + 7 + 6 * cos(j), yy - 0.24, c.foam, 0.66 + sin(j) ** 2);
    }
    for (let j = 0; j < 14; j++) {
      const xx = sin(j * 22 + t) * 15,
        f = sin(t * 2 + j);
      g.globalAlpha = (14 - j) / 22;
      stroke(
        g,
        xx,
        j * 1.51 + 2,
        xx + 9 + f * 5,
        j * 1.51 + 2.4,
        j % 5 ? c.ink : night > 0.4 ? '#ffcf82' : c.foam,
        1.4
      );
    }
    g.globalAlpha = 1;
    g.rotate(0.019 * sin(t * 1.5));
    const shell = blend('#f9ecd1', '#9dafaa', night);
    poly(
      g,
      [
        [-28, -6],
        [23, -6],
        [20, 0],
        [-21, 0]
      ],
      c.ink,
      c.ink,
      0.8
    );
    poly(
      g,
      [
        [-27, -6],
        [23, -6],
        [22, -4],
        [-25, -4]
      ],
      '#d86645'
    );
    poly(
      g,
      [
        [-21, -7],
        [-17, -12],
        [15, -12],
        [19, -7]
      ],
      shell,
      c.ink,
      0.78
    );
    block(g, -12, -17, 14, 5, c.ink);
    block(g, -13, -17, 16, 1.5, shell);
    stroke(g, -3, -17, -3, -24, c.ink, 0.9);
    block(g, -2.8, -23, 5, 2, c.bridge);
    block(g, 6, -15, 5, 3, c.ink);
    for (let j = 0; j < 8; j++) block(g, -16 + j * 4, -11, 3.15, 2.7, night > 0.28 ? '#ffdb85' : c.ink);
    block(g, -10, -15, 6, 2.35, night > 0.28 ? '#ffdf89' : shell);
    if (night > 0.2) {
      glow(g, -6, -10, 17, '#ffd574', 0.23);
      dot(g, -19, -8, 1.1, '#ffc682');
      dot(g, 18, -7, 0.85, '#ffc883');
    }
    g.restore();
  }
  function life(g, t) {
    const c = colors;
    {
      const u =
        smooth(day.rise - 50, day.rise + 30, minutes) * (1 - smooth(day.rise + 56, day.rise + 205, minutes));
      g.save();
      g.globalAlpha = 0.27 + u * 0.72;
      g.drawImage(mist.canvas, -66 + sin(t * 0.058) * 47 + u * 54, -2 + sin(t * 0.21) * 1.7, W, H);
      g.restore();
    }
    if (night > 0.15) {
      for (const [x, y] of towers) {
        const phase = 0.5 + 0.5 * cos(t * 1.43);
        for (let i of [-5, 5]) {
          const yy = y - 3;
          glow(g, x + i, yy, 7, '#ff6a3d', night * (0.24 + 0.5 * phase));
          dot(g, x + i, yy, 1.3 + phase * 0.2, blend('#fc6139', '#ffd29c', phase * 0.73));
        }
      }
    }
    if (night < 0.87) {
      g.save();
      g.globalAlpha = 1 - smooth(0.21, 0.88, night);
      for (let i = 0; i < 3; i++) {
        const x = 846 - ((t * 15 + 212 + i * 23) % 946),
          y = 33 + (i % 2) * 8 + 4.5 * sin(t * 0.54 + i);
        const v = sin(t * 3.7 - i * 0.82);
        const a = 2.4 + v * (1.9 + 1.1 * sin(t * 0.91 + i));
        const w = 6.9 - i * 0.82;
        g.beginPath();
        g.moveTo(x - w, y - a);
        g.quadraticCurveTo(x - 3, y - a - 1, x, y + 0.7);
        g.quadraticCurveTo(x + 2.3, y - a - 1.1, x + w, y - a - 1.3);
        g.lineWidth = 1.42;
        g.strokeStyle = c.ink;
        g.stroke();
      }
      g.restore();
    }
  }
  function envelope(g, t, slot) {
    const { x: EX, y: EY, available: reachable } = slot;
    const sc = canvas.clientWidth < 450 ? 1.31 : 1.08;
    const age = motion.matches || still ? 10 : t - (slot.revealedAt ?? -10);
    if (slot === selected && slots.length > 1) {
      g.save();
      g.strokeStyle = night > 0.4 || !reachable ? '#ffecb9' : '#973b2f';
      g.setLineDash([5, 5]);
      g.lineWidth = 1.7;
      g.beginPath();
      g.arc(EX, EY, 32 * sc, 0, TAU);
      g.stroke();
      g.restore();
    }
    const lift = reachable ? 1 - smooth(0, 0.62, age) : 0;
    g.save();
    g.translate(EX, EY + (reachable ? -0.5 - 6 * sin(lift * PI) : 5 + sin(t * 1.9) * 1.4));
    g.rotate(reachable ? -0.13 - 0.14 * lift : -0.21 + 0.09 * sin(t * 1.65));
    g.scale(sc, sc);
    const ink = '#183c41';
    if (!reachable) {
      glow(g, 4, -2, 27, '#ffc477', 0.19);
      poly(
        g,
        [
          [-16, 8],
          [12, -10],
          [16, 8]
        ],
        '#df5339',
        ink,
        1.55
      );
      line(
        g,
        [
          [-14, 7],
          [11, -9],
          [14, 5]
        ],
        '#ffd998',
        1.12
      );
      line(
        g,
        [
          [8, -1],
          [10, -2],
          [11, 3]
        ],
        '#fff1c5',
        1.36
      );
      stroke(g, -3, 10, 11, 10, colors.foam + 'ac', 1.1);
    } else {
      g.scale(1 - 0.38 * lift, 1 - 0.65 * lift);
      block(g, -24, -10, 51, 26, '#0625345e');
      poly(
        g,
        [
          [-24, -12],
          [24, -12],
          [24, 12],
          [-24, 12]
        ],
        '#fff0c8',
        ink,
        1.85
      );
      poly(
        g,
        [
          [-23, 11],
          [0, -4],
          [23, 11]
        ],
        '#ffe8ac',
        '#af875e',
        1.08
      );
      poly(
        g,
        [
          [-23, -11],
          [0, 3],
          [23, -11]
        ],
        '#fff7de',
        '#956c50',
        1.35
      );
      block(g, 12, -9, 9, 7, '#d34930');
      block(g, 14, -7, 5, 3, '#ea7350');
      dot(g, 0, 3, 2.25, '#aa4731');
    }
    g.restore();
    if (!reachable && tideY > EY - 3 && tideY < EY + 10) {
      const wash = surface(EX, t);
      line(
        g,
        [
          [EX - 20, wash + 0.7],
          [EX - 8, wash - 0.8],
          [EX + 6, wash],
          [EX + 20, wash + 1]
        ],
        colors.foam + 'd0',
        1.5
      );
    }
    if (reachable && age < 1.6 && tideY - EY < 58) {
      for (let i = 0; i < 2; i++) {
        const p = age - i * 0.19;
        if (p < 0) continue;
        const x = EX + 21 - i * 37,
          y0 = EY + 9;
        if (p < 0.31) oval(g, x, mix(y0, tideY, (p / 0.31) ** 2), 1.75, 2.55, colors.foam);
        else {
          g.save();
          const q = clamp((p - 0.31) / 0.9);
          g.globalAlpha = 1 - q;
          g.strokeStyle = colors.foam;
          g.lineWidth = 1.45;
          g.beginPath();
          g.ellipse(x, tideY + 1, 4 + 24 * q, 1 + q * 5.4, 0, 0, TAU);
          g.stroke();
          g.restore();
        }
      }
    }
  }
  function draw() {
    const g = screen;
    g.drawImage(landscape.canvas, 0, 0, W, H);
    life(g, tick);
    waves(g, tick);
    boat(g, tick);
    visitors(g, tick);
    nearShore(g, tick);
    for (const slot of slots) envelope(g, tick, slot);
    for (let i = effects.length - 1; i >= 0; i--) {
      const { x, y, at } = effects[i],
        p = (tick - at) / 1.7;
      if (p >= 1) {
        effects.splice(i, 1);
        continue;
      }
      g.save();
      g.strokeStyle = colors.foam;
      g.lineWidth = 1.42;
      for (let j = 0; j < 2; j++) {
        const q = p - 0.16 * j;
        if (q < 0) continue;
        g.globalAlpha = 0.93 * (1 - q) ** 2;
        g.beginPath();
        g.ellipse(x, y, 3 + q * 63, 1 + q * 12, 0, 0, TAU);
        g.stroke();
      }
      g.restore();
    }
    g.drawImage(paper.canvas, 0, 0, W, H);
  }

  // The clocks run only while the print is visible. At most one small visitor
  // at a time, with long quiet intervals between appearances.
  let arrival = 9 + Math.random() * 12,
    call = 0;
  function visitors(g, t) {
    if (still || motion.matches || t < arrival) return;
    const age = t - arrival;
    if (call % 2 === 0) seal(g, age);
    else if (night > 0.5) meteor(g, age);
    else pelicans(g, age);
    if (age > 12) {
      arrival = t + 16 + Math.random() * 23;
      call++;
    }
  }
  function seal(g, t) {
    if (t > 7) return;
    const a = smooth(0, 1.25, t) * (1 - smooth(5.45, 6.62, t));
    const x = 596 + 35 * sin(call * 3.47) + 6 * sin(t * 0.82),
      y = 272 + 2 * sin(1.9 * t);
    const c = colors;
    g.save();
    g.translate(x, y);
    for (let i = 0; i < 3; i++) {
      const p = (t * 0.36 + i / 3) % 1;
      g.globalAlpha = (1 - p) * 0.68 * smooth(0, 0.7, t) * (1 - smooth(6, 7, t));
      g.beginPath();
      g.ellipse(0, 0, 13 + p * 28, 2 + p * 5, 0, 0, TAU);
      g.lineWidth = 1.2;
      g.strokeStyle = c.foam;
      g.stroke();
    }
    g.globalAlpha = 1;
    g.beginPath();
    g.rect(-33, -56, 66, 57);
    g.clip();
    g.translate(0, 21 - 31 * a);
    g.rotate(-0.17 + 0.14 * sin(1.6 * t));
    const fur = blend('#736b5e', '#364859', night);
    oval(g, 0, 8, 12, 18, c.ink);
    oval(g, 0, 7, 10.6, 17, fur);
    dot(g, 0, -3, 13.2, c.ink);
    dot(g, 0, -3, 12.1, fur);
    g.beginPath();
    g.arc(0, -3, 11.7, 3.5, 5.8);
    g.strokeStyle = c.sand;
    g.stroke();
    for (const side of [-1, 1]) {
      const blink = abs(t - 3.43) < 0.12;
      oval(g, side * 6, -5, 2.1, blink ? 0.53 : 2.38, '#071f28');
      if (!blink) dot(g, side * 6 + 0.44, -5.5, 0.78, '#fff6cd');
      oval(g, side * 2.55, 1, 4.4, 3.8, blend(c.wood, c.sand, 0.53));
      for (let j = 0; j < 3; j++) stroke(g, side * 4, 1 + j, side * (12 + j), -1 + j * 3, c.foam, 0.74);
    }
    poly(
      g,
      [
        [-3, -2],
        [3, -2],
        [0, 1]
      ],
      '#132732'
    );
    g.restore();
    stroke(g, x - 11 * a, y + 1, x + 11 * a, y + 1, c.foam, 1.5);
  }
  function pelicans(g, t) {
    g.save();
    g.fillStyle = colors.ink;
    for (let i = 0; i < 3; i++) {
      const x = 886 - t * 87 + i * 37,
        y = 58 + 12 * i + 4 * sin(t * 1.14 - i);
      const lift = -5 + sin(t * 4.5 - i) * 9 * smooth(0.32, 0.72, cos(t * 1.24 - i * 0.22));
      g.save();
      g.translate(x, y);
      g.scale(1 - i * 0.1, 1 - i * 0.1);
      oval(g, 0, 0, 7, 1.8, colors.ink);
      dot(g, -7, -1, 1.8, colors.ink);
      poly(
        g,
        [
          [-7, -2],
          [-17, 0.5],
          [-9, 0.4]
        ],
        colors.ink
      );
      poly(
        g,
        [
          [-4, 0],
          [-2, lift],
          [9, lift - 3],
          [15, lift - 3],
          [3, lift + 1],
          [2, 0]
        ],
        colors.ink
      );
      poly(
        g,
        [
          [-4, 0],
          [-5, lift * 0.69],
          [-12, lift - 1],
          [-4, lift * 0.53],
          [1, 1]
        ],
        colors.ink
      );
      g.restore();
    }
    g.restore();
  }
  function meteor(g, t) {
    if (t > 1.42) return;
    const p = t / 1.42,
      x = 322 - p * 185,
      y = 7 + p * 70;
    g.save();
    g.globalAlpha = sin(PI * p);
    const light = g.createLinearGradient(x, y, x + 69, y - 26);
    light.addColorStop(0, '#fff6d9');
    light.addColorStop(1, '#ffffef00');
    stroke(g, x, y, x + 69, y - 26, light, 1.6);
    glow(g, x, y, 6, '#fff8ca', 0.64);
    dot(g, x, y, 1.5, '#fff8dc');
    g.restore();
  }

  let frame = 0,
    previous = 0,
    covered = false;
  function schedule() {
    if (frame || still || motion.matches || document.hidden || covered || !visible || !colors) return;
    frame = requestAnimationFrame(animate);
  }
  function animate(now) {
    frame = 0;
    if (!still && !motion.matches && !covered && visible && !document.hidden && now - previous >= 40) {
      tick += Math.min(0.1, (now - previous) / 1000);
      previous = now;
      draw();
    }
    schedule();
  }
  function set(time, height, cards, focus) {
    const m = Math.floor(time / 60000);
    const y = Wharf.waterline(height);
    if (m !== displayedMinute) {
      day = Wharf.light(time);
      minutes = day.minutes;
      lighting();
      distance();
      shore.clearRect(0, 0, W, H);
      beach(shore);
      stairs(shore);
    }
    if (y !== tideY || m !== displayedMinute) {
      displayedMinute = m;
      tideY = y;
      cut();
    }
    slots = cards;
    selected = focus;
    for (const slot of slots) {
      if (slot.wasDry === false && slot.available) slot.revealedAt = tick;
      if (!slot.available) slot.revealedAt = undefined;
      slot.wasDry = slot.available;
    }
    draw();
    schedule();
    return { sky: blend(colors.zenith, colors.sky, 0.47), night: night > 0.5 };
  }
  canvas.addEventListener('pointerdown', (event) => {
    if (still || motion.matches || !colors) return;
    const x = (event.offsetX * W) / canvas.clientWidth,
      y = (event.offsetY * H) / canvas.clientHeight;
    if (y < HZ || (y > bank(x) && y < surface(x, tick))) return;
    if (effects.length > 5) effects.shift();
    effects.push({ x, y, at: tick });
  });
  document.addEventListener('visibilitychange', schedule);
  motion.addEventListener('change', schedule);
  if (typeof IntersectionObserver !== 'undefined') {
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      schedule();
    }).observe(canvas);
  }
  if (typeof ResizeObserver !== 'undefined')
    new ResizeObserver(() => {
      if (colors) draw();
    }).observe(canvas);
  printGrain();
  return {
    set,
    pause(value) {
      still = value;
      schedule();
    },
    cover(value) {
      covered = value;
      schedule();
    }
  };
}
