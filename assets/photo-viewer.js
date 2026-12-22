export async function renderPhoto(canvas, url) {
    const image = canvas.ownerDocument.createElement('img');
    image.referrerPolicy = 'no-referrer';
    image.src = url;
    await image.decode();
    if (!canvas.isConnected) return;

    const { naturalWidth: width, naturalHeight: height } = image;
    // Both Harding Slot files are sideways. Skip any future upright replacement.
    const clockwise = width > height && /\/harding_slot(?:-thumb)?\.jpg$/.test(new URL(image.src).pathname);
    canvas.width = clockwise ? height : width;
    canvas.height = clockwise ? width : height;
    const context = canvas.getContext('2d');
    if (clockwise) {
        context.translate(canvas.width, 0);
        context.rotate(Math.PI / 2);
    }
    context.drawImage(image, 0, 0);
}

export function bindPhotoPreview(button, photo) {
    button.setAttribute('aria-label', 'View photo: ' + photo.title);
    button.onclick = (event) => {
        event.stopPropagation();
        showPhotoViewer(photo, button);
    };
    renderPhoto(button.querySelector('canvas'), photo.thumbnailUrl).catch(() => {
        // The button can still open the full photo if the thumbnail is unavailable.
    });
}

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

    const canvas = host.createElement('canvas');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', title);
    canvas.style.maxWidth = '100%';
    canvas.hidden = true;
    dialog.querySelector('.photo-viewer-image').replaceChildren(canvas);

    dialog.onclose = () => {
        if (dialog.open) return;
        dialog.onclose = null;
        canvas.remove();
        if (opener.isConnected) opener.focus({ preventScroll: true });
    };
    if (!dialog.open) dialog.showModal();

    renderPhoto(canvas, fullUrl)
        .catch((error) => {
            if (!canvas.isConnected || fullUrl === thumbnailUrl) throw error;
            return renderPhoto(canvas, thumbnailUrl);
        })
        .then(() => {
            if (!canvas.isConnected) return;
            canvas.hidden = false;
            status.hidden = true;
        }, () => {
            if (canvas.isConnected) status.textContent = 'This photo couldn’t be loaded.';
        });
}
