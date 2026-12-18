/**
 * Hand-picked line icons. They are inlined as SVG so the app works offline and
 * needs no icon font. Keep each icon on a 24×24 grid with 1.7px strokes.
 */

const P = {
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/>',
  'check-circle': '<circle cx="12" cy="12" r="8.6"/><path d="m8.4 12.4 2.4 2.4 4.8-5.3"/>',
  wallet: '<path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18a1 1 0 0 1 1 1v3"/><path d="M4 7.5v9A2.5 2.5 0 0 0 6.5 19H19a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1H6.5"/><path d="M15.5 12.5h.01"/><circle cx="16" cy="12.5" r="1.2" fill="currentColor" stroke="none"/>',
  'file-text': '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/>',
  search: '<circle cx="11" cy="11" r="6.6"/><path d="m16 16 4.2 4.2"/>',
  settings: '<path d="M4 6h9.5M17.5 6H20M4 12h3.5M11.5 12H20M4 18h9.5M17.5 18H20"/><circle cx="15.5" cy="6" r="1.9"/><circle cx="9.5" cy="12" r="1.9"/><circle cx="15.5" cy="18" r="1.9"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/>',
  moon: '<path d="M20 14.2A8 8 0 0 1 9.8 4 8.2 8.2 0 1 0 20 14.2Z"/>',
  bell: '<path d="M18 9a6 6 0 0 0-12 0c0 5-2 6-2 6h16s-2-1-2-6"/><path d="M10.4 20a1.8 1.8 0 0 0 3.2 0"/>',
  'chevron-left': '<path d="m14.5 6-6 6 6 6"/>',
  'chevron-right': '<path d="m9.5 6 6 6-6 6"/>',
  'chevron-down': '<path d="m6 9.5 6 6 6-6"/>',
  'chevron-up': '<path d="m6 14.5 6-6 6 6"/>',
  'arrow-left': '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  'arrow-right': '<path d="M5 12h14M13 6l6 6-6 6"/>',
  'arrow-up-right': '<path d="M7 17 17 7M8 7h9v9"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7"/>',
  clock: '<circle cx="12" cy="12" r="8.6"/><path d="M12 7.5V12l3.2 2"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M8 3v4M16 3v4M3.5 10h17"/>',
  'calendar-days': '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M8 3v4M16 3v4M3.5 10h17"/><path d="M8 14h.01M12 14h.01M16 14h.01M8 17.5h.01M12 17.5h.01M16 17.5h.01"/>',
  flag: '<path d="M5 21V4.5"/><path d="M5 5c4-2.4 8 2.4 12 0v8c-4 2.4-8-2.4-12 0"/>',
  repeat: '<path d="M4 9V8a4 4 0 0 1 4-4h12"/><path d="m17 1 3 3-3 3"/><path d="M20 15v1a4 4 0 0 1-4 4H4"/><path d="m7 23-3-3 3-3"/>',
  link: '<path d="M10.5 13.5a3.5 3.5 0 0 0 5 0l2.8-2.8a3.6 3.6 0 0 0-5-5L11.5 7.5"/><path d="M13.5 10.5a3.5 3.5 0 0 0-5 0l-2.8 2.8a3.6 3.6 0 0 0 5 5l1.8-1.8"/>',
  trash: '<path d="M4.5 6.5h15M9 3.5h6M6.5 6.5 7.5 20a1.5 1.5 0 0 0 1.5 1.4h6a1.5 1.5 0 0 0 1.5-1.4l1-13.5"/><path d="M10 10.5v6M14 10.5v6"/>',
  pencil: '<path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17z"/><path d="m13.5 7 3 3"/>',
  archive: '<rect x="3.5" y="4.5" width="17" height="4.5" rx="1.2"/><path d="M5 9v9.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V9"/><path d="M10 13h4"/>',
  star: '<path d="m12 3.6 2.6 5.3 5.9.9-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.8l5.9-.9z"/>',
  pin: '<path d="M9 3.5h6M12 3.5v6M8 9.5h8l1.5 6H6.5z"/><path d="M12 15.5V21"/>',
  folder: '<path d="M3.5 7a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  tag: '<path d="M4 4h7.6L20 12.4 12.4 20 4 11.6z"/><circle cx="8.2" cy="8.2" r="1.2"/>',
  download: '<path d="M12 3.5v12M7.5 11l4.5 4.5L16.5 11"/><path d="M4 19.5h16"/>',
  upload: '<path d="M12 20.5v-12M7.5 13 12 8.5l4.5 4.5"/><path d="M4 4h16"/>',
  'alert-triangle': '<path d="M10.3 4.2 2.8 17a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4.5M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="8.6"/><path d="M12 11v5M12 8h.01"/>',
  'alert-circle': '<circle cx="12" cy="12" r="8.6"/><path d="M12 8v5M12 16h.01"/>',
  filter: '<path d="M4 5.5h16l-6.2 7.2V19l-3.6 1.5v-7.8z"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1.2" fill="currentColor" stroke="none"/><circle cx="4.5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="4.5" cy="18" r="1.2" fill="currentColor" stroke="none"/>',
  columns: '<rect x="3.5" y="4" width="17" height="16" rx="2.5"/><path d="M9 4v16M15 4v16"/>',
  target: '<circle cx="12" cy="12" r="8.4"/><circle cx="12" cy="12" r="4.6"/><circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none"/>',
  'trending-up': '<path d="m3.5 16 5.5-5.5 3.7 3.7 7.3-7.7"/><path d="M15.5 6.5H20v4.5"/>',
  'trending-down': '<path d="m3.5 8 5.5 5.5 3.7-3.7 7.3 7.7"/><path d="M15.5 17.5H20V13"/>',
  'credit-card': '<rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="M3 10h18M7 14.5h3"/>',
  refresh: '<path d="M20 5v5h-5"/><path d="M19.5 10a8 8 0 1 0 .4 4"/>',
  inbox: '<path d="M4 12.5 6.4 5.8A1.5 1.5 0 0 1 7.8 4.8h8.4a1.5 1.5 0 0 1 1.4.9L20 12.5"/><path d="M4 12.5h4.5l1.3 2.2h4.4l1.3-2.2H20V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/>',
  sparkles: '<path d="m12 3 1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M18.5 16.5 19.3 18l1.7.8-1.7.7-.8 1.5-.8-1.5-1.7-.7 1.7-.8z"/>',
  command: '<path d="M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3z"/>',
  home: '<path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1z"/>',
  book: '<path d="M4.5 4.5h5a2.5 2.5 0 0 1 2.5 2.5v13a2.5 2.5 0 0 0-2.5-2.5h-5z"/><path d="M19.5 4.5h-5A2.5 2.5 0 0 0 12 7v13a2.5 2.5 0 0 1 2.5-2.5h5z"/>',
  coffee: '<path d="M4 8h12v7a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z"/><path d="M16 9h1.8a2.2 2.2 0 0 1 0 4.4H16"/><path d="M6 3.5v2M9.5 3.5v2M13 3.5v2"/>',
  heart: '<path d="M12 20s-7.5-4.6-7.5-9.6A4.4 4.4 0 0 1 12 7.5a4.4 4.4 0 0 1 7.5 2.9C19.5 15.4 12 20 12 20Z"/>',
  bag: '<path d="M5 8h14l-1 12H6z"/><path d="M8.5 8V6a3.5 3.5 0 0 1 7 0v2"/>',
  bus: '<rect x="4.5" y="4" width="15" height="13" rx="2.5"/><path d="M4.5 10h15M8 20v-3M16 20v-3M8 14h.01M16 14h.01"/>',
  utensils: '<path d="M7 3v8M4.5 3v5a2.5 2.5 0 0 0 5 0V3M7 11v10"/><path d="M16 3c-1.5 2-1.5 5 0 7v11"/>',
  receipt: '<path d="M5 3h14v18l-2.3-1.6L14.4 21 12 19.4 9.6 21l-2.3-1.6L5 21z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  laptop: '<rect x="4" y="5" width="16" height="10.5" rx="1.6"/><path d="M2.5 19h19"/>',
  gift: '<rect x="3.5" y="8.5" width="17" height="4" rx="1"/><path d="M5 12.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7.5M12 8.5V21"/><path d="M12 8.5C10 8.5 7.5 7.8 7.5 5.8A2.3 2.3 0 0 1 12 5a2.3 2.3 0 0 1 4.5.8c0 2-2.5 2.7-4.5 2.7Z"/>',
  graduation: '<path d="m2.5 9 9.5-4.5L21.5 9 12 13.5z"/><path d="M6.5 11v5c3 1.7 8 1.7 11 0v-5"/><path d="M21.5 9v5"/>',
  dots: '<circle cx="6" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="18" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
  'more-horizontal': '<circle cx="5.5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
  'more-vertical': '<circle cx="12" cy="5.5" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="18.5" r="1.5" fill="currentColor" stroke="none"/>',
  undo: '<path d="M4 8v5h5"/><path d="M4.6 13a8 8 0 1 1 .4 5"/>',
  'rotate-ccw': '<path d="M4 8v5h5"/><path d="M4.6 13a8 8 0 1 1 .4 5"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
  bold: '<text x="12" y="17" text-anchor="middle" font-size="15" font-family="Georgia, serif" font-weight="700" fill="currentColor" stroke="none">B</text>',
  italic: '<text x="12" y="17" text-anchor="middle" font-size="15" font-family="Georgia, serif" font-style="italic" fill="currentColor" stroke="none">I</text>',
  heading: '<text x="12" y="17" text-anchor="middle" font-size="14" font-family="Georgia, serif" font-weight="700" fill="currentColor" stroke="none">H</text>',
  quote: '<path d="M9 8H5.5A1.5 1.5 0 0 0 4 9.5V12a1.5 1.5 0 0 0 1.5 1.5H8V16a2 2 0 0 1-2 2M20 8h-3.5A1.5 1.5 0 0 0 15 9.5V12a1.5 1.5 0 0 0 1.5 1.5H19V16a2 2 0 0 1-2 2"/>',
  code: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4"/>',
  'check-square': '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 2.6 2.6L16.5 8.5"/>',
  'grip-vertical': '<circle cx="9" cy="6" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="6" r="1.3" fill="currentColor" stroke="none"/><circle cx="9" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="9" cy="18" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="18" r="1.3" fill="currentColor" stroke="none"/>',
  'circle-dashed': '<path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M5.9 5.9l1.4 1.4M16.7 16.7l1.4 1.4M5.9 18.1l1.4-1.4M16.7 7.3l1.4-1.4"/>',
  'log-out': '<path d="M9 4H5.5A1.5 1.5 0 0 0 4 5.5v13A1.5 1.5 0 0 0 5.5 20H9"/><path d="M14 8l4 4-4 4M8 12h10"/>',
  'user': '<circle cx="12" cy="8" r="3.6"/><path d="M4.8 20a7.2 7.2 0 0 1 14.4 0"/>',
};

