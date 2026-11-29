const OWNER_EMAIL = 'shinojomoto@gmail.com';
const PUBLIC_ID = /^public-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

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
  return json_({ cards: records_() });
}

function doPost(event) {
  let input;
  try {
    if (!event.postData || event.postData.contents.length > 4096) return json_({ error: 'Invalid postcard.' });
    input = JSON.parse(event.postData.contents);
  } catch (_) { return json_({ error: 'Invalid postcard.' }); }
  if (!input || typeof input.id !== 'string' || !PUBLIC_ID.test(input.id) || typeof input.message !== 'string') {
    return json_({ error: 'Invalid postcard.' });
  }
  const message = input.message.trim();
  if (!message || message.length > 500) return json_({ error: 'Write a message of up to 500 characters.' });
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return json_({ error: 'The post office is busy. Try again.' });
  try {
    const store = PropertiesService.getScriptProperties();
    const key = 'card:' + input.id;
    const existing = store.getProperty(key);
    if (existing) {
      const card = JSON.parse(existing);
      if (!card) return json_({ error: 'This postcard has been deleted.' });
      return json_(card.message === message ? { card } : { error: 'Please submit this as a new postcard.' });
    }
    const card = { id: input.id, message, createdAt: Date.now() };
    store.setProperty(key, JSON.stringify(card));
    return json_({ card });
  } catch (_) { return json_({ error: 'Your postcard could not be saved. Please try again.' }); }
  finally { lock.releaseLock(); }
}

function listForOwner() {
  if (!isOwner_()) throw Error('Only the postcard owner can manage postcards.');
  return records_().sort((a,b) => b.createdAt - a.createdAt);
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
