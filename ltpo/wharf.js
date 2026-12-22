'use strict';

// Shared geometry, Pacific time and the six-minute prediction series. All instants
// stay in UTC. Only the time shown on the print and the date boundaries are local.
const Wharf = (() => {
  const interval = 6 * 60000;
  const zone = 'America/Los_Angeles';
  const formatter = (options) => new Intl.DateTimeFormat('en-US', { timeZone: zone, ...options });
  const dateKey = formatter({ year: 'numeric', month: '2-digit', day: '2-digit' });
  const day = formatter({ weekday: 'short', month: 'short', day: 'numeric' });
  const weekday = formatter({ weekday: 'long' });
  const clock = formatter({ hour: 'numeric', minute: '2-digit' });
  const label = formatter({ hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  const stamp = formatter({ month: 'short', day: 'numeric', year: 'numeric' });
  const feet = (n) => n.toFixed(2).replace('-', '−') + ' ft';
  const stepX = (i) => 176 + 75 * i;
  const stepY = (i) => 178 + 38 * i;
  // Preserve the original five access thresholds, including the fourth step at 0.871 ft.
  const limit = (i) => 4.2 + ((4 - i * 38) * 1.15) / 38;
  const available = (height, slot) => height <= limit(slot.step);

  function waterline(height) {
    const y = stepY(0) + 28 + ((limit(0) - height) * 38) / 1.15;
    // Above the first step the tide recedes in perspective toward the horizon.
    return y >= 206 ? Math.min(y, 446) : 168 + 38 * Math.exp((y - 206) / 38);
  }

  // NOAA solar equations, evaluated at Torpedo Wharf. Solar noon is minute 720.
  // https://gml.noaa.gov/grad/solcalc/solareqns.PDF
  function light(time) {
    const { PI, cos, sin, tan, acos } = Math;
    const rad = PI / 180;
    const latitude = 37.807 * rad,
      longitude = -122.465;
    const year = new Date(time).getUTCFullYear();
    const jan = Date.UTC(year, 0, 1);
    const gamma = (2 * PI * (time - jan - 43200000)) / (Date.UTC(year + 1, 0, 1) - jan);
    const equation =
      229.18 *
      (0.000075 +
        0.001868 * cos(gamma) -
        0.032077 * sin(gamma) -
        0.014615 * cos(2 * gamma) -
        0.040849 * sin(2 * gamma));
    const declination =
      0.006918 -
      0.399912 * cos(gamma) +
      0.070257 * sin(gamma) -
      0.006758 * cos(2 * gamma) +
      0.000907 * sin(2 * gamma) -
      0.002697 * cos(3 * gamma) +
      0.00148 * sin(3 * gamma);
    const halfDay =
      (4 / rad) * acos(cos(90.833 * rad) / (cos(latitude) * cos(declination)) - tan(latitude) * tan(declination));
    const minutes = (time / 60000 + 4 * longitude + equation + 1440) % 1440;
    const gap = halfDay - Math.abs(minutes - 720);
    const description =
      gap < -35
        ? 'night'
        : gap < 5
          ? minutes < 720
            ? 'dawn'
            : 'dusk'
          : minutes < 600
            ? 'morning'
            : gap < 65
              ? 'golden hour'
              : 'daylight';
    return { minutes, gap, rise: 720 - halfDay, set: 720 + halfDay, description };
  }

  function dryTime(time, now) {
    const date = dateKey.format(time);
    const when = clock.format(time).toLowerCase().replace(/\s/g, '').replace(':00', '');
    if (date === dateKey.format(now)) return when;
    // Comparing calendar days avoids adding an hour at the autumn time change.
    const calendar = (t) => {
      const [m, d, y] = dateKey.format(t).split('/').map(Number);
      return Date.UTC(y, m - 1, d);
    };
    return (
      when +
      ' ' +
      (calendar(time) - calendar(now) === 86400000 ? 'tomorrow' : 'on ' + weekday.format(time).toLowerCase())
    );
  }

  // Only offer time travel with a continuous prediction record covering today.
  // Group by the local date so the two clock changes naturally have 230/250 samples.
  function forecast(rows, now) {
    if (
      !rows.length ||
      rows[0].time > now ||
      rows.at(-1).time < now + 86400000 ||
      rows.some((row, i) => i && row.time - rows[i - 1].time !== interval)
    )
      return null;
    const at = (time) => Math.floor((time - rows[0].time) / interval);
    const days = [];
    for (let i = 0; i < rows.length; i++) {
      const key = dateKey.format(rows[i].time);
      if (days.at(-1)?.key !== key) days.push({ key, start: i, end: i });
      days.at(-1).end = i;
      rows[i].day = days.at(-1);
    }
    const fullDays = days.filter((d) => d.end - d.start >= 229);
    if (!fullDays.includes(rows[at(now)]?.day)) return null;
    const end = fullDays.at(-1).end;
    function reading(time) {
      const i = at(time);
      if (!rows[i] || !rows[i + 1]) return null;
      const a = rows[i],
        b = rows[i + 1];
      const previous = rows[i - 1]?.height;
      const turn =
        a.height < previous && a.height <= b.height
          ? 'low tide'
          : a.height > previous && a.height >= b.height
            ? 'high tide'
            : null;
      return {
        height: a.height + ((b.height - a.height) * (time - a.time)) / interval,
        trend: turn ?? (b.height >= a.height ? 'rising' : 'falling')
      };
    }
    function nextWindow(slot, time) {
      let first = Math.max(0, at(time) + 1);
      while (first <= end && !available(rows[first].height, slot)) first++;
      if (first > end) return null;
      let low = first;
      for (let i = first + 1; i <= end && available(rows[i].height, slot); i++) {
        if (rows[i].height < rows[low].height) low = i;
      }
      return { first, low, time: rows[first].time };
    }
    // Use the next low that uncovers this envelope and its preceding high.
    // A higher overnight low may leave the selected step underwater.
    function ebbFor(slot, time) {
      for (let low = Math.max(1, at(time)); low < end; low++) {
        if (!available(rows[low].height, slot) || rows[low].height >= rows[low - 1].height ||
            rows[low].height > rows[low + 1].height) continue;
        let high = low;
        while (high > 0 && rows[high - 1].height >= rows[high].height) high--;
        if (high > 0 && !available(rows[high].height, slot)) return rows.slice(high, low + 1);
      }
      return null;
    }
    return { rows, days: fullDays, at, reading, nextWindow, ebbFor };
  }

  return {
    stepX,
    stepY,
    limit,
    available,
    waterline,
    light,
    forecast,
    interval,
    day,
    dateKey,
    clock,
    label,
    stamp,
    dryTime,
    feet
  };
})();
