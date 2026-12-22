'use strict';

const $ = id => document.getElementById(id);
const W = 800, H = 460;
const { stepX, stepY, available } = Wharf;

// The illustration indexes treads starting at zero.
const fourthStep = 3;
const envelopeX = stepX(fourthStep) + 48;
const envelopeY = stepY(fourthStep) + 21;

// Shino's current postcard. Change the id when replacing the note.
const publicPostcard = { id: '2026-11-story', message: 'when someone repeats a story, listen for the part they love' };
const legacyNoteKey = 'low-tide-post-office:personal-note';
const postOfficeURL = 'https://script.google.com/macros/s/AKfycbyEdHDMFpcmoNGtgHSpIaYJEIgkYKmOV5sCzAzBQvxo79eO3JAASkQJ89bvzmOK0zpf1A/exec';
const guestSteps = [4, 2, 1, 0];
const postDateFormat = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', month: 'long', day: 'numeric', year: 'numeric'
});
let guests = [];
let guestPage = 0;
let visibleGuests = [];

// Older submissions were promised to stay in this browser.
function readLegacyCard() {
    try {
        const card = JSON.parse(localStorage.getItem(legacyNoteKey));
        if (card && typeof card.id === 'string' && card.id.startsWith('local-') &&
            typeof card.message === 'string' && card.message.trim() && card.message.length <= 500) {
            return { id: card.id, message: card.message, createdAt: null };
        }
    } catch {}
    return null;
}

function validPublicCard(card) {
    return card && typeof card.id === 'string' && card.id.startsWith('public-') &&
        typeof card.message === 'string' && card.message.trim() && card.message.length <= 500 &&
        Number.isSafeInteger(card.createdAt) && Number.isFinite(new Date(card.createdAt).getTime());
}

const publicGuests = new Map();
function arrangeCards(focusId) {
    const legacy = readLegacyCard();
    guests = [...publicGuests.values()].sort((a,b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    if (legacy) guests.unshift(legacy);
    const page = focusId ? Math.floor(guests.findIndex(card => card.id === focusId) / guestSteps.length) : guestPage;
    showGuestPage(page);
    update();
}

async function postcardRequest(postcard) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
        // A plain text body avoids a CORS preflight on the Apps Script redirect.
        const options = { signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer' };
        if (postcard) {
            options.method = 'POST';
            options.headers = { 'Content-Type': 'text/plain;charset=UTF-8' };
            options.body = JSON.stringify(postcard);
        }
        const url = new URL(postOfficeURL);
        if (!postcard) url.searchParams.set('t', String(Date.now()));
        const response = await fetch(url, options);
        if (!response.ok) throw Error('Post office unavailable');
        return await response.json();
    } finally { clearTimeout(timer); }
}

let loadingCards = false;
let publicRevision = 0;
async function loadPostcards() {
    if (loadingCards || document.hidden) return;
    loadingCards = true;
    const revision = publicRevision;
    try {
        const { cards } = await postcardRequest();
        if (!Array.isArray(cards) || !cards.every(validPublicCard)) throw Error('Invalid postcards');
        // A list started before a successful send may not contain the new card yet.
        if (revision !== publicRevision) return;
        const changed = cards.length !== publicGuests.size || cards.some(card => {
            const saved = publicGuests.get(card.id);
            return !saved || saved.message !== card.message || saved.createdAt !== card.createdAt;
        });
        if (changed) {
            publicGuests.clear();
            for (const card of cards) publicGuests.set(card.id, card);
            arrangeCards();
            showDeleteControls();
        }
        $('loadError').hidden = true;
    } catch { $('loadError').hidden = false; }
    finally { loadingCards = false; }
}

const shino = {
    card: publicPostcard, step: fourthStep, x: envelopeX, y: envelopeY,
    target: $('letterTarget'), label: 'Shino'
};
const stepNames = ['first', 'second', 'third', 'fourth', 'fifth'];
let selected = shino;
let reading = null;

function showGuestPage(page) {
    if (reading && reading !== shino) turnBack();
    guestPage = Math.max(0, Math.min(page, Math.ceil(guests.length / guestSteps.length) - 1));
    const start = guestPage * guestSteps.length;
    visibleGuests = guests.slice(start, start + guestSteps.length).map((card, i) => {
        const step = guestSteps[i];
        const target = document.createElement('button');
        const label = card.createdAt === null ? 'Saved in this browser' : 'Visitor ' + (start + i + 1);
        const slot = { card, step, label, x: stepX(step) + 48, y: stepY(step) + 21, target };
        target.className = 'letter-target';
        target.style.left = slot.x / W * 100 + '%';
        target.style.top = slot.y / H * 100 + '%';
        target.addEventListener('click', () => reachForCard(slot));
        return slot;
    });
    selected = visibleGuests.find(slot => slot.card.id === selected.card.id) || shino;
    $('guestTargets').replaceChildren(...visibleGuests.map(slot => slot.target));
    $('picture').classList.toggle('multiple', Boolean(guests.length));
    $('other').hidden = !guests.length;
    $('other').textContent = 'All ' + (guests.length + 1) + ' postcards on the steps →';
    if (!guests.length && $('visitors').open) $('visitors').close();
    // The list uses the same slots, page and access rules as the illustration.
    const slots = [shino, ...visibleGuests].sort((a, b) => a.step - b.step);
    $('tray').replaceChildren(...slots.map(slot => {
        const button = document.createElement('button');
        slot.state = document.createElement('span');
        slot.state.className = 'small';
        button.textContent = 'Step ' + (slot.step + 1) + ' · ' + slot.label;
        button.append(slot.state);
        button.addEventListener('click', () => {
            $('visitors').close();
            reachForCard(slot);
        });
        return button;
    }));
    $('moreCards').hidden = guests.length <= guestSteps.length;
    $('previousCards').disabled = guestPage === 0;
    $('nextCards').disabled = start + visibleGuests.length >= guests.length;
    $('cardRange').textContent = (start + 1) + '–' + (start + visibleGuests.length) + ' of ' + guests.length;
}

const minute = 60000;
const hour = 60 * minute;
const windowRadius = hour;
const readingLifetime = 15 * minute;
const pacific = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short'
});
const canvas = $('view');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const scene = canvas.getContext('2d') ? createWharfScene(canvas, reducedMotion) : null;
let paused = false;
let forecast = null;
let travel = null;
let timer = null;
let trip = null;
let stampColors;
let returnFocus;

