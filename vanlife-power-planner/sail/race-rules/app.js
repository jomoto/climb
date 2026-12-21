import { comparison, editions } from './rules.js?v=20261221';

const byId = (id) => document.getElementById(id);
const hull = byId('hull');
const topics = [...document.querySelectorAll('[data-topic]')];
const params = new URLSearchParams(location.search);
hull.value = params.get('hull') === 'multi' ? 'multi' : 'mono';
let topic = topics.find((button) => button.dataset.topic === params.get('topic'))?.dataset.topic || 'all';

const icons = {
  helm: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/><path d="M12 1v9m0 4v9M2.5 6.5l7.8 4.5m3.4 2 7.8 4.5M2.5 17.5l7.8-4.5m3.4-2 7.8-4.5"/>',
  battery: '<rect x="2" y="6" width="18" height="12" rx="2"/><path d="M22.5 10v4M6 10v4m4-4v4m4-4v4"/>',
  charge: '<path d="M13 2 4 14h7l-1 8 10-13h-8Z"/>',
  ais: '<path d="M12 13v9M5 4a10 10 0 0 0 0 14M19 4a10 10 0 0 1 0 14M8 7a6 6 0 0 0 0 8m8-8a6 6 0 0 1 0 8"/><circle cx="12" cy="11" r="2"/>',
  light: '<path d="M5 21h14M7 18v-5a5 5 0 1 1 10 0v5H7Zm5-16v2M4 5l2 2M1 12h2m18 0h2m-5-5 2-2"/>',
  gps: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 1v4m0 14v4M1 12h4m14 0h4"/>',
  radio: '<rect x="5" y="7" width="14" height="15" rx="2"/><path d="M8 2v5m7-2v2m-6 8h6m-6 3h6M9 11h6"/>',
  phone:
    '<path d="m6 3 3 5-2 3q2 4 6 6l3-2 5 3q0 4-5 4C10 21 3 14 2 8q0-5 4-5Zm8 0a8 8 0 0 1 7 7m-7-3a4 4 0 0 1 3 3"/>',
  message: '<path d="M6 4h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H9l-6 4V7a3 3 0 0 1 3-3Zm2 5h8m-8 4h5"/>'
};
const arrow = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 12 12 4H5m7 0v7"/></svg>';

function flag(i) {
  const stripes = ['M10 4v10', 'M5 9h16', 'M5 4l10 10M5 14 15 4'];
  return `<svg viewBox="0 0 26 20" aria-hidden="true" class="flag flag-${i}">
    <path d="M2 2v16" stroke="currentColor"/><path fill="currentColor" stroke="none" d="M4 3h21l-6 6 6 6H4Z"/>
    <path stroke="var(--navy)" stroke-width="2" d="${stripes[i]}"/></svg>`;
}

// Only trusted edition data goes into table markup. The URL chooses filters, never text.
function link(href, text, description) {
  const label = description + ' (opens in a new tab)';
  return `<a href="${href}" title="${label}" aria-label="${label}" rel="noopener noreferrer" target="_blank">${text} ${arrow}</a>`;
}

byId('columns').insertAdjacentHTML(
  'beforeend',
  editions
    .map(
      ({ name, year, route, list, label }, i) =>
        `<th scope="col" role="columnheader">
    <span class="edition">${flag(i)}${year}</span>
    <strong>${name}</strong><span class="route">${route}</span>
    ${link(list, label, name + ' ' + year + ' · ' + label)}
  </th>`
    )
    .join('')
);

function row({ topic, title, icon, cells }) {
  return `<tr role="row">
    <th role="rowheader" scope="row">
      <svg viewBox="0 0 24 24" aria-hidden="true">${icons[icon]}</svg>
      <span>${topic}</span><strong>${title}</strong>
    </th>
    ${cells
      .map(({ lead, detail, refs }, i) => {
        const { name, year } = editions[i];
        return `<td role="cell">
        <div class="race" aria-hidden="true">${flag(i)} ${name} ${year}</div>
        <strong>${lead}</strong><p>${detail}</p>
        <div class="refs">${refs
          .map(({ rule, href, document, page }) => link(href, rule, `${rule} · ${document}, page ${page}`))
          .join('')}</div>
      </td>`;
      })
      .join('')}
  </tr>`;
}

function comparisonURL() {
  // A comparison is public. Never include a budget, crew data or unrelated URL parameters.
  const url = new URL(location.pathname, location.origin);
  if (hull.value === 'multi') url.searchParams.set('hull', 'multi');
  if (topic !== 'all') url.searchParams.set('topic', topic);
  return url;
}

function render() {
  const rows = comparison(hull.value).filter(
    (entry) => topic === 'all' || entry.topic.toLowerCase() === topic
  );
  for (const button of topics) button.setAttribute('aria-pressed', button.dataset.topic === topic);
  byId('entries').innerHTML = rows.map(row).join('');
  byId('hullName').textContent = hull.selectedOptions[0].text;
  byId('count').textContent = `${rows.length} topics`;
  byId('copyFeedback').replaceChildren();
}

function update() {
  render();
  history.replaceState(null, '', comparisonURL());
}
hull.addEventListener('change', update);
for (const button of topics) {
  button.addEventListener('click', () => {
    topic = button.dataset.topic;
    update();
  });
}
render();

const themeButton = byId('theme');
const root = document.documentElement;
themeButton.setAttribute('aria-pressed', root.dataset.theme === 'dark');
themeButton.addEventListener('click', () => {
  const theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  root.dataset.theme = theme;
  themeButton.setAttribute('aria-pressed', theme === 'dark');
  try {
    localStorage.setItem('vanlife-power-theme', theme);
  } catch {}
});

let resetFeedback;
byId('copy').addEventListener('click', async () => {
  const feedback = byId('copyFeedback');
  const url = comparisonURL().href;
  clearTimeout(resetFeedback);
  try {
    await navigator.clipboard.writeText(url);
    feedback.textContent = 'Comparison link copied';
    resetFeedback = setTimeout(() => feedback.replaceChildren(), 2600);
  } catch {
    const field = document.createElement('input');
    field.type = 'text';
    field.value = url;
    field.readOnly = true;
    field.setAttribute('aria-label', 'Comparison link');
    feedback.replaceChildren('Copy this link', field);
    field.focus();
    field.select();
    field.addEventListener('blur', () => feedback.replaceChildren());
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') byId('copy').focus();
    });
  }
});
byId('print').addEventListener('click', () => window.print());
