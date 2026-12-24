// A small reserve violation must not round up to an apparent pass.
export function percent(value, reserve) {
  const rounded = Number(value.toFixed(1));
  return (rounded === reserve && value < reserve - 1e-8 ? '<' : '') + rounded + '%';
}

export function clock(hour) {
  const minutes = Math.round(hour * 60) % 1440;
  return [Math.floor(minutes / 60), minutes % 60].map(part => String(part).padStart(2, '0')).join(':');
}

export function elapsed(hours) {
  const minutes = Math.round(hours * 60);
  const parts = [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24, minutes % 60];
  return parts.map((part, i) => part ? part + ['d', 'h', 'm'][i] : '').filter(Boolean).join(' ') || '0h';
}

// Follow the same straight segments as the SVG, including starts, stops and
// full/empty battery transitions between hours. Long passages can have
// thousands of samples, so look up just the segment under the pointer.
export function chargeAt(samples, hour) {
  let left = 0, right = samples.length - 1;
  if (hour <= samples[left].hour) return samples[left].socPct;
  if (hour >= samples[right].hour) return samples[right].socPct;
  while (right - left > 1) {
    const mid = Math.floor((left + right) / 2);
    if (samples[mid].hour <= hour) left = mid;
    else right = mid;
  }
  const a = samples[left], b = samples[right];
  return a.socPct + (b.socPct - a.socPct) * (hour - a.hour) / (b.hour - a.hour);
}

export function renderChart({ duration, trip }, departure) {
  const chart = document.getElementById('batteryChart');
  const explore = document.getElementById('explore');
  const readout = document.getElementById('chartTime');
  const x = hour => 48 + 454 * hour / duration;
  const y = soc => 169 - 1.37 * soc;
  const points = trip.samples.map(p => x(p.hour).toFixed(2) + ',' + y(p.socPct).toFixed(2));
  const reserveY = y(trip.reservePct);
  const crossing = trip.firstReserveHour;
  let drawing = `<defs><linearGradient id="fill" x2="0" y2="1">
    <stop stop-color="var(--chart-line)" stop-opacity=".29" />
    <stop offset="1" stop-color="var(--chart-line)" stop-opacity="0" />
  </linearGradient></defs>`;
  for (let dusk = -6 - departure; dusk < duration; dusk += 24) {
    const width = x(Math.min(dusk + 12, duration)) - x(Math.max(dusk, 0));
    if (width > 0) drawing += `<rect class="night" x="${x(Math.max(dusk, 0))}" y="32" width="${width}" height="137"/>`;
  }
  for (const level of [100, 50, 0]) {
    drawing += `<path class="chart-grid" d="M48 ${y(level)}h454" />
      <text x="40" y="${y(level) + 5}" text-anchor="end">${level}%</text>`;
  }
  const step = [1, 2, 3, 4, 6, 8, 12, 24, 48, 72, 120, 168, 336, 480].find(n => duration / n <= 5);
  const ticks = [0];
  for (let hour = step; hour < duration * (duration > 24 && duration % 24 ? 0.74 : 0.84); hour += step) ticks.push(hour);
  ticks.push(duration);
  for (const hour of ticks) {
    const anchor = hour === 0 ? 'start' : hour === duration ? 'end' : 'middle';
    drawing += `<path class="chart-divider" d="M${x(hour)} 32v137" />
      <text x="${x(hour)}" y="194" text-anchor="${anchor}">${hour ? elapsed(hour) : 'Start'}</text>`;
  }
  drawing += `<rect class="chart-reserve-area" x="48" width="454" y="${reserveY}" height="${169 - reserveY}"/>
    <path class="chart-reserve" d="M48 ${reserveY}h454" />
    <path fill="url(#fill)" d="M${points.join(' ')}V169H48Z"/>
    <path class="chart-battery" d="M${points.join(' ')}"/>
    <circle class="chart-end" cx="502" cy="${y(trip.samples.at(-1).socPct)}" r="4"/>`;
  if (crossing !== null) {
    drawing += `<path class="chart-cross" d="M${x(crossing)} 32v137"/>
      <circle class="chart-crossing" cx="${x(crossing)}" cy="${y(Math.min(trip.samples[0].socPct, trip.reservePct))}" r="4"/>`;
  }
  chart.innerHTML = drawing + `<g id="marker">
    <path class="chart-cursor" opacity=".65" stroke-dasharray="2 3" d="M0 32v137"/>
    <g class="boat">
      <path d="M-13-6H13L9-1H-9ZM-1-24V-8H-12ZM1-19L11-8H1Z"/>
      <path class="boat-flag" d="M-1-29L-1-23L-11-26Z"/>
    </g>
  </g>`;
  const marker = chart.querySelector('#marker');
  const boat = marker.querySelector('.boat');
  function inspect() {
    const hour = explore.valueAsNumber;
    const charge = chargeAt(trip.samples, hour);
    marker.setAttribute('transform', `translate(${x(hour)},0)`);
    boat.setAttribute('transform', `translate(0,${y(charge)})`);
    const label = `${elapsed(hour)} · ${clock(departure + hour)} local · ${percent(charge, trip.reservePct)} charged`;
    if (readout.textContent !== label) {
      readout.textContent = label;
      explore.setAttribute('aria-valuetext', label);
    }
  }
  explore.max = duration;
  explore.value = duration;
  explore.oninput = inspect;
  // Free movement for dragging, whole-hour stops for keyboard navigation.
  explore.onkeydown = event => {
    const hour = Math.round(explore.valueAsNumber * 60) / 60;
    switch (event.key) {
      case 'Home': explore.value = 0; break;
      case 'End': explore.value = duration; break;
      case 'ArrowLeft': case 'ArrowDown': explore.value = Math.ceil(hour) - 1; break;
      case 'ArrowRight': case 'ArrowUp': explore.value = Math.floor(hour) + 1; break;
      default: return;
    }
    event.preventDefault();
    inspect();
  };
  inspect();
  readout.textContent = 'Drag the boat to check your charge';
}
