function json(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  const rows = PropertiesService.getScriptProperties().getProperties();
  const cards = Object.keys(rows).filter(key => key.startsWith('card:')).map(key => JSON.parse(rows[key]));
  return json({ cards });
}

function doPost(event) {
  let input;
  try {
    if (!event.postData || event.postData.contents.length > 4096) return json({ error: 'Invalid postcard.' });
    input = JSON.parse(event.postData.contents);
  } catch (_) { return json({ error: 'Invalid postcard.' }); }
  if (!input || typeof input.id !== 'string' || !/^public-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(input.id) || typeof input.message !== 'string') return json({ error: 'Invalid postcard.' });
  const message = input.message.trim();
  if (!message || message.length > 500) return json({ error: 'Write a message of up to 500 characters.' });
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return json({ error: 'The post office is busy. Try again.' });
  try {
    const store = PropertiesService.getScriptProperties();
    const key = 'card:' + input.id;
    const existing = store.getProperty(key);
    if (existing) {
      const card = JSON.parse(existing);
      return json(card.message === message ? { card } : { error: 'Please submit this as a new postcard.' });
    }
    const card = { id: input.id, message, createdAt: Date.now() };
    store.setProperty(key, JSON.stringify(card));
    return json({ card });
  } catch (_) { return json({ error: 'Your postcard could not be saved. Please try again.' }); }
  finally { lock.releaseLock(); }
}
