export function showPhotoViewer({ fullUrl, thumbnailUrl, title }, opener) {
    const frame = window.frameElement;
    const host = frame?.hasAttribute('data-photo-viewer-host') ? frame.ownerDocument : document;
    let dialog = host.getElementById('climbing-photo-viewer');

    if (!dialog) {
        dialog = host.createElement('dialog');
        dialog.id = 'climbing-photo-viewer';
        dialog.className = 'photo-viewer';
        dialog.setAttribute('aria-labelledby', 'photo-viewer-title');
        dialog.innerHTML = `
            <header class="photo-viewer-header">
                <h2 id="photo-viewer-title"></h2>
                <form method="dialog">
                    <button class="photo-viewer-close" type="submit" aria-label="Close photo" autofocus>×</button>
                </form>
            </header>
            <div class="photo-viewer-image"></div>
            <p class="photo-viewer-status" role="status"></p>
        `;
        host.body.append(dialog);
    }

    dialog.querySelector('h2').textContent = title;
    const status = dialog.querySelector('.photo-viewer-status');
    status.textContent = 'Loading photo…';
    status.hidden = false;

    const image = host.createElement('img');
    image.alt = title;
    image.hidden = true;
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('load', () => {
        if (!image.isConnected) return;
        image.hidden = false;
        status.hidden = true;
    });
    image.addEventListener('error', () => {
        if (!image.isConnected) return;
        if (image.getAttribute('src') !== thumbnailUrl) {
            image.src = thumbnailUrl;
            return;
        }
        status.textContent = 'This photo couldn’t be loaded.';
    });

    dialog.querySelector('.photo-viewer-image').replaceChildren(image);
    image.src = fullUrl;

    dialog.onclose = () => {
        if (dialog.open) return;
        dialog.onclose = null;
        image.remove();
        image.removeAttribute('src');
        if (opener.isConnected) opener.focus({ preventScroll: true });
    };
    if (!dialog.open) dialog.showModal();
}
