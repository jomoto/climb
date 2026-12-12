import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readPhotos, filterPhotos, nearestPhotos, groupPins } from '../assets/photo-catalog.js';
import { photoPlaces } from '../assets/photo-places.js';

const photos = readPhotos(readFileSync(new URL('../photos.csv', import.meta.url), 'utf8'));

test('the catalog keeps original filenames for photo links and supports optional labels', () => {
    const byFilename = new Map(photos.map(photo => [photo.filename.normalize(), photo]));
    assert.equal(byFilename.size, photos.length);
    for (const [filename, place] of photoPlaces) {
        assert.equal(byFilename.get(filename)?.country, place.country, filename);
    }
    assert.equal(photos[0].filename, 'salathe_headwall.jpg');
    const [newPhoto] = readPhotos('title,lat,lon,photo_filename\r\n"New, ""steep"" climb",0,0,trip/my photo.jpg\r\n');
    assert.equal(newPhoto.title, 'New, "steep" climb');
    assert.equal(newPhoto.place, '');
    assert.match(newPhoto.thumbnailUrl, /\/trip\/my%20photo-thumb.jpg$/);
});

test('missing and invalid coordinates never turn into map pins', () => {
    const csv = 'title,lat,lon,photo_filename\na,,0,a.jpg\nb,1,181,b.jpg\nc,0,no,c.jpg\nd,91,1,d.jpg\ne,0,0,';
    assert.deepEqual(readPhotos(csv), []);
});

test('search combines place, country and title, ignoring case, apostrophes and accents', () => {
    assert.deepEqual(filterPhotos(photos, 'SALATHE Yosemite', 'United States').map(p => p.title),
        ['Salathé Headwall', 'Salathé']);
    assert.equal(filterPhotos(photos, 'Salathé', 'Canada').length, 0);
    assert.ok(filterPhotos(photos, 'patagonia', 'Chile').some(p => p.filename === 'torres_del_paine.jpg'));
    const [french] = filterPhotos(photos, 'lideal chimerique', 'France');
    assert.equal(french.place, 'Southern France');
    assert.ok(french.thumbnailUrl.includes(encodeURIComponent(french.filename.slice(0, -4)) + '-thumb.jpg'));
});

test('photos at identical GPS points are separate nearby stops', () => {
    const [first] = photos;
    const nearby = nearestPhotos(first, photos);
    assert.equal(nearby.length, photos.length - 1);
    assert.equal(nearby.includes(first), false);
    assert.ok(nearby.slice(0, 3).every(p => p.lat === first.lat && p.lng === first.lng));
});

test('clusters cover each photo exactly once and remain separated after merging', () => {
    for (const width of [320, 390, 768, 1440, 5000, 100000]) {
        const pins = groupPins(photos.map(photo => ({
            photo, x: photo.lng * width / 360, y: photo.lat * width / 360,
        })));
        const grouped = pins.flatMap(pin => pin.photos);
        assert.equal(grouped.length, photos.length);
        assert.deepEqual(new Set(grouped), new Set(photos));
        for (const pin of pins) {
            for (const other of pins) {
                if (other !== pin) assert.ok(Math.hypot(pin.x - other.x, pin.y - other.y) >= 52);
            }
        }
    }
});
