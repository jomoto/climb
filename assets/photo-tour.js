import { renderPhoto } from './photo-viewer.js?v=20261222astroman';

// A horizontal swipe advances one frame. Leave scrolling and pinch zoom to
// the browser, and let MapLibre handle gestures on the expanded map.
export function swipeDirection(start, end) {
    if (!start || start.pointerId !== end.pointerId) return 0;
    const dx = end.clientX - start.clientX;
    const dy = end.clientY - start.clientY;
    return Math.abs(dx) > Math.max(36, Math.abs(dy) * 1.4) ? -Math.sign(dx) : 0;
}

export function createTourViewer({ map, preview, total, onMove, onClose }) {
    const dialog = document.querySelector('#climbing-photo-viewer');
    const find = selector => dialog.querySelector(selector);
    const stage = find('.tour-image');
    const status = find('.tour-status');
    const toggle = find('.tour-switch');
    const mapFrame = find('.tour-map');
    const next = find('.tour-next');
    const prev = find('.tour-prev');
    const close = find('.tour-close');
    let pointer;

    function reveal(canvas) {
        dialog.classList.toggle('portrait', canvas.height > canvas.width);
        canvas.classList.add('revealed');
        status.hidden = true;
    }

    function showMap(expanded) {
        if (mapFrame.contains(document.activeElement)) toggle.focus({ preventScroll: true });
        dialog.classList.toggle('map-open', expanded);
        mapFrame.inert = !expanded;
        stage.inert = expanded;
        toggle.setAttribute('aria-label', expanded ? 'View photo' : 'Show map');
        toggle.title = expanded ? 'View photo' : 'Show map';
    }

    async function loadPhoto(photo) {
        // Each request gets its own canvas. A late decode cannot replace
        // the current shot, even when the visitor holds down an arrow key.
        const canvas = document.createElement('canvas');
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', photo.title);
        status.textContent = 'Loading photo…';
        status.hidden = false;
        stage.replaceChildren(canvas, status);

        const thumb = document.createElement('canvas');
        thumb.className = 'tour-thumb';
        thumb.setAttribute('aria-hidden', 'true');
        toggle.querySelector('.tour-thumb')?.remove();
        toggle.append(thumb);
        const small = renderPhoto(thumb, photo.thumbnailUrl).then(() => {
            if (!canvas.isConnected || status.hidden) return;
            canvas.width = thumb.width;
            canvas.height = thumb.height;
            canvas.getContext('2d').drawImage(thumb, 0, 0);
            reveal(canvas);
        }).catch(() => {});

        try {
            await renderPhoto(canvas, photo.fullUrl);
            if (!canvas.isConnected) return;
            reveal(canvas);
            // Also supply the map's photo button if there was no thumbnail.
            thumb.width = 180;
            thumb.height = Math.round(180 * canvas.height / canvas.width);
            thumb.getContext('2d').drawImage(canvas, 0, 0, thumb.width, thumb.height);
        } catch {
            await small;
            if (canvas.isConnected && !status.hidden) status.textContent = 'This photo couldn’t be loaded.';
        }
    }

    function update(tour) {
        find('#tour-title').textContent = tour.current.title;
        find('.tour-place').textContent = tour.current.place;
        find('.tour-count').textContent = tour.position + ' of ' + total;
        loadPhoto(tour.current);
    }

    next.disabled = prev.disabled = total < 2;
    next.onclick = () => onMove(1);
    prev.onclick = () => onMove(-1);
    toggle.hidden = !map;
    toggle.onclick = () => {
        showMap(mapFrame.inert);
        if (mapFrame.inert) map.resetLocator();
    };
    close.onclick = () => dialog.close();
    dialog.addEventListener('click', event => {
        if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener('keydown', event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            event.stopPropagation();
            onMove(event.key === 'ArrowRight' ? 1 : -1);
        }
    }, true);

    stage.addEventListener('pointerdown', event => {
        pointer = event.isPrimary && event.button === 0 ? event : null;
        if (pointer) stage.setPointerCapture(event.pointerId);
    });
    stage.addEventListener('pointercancel', () => { pointer = null; });
    stage.addEventListener('pointerup', event => {
        const direction = swipeDirection(pointer, event);
        pointer = null;
        if (direction) onMove(direction);
    });

    dialog.addEventListener('close', () => {
        if (dialog.open) return;
        pointer = null;
        map?.leaveTour();
        stage.replaceChildren(status);
        toggle.querySelector('.tour-thumb')?.remove();
        dialog.classList.remove('portrait');
        preview.focus({ preventScroll: true });
        onClose();
    });

    return {
        get isOpen() { return dialog.open; },
        open(tour) {
            showMap(false);
            dialog.showModal();
            map?.enterTour(mapFrame, find('.tour-locator'), find('.tour-dot'), tour.highlights);
            update(tour);
        },
        showPhoto() { showMap(false); },
        update,
    };
}
