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
    const visit = next(t, lowTide);
    if (!lowTide) assert.deepEqual(visit, sighting(t));
    if (!visit) {
      quiet += 0.25;
      continue;
    }
    if (visit.name !== 'crab') assert.equal(visit.lap, Math.floor(t / seconds));
    if (visit.age === 0) {
      assert.ok(quiet >= 3, visit.name);
      seen.push(visit.name);
    }
    quiet = 0;
  }
  assert.deepEqual(seen, [...order, ...order]);
}

test('at high tide the original rotation and quiet gaps are unchanged', () => {
  checkRotation(false, cycle, ['blow', 'porpoise', 'cormorants', 'flukes', 'climber', 'seal', 'sky']);
});

test('low tide adds one crab per rotation and leaves quiet gaps on both sides', () => {
  checkRotation(true, cycle + 12, [
    'blow',
    'crab',
    'porpoise',
    'cormorants',
    'flukes',
    'climber',
    'seal',
    'sky'
  ]);
});

test('lowering the water waits for a gap and raising it hides the crab immediately', () => {
  const next = createRotation();
  assert.equal(next(18, false).name, 'porpoise');
  assert.equal(next(19, true).age, 4);
  assert.equal(next(29.9, true), null);
  assert.equal(next(30, true).name, 'crab');
  assert.equal(next(34, true).age, 4);
  assert.equal(next(34, false), null);
  assert.equal(next(34, true).age, 4);
  assert.equal(next(39, true), null);
  assert.equal(next(44, true).name, 'cormorants');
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
  let elapsed, visit;
  const next = BayMotion.createRotation();
  BayMotion.createRotation = () => (seconds, lowTide) => {
    elapsed = seconds;
    visit = next(seconds, lowTide);
    return visit;
  };
  const scene = createWharfScene(canvas, { matches: false, addEventListener: noop });
  const noon = Date.parse('2026-12-22T12:00:00-08:00');
  const evening = Date.parse('2026-12-22T21:00:00-08:00');
  assert.equal(scene.set(noon, 4.8, []).night, false);
  for (let ms = 100; ms <= 4900; ms += 100) nextFrame(ms);
  const midSpray = elapsed;
  assert.equal(sighting(midSpray).name, 'blow');
  assert.equal(scene.set(evening, -0.3, []).night, true);
  assert.equal(elapsed, midSpray);
  scene.pause(true);
  nextFrame(5000);
  scene.set(noon, 4.8, []);
  assert.equal(elapsed, midSpray);
  scene.pause(false);
  nextFrame(90000);
  assert.ok(elapsed > midSpray && elapsed < midSpray + 0.2);
  // Switch to the exact postcard threshold just after the whale's visit.
  for (let ms = 90100; ms <= 99500; ms += 100) nextFrame(ms);
  const edge = Wharf.limit(3);
  scene.set(noon, edge + 0.001, []);
  assert.equal(visit, null);
  scene.set(noon, edge, []);
  assert.equal(visit.name, 'crab');
  for (let ms = 99600; ms <= 103500; ms += 100) nextFrame(ms);
  assert.ok(Math.abs(visit.age - 4) < 0.01);
  scene.set(evening, -1, []);
  assert.equal(visit.name, 'crab');
  scene.set(evening, 4.8, []);
  assert.equal(visit, null);
});
