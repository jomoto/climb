import { clamp, power } from './story.js';
import { disk, glow, landscape, foreground } from './landscape.js';

const { PI, sin, cos } = Math;
const W = 1960, H = 802;
const amber = '#ffad3b', mint = '#42fbc1';

// Coordinates are in the cutaway illustration's native pixels.
const trunk = 'M1721 533H1689C1623 427 1464 455 1411 617Q1401 652 1361 652H814';
const upWall = 'H615Q582 652 582 619V130Q582 91 621 91H754';
const paths = {
  bus: trunk,
  fridge: 'M814 652V530',
  fan: 'M814 652' + upWall + 'V48',
  lights: trunk + upWall + 'H1237V147',
  solar: 'M1442 34H1848Q1895 34 1895 81V508Q1895 548 1855 548H1828',
  charger: 'M211 491H452Q491 491 491 530V648Q491 684 527 684H1383Q1425 684 1434 638C1472 485 1611 452 1679 586Q1700 616 1743 616H1785Q1804 616 1804 589V565',
};
const circuits = Object.fromEntries(Object.entries(paths).map(([key, d]) => [key, new Path2D(d)]));
const targets = {
  battery: [1773, 478], lights: [1237, 143], hours: [1237, 143],
  fridge: [815, 480], fan: [754, -4], sun: [1442, 35], shade: [1442, 35],
  // Point to the charger's upper right corner, clear of the driver's face.
  drive: [548, 503], both: [1442, 35],
};

// A brighter pulse traces a new connection once, on top of the steady flow.
function tracer(d) {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', d);
  const length = path.getTotalLength();
  return (ctx, progress, color) => {
    if (progress <= 0 || progress >= 1) return;
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = Math.min(1, sin(PI * progress) * 3.5);
    const { x, y } = path.getPointAtLength(progress * length);
    glow(ctx, x, y, 112, '#fffbd9', color + '92');
    glow(ctx, x, y, 54, '#ffffdf', color + 'ac');
    disk(ctx, x, y, 11, '#ffffe0');
    ctx.restore();
  };
}

const pulse = {
  lights: tracer(paths.lights),
  fridge: tracer(trunk + 'V530'),
  fan: tracer(trunk + upWall + 'V48'),
  solar: tracer(paths.solar),
  drive: tracer(paths.charger),
};

function wire(ctx, path, color, time, width, speed = 1) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#071f2edb';
  ctx.lineWidth = width * 1.85;
  ctx.stroke(path);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke(path);
  // The pulse has a long, dim trail and a short white leading edge.
  const phase = -time * speed * 265;
  ctx.lineDashOffset = phase + 32;
  ctx.setLineDash([32, 96]);
  ctx.lineWidth = width;
  ctx.strokeStyle = '#fffde976';
  ctx.stroke(path);
  ctx.lineDashOffset = phase;
  ctx.setLineDash([7, 121]);
  ctx.lineWidth = width * 1.32;
  ctx.strokeStyle = '#fffde9';
  ctx.stroke(path);
  ctx.restore();
}

function battery(ctx, net, time) {
  const color = net > 0 ? mint : net < 0 ? amber : '#ede8d4';
  glow(ctx, 1777, 546, 148, color + '90', color + '3f');
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#f8fff2';
  ctx.beginPath();
  ctx.roundRect(1716, 515, 111, 56, 9);
  ctx.stroke();
  ctx.fillStyle = '#f8fff2';
  ctx.fillRect(1834, 531, 7, 23);
  for (let i = 0; i < 5; i++) {
    ctx.fillStyle = color;
    const phase = (time * 1.1 - Math.sign(net) * i / 6) * 2 * PI;
    ctx.globalAlpha = net ? .62 + .38 * cos(phase) : .75;
    ctx.fillRect(1725 + 19.5 * i, 524, 14, 38);
  }
  ctx.globalAlpha = 1;
}

