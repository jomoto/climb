const OWNER_EMAIL = 'shinojomoto@gmail.com';
const MANAGE_URL = 'https://script.google.com/macros/s/AKfycbyEdHDMFpcmoNGtgHSpIaYJEIgkYKmOV5sCzAzBQvxo79eO3JAASkQJ89bvzmOK0zpf1A/exec?manage=1';
const PUBLIC_ID = /^public-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

function publicCard_(record) {
  return { id: record.id, message: record.message, createdAt: record.createdAt };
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
    const page = HtmlService.createTemplateFromFile('Manage');
    page.selectedId = PUBLIC_ID.test(params.card || '') ? params.card : '';
    return page.evaluate().setTitle('Manage postcards').addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  return json_({ cards: records_().map(publicCard_) });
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
      return json_(card.message === message ? { card: publicCard_(card) } : { error: 'Please submit this as a new postcard.' });
    }
    const card = { id: input.id, message, createdAt: Date.now(), pendingAlert: true };
    store.setProperty(key, JSON.stringify(card));
    return json_({ card: publicCard_(card) });
  } catch (_) { return json_({ error: 'Your postcard could not be saved. Please try again.' }); }
  finally { lock.releaseLock(); }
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

// Run this once in the owner’s script editor. Repeating it reuses the existing trigger.
function enablePostcardEmails() {
  if (!isOwner_()) throw Error('Only the postcard owner can enable email.');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const exists = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'deliverPostcardEmails_');
    if (!exists) ScriptApp.newTrigger('deliverPostcardEmails_').timeBased().everyMinutes(5).create();
  } finally { lock.releaseLock(); }
}

function deliverPostcardEmails_() {
  const pending = records_().filter(card => card.pendingAlert).sort((a,b) => a.createdAt - b.createdAt);
  if (!pending.length) return;
  const store = PropertiesService.getScriptProperties();
  const quota = MailApp.getRemainingDailyQuota();
  for (const queued of pending.slice(0, Math.min(20, quota))) {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(5000)) return;
    try {
      const key = 'card:' + queued.id;
      const card = JSON.parse(store.getProperty(key));
      if (!card || !card.pendingAlert) continue;
      const date = Utilities.formatDate(new Date(card.createdAt), 'America/Los_Angeles', 'MMMM d, yyyy');
      MailApp.sendEmail({
        to: OWNER_EMAIL, name: 'Low Tide Post Office', subject: 'Someone left a postcard',
        body: 'Left by a stranger on ' + date + '\n\n' + card.message + '\n\nReview this postcard\n' + MANAGE_URL + '&card=' + card.id
      });
      delete card.pendingAlert;
      store.setProperty(key, JSON.stringify(card));
    } finally { lock.releaseLock(); }
  }
}
