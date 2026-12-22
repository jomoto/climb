import test from 'node:test';
import assert from 'node:assert/strict';
import { chapters, duration, frameAt, power, tip } from '../tour/story.js';

test('the tour keeps instantaneous watts distinct from accumulated watt-hours', () => {
  for (let h = 0; h <= 4; h++) {
    const f = frameAt(15.2 + 1.28 * h);
    assert.equal(f.hours, h);
    assert.equal(power(f).use, 12);
    assert.equal(tip(f)[2], `12 W × ${h} h = ${12 * h} Wh`);
  }
});

test('the fridge cycles, then solar and driving serve the same loads', () => {
  for (const [time, input, use, net] of [
    [0, 0, 12, -12], [25, 0, 45, -45], [28, 0, 0, 0], [31, 0, 28, -28],
    [34, 0, 73, -73], [40, 180, 73, 107], [49, 20, 73, -53],
    [55, 284, 73, 211], [duration, 464, 73, 391],
  ]) assert.deepEqual(power(frameAt(time)), { input, use, net }, 'time ' + time);
});

test('the driving tip shows charger output over time and the caption accounts for appliance use', () => {
  assert.equal(tip(frameAt(51))[2], 'Engine starting…');
  const frame = frameAt(55);
  const { input, use, net } = power(frame);
  assert.equal(tip(frame)[2], `20 A × 14.2 V = ${input} W\n${input / 2} Wh in 30 min · ${input} Wh in 1 hr`);
  assert.ok(chapters[frame.index].copy.includes(`${use} Wh`));
  assert.ok(chapters[frame.index].copy.includes(`${net} Wh`));
});

test('any seek has a caption and consistent power balance, including transition frames', () => {
  for (let n = 0; n <= duration * 30; n++) {
    const f = frameAt(n / 30);
    assert.equal(chapters[f.index].focus, f.focus);
    assert.ok(tip(f).every(Boolean));
    assert.ok(Number.isInteger(f.solar) && f.solar >= 0 && f.solar <= 180);
    const { input, use, net } = power(f);
    assert.equal(net, input - use);
    if (f.t >= 37) assert.equal(use, 73);
    if (f.t >= 44 && f.t <= 51) assert.ok(f.solar <= frameAt(f.t - 1 / 30).solar);
  }
});

test('independent controls can combine any of the six source conditions and eight appliance states', () => {
  for (const solar of [0, 20, 180]) for (const driving of [false, true]) {
    for (let mask = 0; mask < 8; mask++) {
      const switches = { lights: mask & 1, fridge: mask & 2, fan: mask & 4 };
      const input = solar + (driving ? 284 : 0);
      const use = [0, 12, 45, 57, 28, 40, 73, 85][mask];
      assert.deepEqual(power({ solar, driving, ...switches }), { input, use, net: input - use });
    }
  }
});
