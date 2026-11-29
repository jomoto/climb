import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(new URL('../../ltpo.html', import.meta.url), 'utf8');
const code = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const predictions = [
  { t: '2026-11-29 04:30', v: '-0.987', type: 'L' },
  { t: '2026-11-29 12:03', v: '5.011', type: 'H' },
  { t: '2026-11-29 16:49', v: '3.048', type: 'L' }
];

async function visit({ height, now = '2026-11-29T05:53:00Z', table = predictions }) {
  let clock = Date.parse(now);
  const elements = new Map();
  const timers = new Map();
  function element() {
    return {
      style: {}, open: false, getContext: () => null,
      setAttribute(name, value) { this[name] = value; },
      addEventListener(name, fn) { this[name] = fn; },
      replaceChildren(...children) { this.children = children; },
      showModal() { this.open = true; }, close() { this.open = false; }
    };
  }
  function get(id) {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  }
  get('tide').max = '360';
  const observedAt = new Date(clock).toISOString().slice(0, 16).replace('T', ' ');
  const guest = { id: 'public-guest', message: 'hello', createdAt: clock };
  vm.runInNewContext(code, {
    Date: class extends Date { static now() { return clock; } },
    window: element(), document: { ...element(), getElementById: get, createElement: element },
    localStorage: { getItem: () => null, setItem() {} },
    matchMedia: () => ({ matches: true }), setInterval() {},
    setTimeout(fn, ms) { const id = Symbol(); timers.set(id, { at: clock + ms, fn }); return id; },
    clearTimeout: id => timers.delete(id),
    URL, URLSearchParams, AbortController,
    async fetch(url) {
      let body;
      switch (url.searchParams.get('product')) {
        case 'water_level': body = { data: [{ t: observedAt, v: String(height) }] }; break;
        case 'predictions': body = { predictions: await table }; break;
        default: body = { cards: [guest] };
      }
      return { ok: true, json: async () => body };
    }
  });
  await setImmediate();
  return { get, advanceTo(iso) {
    clock = Date.parse(iso);
    for (const [id, { at, fn }] of [...timers]) {
      if (at > clock) continue;
      timers.delete(id);
      fn();
    }
  } };
}

test('a new visitor can open the exposed fourth step after the predicted window ends', async () => {
  const { get } = await visit({ height: 0.641 });
  assert.equal(get('reach').textContent, 'Open the postcard');
  assert.match(get('view')['aria-label'], /cream envelope/);
  const [lowerStep] = get('guestTargets').children;
  lowerStep.click();
  assert.equal(get('cardDialog').open, false);
  assert.match(get('status').textContent, /Sun, 8:49 AM PST/);
  get('letterTarget').click();
  assert.equal(get('cardDialog').open, true);
  assert.match(get('message').textContent, /when someone repeats a story/);
});

test('a stale reading stops granting access and a fresh reading works while predictions load', async () => {
  let finishForecast;
  const table = new Promise(resolve => { finishForecast = resolve; });
  const { get, advanceTo } = await visit({ height: 0.641, table });
  assert.equal(get('reach').disabled, false);
  assert.equal(get('reach').textContent, 'Open the postcard');
  advanceTo('2026-11-29T06:08:00Z');
  assert.equal(get('reach').disabled, true);
  finishForecast(predictions);
  await setImmediate();
  get('reach').click();
  assert.equal(get('cardDialog').open, false);
  assert.match(get('status').textContent, /Sun, 8:49 AM PST/);
});

test('a higher low still grants the full hour on either side, including both endpoints', async () => {
  const { get, advanceTo } = await visit({ height: 3.2, now: '2026-11-29T15:48:59Z' });
  assert.equal(get('reach').textContent, 'Check the envelope');
  advanceTo('2026-11-29T15:49:00Z');
  assert.equal(get('reach').textContent, 'Open the postcard');
  advanceTo('2026-11-29T17:49:00Z');
  assert.equal(get('reach').textContent, 'Open the postcard');
  advanceTo('2026-11-29T17:49:00.001Z');
  get('reach').click();
  assert.equal(get('cardDialog').open, false);
});