let observed = null;
let lowTides = [];
let checkingGauge = false;
let checkingForecast = false;
let forecastCheckedAt = 0;
let manual = false;
let manualHeight;
let highLimit;
let lowLimit;
let boundaryTimer;

function hasReading(now = Date.now()) {
    if (!observed) return false;
    const age = now - observed.time;
    return age >= -minute && age < readingLifetime;
}

function upcomingWindow(now) {
    // Only the fallback access window extends an hour past the minimum.
    const low = lowTides.find(tide => tide.time + windowRadius >= now);
    if (!low) return null;
    return { start: low.time - windowRadius, end: low.time + windowRadius };
}

function tideAt(now) {
    const predicted = forecast?.reading(now);
    const period = predicted ? null : upcomingWindow(now);
    const estimatedLow = period !== null && now >= period.start;
    const measured = hasReading(now);
    // The high/low-only fallback has no intervening heights. Keep its illustrative
    // waterline out of the measured readout and off the postmark.
    const bay = measured ? observed.height : predicted?.height ?? (estimatedLow ? -1.25 : 4.5);
    const sample = travel?.rows[travel.index];
    const time = sample?.time ?? now;
    const height = sample?.height ?? (manual ? manualHeight : bay);
    return { period, estimatedLow, measured, predicted, bay, time, height };
}

