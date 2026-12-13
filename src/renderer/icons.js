'use strict';
// Minimal stroke icon set (24x24, currentColor)
window.ICONS = {
  shield: '<path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.4-7.5 9.5-4.3-1.1-7.5-4.9-7.5-9.5V6L12 3z"/><path d="M8.8 12.2l2.2 2.2 4.4-4.6"/>',
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  scan: '<path d="M4 8V5.5A1.5 1.5 0 015.5 4H8M16 4h2.5A1.5 1.5 0 0120 5.5V8M20 16v2.5a1.5 1.5 0 01-1.5 1.5H16M8 20H5.5A1.5 1.5 0 014 18.5V16"/><path d="M4 12h16"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18M10.6 6.1A9.6 9.6 0 0112 6c6 0 9.5 6 9.5 6a16 16 0 01-3 3.7M6.6 6.6C4 8.3 2.5 12 2.5 12S6 18 12 18c1.6 0 3-.4 4.2-1"/><path d="M9.9 9.9a3 3 0 004.2 4.2"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.3 2.5 3.4 5.3 3.4 8.5s-1.1 6-3.4 8.5c-2.3-2.5-3.4-5.3-3.4-8.5S9.7 6 12 3.5z"/>',
  anchor: '<circle cx="12" cy="5.5" r="2"/><path d="M12 7.5V21M5 13a7 7 0 0014 0M8.5 10.5h7"/>',
  box: '<path d="M3.5 7.5L12 3l8.5 4.5v9L12 21l-8.5-4.5v-9z"/><path d="M3.5 7.5L12 12l8.5-4.5M12 12v9"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 018 0v3"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M10.8 12.2L20 3M16.5 6.5l2.5 2.5M14 9l2 2"/>',
  alert: '<path d="M12 3.5l9 16H3l9-16z"/><path d="M12 10v4.5M12 17.2v.1"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.3-4.3"/>',
  refresh: '<path d="M20 11a8 8 0 00-14.9-3M4 4v4h4M4 13a8 8 0 0014.9 3M20 20v-4h-4"/>',
  ghost: '<path d="M5 20V10a7 7 0 0114 0v10l-2.3-1.8L14.3 20 12 18.2 9.7 20l-2.4-1.8L5 20z"/><circle cx="9.5" cy="10.5" r="1"/><circle cx="14.5" cy="10.5" r="1"/>',
  syringe: '<path d="M18 2l4 4M20 4l-9.5 9.5M14 4.5l5.5 5.5M8 11l5 5M7.5 11.5l-4 4V20h4.5l4-4"/>',
  wallet: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 9.5h18M16 14h2"/><path d="M6 6l9-3 1.2 3"/>',
  radio: '<circle cx="12" cy="12" r="2"/><path d="M8.2 8.2a5.4 5.4 0 000 7.6M15.8 15.8a5.4 5.4 0 000-7.6M5.4 5.4a9.3 9.3 0 000 13.2M18.6 18.6a9.3 9.3 0 000-13.2"/>',
  sword: '<path d="M14.5 17.5L3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2"/>',
  dna: '<path d="M7 3c0 6 10 6 10 12s-10 6-10 6M17 3c0 6-10 6-10 12M8.5 7h7M8.5 17h7"/>',
  play: '<path d="M7 4.5v15l12.5-7.5L7 4.5z"/>',
  folder: '<path d="M3 7a2 2 0 012-2h4l2 2.5h8a2 2 0 012 2V17a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/>',
  backspace: '<path d="M21 5H9l-6 7 6 7h12V5z"/><path d="M12 9.5l5 5M17 9.5l-5 5"/>',
  monitor: '<rect x="3" y="4" width="18" height="12.5" rx="2"/><path d="M8.5 20h7M12 16.5V20"/>',
  bolt: '<path d="M13 2.5L4.5 13.5H12L11 21.5l8.5-11H12l1-8z"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8v.1"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  home: '<path d="M3.5 11L12 4l8.5 7"/><path d="M6 9.5V20h12V9.5"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a1.5 1.5 0 00-1.5-1.5H6A1.5 1.5 0 004.5 6v8A1.5 1.5 0 006 15.5h2.5"/>',
  send: '<path class="ar-stem" stroke-dasharray="20" d="M12 21V3.5"/><path class="ar-head" stroke-dasharray="12" d="M12 3l7 7M12 3l-7 7"/>',
  receive: '<path class="ar-stem" stroke-dasharray="20" d="M12 3V20.5"/><path class="ar-head" stroke-dasharray="12" d="M12 21l7-7M12 21l-7-7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  heart: '<path d="M12 20.3s-7.5-4.4-7.5-10.1A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.6c0 5.7-7.5 10.1-7.5 10.1z"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.9 12.2h9.2L17.5 7M10.2 10.5v5.5M13.8 10.5v5.5"/>',
  qr: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2"/>',
  swap: '<path d="M7 7h12l-3-3M17 17H5l3 3"/>',
  swap2: '<path class="ar-stem" stroke-dasharray="20" d="M6 8.5h11.5"/><path class="ar-head" stroke-dasharray="12" d="M18 8.5L14.5 5M18 8.5L14.5 12"/><path class="ar-stem b" stroke-dasharray="20" d="M18 15.5H6.5"/><path class="ar-head b" stroke-dasharray="12" d="M6 15.5L9.5 12M6 15.5L9.5 19"/>',
  coin3d: '<path class="c3w" d="M5.71 12 a7.29 8.6 0 1 0 14.59 0 a7.29 8.6 0 1 0 -14.59 0 M3.7 12 a7.29 8.6 0 1 0 14.59 0 a7.29 8.6 0 1 0 -14.59 0 M13.01 3.4 L10.99 3.4 M13.01 20.6 L10.99 20.6"/><path class="c3b" d="M9.3 8.4h3.1a1.8 1.8 0 0 1 0 3.6H9.3h3.6a1.8 1.8 0 0 1 0 3.6H9.3M10.3 8.4v7.2M10.8 7v1.4M12.7 7v1.4M10.8 15.6V17M12.7 15.6V17"/>',
  convert: '<g class="cv" transform="translate(-2.862 -2.862) scale(0.6193)" stroke-width="2.34"><circle class="cv-in a" cx="24.86706" cy="13.50696" r="2.44675"/><circle class="cv-out" cx="21.93441" cy="38.56617" r="2.44675"/><circle class="cv-in b" cx="17.44675" cy="9.43383" r="2.44675"/><path d=" M11.86725,16.45071v3.56841c0,0.52586,0.2044,1.03114,0.57003,1.40909l6.01596,6.21875 c0.16262,0.1681,0.25353,0.39283,0.25353,0.62671v3.83599c0,1.0401,1.05374,1.74884,2.01707,1.35667l3.60257-1.46659 c0.55173-0.22461,0.91249-0.76097,0.91249-1.35667v-2.37235c0-0.23212,0.08955-0.4553,0.25-0.62304l5.95057-6.22105 c0.36075-0.37715,0.5621-0.87894,0.5621-1.40084v-3.57506c0-1.11927-0.90735-2.02662-2.02662-2.02662H13.89387 C12.7746,14.42409,11.86725,15.33144,11.86725,16.45071z"/><line x1="18.15019" y1="18.61036" x2="25.71863" y2="18.61036"/><g class="cv-coin"><circle cx="32.00157" cy="27.1219" r="6.28294"/><path d=" M30.70187,29.68407c0.30681,0.35493,0.77506,0.58175,1.2997,0.58175c0.92418,0,1.67337-0.70379,1.67337-1.57196 c0-0.86817-0.74919-1.57196-1.67337-1.57196c-0.92417,0-1.67336-0.70379-1.67336-1.57196s0.74919-1.57196,1.67336-1.57196 c0.54523,0,1.02956,0.24496,1.33507,0.62412"/><line x1="32.00157" y1="23.97799" x2="32.00157" y2="23.25"/><line x1="32.00157" y1="31.09091" x2="32.00157" y2="30.26582"/></g><g class="cv-dn"><polyline points=" 13.44264,32.59314 11.57907,34.36797 9.71549,32.59314 "/><line x1="11.57907" y1="30.26582" x2="11.57907" y2="34.36797"/></g><g class="cv-up"><polyline points=" 34.55736,13.23072 36.42093,11.45589 38.28451,13.23072 "/><line x1="36.42093" y1="15.55804" x2="36.42093" y2="11.45589"/></g></g>',
  sliders: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  history: '<path d="M4 12a8 8 0 102.3-5.6L4 8.5"/><path d="M4 4v4.5h4.5M12 8v4.5l3 2"/>',
  edit: '<path d="M4.5 19.5l1-4L16 5a2.1 2.1 0 013 3L8.5 18.5z"/><path d="M14 7l3 3"/>',
  external:'<path d="M14 4h6v6M20 4l-9 9M18 14v5H5V6h5"/>',
};

window.icon = (name, cls = '') =>
  `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${window.ICONS[name] || ''}</svg>`;

window.hydrateIcons = (root = document) => {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    if (el.dataset.hydrated) return;
    el.insertAdjacentHTML('afterbegin', window.icon(el.dataset.icon));
    el.dataset.hydrated = '1';
  });
};
