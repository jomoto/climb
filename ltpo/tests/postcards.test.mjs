import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../Code.gs', import.meta.url), 'utf8');
const owner = 'shinojomoto@gmail.com';

function service() {
  const records = new Map();
  const state = { viewer: '' };
  const store = {
    getProperty: key => records.get(key) ?? null,
    getProperties: () => Object.fromEntries(records),
    setProperty: (key, value) => records.set(key, value)
  };
  const app = vm.createContext({
    ContentService: { createTextOutput: text => ({ setMimeType: () => JSON.parse(text) }), MimeType: { JSON: 'json' } },
    Session: { getActiveUser: () => ({ getEmail: () => state.viewer }) },
    PropertiesService: { getScriptProperties: () => store },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock() {}, releaseLock() {} }) },
  });
  vm.runInContext(source, app);
  function post(id, message) { return app.doPost({ postData: { contents: JSON.stringify({ id, message }) } }); }
  return { app, records, state, post };
}

test('only the owner can remove guest cards, including old records', () => {
  const { app, records, state, post } = service();
  const id = 'public-' + randomUUID();
  records.set('card:' + id, JSON.stringify({ id, message: 'a legacy postcard', createdAt: 1 }));
  for (const viewer of ['', 'another@example.com']) {
    state.viewer = viewer;
    assert.throws(() => app.listForOwner(), /owner/);
    assert.throws(() => app.deleteForOwner(id), /owner/);
  }
  state.viewer = owner;
  assert.equal(app.listForOwner()[0].message, 'a legacy postcard');
  assert.throws(() => app.deleteForOwner('2026-11-story'), /visitor postcard/);
  const another = 'public-' + randomUUID();
  assert.equal(post(another, 'keep me').card.id, another);
  assert.equal(app.deleteForOwner(id), true);
  assert.equal(app.deleteForOwner(id), true);
  assert.equal(app.doGet().cards.length, 1);
  assert.equal(app.doGet().cards[0].id, another);
  assert.match(post(id, 'a legacy postcard').error, /deleted/);
});