function update() {
    const now = Date.now();
    const { period, estimatedLow, measured, predicted, time, height } = tideAt(now);
    const next = lowTides.find(tide => tide.time > now);
    clearTimeout(boundaryTimer);
    // Run at minute boundaries even between gauge readings, so the sky and the
    // return invitation stay in sync. A borrowed moment belongs to the reader.
    if (!travel) {
        const boundary = Math.min(
            next?.time ?? Infinity,
            !manual && period ? (estimatedLow ? period.end + 1 : period.start) : Infinity,
            !manual && measured ? observed.time + readingLifetime : Infinity,
            now + minute - now % minute
        );
        boundaryTimer = setTimeout(update, boundary - now);
    }

    if ($('cardDialog').open && reading && !available(height, reading)) turnBack();
    const slots = [shino, ...visibleGuests];
    for (const slot of slots) {
        const open = available(height, slot);
        if (slot.available === open && slot.state.textContent) continue;
        slot.available = open;
        slot.target.setAttribute('aria-label', (open ? 'Open' : 'Check') +
            ' postcard on step ' + (slot.step + 1) + ' · ' + slot.label);
        slot.state.textContent = open ? 'Open →' : 'Lower tide →';
    }
    const ready = selected.available;
    const step = stepNames[selected.step];
    const waiting = !measured && !period && !predicted && (checkingGauge || checkingForecast);
    const missing = !measured && !period && !predicted && !waiting;
    const reach = $('reach');
    const nextDry = !ready && !travel && predicted && forecast.nextWindow(selected, now);
    const inReach = ready || !travel ? null : findLow();
    const showTide = manual || (!travel && !!predicted && (ready || !!nextDry));
    let note, hint = '';
    $('bayActions').hidden = !!travel;
    reach.hidden = !!travel || (manual && !nextDry);
    reach.disabled = !manual && !travel && waiting;
    reach.classList.toggle('waves', !!nextDry);
    $('actions').classList.toggle('traveling', !!travel);
    $('actions').classList.toggle('with-tide', showTide);
    $('explore').hidden = manual || !!travel || !predicted;
    $('manualMode').hidden = manual || !!travel || !!predicted || !ready;
    $('tools').hidden = !showTide;
    $('manualAction').hidden = !manual || !ready;
    $('liveMode').hidden = !manual;
    if (showTide) {
        if (!manual) alignTideSlider(height);
        $('tease').textContent = !ready ? 'Fine. Change the tide yourself.'
            : manual ? 'There it is.' : 'Change the tide yourself.';
        $('tide').setAttribute('aria-valuetext', $('tide').value + '% toward low tide, ' +
            (ready ? 'postcard in reach' : 'postcard underwater'));
    }
    $('timeTools').hidden = !travel;
    $('letterTarget').hidden = false;
    $('letterTarget').disabled = reach.disabled;
    $('retryTide').hidden = manual || !!travel || !missing;

    const level = Wharf.feet(height);
    const trend = travel?.reading(time)?.trend;
    const clock = $('bayClock');
    clock.hidden = !!travel;
    clock.dateTime = new Date(time).toISOString();
    clock.textContent = Wharf.label.format(time).replace('AM','am').replace('PM','pm');
    $('source').textContent = manual ? 'Your tide · ' + level
        : travel || (!measured && predicted) ? 'Predicted · ' + level + (trend ? ' · ' + trend : '')
        : measured ? 'NOAA · ' + level
        : period ? 'NOAA · Estimated tide' : waiting ? 'Checking the bay…' : 'Reading unavailable';
    $('source').title = manual ? 'Illustrative water level' : travel || (!measured && predicted)
        ? 'NOAA prediction at Torpedo Wharf, feet above mean lower low water'
        : measured ? 'Observed ' + pacific.format(observed.time) + ' · feet above mean lower low water' : '';

    if (travel) {
        const action = $('travelAction');
        const seeking = trip?.kind === 'seek';
        note = seeking ? 'following the water out…' : ready ? 'there it is, under the ' + step + ' step.'
            : 'the ' + step + ' step is underwater.';
        action.textContent = seeking ? 'Skip ahead' : ready ? 'Open the postcard' : inReach ? 'Find low tide' : 'Change the tide';
        action.classList.toggle('waves', !ready);
        action.classList.toggle('seeking', !!seeking);
        syncTravel(time, level, ready);
    } else if (manual) {
        if (nextDry) reach.textContent = 'Find low tide';
        note = 'The ' + step + (ready
            ? ' step is above water.\nYou can read the postcard now.'
            : ' step is underwater.\nThe tide is too high to read the postcard.');
        if (!predicted) {
            if (next) hint = 'Next low tide is ' + pacific.format(next.time);
            else if (!ready) hint = checkingForecast ? 'Checking the next low tide…' : 'Next low tide unavailable';
        }
    } else if (ready) {
        reach.textContent = 'Open the postcard';
        note = 'the water’s low. look under the ' + step + ' step.';
        if (!measured && period) hint = 'Estimated to be within reach until ' + pacific.format(period.end) + '.';
    } else if (waiting || missing) {
        reach.textContent = waiting ? 'Checking the bay…' : 'Change the tide';
        note = waiting ? 'Looking up the tide at the Golden Gate.'
            : 'The tide gauge is quiet. You can still move the water yourself.';
    } else if (nextDry) {
        reach.textContent = 'Find low tide';
        // An observation and a prediction can disagree near a crossing.
        note = available(predicted.height, selected)
            ? 'the ' + step + ' step is still underwater.\ncome back soon, or borrow a few hours.'
            : 'the ' + step + ' step should be dry around ' + Wharf.dryTime(nextDry.time, now) +
              '.\ncome back then, or borrow a few hours.';
    } else if (predicted) {
        reach.textContent = 'Change the tide';
        note = 'the ' + step + ' step is underwater.\nyou can still move the water yourself.';
    } else {
        reach.textContent = 'Check the envelope';
        note = 'See the red corner under the ' + step + ' step?' + (measured ? ' The water here follows the bay.' : '');
    }
    if ($('note').textContent !== note) $('note').textContent = note;
    $('status').hidden = !hint;
    if ($('status').textContent !== hint) $('status').textContent = hint;
    const description = shino.available ? 'A cream envelope rests beneath the fourth step.'
        : 'A red envelope corner peeks out beneath the fourth step.';
    canvas.setAttribute('aria-label', 'Golden Gate Bridge, ' + Wharf.light(time).description +
        '. Five wooden steps lead into the bay. ' + description +
        (visibleGuests.length ? ' Other steps hold postcards left by visitors.' : ''));
    stampColors = scene?.set(time, height, slots, selected);
    if ($('cardDialog').open) labelCardButton(true);
}

