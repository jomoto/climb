import { readPhotos, filterPhotos, createPhotoTour } from './photo-catalog.js?v=20261222viewer';
import { renderPhoto } from './photo-viewer.js?v=20261222astroman';
import { createPhotoMap } from './photo-map.js?v=20261222astroman';
import { createTourViewer } from './photo-tour.js?v=20261222astroman';

const $ = selector => document.querySelector(selector);
const mapStatus = $('.map-status');
const search = $('#find-photo');
const country = $('#country');
const list = $('.photo-list');
const more = $('.more-photos');
const shuffle = $('.shuffle');
const reset = $('.all-photos');
const count = $('#photo-count');
const detail = $('.photo-detail');
const share = $('.share-photo span');
const preview = $('.photo-open');
const mobile = matchMedia('(max-width: 820px)');

let map, photos, matches, results, selected, opener, tour, viewer;
let copyTimer;

const thumbnails = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        thumbnails.unobserve(target);
        renderPhoto(target, target.dataset.src).catch(() => {
            // The original can still open from the detail view.
            target.classList.add('unavailable');
        });
    }
}, { root: $('.results'), rootMargin: '150px' });

function appendResults() {
    const start = list.children.length;
    for (const photo of results.slice(start, start + 24)) {
        const item = document.createElement('li');
        item.innerHTML = '<button type="button"><canvas aria-hidden="true"></canvas>' +
            '<span><strong></strong><small></small></span></button>';
        item.querySelector('strong').textContent = photo.title;
        item.querySelector('small').textContent = photo.place;
        const thumb = item.querySelector('canvas');
        thumb.dataset.src = photo.thumbnailUrl;
        thumbnails.observe(thumb);
        const button = item.querySelector('button');
        button.onclick = () => openPhoto(photo, button);
        button.onmouseenter = button.onfocus = () => map?.highlight(photo);
        button.onmouseleave = button.onblur = () => map?.highlight(null);
        list.append(item);
    }
    more.hidden = list.children.length === results.length;
}

function showCount(items) {
    const countries = new Set(items.map(photo => photo.country).filter(Boolean));
    const number = items.length;
    count.textContent = number + (number === 1 ? ' photo' : ' photos') +
        (countries.size > 1 ? ' · ' + countries.size + ' countries' : '');
}

function showResults(items) {
    if (results && results.length === items.length && items.every((p, i) => p === results[i])) return;
    results = items;
    showCount(items);
    const number = items.length;
    shuffle.disabled = !number;
    const message = $('.results-status');
    message.hidden = number > 0;
    message.textContent = search.value || country.value
        ? 'No matches. Try another climb or country.'
        : 'No photos here. Zoom out or choose All photos.';
    thumbnails.disconnect();
    list.replaceChildren();
    appendResults();
    $('.results').scrollTop = 0;
}

function filter(animate = true) {
    matches = filterPhotos(photos, search.value, country.value);
    showResults(matches);
    map?.filter(matches, animate);
}

function updateUrl(photo) {
    const url = new URL(location.href);
    url.searchParams.delete('v');
    if (photo) url.searchParams.set('photo', photo.filename);
    else url.searchParams.delete('photo');
    if (viewer.isOpen) url.searchParams.set('view', 'tour');
    else url.searchParams.delete('view');
    history.replaceState(null, '', url);
}

function displayPhoto(animate = true) {
    selected = tour.current;
    updateUrl(selected);
    $('.browse').hidden = true;
    detail.hidden = false;
    detail.scrollTop = 0;
    $('.caption h2').textContent = selected.title;
    $('.caption p').textContent = selected.place;
    count.textContent = 'Photo ' + tour.position + ' of ' + photos.length;
    share.textContent = 'Copy link';
    // A new canvas keeps slow thumbnail responses from replacing the next shot.
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    $('.photo-open canvas').replaceWith(canvas);
    preview.setAttribute('aria-label', 'Open photo tour: ' + selected.title);
    renderPhoto(canvas, selected.thumbnailUrl).catch(() => {
        // The full-size photo may still be available.
    });
    map?.select(selected, animate, tour.highlights);
    if (viewer.isOpen) viewer.update(tour);
}

function movePhoto(direction) {
    tour.move(direction);
    displayPhoto();
}

function openViewer() {
    viewer.open(tour);
    updateUrl(selected);
}

