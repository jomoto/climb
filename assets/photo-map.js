import { groupPins } from './photo-catalog.js?v=20261212tour';
import { renderPhoto } from './photo-viewer.js';
import { terrainStyle } from './terrain.js';

export function createPhotoMap({ onView, onGroup, onSelect, onHighlight }) {
    const gl = window.maplibregl;
    const frame = document.querySelector('#photo-map');
    const panel = document.querySelector('.photo-panel');
    const notice = document.querySelector('.map-status');
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const map = new gl.Map({
        container: frame, center: [10, 0], zoom: 1, minZoom: -1, maxZoom: 17,
        attributionControl: false, dragRotate: false, pitchWithRotate: false,
        touchPitch: false, renderWorldCopies: true, trackResize: false,
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new gl.NavigationControl({ showCompass: false }), 'bottom-right');
    map.addControl(new gl.AttributionControl({ compact: true }), 'bottom-left');
    const timeout = setTimeout(() => {
        notice.textContent = 'The map is taking a while. You can still browse the photos.';
    }, 12000);
    map.once('load', () => {
        clearTimeout(timeout);
        notice.hidden = true;
    });

    map.on('error', () => {
        if (!map.getStyle()) {
            clearTimeout(timeout);
            notice.textContent = 'Map unavailable. You can still search and view photos.';
        }
    });
    map.setStyle('https://tiles.openfreemap.org/styles/positron', { transformStyle: terrainStyle });

    let matches = [];
    let selected;
    let viewBeforePhoto;
    // null means the visitor has panned or zoomed and the viewport drives the list.
    let fitted = [];
    let left = 0;
    let pins = [];
    const camera = () => ({ center: map.getCenter(), zoom: map.getZoom() });
    const duration = () => reducedMotion.matches ? 0 : 480;

    function project(photo) {
        const lng = photo.lng + 360 * Math.round((map.getCenter().lng - photo.lng) / 360);
        const { x, y } = map.project([lng, photo.lat]);
        return { x, y, photo };
    }

    function fit(photos, animate = true) {
        fitted = photos;
        map.stop();
        if (!photos.length) return;
        const bounds = new gl.LngLatBounds();
        for (const photo of photos) bounds.extend([photo.lng, photo.lat]);
        const pad = left ? 48 : 34;
        map.fitBounds(bounds, {
            padding: { left: pad, right: pad, top: left ? 90 : 78, bottom: left ? 80 : 94 },
            maxZoom: 13, duration: animate ? duration() : 0, linear: true,
        });
    }

    function chooseGroup(photos) {
        if (photos.length === 1) {
            onSelect(photos[0]);
            return;
        }
        // The list stays usable for shots with identical GPS coordinates at every zoom.
        const members = matches.filter(photo => photos.includes(photo));
        // A small screen may still show a single cluster after fitting its
        // bounds. A second tap starts its tour instead of repeating that zoom.
        if (fitted?.length === members.length && pins.length === 1) {
            onSelect(members[0]);
            return;
        }
        selected = null;
        onGroup(members);
        fit(members);
        if (!left) frame.scrollIntoView({ block: 'start' });
    }

    function addPin({ x, y, photos }) {
        const active = photos.includes(selected);
        const single = active ? selected : photos.length === 1 ? photos[0] : null;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'photo-pin';
        button.classList.toggle('selected', active);
        if (single) {
            const canvas = document.createElement('canvas');
            canvas.setAttribute('aria-hidden', 'true');
            button.append(canvas);
            renderPhoto(canvas, single.thumbnailUrl).catch(() => { button.textContent = '1'; });
            button.dataset.label = single.title;
            button.setAttribute('aria-label', 'View ' + single.title);
        } else {
            const places = new Set(photos.map(p => p.place));
            const countries = new Set(photos.map(p => p.country));
            const label = places.size === 1 ? photos[0].place : countries.size === 1 ? photos[0].country : '';
            button.textContent = photos.length;
            button.dataset.label = [label, photos.length + ' photos'].filter(Boolean).join(' · ');
            button.setAttribute('aria-label', 'Explore ' + button.dataset.label);
        }
        button.addEventListener('click', () => chooseGroup(single ? [single] : photos));
        button.addEventListener('mouseenter', () => onHighlight(photos));
        button.addEventListener('mouseleave', () => onHighlight([]));
        const location = active ? [selected.lng, selected.lat] : map.unproject([x, y]);
        const marker = new gl.Marker({ element: button }).setLngLat(location).addTo(map);
        pins.push({ marker, button, photos });
    }

    function refreshPins() {
        // Keep the starting view for Back to photos, even after the tour leaves it.
        let candidates = fitted || matches;
        if (selected && !candidates.includes(selected)) {
            candidates = matches.includes(selected) ? matches : [selected];
        }
        const visible = candidates.map(project).filter(({ x, y }) =>
            x >= left && x <= frame.clientWidth && y >= 0 && y <= frame.clientHeight);
        const focus = pins.find(pin => pin.button === document.activeElement)?.photos[0];
        for (const pin of pins) pin.marker.remove();
        pins = [];
        for (const pin of groupPins(visible)) addPin(pin);
        if (focus) pins.find(pin => pin.photos.includes(focus))?.button.focus({ preventScroll: true });
        onHighlight([]);
        if (!fitted && !selected && !map.isMoving()) onView(visible.map(point => point.photo));
    }

    function resize() {
        left = getComputedStyle(panel).position === 'absolute' ? panel.offsetLeft + panel.offsetWidth : 0;
        map.resize();
        map.setPadding({ top: 0, left, right: 0, bottom: 0 });
        if (!selected && fitted) fit(fitted, false);
        refreshPins();
    }

    map.on('movestart', event => {
        if (event.originalEvent && !selected) fitted = null;
    });
    map.on('moveend', refreshPins);
    resize();
    new ResizeObserver(resize).observe(frame);

    return {
        filter(photos, animate) {
            selected = null;
            matches = photos;
            fit(matches, animate);
            refreshPins();
        },
        select(photo, animate) {
            if (!selected) viewBeforePhoto = camera();
            selected = photo;
            map.flyTo({
                center: [photo.lng, photo.lat], zoom: Math.max(map.getZoom(), 11),
                duration: animate && !reducedMotion.matches ? 660 : 0,
            });
            refreshPins();
        },
        back() {
            selected = null;
            if (fitted) fit(fitted);
            else map.easeTo({ ...viewBeforePhoto, duration: duration() });
            refreshPins();
        },
        highlight(photo) {
            for (const pin of pins) pin.button.classList.toggle('highlight', pin.photos.includes(photo));
        },
    };
}