function appliances(ctx, f) {
  if (f.lights) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (const x of [1019, 1237, 1581]) {
      const beam = ctx.createLinearGradient(x, 144, x, 465);
      beam.addColorStop(0, '#ffdb708a');
      beam.addColorStop(1, '#ffa72a00');
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(x - 19, 144);
      ctx.lineTo(x - 160, 470);
      ctx.lineTo(x + 160, 470);
      ctx.lineTo(x + 19, 144);
      ctx.fill();
      glow(ctx, x, 147, 114, '#ffffdd', '#ffc34780');
      glow(ctx, x, 147, 44, '#fffdea', '#ffe88fcc');
    }
    glow(ctx, 1696, 219, 184, '#fffbb1e5', '#ffa32585');
    ctx.restore();
  }
  if (f.fridge) {
    const x = 814, y = 534;
    glow(ctx, x, y, 102, '#b4feff', '#59cdff9c');
    disk(ctx, x, y, 44, '#164257');
    ctx.save();
    ctx.translate(x, y);
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#e2ffff';
    ctx.lineCap = 'round';
    ctx.rotate(sin(f.t * 2.7) * .10);
    for (let i = 0; i < 6; i++) {
      ctx.rotate(PI / 3);
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(0, 29);
      ctx.moveTo(-8, 18); ctx.lineTo(0, 23); ctx.lineTo(8, 18);
      ctx.stroke();
    }
    ctx.restore();
  }
  if (f.fan) {
    ctx.save();
    ctx.translate(754, 43);
    glow(ctx, 0, 0, 109, '#fffcc5', '#ffc34a81');
    disk(ctx, 0, 0, 43, '#143c3c');
    ctx.rotate(f.t * 6.2);
    ctx.fillStyle = '#e3fcf2';
    for (let i = 0; i < 4; i++) {
      ctx.rotate(PI / 2);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(-12, -13, -11, -33, 1, -34);
      ctx.bezierCurveTo(24, -36, 26, -21, 13, -16);
      ctx.closePath();
      ctx.fill();
    }
    disk(ctx, 0, 0, 6, '#ffedb4');
    ctx.restore();
    for (let i = 0; i < 4; i++) {
      const u = (f.t * 1.3 + i * .25) % 1;
      ctx.strokeStyle = `rgba(240,255,255,${.93 * sin(u * PI)})`;
      ctx.lineWidth = 5;
      const x = 754 + (i % 2 ? 1 : -1) * (49 + 52 * u);
      ctx.beginPath();
      ctx.moveTo(x, 29 - 99 * u);
      ctx.bezierCurveTo(x + 18, -7 - 110 * u, x - 28, 9 - 111 * u, x, -38 - 111 * u);
      ctx.stroke();
    }
  }
}

