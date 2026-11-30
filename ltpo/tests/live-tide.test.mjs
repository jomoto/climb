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

async function visit({ height, now = '2026-11-29T05:53:00Z', table = predictions, collected = false,
  storage = new Map(), deleteRequests = [] }) {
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
    window: { ...element(), confirm: () => true },
    document: { ...element(), getElementById: get, createElement: element },
    localStorage: {
      length: storage.size,
      key: index => [...storage.keys()][index],
      getItem: key => storage.get(key) ?? (collected && key.startsWith('low-tide-post-office:collected:') ? 'yes' : null),
      removeItem: key => storage.delete(key)
    },
    matchMedia: () => ({ matches: true }), setInterval() {},
    setTimeout(fn, ms) { const id = Symbol(); timers.set(id, { at: clock + ms, fn }); return id; },
    clearTimeout: id => timers.delete(id),
    URL, URLSearchParams, AbortController, location: { hash: '' },
    async fetch(url, options) {
      let body;
      switch (url.searchParams.get('product')) {
        case 'water_level': body = { data: [{ t: observedAt, v: String(height) }] }; break;
        case 'predictions': body = { predictions: await table }; break;
        default:
          if (options.method === 'POST') {
            deleteRequests.push(JSON.parse(options.body));
            body = { deleted: true };
          } else body = { cards: [guest] };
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

test('a visitor can delete an earlier postcard without discarding their newer private link', async () => {
  const earlier = 'public-00000000-0000-4000-8000-000000000001';
  const later = 'public-00000000-0000-4000-8000-000000000002';
  const legacyKey = 'ltpo:latest-private-delete-link';
  const laterKey = 'ltpo:private-delete:' + later;
  const deleteToken = 'a'.repeat(64);
  const storage = new Map([
    [legacyKey, '#delete=' + earlier + '.' + deleteToken],
    [laterKey, '#delete=' + later + '.' + 'b'.repeat(64)]
  ]);
  const deleteRequests = [];
  const { get } = await visit({ height: 5, storage, deleteRequests });
  assert.equal(get('postcardControls').hidden, false);
  get('ownedPostcards').value = earlier;
  await get('deletePostcard').click();
  assert.deepEqual(deleteRequests, [{ action: 'delete', id: earlier, deleteToken }]);
  assert.equal(storage.has(legacyKey), false);
  assert.equal(storage.has(laterKey), true);
  assert.equal(get('ownedPostcards').value, later);
  assert.equal(get('writeResult').textContent, 'Your postcard was removed.');
});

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

test('without a gauge reading the predicted window includes both endpoints', async () => {
  const { get, advanceTo } = await visit({ now: '2026-11-29T15:48:59Z' });
  assert.equal(get('reach').textContent, 'Check the envelope');
  advanceTo('2026-11-29T15:49:00Z');
  assert.equal(get('reach').textContent, 'Open the postcard');
  advanceTo('2026-11-29T17:49:00Z');
  assert.equal(get('reach').textContent, 'Open the postcard');
  advanceTo('2026-11-29T17:49:00.001Z');
  get('reach').click();
  assert.equal(get('cardDialog').open, false);
});

test('high water blocks previously collected postcards even inside the predicted window', async () => {
  const { get } = await visit({ height: 5.011, now: '2026-11-29T16:49:00Z', collected: true });
  get('letterTarget').click();
  assert.equal(get('cardDialog').open, false);
  get('guestTargets').children[0].click();
  assert.equal(get('cardDialog').open, false);
});

test('an open postcard closes when its latest reading expires outside the window', async () => {
  const { get, advanceTo } = await visit({ height: 0.641 });
  get('letterTarget').click();
  assert.equal(get('cardDialog').open, true);
  advanceTo('2026-11-29T06:08:00Z');
  assert.equal(get('cardDialog').open, false);
});
