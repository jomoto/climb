import { chapters, duration, frameAt, power, tip } from './story.js';
import { createScene } from './cutaway.js';
import { icon } from './icons.js';
import { createSound } from './sound.js';

const motion = matchMedia('(prefers-reduced-motion: reduce)');
const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const root = new URL('./tour/', document.baseURI);
const loads = [['lights', 'Lights', 12], ['fridge', 'Fridge', 45], ['fan', 'Vent fan', 28]];
const weather = [['sun', 'Sun', 180], ['shade', 'Shade', 20], ['night', 'Night', 0]];

function toggle([key, label, watts]) {
  return `<button type="button" data-switch="${key}" aria-pressed="false">${icon(key)} ${label} <small>${watts} W</small></button>`;
}

function makeDialog() {
  const dialog = document.createElement('dialog');
  dialog.className = 'power-tour';
  dialog.setAttribute('aria-label', 'How van power works');
  dialog.innerHTML = `
    <div class="tour-film">
      <div class="tour-scene">
        <canvas aria-hidden="true"></canvas>
        <span class="tour-weather"></span>
        <div class="tour-tip" aria-hidden="true">
          <span></span><div><strong></strong><small></small></div>
          <i></i>
        </div>
        <div class="tour-actions">
          <button type="button" data-act="audio" aria-label="Sound" aria-pressed="false" title="Turn on sound">${icon('mute')}</button>
          <button type="button" data-act="close" aria-label="Close tour" title="Close tour (Esc)">${icon('close')}</button>
        </div>
        <div class="tour-wait" role="status">Loading the van…</div>
      </div>
      <div class="tour-balance" role="group" aria-label="Example power flow before losses">
        <div>${icon('bolt')}<span>Power in</span><strong></strong></div>
        <b aria-hidden="true">−</b>
        <div>${icon('plug')}<span>In use</span><strong></strong></div>
        <b aria-hidden="true">=</b>
        <div>${icon('battery')}<span></span><strong></strong></div>
      </div>
    </div>
    <div class="tour-guide">
      <div class="tour-caption" aria-live="polite" aria-atomic="true">
        <h2></h2><p></p><span class="tour-reader"></span>
      </div>
      <div class="tour-controls">
        <button type="button" data-act="prev" title="Previous scene (←)" aria-label="Previous scene">${icon('previous')}</button>
        <button type="button" data-act="play" aria-label="Play" autofocus>${icon('play')}</button>
        <button type="button" data-act="next" title="Next scene (→)" aria-label="Next scene">${icon('next')}</button>
        <div class="tour-track">
          <input aria-label="Tour time" type="range" min="0" max="${duration}" value="0" step="0.1">
          ${chapters.slice(1).map(({ at }) => `<i style="left:${at * 100 / duration}%"></i>`).join('')}
        </div>
        <span class="tour-time"></span>
        <button type="button" class="tour-cta" data-act="try">${icon('lab')} Try it yourself</button>
      </div>
    </div>
    <div class="tour-lab" hidden>
      <div class="lab-head">
        <h2>Try it yourself</h2>
        <button type="button" data-act="return"></button>
      </div>
      <div class="lab-settings">
        <div role="group" aria-label="Appliances">${loads.map(toggle).join('')}</div>
        <div role="group" aria-label="Solar conditions">${weather.map(toggle).join('')}</div>
      </div>
      <div class="lab-foot">
        ${toggle(['drive', 'Driving', 284])}
        <span>Example before losses. Your plan stays the same.</span>
        <button type="button" class="tour-cta" data-act="close">Back to planner</button>
      </div>
      <span class="tour-reader" role="status"></span>
    </div>`;
  document.body.append(dialog);
  return dialog;
}

async function loadArt() {
  const images = {};
  await Promise.all(['van', 'ridge', 'sprites', 'driver'].map(async key => {
    const img = new Image();
    img.src = new URL(`${key}.webp`, root);
    await img.decode();
    images[key] = img;
  }));
  return images;
}

function write(el, label) {
  if (el.textContent !== label) el.textContent = label;
}

