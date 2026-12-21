import { encodePlan, decodePlan, readPlan, maxFileBytes } from './plan-file.js?v=20261221-crew';

const storageKey = 'sailboat-power-plan-v1';
const copyKey = storageKey + '-copy';
const byId = id => document.getElementById(id);

function stored(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

// Write in the original click gesture so Safari can use the clipboard.
// An edit clears the field and invalidates any pending clipboard feedback.
export async function copySnapshot(kind, payload, link, message, success) {
  const url = new URL(location.pathname, location.origin);
  url.hash = kind + '=' + payload;
  link.value = url.href;
  link.classList.remove('hidden');
  try {
    await navigator.clipboard.writeText(url.href);
    if (link.value === url.href) message(success);
  } catch {
    if (link.value !== url.href) return;
    link.focus();
    link.select();
    message('Copy the selected link to share a preview.');
  }
}

export function setupSharing(importPlan, hasRaceChanges = () => false) {
  let key = storageKey;
  let preview = false;
  let current;
  let initial;
  const banner = byId('sharedBanner');
  const note = byId('sharedNote');
  const status = byId('saveStatus');
  const feedback = byId('settingsStatus');
  const link = byId('shareLink');

  function message(text, error = false) {
    feedback.textContent = text;
    feedback.classList.toggle('error', error);
  }

  function showCopy() {
    preview = false;
    key = copyKey;
    banner.hidden = false;
    note.textContent = 'You’re editing a saved copy. Your original plan is separate.';
    byId('resetPlan').hidden = false;
    byId('resetPlan').textContent = 'Delete saved copy';
    byId('saveCopy').hidden = byId('keepCopy').hidden = byId('openCopy').hidden = true;
  }

  const raceFragment = location.hash.startsWith('#race=') ? location.hash.slice(6) : null;
  if (raceFragment !== null) {
    // Isolate the recipient's plan before the optional report code loads.
    // Never write a default or partially decoded worksheet to browser storage.
    preview = true;
    document.body.classList.add('opening-crew');
    banner.hidden = false;
    note.textContent = 'Opening the shared race budget…';
    byId('resetPlan').hidden = true;
  } else if (location.hash.startsWith('#plan=')) {
    banner.hidden = false;
    try {
      initial = decodePlan(location.hash.slice(6));
      preview = true;
      note.textContent = 'Shared preview. Save a copy to keep changes without replacing your plan.';
      byId('saveCopy').hidden = byId('keepCopy').hidden = false;
      byId('resetPlan').hidden = true;
    } catch {
      note.textContent = 'This sailing link is incomplete or invalid. Your own plan is shown below.';
      byId('returnPlan').hidden = true;
      history.replaceState(null, '', location.pathname);
    }
  } else if (new URLSearchParams(location.search).get('copy') === '1') {
    initial = stored(copyKey);
    if (initial) showCopy();
    else {
      banner.hidden = false;
      note.textContent = 'No saved copy was found in this browser. Your own plan is shown below.';
      byId('returnPlan').hidden = true;
      history.replaceState(null, '', location.pathname);
    }
  }
  if (!preview && key === storageKey) {
    initial = stored(storageKey);
    byId('openCopy').hidden = !stored(copyKey);
  }

  // Section jumps must not replace the plan fragment or start autosaving a preview.
  document.addEventListener('click', event => {
    if (!preview || event.defaultPrevented || event.button !== 0 ||
        event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const anchor = event.target.closest('a[href^="#"]');
    const target = anchor && byId(anchor.hash.slice(1));
    if (!target) return;
    event.preventDefault();
    target.scrollIntoView();
    target.focus({ preventScroll: true });
  });
  window.addEventListener('hashchange', () => {
    if (preview || /^#(plan|race)=/.test(location.hash)) location.reload();
  });

  function changed(data) {
    current = data;
    link.classList.add('hidden');
    link.value = '';
    message('');
    for (const id of ['sharePlan', 'downloadSettings', 'printPlan', 'saveCopy', 'keepCopy']) {
      byId(id).disabled = !data;
    }
    if (!data) {
      status.textContent = 'Fix the highlighted fields to save or share this plan.';
    } else if (preview) {
      status.textContent = raceFragment !== null
        ? 'Use Save file in the race report to keep the full budget. These plan controls only include sailing settings.'
        : 'You’re previewing a shared plan. Save a copy to keep your changes.';
    } else {
      try {
        localStorage.setItem(key, JSON.stringify(data));
        status.textContent = key === copyKey ? 'Changes save to this copy in your browser.' : 'Your plan saves automatically in this browser.';
      } catch {
        status.textContent = 'Storage unavailable. Export a file to keep this plan.';
      }
    }
  }

  function saveCopy() {
    if (!preview || !current) return;
    if (stored(copyKey) && !confirm('Replace your previous saved copy? Your original sailing plan will stay separate.')) return;
    try {
      localStorage.setItem(copyKey, JSON.stringify(current));
    } catch {
      note.textContent = 'Storage unavailable. Export a file to keep your changes.';
      message(note.textContent, true);
      return;
    }
    history.replaceState(null, '', '?copy=1');
    showCopy();
    changed(current);
  }
  byId('saveCopy').onclick = byId('keepCopy').onclick = saveCopy;

  byId('sharePlan').onclick = () => {
    if (!current) return;
    try {
      copySnapshot('plan', encodePlan(current), link, message,
        'Link copied. Anyone who opens it will see a separate preview.');
    } catch (error) {
      message(error.message, true);
    }
  };

  byId('downloadSettings').onclick = () => {
    if (!current) return;
    const file = new Blob([JSON.stringify(current)], { type: 'application/json' });
    if (file.size > maxFileBytes) {
      message('This plan is too large to export. Print a report to keep the forecast.', true);
      return;
    }
    const download = document.createElement('a');
    download.download = 'sailboat-power-plan.json';
    download.href = URL.createObjectURL(file);
    download.click();
    setTimeout(() => URL.revokeObjectURL(download.href), 10000);
    message('Sailing plan exported.');
  };

  const upload = byId('uploadSettings');
  byId('importPlan').onclick = () => upload.click();
  upload.onchange = async () => {
    const file = upload.files[0];
    if (!file) return;
    try {
      if (file.size > maxFileBytes) throw new Error('The file is too large.');
      const value = JSON.parse(await file.text());
      if (value?.type === 'race-power-budget') {
        throw new Error('Choose Race power budget, then Open file to restore this worksheet.');
      }
      const data = readPlan(value);
      const target = preview ? 'this preview' : key === copyKey ? 'your saved copy' : 'your sailing plan';
      const warning = hasRaceChanges() ? ' This will discard unsaved race readings and notes.' : '';
      if (!confirm('Replace ' + target + ' with the plan from this file?' + warning)) return;
      importPlan(data);
      message('Sailing plan imported.');
    } catch (error) {
      const reason = error instanceof SyntaxError ? 'Choose a JSON file exported from the sailboat planner.' : error.message;
      message('Import failed. ' + reason, true);
    } finally {
      upload.value = '';
    }
  };

  byId('resetPlan').onclick = () => {
    const question = key === copyKey ? 'Delete this saved copy and return to your original plan?' :
      'Reset this sailing plan and remove custom gear?';
    const warning = hasRaceChanges() ? ' This will discard unsaved race readings and notes.' : '';
    if (preview || !confirm(question + warning)) return;
    importPlan(null);
    try { localStorage.removeItem(key); } catch {}
    location.replace(location.pathname);
  };
  return { initial, changed, raceFragment };
}