async function readGauge(product, params) {
    const url = new URL('https://api.tidesandcurrents.noaa.gov/api/prod/datagetter');
    url.search = new URLSearchParams({
        // NOAA’s Golden Gate station measures water level at Torpedo Wharf.
        station: '9414290', datum: 'MLLW', units: 'english', time_zone: 'gmt',
        format: 'json', application: 'LowTidePostOffice', product, ...params
    });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
        const response = await fetch(url, {
            signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer',
            cache: product === 'water_level' ? 'no-store' : 'default'
        });
        if (!response.ok) throw Error('Tide request failed');
        const json = await response.json();
        const rows = product === 'water_level' ? json.data : json.predictions;
        if (!Array.isArray(rows)) throw Error('Missing tide records');
        return rows.filter(row => row && (params.interval !== 'hilo' || row.type === 'L') && typeof row.v === 'string' && row.v.trim() &&
            /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(row.t)).map(row => ({
                time: Date.parse(row.t.replace(' ', 'T') + ':00Z'), height: Number(row.v)
            })).filter(row => Number.isFinite(row.height) && Number.isFinite(row.time))
            .sort((a, b) => a.time - b.time);
    } finally {
        clearTimeout(timeout);
    }
}

async function refreshReading() {
    if (checkingGauge) return;
    checkingGauge = true;
    try {
        const rows = await readGauge('water_level', { date: 'latest' });
        const last = rows[rows.length - 1];
        if (last && last.time <= Date.now() + minute && (!observed || last.time >= observed.time)) observed = last;
    } catch {
        // An earlier observation can still be used until its freshness limit.
    } finally {
        checkingGauge = false;
        update();
    }
}

async function checkForecast() {
    const now = Date.now();
    if (checkingForecast || ((forecast?.reading(now) || upcomingWindow(now)) && now - forecastCheckedAt < 12 * hour)) return;
    checkingForecast = true;
    update();
    const day = 24 * hour;
    const utcDate = time => new Date(time).toISOString().slice(0, 10).replaceAll('-', '');
    const dates = { begin_date: utcDate(now - day), end_date: utcDate(now + 7 * day) };
    try {
        const samples = await readGauge('predictions', { ...dates, interval: '6' }).catch(() => []);
        const series = Wharf.forecast(samples, now);
        if (series) {
            forecast = series;
            lowTides = samples.filter((s, i) => s.height < samples[i-1]?.height && s.height <= samples[i+1]?.height);
            forecastCheckedAt = now;
        } else if (!forecast?.reading(now)) {
            const lows = await readGauge('predictions', { ...dates, interval: 'hilo' });
            if (lows.length) {
                lowTides = lows;
                forecastCheckedAt = now;
            }
        }
    } catch {
        // Use the last good table until it expires, then offer the hand-operated tide.
    } finally {
        checkingForecast = false;
        update();
    }
}

function findLow() {
    // At the end of the forecast, the reader may still revisit a previous low.
    return travel.nextWindow(selected, travel.rows[travel.index].time)
        ?? travel.nextWindow(selected, travel.rows[travel.days[0].start].time - 1);
}

function syncTravel(time, level, ready) {
    const row = travel.rows[travel.index];
    const slider = $('travelTime');
    if (travel.date !== row.day.key) {
        travel.date = row.day.key;
        $('travelDay').value = row.day.key;
        slider.max = String(row.day.end - row.day.start);
        const stops = [];
        for (let j=0; j<=48; j++) {
            const i = Math.round(row.day.start + j/48 * (row.day.end-row.day.start));
            const gap = Wharf.light(travel.rows[i].time).gap;
            stops.push(gap < -60 ? '#182f4c' : gap < -21 ? '#555479' :
                gap < 9 ? '#df795f' : gap < 64 ? '#edb673' : '#78aba4');
        }
        slider.style.setProperty('--sky', 'linear-gradient(90deg,' + stops.join(',') + ')');
    }
    slider.value = String(travel.index - row.day.start);
    slider.setAttribute('aria-valuetext', Wharf.label.format(time) + ', predicted ' + level +
        (ready ? ', postcard in reach' : ', postcard underwater'));
    $('travelLabel').textContent = Wharf.label.format(time);
}

