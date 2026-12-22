import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(new URL('../../ltpo.html', import.meta.url), 'utf8');
const code = ['wharf.js', 'bay.js', 'post-office.js']
  .map(name => readFileSync(new URL('../' + name, import.meta.url), 'utf8')).join('\n');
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
      style: { setProperty() {} }, open: false, value: '', getContext: () => null,
      classList: { toggle() {} }, append() {}, focus() {}, scrollIntoView() {}, setCustomValidity() {},
      setAttribute(name, value) { this[name] = value; },
      addEventListener(name, fn) { this[name === 'close' ? 'onclose' : name] = fn; },
      replaceChildren(...children) { this.children = children; },
      show() { this.open = true; }, showModal() { this.open = true; },
      close() { this.open = false; this.onclose?.(); }
    };
  }
  function get(id) {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  }
  get('draft').maxLength = 500;
  const window = { ...element(), confirm: () => true };
  const observedAt = new Date(clock).toISOString().slice(0, 16).replace('T', ' ');
  const guest = { id: 'public-guest', message: 'hello', createdAt: clock };
  vm.runInNewContext(code, {
    Date: class extends Date { static now() { return clock; } },
    window,
    document: { ...element(), getElementById: get, createElement: element },
    localStorage: {
      get length() { return storage.size; },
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
  return { get, window, advanceTo(iso) {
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

test('the only email link is inside Shino’s postcard and never appears on visitor cards', async () => {
  const dialog = html.match(/<dialog id="cardDialog"[\s\S]*?<\/dialog>/)[0];
  assert.match(dialog, /id="reply" href="mailto:/);
  assert.doesNotMatch(html.replace(dialog, ''), /mailto:/);
  const { get } = await visit({ height: -1 });
  get('letterTarget').click();
  assert.equal(get('cardDialog').open, true);
  assert.equal(get('reply').hidden, false);
  get('closeCard').click();
  get('guestTargets').children[0].click();
  assert.equal(get('cardDialog').open, true);
  assert.equal(get('reply').hidden, true);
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

test('only a future low is advertised, including across a minimum in manual mode', async () => {
  const { get, advanceTo } = await visit({ height: 5, now: '2026-11-29T04:29:00Z' });
  get('reach').click();
  assert.equal(get('tools').hidden, false);
  assert.match(get('status').textContent, /Sat, 8:30 PM PST/);
  advanceTo('2026-11-29T04:30:00Z');
  assert.match(get('status').textContent, /Sun, 8:49 AM PST/);
  advanceTo('2026-11-29T04:50:00Z');
  assert.match(get('status').textContent, /Sun, 8:49 AM PST/);
});

test('a submerged visitor card stays selected and entering manual mode preserves the waterline', async () => {
  const { get } = await visit({ height: 0.641 });
  get('other').click();
  assert.equal(get('visitors').open, true);
  get('tray').children[1].click();
  assert.equal(get('visitors').open, false);
  assert.match(get('note').textContent, /fifth step/);
  assert.match(get('letterTarget')['aria-label'], /Open/);
  assert.equal(get('manualAction').hidden, true);
  get('tide').value = '100';
  get('tide').input();
  assert.equal(get('manualAction').hidden, false);
  get('manualAction').click();
  assert.equal(get('message').textContent, 'hello');
  get('closeCard').click();
  get('liveMode').click();
  assert.equal(get('tools').hidden, true);
  assert.equal(get('reach').textContent, 'Open the postcard');
  assert.match(get('guestTargets').children[0]['aria-label'], /Check/);
});

test('the underwater explanation and next low precede the invitation to move the tide', async () => {
  const { get } = await visit({ height: 5 });
  get('reach').click();
  assert.match(get('note').textContent, /fourth step is underwater\.\s+The tide is too high to read the postcard/);
  assert.equal(get('status').hidden, false);
  assert.match(get('status').textContent, /Next low tide is Sun, 8:49 AM PST/);
  assert.equal(get('tease').textContent, 'Fine. Change the tide yourself.');
  assert.match(html, /id="note"[^>]*><\/p>\s*<p id="status"[^>]*>[\s\S]*?id="tease"[\s\S]*?id="tide"/);
});

test('the open button follows the slider as the postcard emerges and submerges again', async () => {
  const { get } = await visit({ height: 5 });
  get('reach').click();
  assert.equal(get('manualAction').hidden, true);
  get('tide').value = '90';
  get('tide').input();
  assert.match(get('note').textContent, /You can read the postcard now/);
  assert.equal(get('manualAction').hidden, false);
  get('tide').value = '10';
  get('tide').input();
  assert.equal(get('manualAction').hidden, true);
  assert.equal(get('cardDialog').open, false);
});

test('manual tide works when both NOAA requests are unavailable', async () => {
  const { get } = await visit({ table: [] });
  assert.equal(get('reach').textContent, 'Change the tide');
  get('reach').click();
  assert.equal(get('status').textContent, 'Next low tide unavailable');
  get('tide').value = '100';
  get('tide').input();
  get('manualAction').click();
  assert.equal(get('cardDialog').open, true);
  assert.match(get('message').textContent, /when someone repeats a story/);
});

test('the public postcard writing prompt stays off the page', () => {
  assert.doesNotMatch(html, /id="write"|Anyone here can read it/);
});

test('delete controls follow other tabs without errors on unrelated storage events', async () => {
  const storage = new Map();
  const { window, get } = await visit({ height: 1, storage });
  const id = 'public-00000000-0000-4000-8000-000000000003';
  const key = 'ltpo:private-delete:' + id;
  window.storage({ key: 'other-site-setting' });
  storage.set(key, '#delete=' + id + '.' + 'c'.repeat(64));
  window.storage({ key });
  assert.equal(get('postcardControls').hidden, false);
  assert.equal(get('ownedPostcards').value, id);
  storage.clear();
  window.storage({ key: null });
  assert.equal(get('postcardControls').hidden, true);
});

const winterNow = '2026-12-22T04:00:00Z'; // 8 pm on Monday, Pacific time.
function winterTable() {
  const start = Date.parse('2026-12-21T08:00Z');
  const samples = Array.from({ length: 720 }, (_, i) => ({
    t: new Date(start + i * 360000).toISOString().slice(0,16).replace('T',' '), v: '3.5'
  }));
  // Earlier low today, a higher low overnight, then a dry interval tomorrow.
  for (const [start, end, a, b] of [[130,153,.81,-.93],[153,180,-.93,.81],[180,181,.81,.917],
      [267,268,3.1,3.2],[376,401,.817,-1.43],[401,402,-1.43,-1.42]]) {
    for (let i = start; i <= end; i++) samples[i].v = (a + (b-a)*(i-start)/(end-start)).toFixed(3);
  }
  return samples;
}

test('the tide slider starts at the observation and works beside a full forecast', async () => {
  const { get } = await visit({ height: 3.7, now: winterNow, table: winterTable() });
  assert.equal(get('tools').hidden, false);
  assert.equal(get('tease').textContent, 'Fine. Change the tide yourself.');
  assert.equal(get('tide').value, '40');
  assert.equal(get('source').textContent, 'NOAA · 3.70 ft');
  assert.equal(get('explore').hidden, false);
  assert.equal(get('liveMode').hidden, true);

  get('tide').value = '100';
  get('tide').input();
  assert.equal(get('source').textContent, 'Your tide · −1.25 ft');
  assert.match(get('view')['aria-label'], /night.*cream envelope/);
  assert.equal(get('manualAction').hidden, false);
  assert.equal(get('reach').hidden, true);
  get('manualAction').click();
  assert.match(get('postmark').textContent, /8:00 PM PST, −1.25 ft · your tide/);
  get('tide').value = '0';
  get('tide').input();
  assert.equal(get('cardDialog').open, false);
  assert.equal(get('source').textContent, 'Your tide · 7.00 ft');
  assert.equal(get('manualAction').hidden, true);
  assert.equal(get('liveMode').hidden, false);
  get('liveMode').click();
  assert.equal(get('tide').value, '40');
  assert.equal(get('source').textContent, 'NOAA · 3.70 ft');
  assert.equal(get('explore').hidden, false);
});

test('Find low tide switches from the hand-operated tide to the predicted one', async () => {
  const { get } = await visit({ height: -0.425, now: winterNow, table: winterTable() });
  assert.equal(get('tools').hidden, false);
  assert.equal(get('tide').value, '90');
  assert.equal(get('reach').textContent, 'Open the postcard');
  get('tide').value = '10';
  get('tide').input();
  assert.equal(get('reach').hidden, false);
  assert.equal(get('reach').textContent, 'Find low tide');
  get('reach').click();
  assert.equal(get('tools').hidden, true);
  assert.equal(get('timeTools').hidden, false);
  assert.equal(get('source').textContent, 'Predicted · −1.43 ft · low tide');
  get('travelAction').click();
  assert.match(get('postmark').textContent, /4:06 PM PST, −1.43 ft · low tide/);
  get('leaveTravel').click();
  assert.equal(get('tools').hidden, false);
  assert.equal(get('tide').value, '90');
});

test('the invitation targets the fourth step, and reduced motion goes straight to its next low', async () => {
  const {get} = await visit({height: 3.7, now: winterNow, table: winterTable()});
  assert.match(get('note').textContent, /dry around 1:36pm tomorrow/);
  assert.match(get('note').textContent, /come back then, or borrow a few hours/);
  assert.equal(get('reach').textContent, 'Find low tide');
  get('reach').click();
  assert.equal(get('timeTools').hidden, false);
  assert.equal(get('travelDay').value, '12/22/2026');
  assert.equal(get('travelLabel').textContent, '4:06 PM PST');
  assert.equal(get('source').textContent, 'Predicted · −1.43 ft · low tide');
  assert.equal(get('travelAction').textContent, 'Open the postcard');
  get('travelAction').click();
  assert.equal(get('cardDialog').open, true);
  assert.equal(get('front').inert, true);
  assert.equal(get('travelAction').textContent, 'Close the postcard');
  assert.equal(get('stamp-time').textContent, '4:06 PM');
  assert.equal(get('stamp-date').textContent, 'DEC 22 2026');
  assert.match(get('stamp-tide').textContent, /−1.43 ft/);
  get('closeCard').click();
  assert.equal(get('front').inert, false);
  assert.equal(get('travelAction').textContent, 'Open the postcard');
  get('leaveTravel').click();
  assert.equal(get('timeTools').hidden, true);
  assert.equal(get('source').textContent, 'NOAA · 3.70 ft');
  assert.equal(get('reach').textContent, 'Find low tide');
});

test('moving the clock submerges a card and changing dates keeps the local hour', async () => {
  const { get } = await visit({height: 4, now: winterNow, table: winterTable()});
  get('explore').click();
  get('travelTime').value = '180';
  get('travelTime').input();
  assert.match(get('view')['aria-label'], /night.*cream envelope/);
  get('letterTarget').click();
  assert.equal(get('cardDialog').open, true);
  assert.match(get('postmark').textContent, /DEC 21 2026 at 6:00 PM PST/);
  get('travelTime').value = '181';
  get('travelTime').input();
  assert.equal(get('cardDialog').open, false);
  assert.match(get('view')['aria-label'], /red envelope/);
  assert.equal(get('travelAction').textContent, 'Find low tide');
  get('travelDay').value = '12/22/2026';
  get('travelDay').change();
  assert.equal(get('travelLabel').textContent, '6:06 PM PST');
  get('leaveTravel').click();
  assert.equal(get('explore').hidden, false);
});

test('a time-travelling visitor can open a guest card without exposing the private reply link', async () => {
  const {get} = await visit({height: 3, now: winterNow, table: winterTable()});
  get('guestTargets').children[0].click();
  assert.match(get('note').textContent,/fifth step/);
  get('travelAction').click();
  assert.equal(get('message').textContent, 'hello');
  assert.equal(get('reply').hidden, true);
  get('leaveTravel').click();
  assert.equal(get('cardDialog').open, false);
  assert.match(get('note').textContent, /fourth step/);
});

test('a missing observation uses the predicted height and never labels it measured', async () => {
  const {get} = await visit({now: '2026-12-22T02:00Z', table: winterTable()});
  assert.match(get('source').textContent, /Predicted · 0.81 ft/);
  assert.equal(get('reach').textContent, 'Open the postcard');
  get('reach').click();
  assert.match(get('stamp-tide').textContent, /predicted/);
});

test('when the forecast never exposes a card, visitors can still move the water', async () => {
  const table = winterTable().map(row => ({...row, v:'3.99'}));
  const {get} = await visit({height: 3, now: winterNow, table});
  assert.doesNotMatch(get('note').textContent,/dry around/);
  get('reach').click();
  assert.equal(get('tools').hidden, false);
  get('tide').value = '100';
  get('tide').input();
  get('manualAction').click();
  assert.match(get('stamp-tide').textContent,/your tide/);
});
