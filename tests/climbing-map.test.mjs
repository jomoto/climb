import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readPhotos, filterPhotos, nearestPhotos, createPhotoTour, groupPins } from '../assets/photo-catalog.js';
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

test('Next continues past the Smith Rock pair, visits every photo and wraps in both directions', () => {
    const smith = photos.find(photo => photo.filename === 'smith_rocks.jpg');
    const karate = photos.find(photo => photo.filename === 'karate_crack.jpg');
    const tour = createPhotoTour(smith, photos, photos, [smith, karate]);
    const route = [];
    for (let i = 0; i < photos.length; i++) {
        assert.equal(tour.position, i + 1);
        route.push(tour.current);
        tour.move(1);
    }
    assert.deepEqual(route.slice(0, 2), [smith, karate]);
    assert.equal(route[2], nearestPhotos(karate, photos).find(photo => photo !== smith));
    assert.deepEqual(new Set(route), new Set(photos));
    assert.equal(tour.current, smith);
    tour.move(-1);
    assert.equal(tour.current, route.at(-1));
    for (const photo of route) {
        tour.move(1);
        assert.equal(tour.current, photo);
    }
});

test('the current group and search matches come first, even when other photos are closer', () => {
    const [start, near, match, group] = [0, 1, 2, 3].map(lng => ({ lat: 0, lng }));
    const all = [start, near, match, group];
    const tour = createPhotoTour(start, all, [start, match, group], [start, group]);
    for (const expected of [group, match, near, start]) {
        tour.move(1);
        assert.equal(tour.current, expected);
    }
    const single = createPhotoTour(start, all, [start]);
    single.move(1);
    assert.equal(single.current, near);
    single.move(-1);
    assert.equal(single.current, start);
    single.move(-1);
    assert.equal(single.current, group);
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