function startTravel() {
    if (travel) return true;
    const now = Date.now();
    if (!forecast?.reading(now)) return false;
    const index = forecast.at(now);
    const days = forecast.days.filter(d => d.end >= index);
    if (!days.length || index < days[0].start) return false;
    manual = false;
    travel = { ...forecast, index, days };
    $('travelDay').replaceChildren(...days.map(d => {
        const option = document.createElement('option');
        option.value = d.key;
        option.textContent = Wharf.day.format(travel.rows[d.start].time);
        return option;
    }));
    return true;
}

function stopClock() {
    clearTimeout(timer);
    timer = null;
    trip = null;
    $('playDay').setAttribute('aria-label', 'Play the day');
    $('playDay').title = 'Play the day';
    $('playIcon').setAttribute('d', 'M5 3.4Q5 2 6.6 3L17 9.2Q18.5 10 17 10.8L6.6 17Q5 18 5 16.6Z');
}

function advanceClock() {
    if (!trip || !travel) return;
    if (trip.kind === 'seek') {
        const p = Math.min(1, (performance.now() - trip.start) / trip.duration);
        travel.index = Math.round(trip.from + (trip.to-trip.from)*p*p*(3-2*p));
        if (p === 1) stopClock();
    } else {
        const { day } = travel.rows[travel.index];
        travel.index = travel.index === day.end ? day.start : travel.index + 1;
    }
    update();
    if (trip) timer = setTimeout(advanceClock, trip.kind === 'seek' ? 64 : 125);
}

function runClock(target) {
    stopClock();
    turnBack();
    if (target !== undefined && (reducedMotion.matches || paused)) {
        travel.index = target;
        update();
        return;
    }
    trip = target === undefined ? { kind: 'play' } : {
        kind: 'seek', start: performance.now(), from: travel.index, to: target,
        duration: Math.min(3600, 850 + Math.abs(travel.index-target)*13)
    };
    $('playDay').setAttribute('aria-label', 'Pause time');
    $('playDay').title = 'Pause time';
    $('playIcon').setAttribute('d','M4 3h4v14H4zM12 3h4v14h-4z');
    advanceClock();
}

function findPostcard() {
    if (!startTravel()) return enterManual();
    const target = findLow();
    if (!target) return enterManual();
    runClock(target.low);
    $('travelAction').focus({ preventScroll: true });
    $('timeTools').scrollIntoView({ block: 'nearest' });
}

$('explore').addEventListener('click', () => {
    turnBack();
    if (!startTravel()) return enterManual();
    update();
    $('travelTime').focus({ preventScroll: true });
    $('timeTools').scrollIntoView({ block:'nearest' });
});
$('travelTime').addEventListener('input', () => {
    stopClock();
    turnBack();
    travel.index = travel.rows[travel.index].day.start + Number($('travelTime').value);
    update();
});
$('travelDay').addEventListener('change', () => {
    stopClock();
    turnBack();
    const day = travel.days.find(d => d.key === $('travelDay').value);
    const time = Wharf.clock.format(travel.rows[travel.index].time);
    // Preserve wall-clock time across the two DST boundaries if that time exists.
    let index = day.start;
    while (index <= day.end && Wharf.clock.format(travel.rows[index].time) !== time) index++;
    travel.index = index <= day.end ? index : day.start + 20;
    update();
});
$('playDay').addEventListener('click', () => {
    if (trip) { stopClock(); update(); }
    else runClock();
});
$('travelAction').addEventListener('click', () => {
    if (trip?.kind === 'seek') { travel.index = trip.to; stopClock(); update(); }
    else reachForCard(selected);
});
function backToBay() {
    turnBack();
    stopClock();
    manual = false;
    travel = null;
    selected = shino;
    refreshTides();
    $('reach').focus({ preventScroll: true });
}
$('leaveTravel').addEventListener('click', backToBay);

// Track the real bay until the first input, then keep the range fixed for the drag.
function alignTideSlider(height) {
    highLimit = Math.max(7, height);
    lowLimit = Math.min(-1.25, height);
    $('tide').value = String(Math.round(100 * (highLimit - height) / (highLimit - lowLimit)));
}

