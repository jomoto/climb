import { groupPins } from './photo-catalog.js?v=20261222viewer';
import { renderPhoto } from './photo-viewer.js?v=20261222astroman';
import { terrainStyle } from './terrain.js';

// On phones, two nearby stops can share a pin at the opening zoom. Lift
// the upper thumbnail and point back at its real location, like a map pin.
export function tourPins(points) {
    return groupPins(points).flatMap(pin => {
        if (pin.photos.length !== 2) return [pin];
        const [a, b] = points.filter(p => pin.photos.includes(p.photo)).sort((a, b) => a.y - b.y);
        if (a.y < 54 || Math.hypot(a.x - b.x, a.y - b.y - 30) < 49) return [pin];
        return [
            { x: a.x, y: a.y, photos: [a.photo], raised: true },
            { x: b.x, y: b.y, photos: [b.photo] },
        ];
    });
}

export function createPhotoMap({ onView, onGroup, onSelect, onHighlight }) {
    const gl = window.maplibregl;
    const frame = document.querySelector('#photo-map');
    const home = frame.parentElement;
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
    let viewer = null;
    const camera = () => ({ center: map.getCenter(), zoom: map.getZoom() });
    const duration = () => reducedMotion.matches ? 0 : 480;

    function project(photo) {
        const lng = photo.lng + 360 * Math.round((map.getCenter().lng - photo.lng) / 360);
        const { x, y } = map.project([lng, photo.lat]);
        return { x, y, photo };
    }

    function fit(photos, animate = true) {
        if (!viewer) fitted = photos;
        map.stop();
        if (!photos.length) return;
        const bounds = new gl.LngLatBounds();
        for (const photo of photos) bounds.extend([photo.lng, photo.lat]);
        const pad = viewer ? (frame.clientWidth > 550 ? 114 : 38) : left ? 48 : 34;
        const padding = viewer
            ? { top: 60, right: pad, bottom: 70, left: pad }
            : { left: pad, right: pad, top: left ? 90 : 78, bottom: left ? 80 : 94 };
        map.fitBounds(bounds, {
            padding,
            maxZoom: 13, duration: animate ? duration() : 0, linear: true,
        });
    }

    function chooseGroup(photos) {
        if (photos.length === 1) {
            onSelect(photos[0]);
            return;
        }
        if (viewer) {
            // Coincident shots cannot separate even at maximum zoom.
            if (photos.every(p => p.lat === photos[0].lat && p.lng === photos[0].lng) ||
                map.getZoom() >= 13) onSelect(photos[0]);
            else fit(photos);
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

    function addPin({ x, y, photos, raised = false }) {
        const active = photos.includes(selected);
        const single = active ? selected : photos.length === 1 ? photos[0] : null;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'photo-pin';
        button.classList.toggle('selected', active);
        button.classList.toggle('raised', raised);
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
        const marker = new gl.Marker({ element: button, offset: [0, raised ? -30 : 0] })
            .setLngLat(location).addTo(map);
        pins.push({ marker, button, photos });
    }

    function refreshPins() {
        // Keep the starting view for Back to photos, even after the tour leaves it.
        let candidates = viewer?.highlights || fitted || matches;
        if (selected && !candidates.includes(selected)) {
            candidates = matches.includes(selected) ? matches : [selected];
        }
        const visible = candidates.map(project).filter(({ x, y }) =>
            x >= left && x <= frame.clientWidth && y >= 0 && y <= frame.clientHeight);
        const focus = pins.find(pin => pin.button === document.activeElement)?.photos[0];
        for (const pin of pins) pin.marker.remove();
        pins = [];
        const groups = viewer?.highlights ? tourPins(visible) : groupPins(visible);
        for (const pin of groups) addPin(pin);
        if (focus) pins.find(pin => pin.photos.includes(focus))?.button.focus({ preventScroll: true });
        onHighlight([]);
        if (!fitted && !selected && !map.isMoving()) onView(visible.map(point => point.photo));
    }

    function resize() {
        left = !viewer && getComputedStyle(panel).position === 'absolute' ? panel.offsetLeft + panel.offsetWidth : 0;
        map.resize();
        map.setPadding({ top: 0, left, right: 0, bottom: 0 });
        if (!selected && fitted) fit(fitted, false);
        if (viewer?.highlights) fit(viewer.highlights, false);
        refreshPins();
    }

    // Copy the WebGL frame while its drawing buffer is valid. DOM markers are
    // separate, so the small map can show just the current location.
    function drawLocator() {
        const { canvas, dot } = viewer;
        const source = map.getCanvas();
        const w = frame.clientWidth, h = frame.clientHeight;
        if (!source.width || !source.height || !w || !h || !selected || map.isMoving()) return;
        const { x, y } = project(selected);
        // Crop around the pin instead of stretching the map for portrait photos.
        const scale = Math.max(canvas.width / w, canvas.height / h);
        const offsetX = Math.max(0, Math.min(w * scale - canvas.width, x * scale - canvas.width / 2));
        const offsetY = Math.max(0, Math.min(h * scale - canvas.height, y * scale - canvas.height / 2));
        canvas.getContext('2d').drawImage(source, -offsetX, -offsetY, w * scale, h * scale);
        const left = (x * scale - offsetX) / canvas.width;
        const top = (y * scale - offsetY) / canvas.height;
        dot.style.left = (left * 100) + '%';
        dot.style.top = (top * 100) + '%';
        dot.classList.toggle('near-corner', left > .55 && top > .45);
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
        select(photo, animate, highlights) {
            if (!selected) viewBeforePhoto = camera();
            selected = photo;
            if (viewer) {
                const changed = viewer.highlights !== highlights;
                viewer.highlights = highlights;
                const { x, y } = project(photo);
                const inView = x > 34 && y > 54 && x < frame.clientWidth - 34 && y < frame.clientHeight - 50;
                if (highlights && (changed || !inView)) fit(highlights, animate);
                else if (!highlights && (changed || !inView)) {
                    map.easeTo({
                        center: [photo.lng, photo.lat], zoom: 11.5,
                        duration: animate ? duration() : 0,
                    });
                }
                refreshPins();
                map.triggerRepaint();
                return;
            }
            map.flyTo({
                center: [photo.lng, photo.lat], zoom: Math.max(map.getZoom(), 11),
                duration: animate && !reducedMotion.matches ? 660 : 0,
            });
            refreshPins();
        },
        enterTour(container, canvas, dot, highlights) {
            map.stop();
            viewer = { canvas, dot, highlights, zoom: Math.max(11, map.getZoom()) };
            // Move the existing map into the dialog. No second WebGL context,
            // duplicate tile requests or separate map selection state.
            container.append(frame);
            map.on('render', drawLocator);
            resize();
            if (!highlights) map.jumpTo({ center: [selected.lng, selected.lat], zoom: 11.5 });
            map.triggerRepaint();
        },
        resetLocator() {
            // The visitor may have panned away from the photo on the expanded map.
            if (viewer.highlights) fit(viewer.highlights, false);
            else map.jumpTo({ center: [selected.lng, selected.lat], zoom: 11.5 });
            map.triggerRepaint();
        },
        leaveTour() {
            map.stop();
            map.off('render', drawLocator);
            const { zoom } = viewer;
            viewer = null;
            home.prepend(frame);
            resize();
            map.jumpTo({ center: [selected.lng, selected.lat], zoom });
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
