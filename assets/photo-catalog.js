import { photoPlaces } from './photo-places.js?v=20261212tour';

const baseUrl = 'https://pub-d42396f675434597b9696afabeeaf051.r2.dev/';
const featured = [
    'salathe_headwall.jpg', 'fitz_roy.jpg', 'chamonix.jpg', 'liming.jpg',
    'torres_del_paine.jpg', 'washington_pass.jpg', 'anica_kuk.jpg', 'oman.jpg',
];

// The view back across the valley gives the headwall shot its scale.
const yosemiteOpening = [
    'salathe_headwall.jpg', 'el-cap-from-middle.jpg', 'riding-on-the-wind.jpg',
    'harding_slot.jpg', 'snake_dike.jpg',
];

function searchable(value) {
    return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’']/g, '');
}

function parseCSV(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    const source = text.replace(/\r\n?/g, '\n');

    for (let i = 0; i < source.length; i++) {
        const character = source[i];

        if (inQuotes) {
            if (character === '"' && source[i + 1] === '"') {
                field += '"';
                i++;
            } else if (character === '"') {
                inQuotes = false;
            } else {
                field += character;
            }
        } else if (character === '"') {
            inQuotes = true;
        } else if (character === ',') {
            row.push(field);
            field = '';
        } else if (character === '\n') {
            row.push(field);
            if (row.some(value => value.trim())) rows.push(row);
            row = [];
            field = '';
        } else {
            field += character;
        }
    }

    row.push(field);
    if (row.some(value => value.trim())) rows.push(row);

    const headers = rows.shift() || [];
    return rows.map(values => {
        const row = {};
        headers.forEach((header, index) => {
            row[header.trim()] = (values[index] || '').trim();
        });
        return row;
    });
}

export function readPhotos(text) {
    const photos = [];
    for (const row of parseCSV(text)) {
        const filename = row.photo_filename;
        const lat = Number(row.lat);
        const lng = Number(row.lon);
        if (!filename || !row.lat || !row.lon || !(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) continue;

        const title = (row.title || 'Untitled photograph').replace(/^Salathe\b/, 'Salathé');
        const { area = '', country = '' } = photoPlaces.get(filename.normalize()) || {};
        const place = country === 'United States' || area.endsWith(country) ? area : [area, country].join(', ');
        const fullUrl = baseUrl + filename.split('/').map(encodeURIComponent).join('/');
        const thumbnailUrl = fullUrl.replace(/(\.\w+)$/, '-thumb$1');
        const keywords = searchable([title, area, country, country === 'United States' ? 'USA' : ''].join(' '));
        photos.push({ title, filename, lat, lng, place, country, keywords, fullUrl, thumbnailUrl });
    }

    const rank = photo => featured.includes(photo.filename) ? featured.indexOf(photo.filename) : featured.length;
    return photos.sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title, 'en'));
}

export function filterPhotos(photos, query, country) {
    const words = searchable(query).trim().split(/\s+/);
    return photos.filter(photo => (!country || country === photo.country) &&
        words.every(word => photo.keywords.includes(word)));
}

// The haversine is monotonic with distance, so no inverse trig is needed to rank neighbors.
function distance(a, b) {
    const rad = Math.PI / 180;
    return Math.sin((b.lat - a.lat) * rad / 2) ** 2 +
        Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lng - a.lng) * rad / 2) ** 2;
}

export function nearestPhotos(start, photos) {
    return photos.filter(photo => photo !== start).sort((a, b) => distance(start, a) - distance(start, b));
}

// Finish the current map group and search results before exploring farther.
// Remember one circuit so reversing direction retraces the same route.
export function createPhotoTour(start, photos, matches = photos, visible = matches) {
    const groups = [visible, matches, photos].filter(group => group.includes(start));
    const opening = start.filename === yosemiteOpening[0]
        ? yosemiteOpening.map(name => visible.find(photo => photo.filename === name))
        : [];
    const highlights = opening.length && opening.every(Boolean) ? opening : null;
    const route = highlights ? [...highlights] : [start];
    const visited = new Set(route);
    let index = 0;

    function appendNearest() {
        const group = groups.find(items => items.some(photo => !visited.has(photo)));
        const [next] = nearestPhotos(route.at(-1), group.filter(photo => !visited.has(photo)));
        route.push(next);
        visited.add(next);
    }

    return {
        get current() { return route[index]; },
        get position() { return index + 1; },
        get highlights() { return highlights?.includes(route[index]) ? highlights : null; },
        move(direction) {
            index = (index + direction + photos.length) % photos.length;
            while (route.length <= index) appendNearest();
        },
        // Selecting a pin in the viewer must not restart the tour or change its order.
        goTo(photo) {
            if (!photos.includes(photo)) return;
            while (!visited.has(photo)) appendNearest();
            index = route.indexOf(photo);
        },
    };
}

// A pin occupies 44 CSS pixels, irrespective of the device's pixel density.
// Merge nearby centers, including any that move into range after a merge.
export function groupPins(points, radius = 52) {
    const pins = [];
    for (const { x, y, photo } of points) {
        const pin = { x, y, photos: [photo] };
        let index;
        while ((index = pins.findIndex(other => Math.hypot(pin.x - other.x, pin.y - other.y) < radius)) !== -1) {
            const [other] = pins.splice(index, 1);
            const weight = other.photos.length / (other.photos.length + pin.photos.length);
            pin.x += (other.x - pin.x) * weight;
            pin.y += (other.y - pin.y) * weight;
            pin.photos.unshift(...other.photos);
        }
        pins.push(pin);
    }
    return pins;
}