function solarLight(ctx, frame) {
  if (!frame.solar) return;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const strength = frame.solar / 180;
  ctx.globalAlpha = strength;
  let beam = ctx.createLinearGradient(1320, -279, 1320, 52);
  beam.addColorStop(0, 'transparent');
  beam.addColorStop(1, '#ffe0859a');
  for (let i = 0; i < 7; i++) {
    const x = 1065 + 99 * i, len = 31 + 32 * sin(i * 32 + frame.t);
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(x, 51); ctx.lineTo(x + len, 51);
    ctx.lineTo(x + len - 285, -275); ctx.lineTo(x - 270, -275);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.moveTo(1057, 57); ctx.lineTo(1094, 10); ctx.lineTo(1780, 10); ctx.lineTo(1823, 57);
  ctx.clip();
  const x = 951 + (frame.t * .35 % 1) * 1070;
  const shine = ctx.createLinearGradient(x - 80, 10, x + 60, 57);
  shine.addColorStop(0, '#588cd040');
  shine.addColorStop(.48, '#fffed7db');
  shine.addColorStop(.65, '#cfe7ff66');
  shine.addColorStop(1, '#528ce538');
  ctx.fillStyle = shine;
  ctx.fillRect(1045, 0, 800, 60);
  ctx.restore();
}

// The steering wheel and seat are part of the van. Keep the driver behind the window pillar.
const cabWindows = new Path2D(
  'M432 220Q439 204 539 198Q558 198 555 218L537 354Q534 373 519 378L415 400Z' +
  'M347 325L422 227L404 403L351 414Z'
);

function driving(ctx, f, images, scale) {
  if (!f.speed) return;
  const { van, driver } = images;
  ctx.save();
  ctx.clip(cabWindows);
  ctx.globalAlpha = clamp(f.speed * 6);
  // The body rocks with the road while the hand stays on the wheel.
  ctx.translate(382, 331);
  ctx.rotate(.011 * sin(f.t * 7) * f.speed);
  ctx.drawImage(driver, -12, -90, 186, 157);
  ctx.fillStyle = '#16504e2b';
  ctx.fillRect(-45, -140, 240, 235);
  ctx.restore();
  for (const x of [259, 1557]) {
    ctx.save();
    ctx.translate(x, 692);
    ctx.rotate(-f.distance / (109 * scale));
    ctx.beginPath();
    ctx.arc(0, 0, 106, 0, 2 * PI);
    ctx.clip();
    ctx.drawImage(van, x - 108, 584, 216, 216, -108, -108, 216, 216);
    ctx.restore();
  }
  glow(ctx, 78, 513, 103, '#fffbd0', '#ffe29ea6');
  glow(ctx, 1924, 506, 75, '#ff8260', '#fb43234f');
  if (!f.driving) return;
  wire(ctx, circuits.charger, mint, f.t, 12, 1.6);
  // Alternator pulley and a separate DC–DC unit under the driver's seat.
  disk(ctx, 211, 491, 52, '#123d3e');
  for (let i = 0; i < 8; i++) {
    const a = i * PI / 4 + f.t * 3;
    disk(ctx, 211 + 37 * cos(a), 491 + 37 * sin(a), 5.5, mint);
  }
  ctx.fillStyle = mint;
  ctx.fill(new Path2D('M215 463L192 497H208L205 519L230 484H215Z'));
  ctx.beginPath();
  ctx.roundRect(420, 497, 142, 76, 14);
  ctx.fillStyle = '#0c3336';
  ctx.strokeStyle = mint;
  ctx.lineWidth = 6;
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#ecffee';
  ctx.textAlign = 'center';
  ctx.font = 'bold 34px sans-serif';
  ctx.fillText('DC–DC', 491, 548);
}

function tintedVan(van) {
  const layer = document.createElement('canvas');
  layer.width = W;
  layer.height = H;
  const ctx = layer.getContext('2d');
  ctx.drawImage(van, 0, 0);
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = '#071d40bb';
  ctx.fillRect(0, 0, W, H);
  return layer;
}

export function createScene(canvas, images) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const dark = tintedVan(images.van);
  return function paint(frame) {
    const w = 1000, h = w * canvas.height / canvas.width;
    ctx.setTransform(canvas.width / w, 0, 0, canvas.width / w, 0, 0);
    const mobile = clamp((h - 470) / 240);
    const ground = h * (.89 - mobile * .028);
    const scale = (745 + mobile * 208 + frame.zoom * 745) / W;
    const x = (w - W * scale) / 2 - frame.zoom * 160;
    const shake = frame.speed * (.68 * sin(frame.t * 14) + .42 * sin(frame.t * 23));
    const y = ground - H * scale + shake;
    const f = { ...frame, ground, distance: frame.miles * 232 };
    landscape(ctx, w, h, f, images);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.save();
    ctx.translate(999, 778);
    ctx.scale(1, .078);
    glow(ctx, 0, 0, 1130, '#020d17f7', '#020d17cf');
    ctx.restore();
    ctx.drawImage(images.van, 0, 0);
    const night = 1 - f.dawn;
    ctx.globalAlpha = night * .79 + f.cloud * .47;
    ctx.drawImage(dark, 0, 0);
    ctx.globalAlpha = 1;
    if (f.lights && night > 0) {
      ctx.save();
      ctx.clip(new Path2D('M601 135Q601 115 621 115H1856Q1877 115 1877 144V610H1701C1674 459 1449 459 1420 613H602Z'));
      ctx.globalAlpha = night * .86;
      ctx.drawImage(images.van, 0, 0);
      ctx.restore();
    }
    const line = 9.5 + 4 * mobile;
    if (f.lights) wire(ctx, circuits.lights, amber, f.t, line);
    else if (f.fridge || f.fan) wire(ctx, circuits.bus, amber, f.t, line);
    if (f.fridge) wire(ctx, circuits.fridge, amber, f.t, line);
    if (f.fan) wire(ctx, circuits.fan, amber, f.t, line);
    appliances(ctx, f);
    solarLight(ctx, f);
    if (f.solar) wire(ctx, circuits.solar, mint, f.t, line * (f.solar > 73 ? 1.1 : .8), f.solar > 73 ? 1.2 : .37);
    driving(ctx, f, images, scale);
    battery(ctx, power(f).net, f.t);
    if (f.focus) {
      pulse.lights(ctx, (f.t - .45) / 4.8, amber);
      pulse.fridge(ctx, (f.t - 22.1) / 1.9, amber);
      pulse.fan(ctx, (f.t - 30) / 2.6, amber);
      pulse.solar(ctx, (f.t - 37.4) / 2.2, mint);
      pulse.drive(ctx, (f.t - 52.2) / 3.9, mint);
      pulse.solar(ctx, (f.t - 61.4) / 2.2, mint);
    }
    ctx.restore();
    foreground(ctx, w, h, f, images.sprites);
    if (targets[f.focus]) {
      const [tx, ty] = targets[f.focus];
      return { x: (x + tx * scale) / w, y: (y + ty * scale) / h, roof: y / h };
    }
  };
}
