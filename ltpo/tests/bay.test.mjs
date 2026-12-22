import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = ['wharf.js', 'bay.js']
  .map((file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8'))
  .join('\n');
const { cycle, sighting, createRotation, ferry } = vm.runInNewContext(source + '\nBayMotion');

function checkRotation(lowTide, seconds, order) {
  const next = createRotation();
  const seen = [];
  let quiet = 0;
  for (let t = 0; t < 2 * seconds; t += 0.25) {
    const { visit, crabAge } = next(t, lowTide);
    if (!lowTide) assert.deepEqual(visit, sighting(t));
    if (!visit && crabAge === null) {
      quiet += 0.25;
      continue;
    }
    if (visit) {
      assert.equal(crabAge, null);
      assert.equal(visit.lap, Math.floor(t / seconds));
    }
    if (visit?.age === 0 || crabAge === 0) {
      const name = visit?.name ?? 'crab';
      assert.ok(quiet >= 3, name);
      seen.push(name);
    }
    quiet = 0;
  }
  assert.deepEqual(seen, [...order, ...order]);
}

const order = ['pelicans', 'blow', 'porpoise', 'cormorants', 'flukes', 'climber', 'seal', 'meteor'];

test('the pelicans open each rotation with a full pass and quiet gaps between sightings', () => {
  assert.equal(sighting(3).name, 'pelicans');
  assert.equal(sighting(14.99).name, 'pelicans');
  checkRotation(false, cycle, order);
});

test('low tide adds one crab per rotation and leaves quiet gaps on both sides', () => {
  checkRotation(true, cycle + 12, [order[0], 'crab', ...order.slice(1)]);
});

test('a live low tide waits for a gap and raising the water hides the crab immediately', () => {
  const next = createRotation();
  assert.equal(next(34, false).visit.name, 'porpoise');
  assert.equal(next(35, true).visit.age, 4);
  assert.equal(next(45.9, true).crabAge, null);
  assert.equal(next(46, true).crabAge, 0);
  assert.equal(next(50, true).crabAge, 4);
  assert.equal(next(50, false).crabAge, null);
  assert.equal(next(50, true).crabAge, 4);
  assert.equal(next(55, true).crabAge, null);
  assert.equal(next(60, true).visit.name, 'cormorants');
});

test('a slider crossing brings out the crab immediately without cutting off a sighting', () => {
  const next = createRotation();
  assert.equal(next(6, false, true).crabAge, null);
  const start = next(7, true, true);
  assert.ok(start.crabAge > 0);
  assert.equal(start.visit.name, 'pelicans');
  assert.equal(start.visit.age, 4);
  const during = next(11, true, true);
  assert.equal(during.crabAge, start.crabAge + 4);
  assert.equal(during.visit.age, 8);
  assert.equal(next(15, true, true).visit, null);
  assert.equal(next(16, true, true).crabAge, null);
  assert.equal(next(20, true, true).visit, null);
  assert.equal(next(24, true, true).visit.name, 'blow');
});

test('taking control while a crab is already on the live beach keeps its position', () => {
  const next = createRotation();
  assert.equal(next(18, true).crabAge, 0);
  assert.equal(next(22, true).crabAge, 4);
  assert.equal(next(22, true, true).crabAge, 4);
  assert.equal(next(23, false, true).crabAge, null);
  const back = next(23, true, true);
  assert.ok(back.crabAge > 0 && back.crabAge < 1);
});

test('holding the slider low returns the crab to the rotation, and a new crossing can call it back', () => {
  const next = createRotation();
  next(0, true); // Already low when the visitor first touches the slider.
  assert.ok(next(1, true, true).crabAge > 0);
  const seen = [];
  for (let t = 1.25; t < 166; t += 0.25) {
    const { visit, crabAge } = next(t, true, true);
    if (visit?.age < 0.25) seen.push(visit.name);
    if (crabAge === 0) seen.push('crab');
    if (crabAge !== null) assert.equal(visit, null);
  }
  assert.deepEqual(seen, [...order, 'crab', 'pelicans']);
  assert.equal(next(166, false, true).crabAge, null);
  assert.ok(next(167, true, true).crabAge > 0);
});

test('the ferry recedes into the middle span and returns through open water', () => {
  const crossings = [];
  let previous;
  for (let i = 0; i <= cycle * 10; i++) {
    const boat = ferry(i / 10);
    if (boat) {
      assert.ok(boat.y > 161 && boat.y < 213);
      assert.ok(boat.x - 28 * boat.width > 420);
      if (!previous) crossings.push(boat.direction);
      else {
        assert.equal(boat.direction, previous.direction);
        assert.ok((boat.x - previous.x) * boat.direction > 0);
        assert.ok((boat.y - previous.y) * boat.direction > 0);
        assert.ok((boat.scale - previous.scale) * boat.direction > 0);
      }
    }
    const distant =
      !boat && previous?.direction === -1 ? previous : !previous && boat?.direction === 1 ? boat : null;
    if (distant) {
      assert.ok(distant.x > 376 && distant.x < 537);
      assert.ok(distant.scale < 0.2 && distant.opacity < 0.05);
    }
    previous = boat;
  }
  assert.deepEqual(crossings, [-1, 1, -1]);
  assert.deepEqual(ferry(cycle), ferry(0));
});

test('changing the tide and light keeps the same animation clock, including during a pause', () => {
  let nextFrame;
  const noop = () => {};
  const gradient = () => ({ addColorStop: noop });
  const context = new Proxy(
    {
      createLinearGradient: gradient,
      createRadialGradient: gradient,
      createImageData: () => ({ data: [] })
    },
    { get: (target, key) => target[key] ?? noop }
  );
  const canvas = { getContext: () => context, addEventListener: noop };
  const { BayMotion, createWharfScene, Wharf } = vm.runInNewContext(
    source + '\n({ BayMotion, createWharfScene, Wharf })',
    {
      requestAnimationFrame(callback) {
        nextFrame = callback;
        return 1;
      },
      document: { addEventListener: noop, createElement: () => canvas }
    }
  );
  let elapsed, wildlife;
  const next = BayMotion.createRotation();
  BayMotion.createRotation = () => (seconds, lowTide, manual) => {
    elapsed = seconds;
    wildlife = next(seconds, lowTide, manual);
    return wildlife;
  };
  const motion = { matches: false, addEventListener: noop };
  const scene = createWharfScene(canvas, motion);
  const noon = Date.parse('2026-12-22T12:00:00-08:00');
  const evening = Date.parse('2026-12-22T21:00:00-08:00');
  assert.equal(scene.set(noon, 4.8, []).night, false);
  for (let ms = 100; ms <= 4900; ms += 100) nextFrame(ms);
  const midFlight = elapsed;
  assert.equal(sighting(midFlight).name, 'pelicans');
  assert.equal(scene.set(evening, -0.3, []).night, true);
  assert.equal(elapsed, midFlight);
  assert.equal(wildlife.visit.name, 'pelicans');
  // A reduced-motion redraw skips the flock entirely, even mid-flight.
  motion.matches = true;
  wildlife = null;
  scene.set(noon, 4.8, []);
  assert.equal(wildlife, null);
  motion.matches = false;
  scene.pause(true);
  nextFrame(5000);
  scene.set(noon, 4.8, []);
  assert.equal(elapsed, midFlight);
  assert.equal(wildlife.visit.name, 'pelicans');
  scene.pause(false);
  nextFrame(90000);
  assert.ok(elapsed > midFlight && elapsed < midFlight + 0.2);
  // Switch to the exact postcard threshold just after the flock passes.
  for (let ms = 90100; ms <= 103500; ms += 100) nextFrame(ms);
  const edge = Wharf.limit(3);
  scene.set(noon, edge + 0.001, [], null, true);
  assert.equal(wildlife.crabAge, null);
  scene.set(noon, edge, [], null, true);
  const first = wildlife.crabAge;
  assert.ok(first > 0);
  for (let ms = 103600; ms <= 107500; ms += 100) nextFrame(ms);
  assert.ok(Math.abs(wildlife.crabAge - first - 4) < 0.01);
  const beforeDrag = wildlife.crabAge;
  scene.set(evening, -1, [], null, true);
  assert.equal(wildlife.crabAge, beforeDrag);
  scene.set(evening, 4.8, [], null, true);
  assert.equal(wildlife.crabAge, null);
});
