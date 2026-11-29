import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(new URL('../manage/index.html', import.meta.url), 'utf8');
const code = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const key = 'low-tide-post-office:personal-note';
const original = JSON.stringify({ id: 'local-old', message: 'test' });

function openManager(store) {
  const elements = Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(([, id]) => [id, { focus() {} }]));
  elements.publicManager.href = html.match(/id="publicManager" href="([^"]+)"/)[1];
  let redirect = null;
  vm.runInNewContext(code, {
    localStorage: {
      getItem: k => store.get(k) ?? null,
      setItem: (k, value) => store.set(k, value),
      removeItem: k => store.delete(k)
    },
    window: { addEventListener() {} },
    document: { getElementById: id => elements[id] },
    location: { replace: url => { redirect = url; } }
  });
  return { elements, redirect };
}

test('an old private postcard can be removed and restored without touching other saved data', () => {
  const store = new Map([[key, original], ['low-tide-post-office:collected:2026-11-story', 'yes']]);
  const { elements, redirect } = openManager(store);
  assert.equal(redirect, null);
  assert.equal(elements.message.textContent, 'test');
  elements.remove.onclick();
  assert.equal(store.has(key), false);
  assert.equal(store.size, 1);
  assert.equal(elements.local.hidden, true);
  assert.match(openManager(store).redirect, /exec\?manage=1$/);
  elements.undo.onclick();
  assert.equal(store.get(key), original);
  assert.equal(elements.local.hidden, false);
});

test('an older tab cannot delete or restore over a different private note', () => {
  const store = new Map([[key, original]]);
  const { elements } = openManager(store);
  const newer = JSON.stringify({ id: 'local-newer', message: 'another note' });
  store.set(key, newer);
  elements.remove.onclick();
  assert.equal(store.get(key), newer);
  elements.remove.onclick();
  assert.equal(store.has(key), false);
  store.set(key, original);
  elements.undo.onclick();
  assert.equal(store.get(key), original);
});
