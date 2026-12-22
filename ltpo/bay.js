'use strict';

// Seconds of visible animation, independent of the date, tide and light.
// Leave a stretch of empty water between each of the small events.
const BayMotion = (() => {
  const cycle = 132;
  const visits = [
    [3, 15, 'pelicans'],
    [19, 27, 'blow'],
    [31, 43, 'porpoise'],
    [48, 61, 'cormorants'],
    [64, 74, 'flukes'],
    [78, 114, 'climber'],
    [118, 125, 'seal'],
    [128, 130, 'meteor']
  ];
  function sighting(seconds) {
    const t = seconds % cycle;
    for (const [start, end, name] of visits) {
      if (t >= start && t < end) return { name, age: t - start, lap: Math.floor(seconds / cycle) };
    }
    return null;
  }

  // Natural low tides get a beach visit in the next quiet gap. Moving the
  // slider into low water brings the crab out immediately, once per crossing.
  function createRotation() {
    const quiet = 3;
    const duration = 9;
    const slot = duration + quiet;
    let delay = 0;
    let resumeAt = 0;
    let crabAt = -Infinity;
    let sliderLow = false;
    let onBeach = false;
    return (seconds, lowTide, manual = false) => {
      const t = seconds - delay;
      const visit = seconds < resumeAt ? null : sighting(t);
      const enteredLow = manual && lowTide && !sliderLow;
      sliderLow = manual && lowTide;
      if (enteredLow && !onBeach) {
        // Skip the offscreen lead-in so a claw is visible on the input frame.
        crabAt = seconds - 0.6;
      } else if (lowTide && !visit && seconds >= crabAt + cycle + slot && t >= quiet && !sighting(t - quiet)) {
        crabAt = seconds;
      }

      // Let a sighting already in progress finish. Hold just the empty part
      // of the timeline so a new visitor won't start during the crab's turn.
      const extra = crabAt + slot - Math.max(seconds, resumeAt);
      if (!visit && lowTide && extra > 0) {
        delay += extra;
        resumeAt = crabAt + slot;
      }
      const age = seconds - crabAt;
      onBeach = lowTide && age < duration;
      return { visit, crabAge: onBeach ? age : null };
    };
  }

  // Travel between the right edge and the open channel, well beyond the
  // staircase. Both the hull and its trailing wake sample this same route.
  function ferry(seconds) {
    const phase = (seconds + 9) % cycle;
    const outbound = phase < 55;
    const p = outbound ? phase / 42 : (110 - phase) / 42;
    if (p < -0.16 || p >= 1) return null;
    const depth = (1 - p) * (1 + 0.72 * p);
    const scale = 0.13 + 0.87 * depth;
    return {
      x: 455 + 425 * (1 - p) ** 2,
      y: 162 + 47 * depth,
      scale,
      width: scale * (1 - 0.55 * p ** 3),
      direction: outbound ? -1 : 1,
      opacity: Math.min(1, (1 - p) * 11)
    };
  }

  // Endpoints and sag of the three main cables, in illustration coordinates.
  const cables = [
    [256, 149, 376, 68, 12],
    [376, 68, 537, 50, 52],
    [537, 50, 676, 131, 21]
  ];
  function cablePoint(span, fraction) {
    const [x1, y1, x2, y2, sag] = cables[span];
    return [x1 + (x2 - x1) * fraction, y1 + (y2 - y1) * fraction + 4 * sag * fraction * (1 - fraction)];
  }
  return { cycle, sighting, createRotation, ferry, cablePoint };
})();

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
    manualTide = false,
    slots = [],
    selected,
    still = false,
    visible = true;
  const effects = [];
  const rotation = BayMotion.createRotation();
  // Use the same low water mark that uncovers the fourth step.
  const crabLine = Wharf.waterline(Wharf.limit(3));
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
      const cable = [];
      for (let n = 0; n <= 64; n++) {
        const [x, y] = BayMotion.cablePoint(i, n / 64);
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
    const hull = BayMotion.ferry(t);
    if (!hull) return;
    const c = colors;
    g.save();
    for (let j = 0; j < 38; j++) {
      const m = (j / 38 + t * 0.24) % 1;
      const wake = BayMotion.ferry(t - m * 4.8);
      if (!wake || wake.direction !== hull.direction) continue;
      const x = wake.x - wake.direction * 17 * wake.width;
      const y = wake.y + wake.scale * ((2 + 7 * m) * sin(j * 4) - 1);
      g.globalAlpha = (1 - m) * 0.84 * wake.opacity * hull.opacity;
      stroke(
        g,
        x,
        y,
        x - wake.direction * (7 + 5 * cos(j)) * wake.width,
        y - 0.24,
        c.foam,
        (0.66 + sin(j) ** 2) * wake.scale
      );
    }
    g.translate(hull.x, hull.y + hull.scale * 0.85 * sin(t * 1.68));
    g.scale(-hull.direction * hull.width, hull.scale);
    for (let j = 0; j < 14; j++) {
      const xx = sin(j * 22 + t) * 15,
        f = sin(t * 2 + j);
      g.globalAlpha = (hull.opacity * (14 - j)) / 22;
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
    g.globalAlpha = hull.opacity;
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
      // Send the distant gulls off to the left as the first pelicans arrive.
      for (let i = 0; i < 3; i++) {
        const x = 846 - ((t * 15 + 762 + i * 23) % 946),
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
    const wildlife = motion.matches ? null : rotation(tick, tideY >= crabLine, manualTide);
    if (wildlife?.visit) visitors(g, wildlife.visit);
    nearShore(g, tick);
    if (wildlife && wildlife.crabAge !== null) crab(g, wildlife.crabAge);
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

  function visitors(g, { name, age, lap }) {
    switch (name) {
      case 'pelicans':
        return pelicans(g, age, lap);
      case 'blow':
        return whaleBlow(g, age, lap);
      case 'porpoise':
        return porpoise(g, age, lap);
      case 'cormorants':
        return cormorants(g, age, lap);
      case 'flukes':
        return flukes(g, age, lap);
      case 'climber':
        return climber(g, age);
      case 'seal':
        return seal(g, age, lap);
      case 'meteor':
        if (night > 0.5) meteor(g, age);
        break;
    }
  }

  function crab(g, t) {
    // Two sideways dashes, a pause to work the claws, then back to the rocks.
    const x =
      -36 +
      96 * smooth(0, 1.7, t) +
      53 * smooth(2, 3.1, t) -
      27 * smooth(5.95, 6.65, t) -
      122 * smooth(7.04, 9, t);
    const y = 301 - 4 * sin(x / 41) - 3 * smooth(6, 7.5, t);
    const scale = canvas.clientWidth < 450 ? 1.17 : 1;
    const stride = (x * TAU) / (14 * scale);
    const ink = blend('#542e24', '#301e25', night);
    const rust = blend('#b43d23', '#a34632', night);
    const shell = blend('#df6233', '#ca6340', night);
    const rim = blend('#ffbc79', '#ffc086', night);
    g.save();
    g.translate(x, y);
    g.scale(scale, scale);
    oval(g, 0, 7.3, 20, 3.5, colors.ink + '58');
    oval(g, 0, 6.6, 12, 2, ink + '68');
    // Alternating pairs lift at the knee as their feet come forward.
    for (const side of [-1, 1]) {
      g.save();
      g.scale(side, 1);
      for (let i = 0; i < 4; i++) {
        const phase = stride + i * 2.6 + side * 1.4;
        const reach = 3.4 * sin(phase) * side;
        const lift = 2.5 * Math.max(0, cos(phase));
        const knee = [19 - i * 2.6 + reach * 0.4, -1.3 + i * 1.5 - lift * 0.55];
        const foot = [22.5 - i * 3.5 + reach, 6 + i * 1.15 - lift];
        const leg = [[7, 1], knee, foot];
        line(g, leg, ink, 2.5);
        line(g, leg, i < 2 ? rust : shell, 1.35);
      }
      // The outer finger stays fixed to the palm. The inner one hinges shut.
      const u = t - (side > 0 ? 0.62 : 0);
      const pinch = smooth(2.88, 3.55, u) * (1 - smooth(5.15, 5.75, u));
      const open = pinch * (0.54 + 0.46 * cos(((u - 3.55) * TAU) / 0.88));
      const wrist = [18, -5 - 4.7 * pinch - 1.3 * open + 0.55 * sin(stride + side)];
      const arm = [[9, 0], [14, 1], wrist];
      line(g, arm, ink, 4.8);
      line(g, arm, rust, 3.25);
      g.translate(...wrist);
      g.rotate(-0.15 - 0.25 * pinch);
      g.beginPath();
      g.moveTo(-3, 2);
      g.bezierCurveTo(2, 5, 7.5, 0, 5.1, -8);
      g.quadraticCurveTo(3.4, -3.4, -0.4, -2.6);
      g.quadraticCurveTo(-5, -2, -3, 2);
      g.fillStyle = rust;
      g.strokeStyle = ink;
      g.lineWidth = 1.1;
      g.fill();
      g.stroke();
      stroke(g, 5, -7.2, 4.3, -5.1, rim, 1.25);
      g.rotate(-0.12 - 0.98 * open);
      g.beginPath();
      g.moveTo(-3.3, 0.4);
      g.quadraticCurveTo(-5.3, -6, 4.1, -8.2);
      g.quadraticCurveTo(0.6, -4.6, 0, -0.5);
      g.fillStyle = shell;
      g.fill();
      g.stroke();
      stroke(g, 3.5, -7.9, 1.3, -6.9, rim, 1.3);
      g.restore();
    }
    g.translate(0, 0.45 * sin(2 * stride));
    oval(g, 0, 0, 12.6, 7.4, ink);
    oval(g, 0, -0.5, 11.6, 6.3, rust);
    oval(g, 0, -2.1, 10.5, 4.7, shell);
    stroke(g, -6, -4.7, 3.5, -5.5, rim, 1.1);
    for (const side of [-1, 1]) {
      stroke(g, side * 4, -4, side * 5.2, -7.3, ink, 2.7);
      dot(g, side * 5.2, -7.7, 2, colors.ink);
      dot(g, side * 5.2 - 0.4, -8.3, 0.86, colors.light);
      dot(g, side * 7.6, -1.1, 0.92, rim);
      dot(g, side * 5.7, 0.5, 0.6, rim);
    }
    g.restore();
  }

  // A disturbed patch of water expands, breaks into highlights, then settles.
  function rings(g, x, y, age, duration, radius) {
    if (age <= 0 || age >= duration) return;
    g.save();
    for (let i = 0; i < 3; i++) {
      const p = (age / duration - i * 0.13) / (1 - i * 0.13);
      if (p <= 0) continue;
      const w = radius * (0.21 + 0.79 * p) * (1 - 0.14 * i);
      g.globalAlpha = smooth(0, 0.15, p) * (1 - p) ** 1.5 * (0.76 - i * 0.1);
      for (let j = 0; j < 3; j++) {
        const a = 0.26 * i + (j * TAU) / 3 + p * 0.4;
        g.beginPath();
        g.ellipse(x + 2 * p, y, w, 0.15 * w, 0, a, a + 1.63);
        g.strokeStyle = j === 1 ? colors.deep : colors.foam;
        g.lineWidth = 1.25 - p * 0.65;
        g.stroke();
      }
    }
    g.restore();
  }

  // Fixed droplet trajectories keep the spray coherent between frames.
  const spray = Array.from({ length: 108 }, (_, i) => ({
    drop: i % 3 === 0,
    delay: r() * 1.05,
    speed: 0.66 + r() * 0.4,
    spread: (r() + r() - 1) * 24,
    size: 0.4 + r() * 0.6
  }));

  function whaleBlow(g, t, lap) {
    const c = colors;
    const x = 501 + 15 * sin(lap * 2.8);
    const y = 224 + 5 * sin(lap * 1.6);
    const rise = smooth(0.2, 1.55, t) * (1 - smooth(2.9, 5.2, t));
    const drift = (t - 1.4) * 3;
    rings(g, x, y, t, 4.5, 38);
    rings(g, x + 10, y, t - 3.4, 4.4, 48);
    g.save();
    g.translate(x, y);
    // A low sliver of back. The plume is much easier to spot than the whale.
    if (rise > 0) {
      g.save();
      g.translate(drift, 0);
      oval(g, -2, 0.5, 26 * rise, 1.7 * rise, c.ink + '51');
      g.scale(sqrt(rise), rise);
      g.beginPath();
      g.moveTo(-24, 0);
      g.bezierCurveTo(-12, -2, -10, -4.2, 2, -4);
      g.bezierCurveTo(14, -3.9, 16, -1.6, 22, 0);
      g.fillStyle = blend('#36494b', '#142d3f', night);
      g.fill();
      stroke(g, -8, -3.1, 0, -3.7, c.dash, 0.95);
      stroke(g, -27, 0, -13, -0.3, c.foam, 1.2);
      stroke(g, 11, 0, 24, 0.35, c.foam, 1.1);
      g.restore();
    }
    const vapor = blend('#fffcef', '#d2ebe8', night);
    for (const { drop, delay, speed, spread, size } of spray) {
      const age = t - 1 - delay;
      if (age < 0 || age > 3.2) continue;
      const dx = (delay - 0.4) * 3;
      if (drop) {
        // The heavier beads fall back into the water.
        const h = 3.6 + 53 * speed * age - 24 * age * age;
        if (h < 0) continue;
        g.globalAlpha = 0.83 * size * smooth(0, 4, h);
        const u = dx + age * (spread * 0.6 + 3);
        stroke(g, u, -h, u + 0.16, -h + (53 * speed - 48 * age) * 0.047, vapor, size);
      } else {
        // Wind takes the fine mist sideways as it slows and spreads out.
        const p = 1 - Math.exp(-1.9 * age);
        const h = 3.4 + 40 * speed * p + age * 2;
        const u = dx + spread * p * p + 3.6 * age * age;
        g.globalAlpha = (1 - smooth(0.45, 3.2, age)) * 0.36;
        glow(g, u, -h, (1.45 + 4.8 * p + 3 * age) * size, vapor, 1);
      }
    }
    g.restore();
  }

  function flukes(g, t, lap) {
    const c = colors;
    const x = 679 + 32 * sin(lap * 2.4);
    const y = 314 + 14 * sin(lap * 1.8);
    const lift = smooth(0.7, 4.2, t) * (1 - smooth(4.35, 8.15, t));
    const roll = smooth(0, 1.6, t) * (1 - smooth(1.65, 3.4, t));
    const wetSkin = blend('#31484d', '#0c2236', night);
    const rim = blend(c.foam, c.dash, 0.52);
    rings(g, x + 5, y, t, 5.4, 53);
    rings(g, x - 4, y, t - 5.8, 4.2, 57);
    g.save();
    g.translate(x, y);
    // A broken reflection under the stock.
    for (let j = 0; j < 6; j++) {
      const offset = 3 * sin(2.6 * t + j * 2.7);
      const w = (3 + 1.9 * j) * lift;
      g.globalAlpha = (0.48 - j * 0.066) * lift;
      stroke(g, offset - w, 2 + j * 1.9, offset + w, 1.7 + j * 1.9, wetSkin, 1.7);
    }
    g.globalAlpha = 1;
    g.save();
    g.beginPath();
    g.rect(-50, -60, 100, 60);
    g.clip();
    if (roll > 0) {
      g.save();
      g.translate(10 - t * 4, 0);
      g.scale(sqrt(roll), roll);
      g.beginPath();
      g.moveTo(-32, 0);
      g.bezierCurveTo(-23, -1.2, -15, -8.9, -2, -8.6);
      g.bezierCurveTo(9, -8.4, 18, -1.8, 29, 0);
      g.fillStyle = wetSkin;
      g.fill();
      g.strokeStyle = rim;
      g.lineWidth = 0.8;
      g.stroke();
      g.restore();
    }
    // As the whale tips head-down the blades roll into view, cant, then
    // slip below the same waterline one tip at a time.
    const a = mix(-0.29, 0.32, smooth(1, 7.8, t));
    g.translate(5 - t * 1.2, 19 - 39 * lift);
    g.rotate(a);
    g.scale(0.78 + lift * 0.22, 0.44 + 0.56 * lift);
    g.beginPath();
    g.moveTo(-7, 36);
    g.bezierCurveTo(-5, 21, -1, 12, -7, 7);
    g.bezierCurveTo(-13, 2, -23, 3, -29, -12);
    g.bezierCurveTo(-21, -8, -6, -13, 0, -4.6);
    g.bezierCurveTo(6, -13, 21, -8, 29, -12);
    g.bezierCurveTo(23, 3, 13, 2, 7, 7);
    g.bezierCurveTo(1, 12, 5, 21, 7, 36);
    g.closePath();
    g.fillStyle = wetSkin;
    g.fill();
    g.lineWidth = 1.1;
    g.strokeStyle = blend('#182f39', '#0b1e30', night);
    g.stroke();
    for (const s of [-1, 1]) {
      g.save();
      g.scale(s, 1);
      g.beginPath();
      g.moveTo(0.6, -4.5);
      g.bezierCurveTo(7, -12.6, 20, -7, 28.6, -11.8);
      g.strokeStyle = rim;
      g.lineWidth = 1.2;
      g.stroke();
      g.beginPath();
      g.moveTo(2, 5);
      g.quadraticCurveTo(4, -5, 23, -6.4);
      g.quadraticCurveTo(14, -2, 2, 5);
      g.fillStyle = c.dash + '49';
      g.fill();
      for (let j = 0; j < 5; j++) dot(g, 13 + j * 2.7, -1 - j * 1.65, 0.5 + 0.25 * sin(j), rim);
      g.restore();
    }
    g.restore();
    // Little threads draining off the flukes, ending at the surface.
    if (lift > 0.52) {
      for (let j = 0; j < 14; j++) {
        const u = (j % 2 ? -1 : 1) * (9 + 15 * sin(2.34 * j + 0.4) ** 2);
        const p = (t * 1.55 + 3.41 * j) % 1;
        const h = 39 * lift - 19 + (abs(u) - 17) * 0.7 - u * sin(a);
        if (h < 3) continue;
        g.globalAlpha = 0.78 * (1 - p) * smooth(0.52, 0.85, lift);
        const xx = u + 5 - 1.2 * t;
        stroke(g, xx, -h * (1 - p * p), xx + 0.25, Math.min(0, -h * (1 - p * p) + 1.4 + p * 7), c.foam, 0.9);
      }
    }
    g.globalAlpha = Math.max(lift, roll);
    const water = 5 + 17 * roll + 12 * (1 - lift);
    stroke(g, -water, 0.25, water, 0, c.foam, 1.3);
    g.restore();
  }

  function porpoise(g, t, lap) {
    // Follow one animal along a shallow diagonal. The roll carries the rounded
    // forehead through the surface first, then the triangular dorsal fin.
    const c = colors;
    const track = (age) => [760 - 21.8 * age, 290 - 6.05 * age + 7 * sin(lap * 1.7)];
    const [x, y] = track(t);
    const k = 1.02 - 0.025 * t;
    for (const start of [0, 3.53, 6.88]) {
      const age = t - start;
      const [firstX, firstY] = track(start + 0.42);
      const [lastX, lastY] = track(start + 2.2);
      rings(g, firstX - 14 * k, firstY, age - 0.38, 2.8, 22 * k);
      rings(g, lastX + 6 * k, lastY, age - 2.12, 2.9, 25 * k);
      if (age < 0 || age > 2.95) continue;
      const u = age / 2.95;
      const arc = sin(PI * u);
      const skin = blend('#314852', '#0c202e', night);
      g.save();
      g.translate(x, y);
      g.scale(k, k);
      g.globalAlpha = arc * 0.32;
      oval(g, 1, 2, 18, 2.1, skin);
      g.globalAlpha = 1;
      g.save();
      g.beginPath();
      g.rect(-32, -35, 72, 35);
      g.clip();
      g.translate(0, 17 - 17.6 * arc);
      g.rotate(0.47 * cos(PI * u));
      g.beginPath();
      g.moveTo(-22, 1);
      g.bezierCurveTo(-22, -5.8, -8, -8.5, -1, -8);
      g.quadraticCurveTo(2, -13.1, 5, -14.4);
      g.quadraticCurveTo(5, -10, 9, -6.2);
      g.bezierCurveTo(15, -4.6, 20, 0.8, 28, 2);
      g.quadraticCurveTo(-10, 14, -22, 1);
      g.fillStyle = skin;
      g.fill();
      g.beginPath();
      g.moveTo(-20, 1);
      g.quadraticCurveTo(-15, -4, 3, -3);
      g.lineTo(12, 2);
      g.fillStyle = c.dash + '58';
      g.fill();
      g.beginPath();
      g.moveTo(-19, -2.5);
      g.quadraticCurveTo(-13, -7.8, -1, -7.8);
      g.lineTo(4.8, -14.2);
      g.lineWidth = 1;
      g.strokeStyle = blend(c.dash, c.foam, 0.4);
      g.stroke();
      g.restore();
      g.globalAlpha = smooth(0.22, 0.43, u) * (1 - smooth(0.65, 0.85, u));
      stroke(g, -20, 0, -12, -0.2, c.foam, 1.25);
      stroke(g, 5, 0.6, 19, 0.3, c.foam, 1.15);
      stroke(g, 22, -0.35, 34, 0, c.foam, 0.8);
      g.restore();
    }
  }

  function cormorants(g, t, lap) {
    // A trailing, uneven line. Each bird alternates quick wing beats and
    // brief glides, with its neck and bill stretched forward above the waves.
    const black = '#101d22';
    const feather = blend('#364546', '#465d6c', night);
    for (let i = 0; i < 7; i++) {
      const x = -24 + 81 * t - 31 * i + 4 * sin(i * 4.7 + lap);
      if (x < -22 || x > W + 22) continue;
      const y = 173 + 0.031 * x + 6.5 * sin(i * 1.65) + 2.2 * sin(1.82 * t + i);
      const k = 0.66 + 0.13 * sin(i * 3.7) + 0.00016 * x;
      const flap = 14.7 * t - i * 1.63 + 0.4 * sin(i + t * 1.7);
      const glide = smooth(0.4, 0.92, cos(1.66 * t - 0.27 * i));
      const beat = mix(sin(flap), -0.21, glide);
      g.save();
      g.translate(x, y);
      g.scale(k, k);
      // A broken reflection just under the wings.
      stroke(g, -8, 18 + beat, 7, 18.3 + beat, black + '49', 1.7);
      stroke(g, -6, 21 - beat, 3, 20.8 - beat, black + '35', 1);
      for (const side of [1, -1]) {
        const wrist = 7 * beat - 2;
        const tip = wrist + 6.8 * mix(sin(flap - 0.65), -0.2, glide);
        const sweep = 4 * cos(flap) * (1 - glide);
        const elbow = side * 4 - 1;
        const end = side * 8 - 6 + sweep;
        poly(
          g,
          [
            [2, 0],
            [elbow + 2, wrist],
            [end, tip],
            [end - 3, tip + 0.7],
            [elbow - 1.8, wrist + 1.8],
            [-3, 0.6]
          ],
          side > 0 ? feather : black
        );
        if (side < 0 && night > 0) {
          g.globalAlpha = 0.56 * night;
          stroke(g, elbow + 2, wrist, end, tip, colors.foam, 0.85);
          g.globalAlpha = 1;
        }
      }
      poly(
        g,
        [
          [-4, -1],
          [-14, -1.7],
          [-12, 1.2],
          [-4, 1.3]
        ],
        black
      );
      oval(g, -1.4, 0, 6.4, 1.95, black);
      line(
        g,
        [
          [3, -0.2],
          [6, -0.4],
          [9.7, -2.1]
        ],
        black,
        1.85
      );
      oval(g, 10.6, -2, 2.1, 1.38, black);
      stroke(g, 12, -2, 16, -1.75, black, 1);
      stroke(g, 5.8, -1.4, 9.6, -3, colors.dash + '95', 0.7);
      g.restore();
    }
  }

  function climber(g, t) {
    // Follow the right-hand suspension cable, then step up onto the tower.
    // A couple of short rests break up the ascent. Feet stay planted for
    // the supporting half of each stride and lift on the return stroke.
    const elapsed = t - 1.3 * smooth(9, 11.1, t) - 1.4 * smooth(21, 23.3, t);
    const distance = 128 * clamp(elapsed / 27.4);
    const z = 0.967 - distance / 139;
    const [x, y] = BayMotion.cablePoint(2, z);
    const top = smooth(29.7, 32.1, t);
    const steps = (distance + top * 7) / 5.45;
    const sway = sin(steps * TAU);
    const crouch = 0.46 * cos(steps * TAU * 2) * (1 - top);
    const lean = (1 - z) * (1 - top);
    const headX = -0.72 - 1.55 * lean + 0.22 * sway;
    const headY = -8.1 + crouch - lean * 0.56;
    const alpha = smooth(0, 1.4, t) * (1 - smooth(34, 36, t));
    const body = alpha * (1 - smooth(0.3, 0.93, night));
    g.save();
    g.translate(mix(x, 542, top), mix(y, 46.5, top));
    if (body > 0) {
      g.globalAlpha = body;
      const ink = '#122933';
      for (let i = 0; i < 2; i++) {
        const p = (steps + 0.5 * i) % 1;
        const dx = 5.45 * (p - 0.25 - smooth(0.5, 1, p));
        const dy =
          (BayMotion.cablePoint(2, z + dx / 139)[1] - y) * (1 - top) -
          (p > 0.5 ? 1.24 * sin((p - 0.5) * TAU) : 0);
        line(
          g,
          [
            [0, -3.8 + crouch],
            [dx * 0.6 - 0.85, dy * 0.63 - 2.2],
            [dx, dy - 0.5],
            [dx - 0.7, dy - 0.5]
          ],
          ink,
          1.25
        );
      }
      // Tiny ochre jacket, backpack, and a dark head in profile.
      stroke(g, 0.1, -4 + crouch, headX * 0.7, headY + 1.95, ink, 4.1);
      stroke(g, 0.1, -4 + crouch, headX * 0.7, headY + 1.95, '#ffbe47', 2.65);
      oval(g, 1.54 + headX * 0.33, headY + 3, 1.2, 1.9, '#963f2c');
      dot(g, headX, headY, 1.95, ink);
      oval(g, headX - 1, headY + 0.6, 1.04, 1.17, '#efac72');
      const wave = smooth(32, 32.6, t) * (1 - smooth(34.3, 34.8, t));
      line(
        g,
        [
          [headX * 0.68, headY + 2.3],
          [-2.3, -4.4 - 3.1 * wave + crouch],
          [-2.7 - 1.8 * lean + sway + wave * sin(8 * t), -3.3 - 6.5 * wave - lean + crouch]
        ],
        ink,
        1.2
      );
    }
    // The little lamp is the only visible part of the climber after dark.
    const light = alpha * smooth(0.08, 0.85, night);
    if (light > 0) {
      g.globalAlpha = light;
      glow(g, headX - 1.4, headY, 8, '#f5f7df', 0.64 + 0.1 * sway);
      dot(g, headX - 1.4, headY, 1.56, '#ffffe8');
    }
    g.restore();
  }

  function seal(g, t, lap) {
    if (t > 7) return;
    const a = smooth(0, 1.25, t) * (1 - smooth(5.45, 6.62, t));
    const x = 596 + 35 * sin(lap * 3.47) + 6 * sin(t * 0.82),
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
  function pelicans(g, t, lap) {
    const shadow = blend('#38393a', '#0a1625', night);
    const mantle = blend('#786f60', '#536d80', night);
    const silver = blend('#c5b89d', '#9bb6c3', night);
    const crown = blend('#fff1bb', '#c8d9d8', night);
    const pouch = blend('#ca8246', '#a58c70', night);
    const size = canvas.clientWidth < 450 ? 1.14 : 1;

    // A loose V. Each bird follows the same rising air a little later.
    for (const [lag, offset, scale] of [[65, -21, 0.84], [0, 0, 1], [101, 18, 0.93]]) {
      const x = 846 - 83 * t + lag;
      if (x < -40 || x > W + 40) continue;
      const u = t - lag / 106 + lap * 0.65;
      const y = 57 + 0.000085 * (x - 170) ** 2 + 4 * sin(x * 0.009 + lap) + offset;

      // Two slow strokes, then several seconds on outstretched wings.
      // The tips trail the wrists and the body rises on the downstroke.
      const phase = TAU * u / 4.8;
      const power = smooth(-0.27, 0.7, cos(phase - 1.58));
      const beat = phase * 4;
      const wrist = power * sin(beat);
      const tips = power * sin(beat - 0.55);
      const bank = 0.74 + 0.25 * cos(phase + 0.8);
      const k = size * scale;
      g.save();
      g.translate(x, y + 1.9 * sin(phase) + 1.35 * tips);
      g.rotate(0.00015 * (x - 170) + 0.025 * wrist);
      g.scale(k, k);

      // Far wing, short tail and heavy, tucked-in neck.
      const elbow = -2 + 4 * bank - 11 * wrist;
      const far = -2 + 9 * bank - 20 * tips;
      const spread = clamp(far / 10, -1, 1);
      poly(g, [
        [4, 0], [-1, elbow], [-7, far - spread], [-8, far - 4 * spread],
        [-10, far], [-10, far - 4 * spread], [-13, far], [-10, elbow - 2], [-4, -2]
      ], shadow);
      poly(g, [[5, -2], [17, 0.4], [18, 3.5], [8, 2.5]], shadow);
      oval(g, 0, 0, 12.5, 4.5, shadow);
      oval(g, -1, -1.3, 11, 3.1, mantle);
      line(g, [[-11, -5.5], [-8, -5], [-5, 0], [-9, 1.1]], crown, 3.2);
      oval(g, -11, -5.1, 4.1, 3.5, crown);
      // A long bill with the folded pouch underneath.
      g.beginPath();
      g.moveTo(-13, -5.7);
      g.lineTo(-33, -2);
      g.quadraticCurveTo(-23, 1.4, -12, -1.8);
      g.closePath();
      g.fillStyle = pouch;
      g.fill();
      g.strokeStyle = shadow;
      g.lineWidth = 0.8;
      g.stroke();
      stroke(g, -32, -2.2, -13.3, -5.5, crown, 1.35);
      dot(g, -12.1, -5.9, 1.05, shadow);

      // Broad near wing, with the outer flight feathers spread apart.
      const joint = 5 - 4 * wrist ** 2;
      const lift = -2 - 7 * bank * (1 - power) - 11 * wrist;
      const reach = 27 - 11 * tips ** 2;
      const tip = -2 - 12 * bank * (1 - power) - 24 * tips;
      const fan = 8 * clamp(-tip / 11, -1, 1);
      g.beginPath();
      g.moveTo(-4, -1);
      g.quadraticCurveTo(joint - 4, lift, joint, lift);
      g.lineTo(reach, tip);
      for (let j = 1; j <= 4; j++) {
        const f = j / 4;
        g.lineTo(mix(reach, joint, 0.29) + 3 * f, mix(tip, lift, 0.29) + (f - 0.12) * fan);
        g.lineTo(reach + 2 * sin(PI * f) - 1.6 * f, tip + fan * f);
      }
      g.quadraticCurveTo(joint + 9, lift + fan * 0.6, 8, 2);
      g.closePath();
      g.fillStyle = shadow;
      g.fill();
      g.beginPath();
      g.moveTo(-4, -1);
      g.quadraticCurveTo(joint - 4, lift, joint, lift);
      g.lineTo(mix(joint, reach, 0.57), mix(lift, tip, 0.57));
      g.quadraticCurveTo(joint + 3, lift + fan * 0.35, 4, 0.4);
      g.fillStyle = mantle;
      g.fill();
      stroke(g, joint - 1, lift, mix(joint, reach, 0.6), mix(lift, tip, 0.6), silver, 1.2);
      g.restore();
    }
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
  function set(time, height, cards, focus, manual = false) {
    manualTide = manual;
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
