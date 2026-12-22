// An optional, quiet fingerpicked loop. No audio requests or autoplay.
function pluck(ctx, out, midi, at, gain) {
  const note = 440 * 2 ** ((midi - 69) / 12);
  for (const [ratio, volume, decay] of [[1, 1, 2.8], [2.005, .22, 1.35], [3.01, .07, .6]]) {
    const string = ctx.createOscillator(), env = ctx.createGain();
    string.frequency.value = note * ratio;
    string.connect(env).connect(out);
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(3.5 * gain * volume, at + .024);
    env.gain.exponentialRampToValueAtTime(.00001, at + decay);
    string.start(at);
    string.stop(at + decay + .04);
  }
}

export function score(ctx, out, start, bar) {
  const chords = [
    [38, 57, 64, 66, 69], [45, 57, 64, 71, 73], [47, 59, 62, 66, 69], [43, 57, 62, 66, 71],
    [38, 57, 62, 66, 76], [42, 57, 64, 69, 73], [43, 59, 62, 66, 71], [45, 57, 62, 64, 69],
  ];
  const chord = chords[bar % chords.length];
  const notes = bar % 2 ? [0, 2, 3, 1, 4, 2] : [0, 1, 2, 4, 3, 2];
  notes.forEach((n, i) => {
    pluck(ctx, out, chord[n], start + [0, .4, .8, 1.21, 2.02, 2.42][i], [.075, .035, .04, .04, .035, .022][i]);
  });
}

export function createSound() {
  let ctx, enabled = false, active = false, timer, next, bar = 0;
  function update() {
    clearInterval(timer);
    if (!ctx) return;
    if (!enabled || !active) {
      ctx.suspend();
      return;
    }
    ctx.resume();
    const queue = () => {
      if (next == null || next < ctx.currentTime) next = ctx.currentTime + .02;
      if (next < ctx.currentTime + .5) {
        score(ctx, ctx.destination, next, bar++);
        next += 3.2;
      }
    };
    queue();
    timer = setInterval(queue, 250);
  }
  return {
    toggle() {
      ctx ??= new AudioContext();
      enabled = !enabled;
      update();
      return enabled;
    },
    setActive(on) {
      if (active === on) return;
      active = on;
      update();
    }
  };
}
