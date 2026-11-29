const OWNER_EMAIL = 'shinojomoto@gmail.com';
const PUBLIC_ID = /^public-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

const DELETE_TOKEN = /^[a-f0-9]{64}$/;

function deleteHash_(token) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token)
    .map(byte => ((byte + 256) % 256).toString(16).padStart(2, '0')).join('');
}

function publicCard_({ id, message, createdAt }) {
  return { id, message, createdAt };
}

function notifySlack_(store, card) {
  const webhook = store.getProperty('SLACK_WEBHOOK_URL');
  const user = store.getProperty('SLACK_USER_ID');
  if (!webhook || !/^https:\/\/hooks\.slack\.com\/services\/[\w/-]+$/.test(webhook) ||
      !user || !/^[UW][A-Z0-9]+$/.test(user)) return;
  try {
    const heading = '<@' + user + '> New Low Tide postcard';
    const response = UrlFetchApp.fetch(webhook, {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      followRedirects: false,
      payload: JSON.stringify({ text: heading, blocks: [
        { type: 'section', text: { type: 'mrkdwn', text: heading } },
        { type: 'section', text: { type: 'plain_text', text: card.message, emoji: false } }
      ] })
    });
    if (response.getResponseCode() !== 200) console.warn('Postcard Slack notification failed.');
  } catch (_) { console.warn('Postcard Slack notification failed.'); }
}

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

function records_() {
  const props = PropertiesService.getScriptProperties().getProperties();
  return Object.keys(props).filter(key => key.startsWith('card:'))
    .map(key => JSON.parse(props[key])).filter(Boolean);
}

function isOwner_() {
  return Session.getActiveUser().getEmail().toLowerCase() === OWNER_EMAIL;
}

function doGet(event) {
  const params = (event && event.parameter) || {};
  if (params.manage === '1') {
    if (!isOwner_()) return HtmlService.createHtmlOutput('Sign in with the postcard owner’s Google account to manage postcards.');
    return HtmlService.createHtmlOutputFromFile('Manage').setTitle('Manage postcards').addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  return json_({ cards: records_().map(publicCard_) });
}

function doPost(event) {
  let input;
  try {
    if (!event.postData || event.postData.contents.length > 4096) return json_({ error: 'Invalid postcard.' });
    input = JSON.parse(event.postData.contents);
  } catch (_) { return json_({ error: 'Invalid postcard.' }); }
  if (!input || typeof input.id !== 'string' || !PUBLIC_ID.test(input.id)) {
    return json_({ error: 'Invalid postcard.' });
  }
  const deleting = input.action === 'delete';
  const token = input.deleteToken;
  if ((deleting || token !== undefined) && (typeof token !== 'string' || !DELETE_TOKEN.test(token))) {
    return json_({ error: 'Invalid private delete link.' });
  }
  const message = typeof input.message === 'string' ? input.message.trim() : '';
  if (!deleting && (!message || message.length > 500)) {
    return json_({ error: 'Write a message of up to 500 characters.' });
  }
  const hash = token ? deleteHash_(token) : null;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return json_({ error: 'The post office is busy. Try again.' });
  const store = PropertiesService.getScriptProperties();
  const key = 'card:' + input.id;
  let card;
  try {
    const existing = store.getProperty(key);
    const saved = existing ? JSON.parse(existing) : null;
    if (deleting) {
      if (existing === 'null') return json_({ deleted: true });
      if (!saved || !saved.deleteHash || saved.deleteHash !== hash) {
        return json_({ error: 'This private link cannot delete that postcard.' });
      }
      store.setProperty(key, 'null');
      return json_({ deleted: true });
    }
    if (existing) {
      if (!saved) return json_({ error: 'This postcard has been deleted.' });
      if (saved.message !== message) return json_({ error: 'Please submit this as a new postcard.' });
      return json_({ card: publicCard_(saved), canDelete: Boolean(hash && saved.deleteHash === hash) });
    }
    card = { id: input.id, message, createdAt: Date.now(), deleteHash: hash };
    store.setProperty(key, JSON.stringify(card));
  } catch (_) { return json_({ error: 'The postcard could not be updated. Please try again.' }); }
  finally { lock.releaseLock(); }
  notifySlack_(store, card);
  return json_({ card: publicCard_(card), canDelete: Boolean(hash) });
}

function listForOwner() {
  if (!isOwner_()) throw Error('Only the postcard owner can manage postcards.');
  return records_().map(publicCard_).sort((a,b) => b.createdAt - a.createdAt);
}

function deleteForOwner(id) {
  if (!isOwner_()) throw Error('Only the postcard owner can manage postcards.');
  if (typeof id !== 'string' || !PUBLIC_ID.test(id)) throw Error('Choose a visitor postcard.');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const store = PropertiesService.getScriptProperties();
    const key = 'card:' + id;
    // Retain just the ID so a delayed submission retry cannot restore the note.
    if (store.getProperty(key)) store.setProperty(key, 'null');
  } finally { lock.releaseLock(); }
  return true;
}