function initTour() {
  const dialog = makeDialog();
  const find = q => dialog.querySelector(q);
  const action = key => find(`[data-act="${key}"]`);
  const canvas = find('canvas'), wait = find('.tour-wait');
  const guide = find('.tour-guide'), lab = find('.tour-lab');
  const caption = find('.tour-caption'), readout = find('.tour-balance');
  const bubble = find('.tour-tip'), status = find('.tour-weather');
  const meters = readout.querySelectorAll('strong');
  const batteryLabel = find('.tour-balance div:last-child span');
  const slider = find('.tour-track input'), timer = find('.tour-time');
  const sound = createSound();
  let paint, request, lastStamp, lastChapter, lastStatus, launcher;
  let time, playing, demo, scrubbing, lastTip, width, height;
  const observer = new ResizeObserver(resize);

  function resize() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    draw();
  }

  function setPlaying(value) {
    playing = value;
    const button = action('play');
    const kind = value ? 'pause' : time >= duration ? 'replay' : 'play';
    const label = value ? 'Pause' : time >= duration ? 'Replay' : 'Play';
    button.innerHTML = icon(kind);
    button.setAttribute('aria-label', label);
    button.title = label;
    guide.classList.toggle('finished', time >= duration);
    schedule();
  }

  function callout(f, point) {
    bubble.hidden = !point;
    if (!point) return;
    const [symbol, title, value] = tip(f);
    if (lastTip !== f.focus) {
      lastTip = f.focus;
      find('.tour-tip > span').innerHTML = icon(symbol);
      write(find('.tour-tip strong'), title);
      bubble.dataset.focus = f.focus;
      if (!motion.matches && playing) bubble.animate([
        { opacity: 0, scale: '.90' }, { opacity: 1, scale: '1.035', offset: .7 }, { scale: '1' }
      ], { duration: 370, easing: 'ease-out' });
    }
    write(find('.tour-tip small'), value);
    const x = width * point.x, y = height * point.y;
    const boxW = bubble.offsetWidth, boxH = bubble.offsetHeight;
    // Keep close, sound and location controls clear, including at phone widths.
    const compact = width < 580;
    const top = Math.max(compact ? 54 : 12, height * point.roof - boxH - 16);
    const right = width - (compact ? 10 : 113);
    const left = Math.max(compact ? 10 : 181, Math.min(right - boxW, x - boxW / 2));
    const anchor = Math.max(19, Math.min(boxW - 19, x - left));
    const dx = x - left - anchor, dy = y - top - boxH;
    bubble.style.transform = `translate3d(${left}px, ${top}px, 0)`;
    const leader = bubble.lastElementChild;
    leader.hidden = dy < 6;
    leader.style.left = anchor + 'px';
    leader.style.height = Math.hypot(dx, dy) + 'px';
    leader.style.transform = `rotate(${-Math.atan2(dx, dy)}rad)`;
  }

  function showBalance(f) {
    const { input, use, net } = power(f);
    const state = net > 0 ? 'Charging' : net < 0 ? 'Draining' : 'Balanced';
    if (batteryLabel.textContent !== state) {
      batteryLabel.textContent = state;
      readout.dataset.flow = state;
    }
    write(meters[0], input + ' W');
    write(meters[1], use + ' W');
    write(meters[2], (net > 0 ? '+' : net < 0 ? '−' : '') + Math.abs(net) + ' W');
    const where = f.driving ? 'Driving' : 'Parked';
    const sky = f.cloud > .5 ? 'shade' : f.solar > 0 ? 'sun' : 'night';
    const condition = f.cloud > .5 ? 'Shade' : f.solar > 0 ? 'Sun' : f.dawn > .01 ? 'Dawn' : !demo && f.t < 7 ? 'Dusk' : 'Night';
    if (lastStatus !== where + condition) {
      status.innerHTML = `${icon(sky)} ${where} · ${condition}`;
      lastStatus = where + condition;
    }
    if (demo) {
      write(find('.tour-lab .tour-reader'), `${input} W in, ${use} W in use. ${state} at ${Math.abs(net)} W.`);
    }
  }

  function showChapter(f) {
    const chapter = chapters[f.index];
    if (lastChapter !== f.index) {
      lastChapter = f.index;
      write(find('.tour-caption h2'), chapter.title);
      write(find('.tour-caption p'), chapter.copy);
      // Announce the worked example once, without reading every animation frame.
      write(find('.tour-caption .tour-reader'), tip(exampleFrame(chapter))[2]);
      if (!motion.matches && playing) caption.animate([
        { transform: 'translateY(5px)', opacity: .35 }, { transform: 'none', opacity: 1 }
      ], { duration: 340, easing: 'ease-out' });
    }
    slider.value = time;
    slider.style.setProperty('--progress', time / duration * 100 + '%');
    const text = clock(time) + ' / ' + clock(duration);
    if (timer.textContent !== text) {
      timer.textContent = text;
      slider.setAttribute('aria-valuetext', `${clock(time)}, ${chapter.title}`);
    }
  }

  function draw() {
    if (!dialog.open || !paint || !width) return;
    const frame = demo || frameAt(time);
    callout(frame, paint(frame));
    showBalance(frame);
    if (!demo) showChapter(frame);
  }

  function tick(stamp) {
    const dt = Math.min(.1, Math.max(0, (stamp - lastStamp) / 1000));
    lastStamp = stamp;
    if (demo) {
      demo.t += dt;
      demo.miles += dt * demo.speed;
    } else {
      time = Math.min(duration, time + dt);
      if (time === duration) setPlaying(false);
    }
    draw();
    if (advancing()) request = requestAnimationFrame(tick);
  }

  function advancing() {
    return dialog.open && !document.hidden && !!paint && (demo ? !motion.matches : playing && !scrubbing);
  }

  function schedule() {
    cancelAnimationFrame(request);
    lastStamp = performance.now();
    const active = advancing();
    sound.setActive(active);
    if (active) request = requestAnimationFrame(tick);
  }

  function exampleFrame(chapter) {
    return frameAt(chapter.at + (chapter.focus === 'hours' ? 5.5 : 4.5));
  }

  function step(dir) {
    const i = frameAt(time).index;
    const next = Math.max(0, i + dir);
    const chapter = chapters[next];
    if (!chapter) return enterLab();
    time = playing || next === i ? chapter.at : exampleFrame(chapter).t;
    setPlaying(playing);
    draw();
  }

  function updateLab() {
    demo.speed = demo.driving ? 1 : 0;
    demo.dawn = demo.solar ? 1 : 0;
    demo.cloud = demo.solar === 20 ? 1 : 0;
    demo.skyTime = demo.cloud ? 49 : demo.dawn ? 41 : 11;
    for (const button of lab.querySelectorAll('[data-switch]')) {
      const key = button.dataset.switch;
      const option = weather.find(([name]) => name === key);
      const on = option ? demo.solar === option[2] : demo[key === 'drive' ? 'driving' : key];
      button.setAttribute('aria-pressed', String(on));
    }
    draw();
  }

  function enterLab() {
    const f = frameAt(time);
    demo = { ...f, zoom: 0, focus: null, solar: f.solar > 73 ? 180 : f.solar > 0 ? 20 : 0 };
    guide.hidden = true;
    lab.hidden = false;
    const done = time >= duration;
    action('return').innerHTML = icon(done ? 'replay' : 'back') + (done ? 'Replay tour' : 'Back to tour');
    action('return').focus({ preventScroll: true });
    updateLab();
    schedule();
  }

  function leaveLab() {
    demo = null;
    lab.hidden = true;
    guide.hidden = false;
    if (time >= duration) {
      time = 0;
      playing = !motion.matches;
    }
    setPlaying(playing);
    action('play').focus({ preventScroll: true });
    draw();
  }

  function playPause() {
    if (time >= duration) time = 0;
    setPlaying(!playing);
    draw();
  }

  function toggleAudio() {
    const on = sound.toggle();
    const button = action('audio');
    button.innerHTML = icon(on ? 'sound' : 'mute');
    button.title = on ? 'Mute sound' : 'Turn on sound';
    button.setAttribute('aria-pressed', String(on));
  }

  action('audio').hidden = !window.AudioContext;
  dialog.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) {
      if (event.target === dialog) dialog.close();
      return;
    }
    switch (button.dataset.act) {
      case 'audio': toggleAudio(); break;
      case 'close': dialog.close(); break;
      case 'play': playPause(); break;
      case 'prev': step(-1); break;
      case 'next': step(1); break;
      case 'try': enterLab(); break;
      case 'return': leaveLab(); break;
      default: {
        const key = button.dataset.switch;
        const choice = weather.find(([name]) => name === key);
        if (choice) demo.solar = choice[2];
        else if (key === 'drive') demo.driving = !demo.driving;
        else demo[key] = !demo[key];
        updateLab();
      }
    }
  });

  dialog.addEventListener('keydown', event => {
    if (demo || event.target === slider || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      step(event.key === 'ArrowRight' ? 1 : -1);
    }
  });
  slider.addEventListener('input', () => {
    time = Number(slider.value);
    if (!playing || time >= duration) setPlaying(false);
    draw();
  });
  slider.addEventListener('pointerdown', event => {
    slider.setPointerCapture(event.pointerId);
    scrubbing = true;
    schedule();
  });
  slider.addEventListener('lostpointercapture', () => {
    scrubbing = false;
    schedule();
  });
  dialog.addEventListener('close', () => {
    observer.disconnect();
    schedule();
    launcher?.focus({ preventScroll: true });
  });
  document.addEventListener('visibilitychange', schedule);
  motion.addEventListener('change', () => setPlaying(false));

  return async function open(button) {
    launcher = button;
    time = Number(button.dataset.powerTour);
    lastChapter = lastTip = lastStatus = demo = null;
    scrubbing = false;
    lab.hidden = true;
    guide.hidden = false;
    wait.hidden = !!paint;
    dialog.showModal();
    observer.observe(canvas);
    setPlaying(!motion.matches);
    if (!paint) {
      try {
        paint = createScene(canvas, await loadArt());
      } catch {
        wait.textContent = 'The artwork couldn’t load. Close the tour and try again.';
        return;
      }
    }
    wait.hidden = true;
    resize();
    schedule();
  };
}

let openTour;
for (const button of document.querySelectorAll('[data-power-tour]')) {
  button.addEventListener('click', () => {
    openTour ??= initTour();
    openTour(button);
  });
}
