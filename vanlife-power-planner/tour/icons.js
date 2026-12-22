const paths = {
  battery: '<rect x="2" y="6" width="18" height="12" rx="2"/><path d="M22.5 10v4M6 10v4m4-4v4m4-4v4"/>',
  lights: '<path d="M9 16c0-3-4-3-4-8a7 7 0 0 1 14 0c0 5-4 5-4 8ZM9 19h6m-5 3h4M12 16V9m-2-1 2 2 2-2"/>',
  clock: '<circle cx="12" cy="12" r="9.5"/><path d="M12 6v6l4 3"/>',
  fridge: '<path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 3 3-3M9 20l3-3 3 3M3.8 10.5l4.1-.9-1-4.2M20.2 13.5l-4.1.9 1 4.2M6.9 18.6l1-4.2-4.1-.9M17.1 5.4l-1 4.2 4.1.9"/>',
  fan: '<circle cx="12" cy="12" r="2.2"/><path d="M10 11C3-2 22 0 15 7l-2 3M13 10c13-7 11 12 4 5l-3-2M14 13c7 13-12 11-5 4l2-3M11 14C-2 21 0 2 7 9l3 2"/>',
  sun: '<circle cx="12" cy="12" r="4.5"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2"/>',
  shade: '<path d="M5 20a4 4 0 1 1 1-7.9 6 6 0 0 1 11.7 1.2A3.4 3.4 0 1 1 19 20ZM3 9a4 4 0 0 1 7-3M6 3V1M2 4 1 3m10 0 1-1"/>',
  drive: '<path d="M2 17V6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3h3l3 4v4h-2m-4 0H8m-4 0H2M16 9v4h6M10 6.5l-3 4h4l-3 4"/><circle cx="6" cy="17.5" r="2"/><circle cx="18" cy="17.5" r="2"/>',
  night: '<path d="M21.4 14A9.5 9.5 0 0 1 10 2.6 9.5 9.5 0 1 0 21.4 14ZM17 3v5m-2.5-2.5h5"/>',
  bolt: '<path d="M14 2 4 14h7l-1 8 10-13h-7z"/>',
  plug: '<path d="M6 9h12v3a6 6 0 0 1-12 0ZM4 9h16M9 3v6m6-6v6m-3 9v4"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  mute: '<path d="M11 4 6 9H2v6h4l5 5ZM16 10l5 5m0-5-5 5"/>',
  sound: '<path d="M11 4 6 9H2v6h4l5 5ZM15 8q4 4 0 8m3-11q7 7 0 14"/>',
  play: '<path fill="currentColor" d="M7 5v14l12-7z"/>',
  pause: '<path fill="currentColor" d="M6.5 5h3v14h-3zm8 0h3v14h-3z"/>',
  next: '<path fill="currentColor" d="M5.5 5.5v13l10-6.5z"/><path d="M19 5v14"/>',
  previous: '<path fill="currentColor" d="M18.5 5.5v13l-10-6.5z"/><path d="M5 5v14"/>',
  lab: '<path d="M2 6h4m5 0h11M2 18h11m5 0h4"/><circle cx="8.5" cy="6" r="2.5"/><circle cx="15.5" cy="18" r="2.5"/>',
  replay: '<path d="M3 5v5h5M3 10a9 9 0 1 1 2 8"/>',
  back: '<path d="M21 12H3m7-7-7 7 7 7"/>',
  check: '<path d="M4 12l5 5L20 6"/>',
};

export function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${paths[name]}</svg>`;
}
