import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../Code.gs', import.meta.url), 'utf8');
const owner = 'shinojomoto@gmail.com';

function service() {
  const records = new Map();
  const sent = [];
  const triggers = [];
  const state = { viewer: '', quota: 100, mailFails: false };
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
    MailApp: {
      getRemainingDailyQuota: () => state.quota,
      sendEmail(mail) { if (state.mailFails) throw Error('temporary mail failure'); sent.push(mail); }
    },
    ScriptApp: {
      getProjectTriggers: () => triggers,
      newTrigger: name => ({ timeBased: () => ({ everyMinutes: minutes => ({
        create() { assert.equal(minutes, 5); triggers.push({ getHandlerFunction: () => name }); }
      }) }) })
    },
    Utilities: { formatDate: () => 'November 28, 2026' }
  });
  vm.runInContext(source, app);
  function post(id, message) { return app.doPost({ postData: { contents: JSON.stringify({ id, message }) } }); }
  return { app, records, sent, state, triggers, post };
}

test('only the owner can remove guest cards, including old records', () => {
  const { app, records, state, post } = service();
  const id = 'public-' + randomUUID();
  records.set('card:' + id, JSON.stringify({ id, message: 'a legacy postcard', createdAt: 1 }));
  for (const viewer of ['', 'another@example.com']) {
    state.viewer = viewer;
    assert.throws(() => app.listForOwner(), /owner/);
    assert.throws(() => app.deleteForOwner(id), /owner/);
    assert.throws(() => app.enablePostcardEmails(), /owner/);
  }
  state.viewer = owner;
  assert.equal(app.listForOwner()[0].message, 'a legacy postcard');
  assert.throws(() => app.deleteForOwner('2026-11-story'), /visitor postcard/);
  assert.equal(app.deleteForOwner(id), true);
  assert.equal(app.deleteForOwner(id), true);
  assert.equal(app.doGet().cards.length, 0);
  assert.match(post(id, 'a legacy postcard').error, /deleted/);
});

test('new submissions queue one owner alert per postcard and retry delivery failures', () => {
  const { app, sent, state, post, triggers } = service();
  const id = 'public-' + randomUUID();
  const message = 'A postcard from the steps.';
  const card = post(id, message).card;
  assert.deepEqual(Object.keys(card).sort(), ['createdAt','id','message']);
  assert.deepEqual(post(id, message).card, card);
  assert.equal(app.doGet().cards.length, 1);
  state.viewer = owner;
  app.enablePostcardEmails();
  app.enablePostcardEmails();
  assert.equal(triggers.length, 1);
  state.quota = 0;
  app.deliverPostcardEmails_();
  assert.equal(sent.length, 0);
  state.quota = 100;
  state.mailFails = true;
  assert.throws(() => app.deliverPostcardEmails_(), /temporary/);
  state.mailFails = false;
  app.deliverPostcardEmails_();
  app.deliverPostcardEmails_();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, owner);
  assert.ok(sent[0].body.includes(message));
  assert.ok(sent[0].body.endsWith('&card=' + id));
  const removed = 'public-' + randomUUID();
  post(removed, 'discard');
  app.deleteForOwner(removed);
  app.deliverPostcardEmails_();
  assert.equal(sent.length, 1);
});
