import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../Code.gs', import.meta.url), 'utf8');
const owner = 'shinojomoto@gmail.com';

function service() {
  const records = new Map();
  const notifications = [];
  const state = { viewer: '' };
  const store = {
    getProperty: key => records.get(key) ?? null,
    getProperties: () => Object.fromEntries(records),
    setProperty: (key, value) => records.set(key, value)
  };
  const app = vm.createContext({
    ContentService: { createTextOutput: text => ({ setMimeType: () => JSON.parse(text) }), MimeType: { JSON: 'json' } },
    Utilities: { DigestAlgorithm: { SHA_256: 'sha256' }, computeDigest: (algorithm, value) => [...createHash(algorithm).update(value).digest()] },
    UrlFetchApp: { fetch: (_, options) => { notifications.push(JSON.parse(options.payload)); return { getResponseCode: () => 200 }; } },
    Session: { getActiveUser: () => ({ getEmail: () => state.viewer }) },
    PropertiesService: { getScriptProperties: () => store },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock() {}, releaseLock() {} }) },
  });
  vm.runInContext(source, app);
  function post(id, message, options) { return app.doPost({ postData: { contents: JSON.stringify({ id, message, ...options }) } }); }
  return { app, records, state, post, notifications };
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

test('private deletion keeps secrets out of responses and only alerts Slack once', () => {
  const { app, post, records, notifications } = service();
  const id = 'public-' + randomUUID();
  const deleteToken = 'a'.repeat(64);
  const message = 'Hello <!channel>';
  records.set('SLACK_WEBHOOK_URL', 'https://hooks.slack.com/services/T/B/test');
  records.set('SLACK_USER_ID', 'U123');
  assert.equal(post(id, message, { deleteToken }).canDelete, true);
  assert.equal(post(id, message, { deleteToken }).canDelete, true);
  assert.equal(post(id, message).canDelete, false);
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].blocks[1].text.type, 'plain_text');
  assert.equal(notifications[0].blocks[1].text.text, message);
  assert.equal(app.doGet().cards[0].deleteHash, undefined);
  assert.ok(!records.get('card:' + id).includes(deleteToken));
  assert.match(post(id, null, { action: 'delete', deleteToken: 'b'.repeat(64) }).error, /cannot delete/);
  assert.equal(post(id, null, { action: 'delete', deleteToken }).deleted, true);
  assert.equal(post(id, null, { action: 'delete', deleteToken }).deleted, true);
  assert.equal(app.doGet().cards.length, 0);
  assert.match(post(id, message, { deleteToken }).error, /deleted/);
});
