// Both planners use the same section links, side-by-side desktop forecast
// and fixed phone toolbar. Only the forecast label is a link.
const links = [...document.querySelectorAll('.planner-links a')];
const sections = links.map(link => document.querySelector(link.hash));
const nav = document.querySelector('.planner-nav');
const bar = nav.querySelector('.results-link');
const results = document.getElementById('results');
const desktop = matchMedia('screen and (min-width: 861px)');

function highlightSection() {
  const top = nav.offsetHeight + 40;
  const index = sections.findLastIndex(section => section.getBoundingClientRect().top <= top);
  let current = links[Math.max(0, index)];
  const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
  if (!desktop.matches && (results.getBoundingClientRect().top <= top || atEnd)) {
    current = null;
  } else if (desktop.matches && atEnd) {
    // The last two sections can both be in view on tall screens.
    current = links.find((link, i) => link.hash === location.hash &&
      sections[i].getBoundingClientRect().top >= nav.offsetHeight) || links.at(-1);
  }
  for (const link of links) {
    if (link === current && !link.hasAttribute('aria-current')) link.setAttribute('aria-current', 'step');
    if (link !== current) link.removeAttribute('aria-current');
  }
}
window.addEventListener('scroll', highlightSection, { passive: true });
window.addEventListener('resize', highlightSection);
window.addEventListener('hashchange', highlightSection);
window.addEventListener('load', highlightSection);
highlightSection();

document.querySelector('.forecast-action').addEventListener('click', event => {
  if (!desktop.matches || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  // Keep the input column stationary when it is already in view.
  const offset = document.getElementById('planner-controls').getBoundingClientRect().top - parseFloat(getComputedStyle(results).top);
  if (offset > 0) window.scrollBy(0, offset);
  results.scrollTop = 0;
  results.focus({ preventScroll: true });
});

// WebKit can tab to a field underneath a sticky bar. Check after native
// focus scrolling, and leave the page alone when the control is visible.
document.addEventListener('focusin', ({ target }) => {
  if (!target.closest('.app-grid') || target.matches('[tabindex="-1"]')) return;
  requestAnimationFrame(() => {
    if (document.activeElement !== target || !target.matches(':focus-visible')) return;
    const rect = target.getBoundingClientRect();
    const top = nav.getBoundingClientRect().bottom + 6;
    const bottom = desktop.matches ? innerHeight : bar.getBoundingClientRect().top - 6;
    if (rect.height < bottom - top && (rect.top < top || rect.bottom > bottom)) {
      target.scrollIntoView({ block: 'center', inline: 'nearest' });
    }
  });
});