function openPhoto(photo, source, animate = true) {
    if (viewer.isOpen) {
        viewer.showPhoto();
        if (photo !== selected) {
            tour.goTo(photo);
            displayPhoto();
        }
        return;
    }
    if (photo === selected) {
        openViewer();
        return;
    }
    const focusDetail = document.activeElement.matches(':focus-visible');
    if (!selected) opener = source;
    tour = createPhotoTour(photo, photos, matches, results);
    displayPhoto(animate);
    if (animate && focusDetail) {
        $('.back-list').focus({ preventScroll: true });
    }
    if (mobile.matches && animate) $('.atlas').scrollIntoView({ block: 'start' });
}

function closePhoto(restore = true) {
    selected = null;
    showCount(results);
    updateUrl(null);
    detail.hidden = true;
    $('.browse').hidden = false;
    if (restore) {
        map?.back();
        (opener?.isConnected ? opener : reset).focus({ preventScroll: true });
    }
}

function resetAtlas() {
    if (selected) closePhoto(false);
    search.value = '';
    country.value = '';
    filter();
    $('.results').scrollTop = 0;
}

function connectControls() {
    for (const name of [...new Set(photos.map(photo => photo.country).filter(Boolean))].sort()) {
        country.add(new Option(name, name));
    }
    country.disabled = search.disabled = false;
    reset.hidden = false;
    reset.onclick = resetAtlas;
    search.oninput = country.onchange = () => filter();
    search.onkeydown = event => {
        if (event.key === 'Enter' && !event.isComposing && results.length) {
            event.preventDefault();
            openPhoto(results[0], search);
        }
    };
    more.onclick = () => {
        const start = list.children.length;
        appendResults();
        list.children[start]?.querySelector('button').focus();
    };
    shuffle.onclick = () => openPhoto(results[Math.floor(Math.random() * results.length)], shuffle);
    preview.onclick = openViewer;
    $('.back-list').onclick = () => closePhoto();
    for (const [selector, direction] of [['.previous', -1], ['.next', 1]]) {
        const button = $(selector);
        button.disabled = photos.length < 2;
        button.onclick = () => movePhoto(direction);
    }
    $('.share-photo').onclick = async () => {
        try {
            await navigator.clipboard.writeText(location.href);
            share.textContent = 'Copied!';
            clearTimeout(copyTimer);
            copyTimer = setTimeout(() => { share.textContent = 'Copy link'; }, 2000);
        } catch {
            window.prompt('Copy this photo link', location.href);
        }
    };
    document.addEventListener('keydown', event => {
        if (event.altKey || event.ctrlKey || event.metaKey || $('dialog[open]')) return;
        if (event.key === 'Escape' && selected) closePhoto();
        if (event.key === '/' && event.target !== search) {
            event.preventDefault();
            if (selected) closePhoto();
            search.focus();
            search.select();
        }
    });
}

async function init() {
    try {
        const response = await fetch('photos.csv', { cache: 'no-cache' });
        if (!response.ok) throw new Error();
        photos = readPhotos(await response.text());
        if (!photos.length) throw new Error();
    } catch {
        count.textContent = 'Couldn’t load photos. Please reload the page.';
        mapStatus.hidden = true;
        return;
    }

    connectControls();
    try {
        map = createPhotoMap({
            onView: showResults,
            onGroup(group) {
                const focusList = document.activeElement.matches(':focus-visible');
                if (selected) closePhoto(false);
                showResults(group);
                $('.results').scrollTop = 0;
                if (focusList) list.querySelector('button')?.focus({ preventScroll: true });
            },
            onSelect: photo => openPhoto(photo),
            onHighlight(group) {
                for (const [index, item] of Array.from(list.children).entries()) {
                    item.firstElementChild.classList.toggle('highlight', group.length <= 6 && group.includes(results[index]));
                }
            },
        });
    } catch (error) {
        mapStatus.textContent = 'Map unavailable. You can still search and view photos.';
        console.warn('Could not start the climbing map', error);
    }

    viewer = createTourViewer({
        map, preview, total: photos.length, onMove: movePhoto,
        onClose: () => updateUrl(selected),
    });
    filter(false);
    const requested = new URLSearchParams(location.search);
    const start = photos.find(photo => photo.filename === requested.get('photo'));
    if (start) openPhoto(start, null, false);
    if (start && requested.get('view') === 'tour') openViewer();
}

init();
