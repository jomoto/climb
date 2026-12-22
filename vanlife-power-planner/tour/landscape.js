import { clamp, ease } from './story.js';

const { PI, cos, sin } = Math;
export const mix = (a, b, k) => a + (b - a) * k;
const wrap = (x, width) => ((x % width) + width) % width;
const shade = (a, b, k) => `rgb(${a.map((v, i) => Math.round(mix(v, b[i], k))).join(',')})`;

export function disk(ctx, x, y, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, PI * 2);
  ctx.fill();
}

export function glow(ctx, x, y, r, core, outer) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, core);
  g.addColorStop(.35, outer);
  g.addColorStop(1, 'transparent');
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
}

// Same sky, water ripples, and gravel every time the viewer seeks.
function random(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function sprite(ctx, image, region, x, base, width, flip = false) {
  const height = width * region[3] / region[2];
  ctx.save();
  ctx.translate(x, base);
  if (flip) ctx.scale(-1, 1);
  ctx.drawImage(image, ...region, -width / 2, -height, width, height);
  // The longest branch fits between the cloud and the flowers in the atlas.
  if (region === pine) {
    const scale = width / region[2];
    ctx.drawImage(image, 398, 421, 62, 141, width / 2, -height + 418 * scale, 62 * scale, 141 * scale);
  }
  ctx.restore();
}
const pine = [0, 3, 398, 1017];
const cloud = [403, 0, 1110, 424];
const flowers = [460, 430, 1050, 314];
const rocks = [430, 748, 1098, 270];

function sky(ctx, w, h, frame, sheet) {
  const { dawn, cloud: cover } = frame;
  const t = frame.skyTime ?? frame.t;
  const portrait = clamp((h - 505) / 190);
  const twilight = 1 - ease(t, 1, 18) + Math.sin(dawn * PI);
  const g = ctx.createLinearGradient(0, 0, 0, h * .69);
  const top = [11 + twilight * 14, 22 + twilight * 33, 52 + twilight * 46];
  const horizon = [41 + twilight * 210, 89 + twilight * 66, 136 + twilight * 10];
  g.addColorStop(0, shade(top, [49, 152, 210], dawn));
  g.addColorStop(.45, shade([26 + 116 * twilight, 59 + 61 * twilight, 114 + 38 * twilight], [152, 216, 234], dawn));
  g.addColorStop(.91, shade(horizon, [255, 235, 181], dawn));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  if (dawn < 1) {
    const rand = random(53);
    for (let i = 0; i < 165; i++) {
      const x = wrap(rand() * w - t * .72, w);
      const y = rand() * h * .52;
      const r = .35 + rand() ** 4 * 1.3;
      ctx.globalAlpha = (1 - dawn) * (.66 + .32 * sin(frame.t * 1.55 + i * 3.7));
      disk(ctx, x, y, r, '#fffcde');
      if (r > 1.35) {
        ctx.fillStyle = '#fafffb';
        ctx.fillRect(x - .47, y - 3 * r, .94, 6 * r);
        ctx.fillRect(x - 2.3 * r, y - .46, 4.6 * r, .92);
      }
    }
    const streak = clamp((t - 3) / 1.4);
    if (streak > 0 && streak < 1) {
      ctx.globalAlpha = sin(PI * streak);
      ctx.save();
      ctx.translate(515 - 265 * streak, 2 + h * .28 * streak);
      ctx.rotate(-.46);
      const tail = ctx.createLinearGradient(0, 0, 89, 0);
      tail.addColorStop(0, '#fff7c6');
      tail.addColorStop(1, '#ffefd000');
      ctx.fillStyle = tail;
      ctx.fillRect(0, 0, 89, 1.8);
      disk(ctx, 0, 0, 2.1, '#fff9da');
      ctx.restore();
    }
    ctx.globalAlpha = 1 - dawn;
    const mx = mix(360 - 3.8 * t, 565 - t, portrait);
    const my = h * (mix(.175 - .0034 * t, .104, portrait) + dawn * .4);
    glow(ctx, mx, my, 108, '#fffbd557', '#fffdde22');
    ctx.fillStyle = '#fff9cf';
    ctx.beginPath();
    ctx.arc(mx, my, 25, -.95, 2.46);
    ctx.bezierCurveTo(mx + 8, my + 19, mx + 21, my + 1, mx + 14.5, my - 20.3);
    ctx.fill();
  }

  const offset = portrait * (183 - 3 * (t - 37));
  const sx = 318 + 5 * (t - 37) + offset;
  const sy = h * (.105 + .56 * (1 - ease(t, 33, 39)) + .002 * Math.abs(53 - t));
  if (dawn > 0) {
    ctx.globalAlpha = dawn * (1 - .8 * cover);
    glow(ctx, sx, sy, 240, '#ffffde', '#ffe39c7b');
    for (let i = 0; i < 16; i++) {
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(i * PI / 8 + t * .027);
      const ray = ctx.createLinearGradient(0, 0, 0, 170);
      ray.addColorStop(0, '#fff4b969');
      ray.addColorStop(1, '#fff9e000');
      ctx.fillStyle = ray;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-3 - (i % 3) * 4, 170);
      ctx.lineTo(6 + (i % 2) * 7, 170);
      ctx.fill();
      ctx.restore();
    }
    disk(ctx, sx, sy, 32, '#ffffdb');
    glow(ctx, sx, sy, 61, '#fffff0', '#fffecf98');
  }
  ctx.globalAlpha = .20 + .7 * dawn;
  sprite(ctx, sheet, cloud, 790 + t * 1.5, .30 * h, 292, true);
  sprite(ctx, sheet, cloud, 70 + t * 2.5, .35 * h, 250);
  // A broad cloud crosses the sun just before the panels fall below demand.
  const x = -340 + offset + 756 * ease(t, 38, 48.5) + 59 * ease(t, 47, 60) + 845 * ease(t, 59.4, 67.6);
  ctx.globalAlpha = dawn;
  sprite(ctx, sheet, cloud, x, sy + 84, 538);
  ctx.restore();

  if (dawn > .92 && cover < .7) {
    ctx.save();
    ctx.globalAlpha = ease(dawn, .92, 1) * (1 - ease(cover, 0, .7));
    ctx.strokeStyle = '#214151';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      const x = wrap(485 + i * 31 + (frame.t - 39) * 21, 1190) - 70;
      const y = h * .16 + sin(frame.t + i) * 4 + i * 10;
      const wing = 4.3 * sin(frame.t * 5 + i) - 2;
      ctx.moveTo(x - 7, y + wing);
      ctx.quadraticCurveTo(x - 2, y - 2.3, x, y + 1.8);
      ctx.quadraticCurveTo(x + 2, y - 2.3, x + 7, y + wing);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function shore(ctx, w, h, base, frame, images) {
  const { t, distance, zoom } = frame;
  const width = Math.max(1130, h * 1.92) * (1 + zoom * .16);
  const height = width * images.ridge.height / images.ridge.width;
  const x = (w - width) / 2 + distance * .016;
  // The edges are mirrored far outside the parked framing for a continuous drive.
  for (let i = Math.floor(-x / width); i < (w - x) / width; i++) {
    ctx.save();
    ctx.translate(x + i * width, base + 10);
    if (i % 2) {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(images.ridge, -.5, -height, width + 1, height);
    ctx.restore();
  }
  const rand = random(1);
  for (let i = 0; i < 100; i++) {
    const vx = wrap(rand() * w + 8 * t + distance * .08, w);
    const y = base - height * (.025 + .135 * rand());
    ctx.fillStyle = `rgba(255,251,205,${.24 + .22 * sin(t * 2.7 + i)})`;
    ctx.fillRect(vx, y, 5 + rand() * 25, 1.2);
  }
  for (const [pos, size, factor] of [[-18, 207, .24], [29, 101, .24], [923, 100, .24],
    [1020, 246, .32], [-215, 155, .32], [-315, 206, .32], [-448, 97, .32]]) {
    const px = wrap(pos + 530 + distance * factor, 1610) - 530;
    if (px > -140 && px < w + 140) sprite(ctx, images.sprites, pine, px, base + 14, size * h / 490, pos > 600);
  }
}

function road(ctx, w, h, base, ground, { distance, speed }, sheet) {
  const g = ctx.createLinearGradient(0, base, 0, h);
  g.addColorStop(0, '#d8b47b');
  g.addColorStop(.19, '#f7d499');
  g.addColorStop(.22, '#ab9479');
  g.addColorStop(.84, '#706050');
  g.addColorStop(1, '#423c35');
  ctx.fillStyle = g;
  ctx.fillRect(0, base, w, h - base);
  const rand = random(924);
  for (let i = 0; i < 630; i++) {
    const x = wrap(rand() * 1060 + distance, 1060) - 30;
    const y = base + (h - base) * rand();
    ctx.fillStyle = i % 2 ? '#36293849' : '#fff5b65e';
    ctx.fillRect(x, y, 1 + rand() ** 2 * 10 + speed * 9, rand() * 2);
  }
  ctx.fillStyle = '#ffe09d';
  for (let i = 0; i < 5; i++) ctx.fillRect(wrap(i * 270 + distance, 1350) - 120, ground + 25, 139, 4);
  for (const [x, size] of [[0, 192], [127, 85], [782, 160], [950, 225], [1270, 280]]) {
    const pos = wrap(x + 450 + distance * .76, 1500) - 450;
    if (pos > -170 && pos < w + 170) {
      sprite(ctx, sheet, rocks, pos, base + 11, size, x < 520);
      sprite(ctx, sheet, flowers, pos + 23, base + 12, size * .64, x > 520);
    }
  }
}

export function landscape(ctx, w, h, frame, images) {
  const { ground, dawn, cloud } = frame;
  const base = ground - h * .095;
  sky(ctx, w, h, frame, images.sprites);
  shore(ctx, w, h, base, frame, images);
  road(ctx, w, h, base, ground, frame, images.sprites);
  const night = 1 - dawn;
  const depth = ctx.createLinearGradient(0, 0, 0, h);
  depth.addColorStop(0, `rgba(21,48,76,${cloud * .37})`);
  depth.addColorStop(.22, `rgba(15,37,77,${night * .21 + cloud * .31})`);
  depth.addColorStop(.6, `rgba(6,23,55,${night * .81 + cloud * .47})`);
  depth.addColorStop(1, `rgba(4,19,39,${night * .86 + cloud * .46})`);
  ctx.fillStyle = depth;
  ctx.fillRect(0, 0, w, h);
}

export function foreground(ctx, w, h, frame, sheet) {
  const { distance, dawn, cloud } = frame;
  ctx.save();
  ctx.globalAlpha = .62 + .38 * dawn;
  for (const [x, size] of [[20, 300], [246, 175], [885, 245], [1040, 380], [1420, 210]]) {
    const pos = wrap(x + distance * 1.26 + 480, 1570) - 480;
    sprite(ctx, sheet, flowers, pos, h + 28, size, x > 500);
  }
  ctx.restore();
  const g = ctx.createLinearGradient(0, h - 69, 0, h);
  g.addColorStop(0, 'transparent');
  g.addColorStop(1, `rgba(4,23,37,${.76 - .5 * dawn + .15 * cloud})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, h - 69, w, 69);
}
