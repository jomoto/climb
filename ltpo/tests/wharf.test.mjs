import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const code = readFileSync(new URL('../wharf.js', import.meta.url), 'utf8');
const wharf = vm.runInNewContext(code + '\nWharf');
const { light, forecast, interval, waterline, available, limit, stepY } = wharf;

test('San Francisco has a dark December 6 pm and a sunlit June 6 pm', () => {
  // US Naval Observatory rise/set times at 37.807N, 122.465W on both solstices.
  for (const time of [
    '2026-06-21T05:48-07:00',
    '2026-06-21T20:35-07:00',
    '2026-12-21T07:22-08:00',
    '2026-12-21T16:54-08:00'
  ]) {
    assert.ok(Math.abs(light(Date.parse(time)).gap) < 3);
  }
  assert.equal(light(Date.parse('2026-12-21T18:00-08:00')).description, 'night');
  assert.equal(light(Date.parse('2026-06-21T18:00-07:00')).description, 'daylight');
});

test('all five envelopes emerge in order, and spring tides stay below the bridge', () => {
  for (let step = 0; step < 5; step++) {
    assert.equal(available(limit(step) + 0.001, { step }), false);
    assert.equal(available(limit(step), { step }), true);
    assert.equal(waterline(limit(step)), stepY(step) + 28);
  }
  assert.ok(waterline(8.2) > 161);
  assert.ok(waterline(-3.5) < 460);
  assert.equal(available(0.81, { step: 3 }), true);
  assert.equal(available(0.917, { step: 3 }), false);
});

function days(start, length = 4) {
  return Array.from({ length: 240 * length }, (_, i) => ({ time: Date.parse(start) + i * interval, height: 3 }));
}

test('Pacific day boundaries retain every six-minute reading on both clock changes', () => {
  for (const [start, name, samples] of [
    ['2026-03-07T00:00Z', '03/08/2026', 230],
    ['2026-10-31T00:00Z', '11/01/2026', 250]
  ]) {
    const data = forecast(days(start), Date.parse(start) + 36 * 3600000);
    const day = data.days.find((d) => d.key === name);
    assert.equal(day.end - day.start + 1, samples);
    assert.equal(wharf.clock.format(data.rows[day.start].time), '12:00 AM');
    assert.equal(wharf.clock.format(data.rows[day.end].time), '11:54 PM');
  }
  assert.equal(wharf.dryTime(Date.parse('2026-11-02T11:00Z'), Date.parse('2026-11-01T07:01Z')), '3am tomorrow');
});

test('forecasts skip a high low, interpolate between readings, and decline missing samples', () => {
  const rows = days('2026-12-21T08:00Z');
  const now = rows[10].time;
  rows[27].height = 1.5;
  rows[130].height = 0.81;
  rows[131].height = 0.2;
  rows[132].height = 0.7;
  rows[245].height = -0.5;
  const data = forecast(rows, now);
  const fourth = data.nextWindow({ step: 3 }, now);
  assert.equal(fourth.first, 130);
  assert.equal(fourth.low, 131);
  assert.equal(data.nextWindow({ step: 4 }, now).first, 245);
  assert.equal(data.nextWindow({ step: 4 }, rows[245].time), null);
  assert.equal(data.reading(rows[131].time).trend, 'low tide');
  assert.ok(Math.abs(data.reading(rows[131].time + interval / 2).height - 0.45) < 1e-9);
  assert.equal(data.reading(rows.at(-1).time + interval), null);
  rows.splice(49, 1);
  assert.equal(forecast(rows, now), null);
});