function enterManual() {
    turnBack();
    stopClock();
    if (!manual) {
        // Preserve the exact starting level, even on unusually high or low days.
        manualHeight = tideAt(Date.now()).height;
        travel = null;
        alignTideSlider(manualHeight);
        manual = true;
    }
    update();
    $('tide').focus({ preventScroll: true });
    $('tools').scrollIntoView({ block: 'nearest' });
}

function reachForCard(slot) {
    if ($('cardDialog').open) {
        const same = reading?.card.id === slot.card.id;
        turnBack();
        if (same) return;
    }
    selected = slot;
    stopClock();
    const tide = tideAt(Date.now());
    if (!available(tide.height, slot)) {
        if (manual || (!travel && forecast?.reading(Date.now()) && !forecast.nextWindow(slot, Date.now()))) enterManual();
        else findPostcard();
        return;
    }
    const { card } = slot;
    const fromShino = slot === shino;
    const privateCard = !fromShino && card.createdAt === null;
    $('from').textContent = fromShino ? 'Golden Gate · From Shino'
        : (privateCard ? 'Saved here' : 'Visitor') + ' · Step ' + (slot.step + 1);
    $('message').textContent = card.message;
    $('message').classList.toggle('visitor', !fromShino);
    $('signature').hidden = !fromShino;
    $('reply').hidden = !fromShino;
    $('privateByline').hidden = !privateCard;
    $('byline').hidden = fromShino || privateCard;
    if (!fromShino && !privateCard) {
        $('postDate').dateTime = new Date(card.createdAt).toISOString();
        $('postDate').textContent = postDateFormat.format(card.createdAt);
    }
    const label = privateCard ? 'Postcard saved in this browser' : fromShino ? 'Postcard from Shino' : 'Postcard left by a visitor';
    $('cardDialog').setAttribute('aria-label', label);
    reading = slot;
    update();
    const dialog = $('cardDialog');
    const date = Wharf.stamp.format(tide.time).replace(',', '').toUpperCase();
    const time = Wharf.clock.format(tide.time);
    const level = Wharf.feet(tide.height);
    const trend = travel?.reading(tide.time)?.trend;
    const report = manual ? level + ' · your tide' : travel ? level + ' · ' + trend
        : tide.measured ? level + ' · NOAA' : tide.predicted ? level + ' · predicted' : 'estimated low tide';
    $('stamp-time').textContent = time;
    $('stamp-date').textContent = date;
    $('stamp-tide').textContent = report;
    $('postmark').textContent = 'Torpedo Wharf, ' + date + ' at ' + Wharf.label.format(tide.time) + ', ' + report;
    $('stamp-sky').setAttribute('fill', stampColors?.sky ?? '#315665');
    $('stamp-orb').setAttribute('fill', stampColors?.night ? '#fff1c8' : '#fecc6a');
    $('stamp-orb').setAttribute('r', stampColors?.night ? 9 : 13);
    returnFocus = document.activeElement;
    dialog.classList.toggle('guest', !fromShino);
    dialog.inert = false;
    dialog.show();
    labelCardButton(true);
    $('message').scrollTop = 0;
    $('front').inert = true;
    $('sides').classList.toggle('flipped', true);
    $('closeCard').focus({ preventScroll: true });
    $('sides').scrollIntoView({ block:'nearest' });
    scene?.cover(true);
}

function labelCardButton(open) {
    const button = $(manual ? 'manualAction' : travel ? 'travelAction' : 'reach');
    button.textContent = open ? 'Close the postcard' : 'Open the postcard';
    button.classList.toggle('turn', open);
}

function turnBack(restoreFocus = false) {
    const dialog = $('cardDialog');
    if (!dialog.open) return;
    $('sides').classList.toggle('flipped', false);
    $('front').inert = false;
    dialog.close();
    dialog.inert = true;
    labelCardButton(false);
    reading = null;
    scene?.cover(false);
    if (restoreFocus) returnFocus?.focus({ preventScroll:true });
}

function moveTide() {
    turnBack();
    manual = true;
    manualHeight = highLimit - (highLimit - lowLimit) * Number($('tide').value) / 100;
    update();
}

$('manualMode').addEventListener('click', enterManual);
$('tide').addEventListener('input', moveTide);
$('manualAction').addEventListener('click', () => reachForCard(selected));
$('liveMode').addEventListener('click', backToBay);
$('retryTide').addEventListener('click', refreshTides);
$('reach').addEventListener('click', () => manual ? findPostcard() : reachForCard(selected));
$('letterTarget').addEventListener('click', () => reachForCard(shino));
$('letterTarget').style.left = envelopeX / W * 100 + '%';
$('letterTarget').style.top = envelopeY / H * 100 + '%';
$('other').addEventListener('click', () => {
    turnBack();
    stopClock();
    update();
    $('visitors').showModal();
    scene?.cover(true);
});
$('visitors').addEventListener('close', () => scene?.cover($('cardDialog').open));
$('closeVisitors').addEventListener('click', () => $('visitors').close());
$('previousCards').addEventListener('click', () => { showGuestPage(guestPage - 1); update(); });
$('nextCards').addEventListener('click', () => { showGuestPage(guestPage + 1); update(); });

