// GitHub Pages serves both spellings. Clean up bookmarks without a reload
// or a new history entry, keeping the original query and fragment intact.
if (location.protocol !== 'file:' && location.pathname.endsWith('.html')) {
    const url = new URL(location.href);
    url.pathname = url.pathname.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
    history.replaceState(history.state, '', url);
}