const ALIASES = {
  dashboard: 'grid',
  overview: 'grid',
  note: 'file-text',
  notes: 'file-text',
  expense: 'wallet',
  finance: 'wallet',
  task: 'check-circle',
  tasks: 'check-circle',
  edit: 'pencil',
  delete: 'trash',
  close: 'x',
  money: 'wallet',
  chart: 'trending-up',
  folder: 'folder',
  'graduation-cap': 'graduation',
  shop: 'bag',
  food: 'utensils',
  transport: 'bus',
  bills: 'receipt',
  books: 'book',
  fun: 'sparkles',
  health: 'heart',
  rent: 'home',
  shopping: 'bag',
  education: 'graduation',
  other: 'dots',
  salary: 'wallet',
  allowance: 'gift',
  freelance: 'laptop',
  gift: 'gift',
  'other income': 'dots',
  rotate: 'refresh',
  'panel-left': 'menu',
  'warning': 'alert-triangle',
  error: 'alert-circle',
  success: 'check-circle',
};

/** Returns an SVG icon element. */
export function icon(name, className = 'icon') {
  const key = ALIASES[name] || name;
  const markup = P[key] || P.dots;
  const span = document.createElement('span');
  span.className = className;
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg viewBox="0 0 24 24" focusable="false">${markup}</svg>`;
  return span;
}

/** Replace every [data-icon] placeholder inside a root. */
export function hydrateIcons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) {
    const name = el.dataset.icon;
    if (!name || el.querySelector('svg')) continue;
    el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${P[ALIASES[name] || name] || P.dots}</svg>`;
  }
}

export function hasIcon(name) {
  return Boolean(P[ALIASES[name] || name]);
}