function setMenu(open) {
    $('nav').classList.toggle('open', open);
    $('menu').textContent = open ? 'Close ×' : 'Menu +';
    $('menu').setAttribute('aria-expanded', String(open));
}
$('menu').addEventListener('click', () => setMenu(!$('nav').classList.contains('open')));
document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && $('nav').classList.contains('open')) {
        setMenu(false);
        $('menu').focus();
    }
});
document.addEventListener('click', event => {
    if (!event.target.closest('header') && $('nav').classList.contains('open')) setMenu(false);
});

// A draft stays in the textarea for this page only, including after Escape.
function updateDraft() {
    const draft = $('draft');
    draft.setCustomValidity('');
    $('count').textContent = draft.value.length + ' / ' + draft.maxLength;
    $('discard').hidden = !draft.value;
}
function clearDraft() {
    pendingCard = null;
    $('draft').value = '';
    $('sendError').hidden = true;
    updateDraft();
}
$('closeEditor').addEventListener('click', () => $('editor').close());
$('draft').addEventListener('input', updateDraft);
$('discard').addEventListener('click', () => {
    if (sending) return;
    clearDraft();
    $('editor').close();
});

const legacyDeleteLinkKey = 'ltpo:latest-private-delete-link';
const deleteLinkPrefix = 'ltpo:private-delete:';
const deleteLinkPattern = /^#delete=(public-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})\.([a-f0-9]{64})$/;
const ownedLinks = new Map();

function rememberDeleteLink(link) {
    const match = link?.match(deleteLinkPattern);
    if (match) ownedLinks.set(match[1], link);
    return match?.[1];
}

function readDeleteLinks() {
    try {
        rememberDeleteLink(localStorage.getItem(legacyDeleteLinkKey));
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key?.startsWith(deleteLinkPrefix)) rememberDeleteLink(localStorage.getItem(key));
        }
    } catch {}
}
readDeleteLinks();
const linkedPostcard = rememberDeleteLink(window.location?.hash);

function showDeleteControls(selectedId = $('ownedPostcards').value) {
    const picker = $('ownedPostcards');
    picker.replaceChildren(...[...ownedLinks.keys()].map((id, index) => {
        const option = document.createElement('option');
        const card = publicGuests.get(id);
        option.value = id;
        option.textContent = 'Postcard ' + (index + 1) + (card ? ' · ' + postDateFormat.format(card.createdAt) : '');
        return option;
    }));
    picker.value = ownedLinks.has(selectedId) ? selectedId : ([...ownedLinks.keys()].at(-1) || '');
    $('postcardControls').hidden = !ownedLinks.size;
}

showDeleteControls(linkedPostcard);

function postcardStatus(message) {
    $('writeResult').hidden = false;
    $('writeResult').textContent = message;
}

$('copyDeleteLink').addEventListener('click', async () => {
    const url = new URL(location.pathname, location.origin);
    const link = ownedLinks.get($('ownedPostcards').value);
    if (!link) return;
    url.hash = link;
    try {
        await navigator.clipboard.writeText(url.href);
        postcardStatus('Private link copied. Keep it somewhere only you can access.');
    } catch {
        window.prompt('Copy your private delete link.', url.href);
    }
});

$('deletePostcard').addEventListener('click', async () => {
    const match = ownedLinks.get($('ownedPostcards').value)?.match(deleteLinkPattern);
    if (!match || !window.confirm('Delete this postcard from the steps?')) return;
    const [link, id, deleteToken] = match;
    $('deletePostcard').disabled = true;
    try {
        const { deleted, error } = await postcardRequest({ action: 'delete', id, deleteToken });
        if (deleted !== true) {
            postcardStatus(error || 'Couldn’t confirm deletion. Try again.');
            return;
        }
        publicRevision++;
        publicGuests.delete(id);
        arrangeCards();
        try {
            localStorage.removeItem(deleteLinkPrefix + id);
            if (localStorage.getItem(legacyDeleteLinkKey) === link) localStorage.removeItem(legacyDeleteLinkKey);
        } catch {}
        if (location.hash === link) history.replaceState(null, '', location.pathname + location.search);
        ownedLinks.delete(id);
        showDeleteControls();
        postcardStatus('Your postcard was removed.');
        loadPostcards();
    } catch {
        postcardStatus('Couldn’t confirm deletion. Try again.');
    } finally {
        $('deletePostcard').disabled = false;
    }
});

let sending = false;
let pendingCard = null;
$('editor').addEventListener('cancel', event => { if (sending) event.preventDefault(); });
$('compose').addEventListener('submit', async event => {
    event.preventDefault();
    const message = $('draft').value.trim();
    if (!message || message.length > 500) {
        $('draft').setCustomValidity('Write a message of up to 500 characters.');
        $('draft').reportValidity();
        return;
    }
    if (sending || !$('editor').open) return;
    if (!pendingCard || pendingCard.message !== message) {
        const bytes = crypto.getRandomValues(new Uint8Array(32));
        const deleteToken = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
        pendingCard = { id: 'public-' + crypto.randomUUID(), message, deleteToken };
    }
    sending = true;
    $('draft').readOnly = true;
    $('submitCard').disabled = $('closeEditor').disabled = $('discard').disabled = true;
    $('submitCard').textContent = 'Tucking it in…';
    $('sendError').hidden = true;
    try {
        const { card, canDelete } = await postcardRequest(pendingCard);
        if (!validPublicCard(card) || card.id !== pendingCard.id || card.message !== message) throw Error('Unconfirmed submission');
        publicRevision++;
        publicGuests.set(card.id, card);
        if (canDelete === true) {
            const link = '#delete=' + card.id + '.' + pendingCard.deleteToken;
            rememberDeleteLink(link);
            try { localStorage.setItem(deleteLinkPrefix + card.id, link); } catch {}
            showDeleteControls(card.id);
        }
        clearDraft();
        arrangeCards(card.id);
        selected = visibleGuests.find(slot => slot.card.id === card.id);
        update();
        $('editor').close();
        const step = 'Your postcard is under the ' + stepNames[selected.step] + ' step.';
        const hint = selected.available ? '' : ' Lower the tide to see it.';
        postcardStatus(step + hint + (canDelete === true
            ? ' Keep the private delete link below for your records.'
            : ' The server did not issue a private delete link.'));
        $('writeResult').focus();
        loadPostcards();
    } catch {
        $('sendError').textContent = 'Couldn’t confirm delivery. Your message is still here. Try again.';
        $('sendError').hidden = false;
    } finally {
        sending = false;
        $('draft').readOnly = false;
        $('submitCard').disabled = $('closeEditor').disabled = $('discard').disabled = false;
        $('submitCard').textContent = 'Post publicly';
    }
});

window.addEventListener('storage', event => {
    if (!event.key || event.key === legacyNoteKey) {
        if ($('cardDialog').open && !$('privateByline').hidden) turnBack();
        arrangeCards();
    }
    if (!event.key || event.key === legacyDeleteLinkKey || event.key.startsWith(deleteLinkPrefix)) {
        ownedLinks.clear();
        readDeleteLinks();
        rememberDeleteLink(window.location?.hash);
        showDeleteControls();
        loadPostcards();
    }
});
$('closeCard').addEventListener('click', () => turnBack(true));
document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && $('cardDialog').open) turnBack(true);
});
function motionControls() {
    $('still').hidden = reducedMotion.matches || !scene;
    $('still').title = paused ? 'Animate the bay' : 'Pause bay animation';
    $('still').setAttribute('aria-label', $('still').title);
    $('motionIcon').setAttribute('d', paused ? 'M4 2 14 8 4 14Z' : 'M4 2h3v12H4zM9 2h3v12H9z');
    scene?.pause(paused);
}
$('still').addEventListener('click', () => {
    paused = !paused;
    if (paused && trip) { stopClock(); update(); }
    motionControls();
});
reducedMotion.addEventListener?.('change', () => {
    if (reducedMotion.matches && trip) { stopClock(); update(); }
    motionControls();
});
motionControls();

function refreshTides() {
    if (document.hidden) {
        if (trip) { stopClock(); update(); }
        return;
    }
    if (manual || travel) return;
    update();
    checkForecast();
    if (!hasReading() || Date.now() - observed.time >= 6 * minute) refreshReading();
}
document.addEventListener('visibilitychange', refreshTides);
window.addEventListener('pageshow', refreshTides);
setInterval(refreshTides, 6 * minute);
arrangeCards();
$('retryCards').addEventListener('click', loadPostcards);
document.addEventListener('visibilitychange', loadPostcards);
window.addEventListener('pageshow', loadPostcards);
setInterval(loadPostcards, 90000);
loadPostcards();
refreshTides();
