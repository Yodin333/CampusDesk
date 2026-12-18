/**
 * Formatting helpers shared by every view. Currency settings are configured
 * once at boot (and whenever settings change) so components never need to
 * know where the values come from.
 */

let config = {
  symbol: 'Rs',
  code: 'NPR',
  locale: 'en-IN',
  weekStart: 1,
  today: new Date(),
};

const pad = (n) => String(n).padStart(2, '0');
const MS_DAY = 86_400_000;

export function configureFormat(settings = {}, today) {
  config = {
    ...config,
    symbol: settings.currency_symbol || config.symbol,
    code: settings.currency_code || config.code,
    locale: settings.currency_locale || config.locale,
    weekStart: Number.isInteger(Number(settings.week_start)) ? Number(settings.week_start) : config.weekStart,
    today: today ? isoToDate(today) : config.today,
  };
  return config;
}

export function getFormat() {
  return config;
}

export function setToday(iso) {
  if (iso) config.today = isoToDate(iso);
}

export function isoToday() {
  return dateToIso(config.today);
}

export function dateToIso(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function isoToDate(iso) {
  if (!iso) return new Date();
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return new Date();
  return new Date(y, m - 1, d);
}

export function parseTimestamp(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function addDays(iso, days) {
  const date = isoToDate(iso);
  date.setDate(date.getDate() + days);
  return dateToIso(date);
}

export function diffDays(fromIso, toIso) {
  return Math.round((isoToDate(toIso) - isoToDate(fromIso)) / MS_DAY);
}

export function daysInMonth(year, monthIndex) {
  return new Date(year, monthIndex + 1, 0).getDate();
}

export function startOfWeek(iso, weekStart = config.weekStart) {
  const date = isoToDate(iso);
  const shift = (date.getDay() - weekStart + 7) % 7;
  date.setDate(date.getDate() - shift);
  return dateToIso(date);
}

export function monthLabel(month, { short = false } = {}) {
  const [y, m] = String(month).split('-').map(Number);
  if (!y || !m) return String(month || '');
  return new Intl.DateTimeFormat(undefined, {
    month: short ? 'short' : 'long',
    year: 'numeric',
  }).format(new Date(y, m - 1, 1));
}

export function monthShort(month) {
  const [y, m] = String(month).split('-').map(Number);
  if (!y || !m) return String(month || '');
  return new Intl.DateTimeFormat(undefined, { month: 'short' }).format(new Date(y, m - 1, 1));
}

export function shiftMonth(month, delta) {
  const [y, m] = String(month).split('-').map(Number);
  const date = new Date(y, m - 1 + delta, 1);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

export function monthOf(iso) {
  return String(iso || '').slice(0, 7);
}

export function weekdayShort(iso) {
  return new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(isoToDate(iso));
}

export function weekdayNarrow(iso) {
  return new Intl.DateTimeFormat(undefined, { weekday: 'narrow' }).format(isoToDate(iso));
}

/**
 * Human date. Today / Tomorrow / Yesterday, then "Mon, 14 Dec" (plus year when
 * it differs from the current year).
 */
export function formatDate(iso, { withWeekday = true, withYear } = {}) {
  if (!iso) return '';
  const dateIso = String(iso).slice(0, 10);
  const delta = diffDays(isoToday(), dateIso);
  if (delta === 0) return 'Today';
  if (delta === 1) return 'Tomorrow';
  if (delta === -1) return 'Yesterday';
  const date = isoToDate(dateIso);
  const showYear = withYear ?? date.getFullYear() !== config.today.getFullYear();
  return new Intl.DateTimeFormat(undefined, {
    weekday: withWeekday ? 'short' : undefined,
    day: 'numeric',
    month: 'short',
    year: showYear ? 'numeric' : undefined,
  }).format(date);
}

export function formatDateLong(iso) {
  if (!iso) return '';
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(isoToDate(iso));
}

/** Relative label for ISO timestamps ("2 hours ago", "12 Dec"). */
export function relativeTime(timestamp) {
  const date = parseTimestamp(timestamp);
  if (!date) return '';
  const diff = Date.now() - date.getTime();
  if (diff < 0) {
    const ahead = Math.abs(diff);
    if (ahead < 60_000) return 'in a moment';
    if (ahead < 3_600_000) return `in ${Math.round(ahead / 60_000)} min`;
    if (ahead < MS_DAY) return `in ${Math.round(ahead / 3_600_000)} h`;
    return formatDate(dateToIso(date));
  }
  if (diff < 45_000) return 'just now';
  if (diff < 3_600_000) return `${Math.max(1, Math.round(diff / 60_000))} min ago`;
  if (diff < MS_DAY) return `${Math.round(diff / 3_600_000)} h ago`;
  if (diff < MS_DAY * 2) return 'yesterday';
  if (diff < MS_DAY * 7) return `${Math.round(diff / MS_DAY)} days ago`;
  return formatDate(dateToIso(date), { withWeekday: false });
}

export function formatTime(isoTimestamp) {
  const date = parseTimestamp(isoTimestamp);
  if (!date) return '';
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date);
}

export function formatReminder(local) {
  if (!local) return '';
  const [datePart, timePart] = String(local).split('T');
  const time = timePart || '';
  const [h, m] = time.split(':').map(Number);
  const friendly = Number.isFinite(h)
    ? new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(
        new Date(2000, 0, 1, h, m || 0)
      )
    : '';
  if (diffDays(isoToday(), datePart) === 0) return `Today ${friendly}`;
  if (diffDays(isoToday(), datePart) === 1) return `Tomorrow ${friendly}`;
  return `${formatDate(datePart, { withWeekday: false })} ${friendly}`;
}

/** "in 3 days" / "2 days overdue" style hint used by task meta. */
export function dueHint(iso) {
  if (!iso) return null;
  const delta = diffDays(isoToday(), iso);
  if (delta < 0) return { text: delta === -1 ? 'Yesterday' : `${Math.abs(delta)} days overdue`, tone: 'danger' };
  if (delta === 0) return { text: 'Today', tone: 'warning' };
  if (delta === 1) return { text: 'Tomorrow', tone: 'warning' };
  if (delta <= 7) return { text: `In ${delta} days`, tone: 'muted' };
  return { text: formatDate(iso, { withWeekday: false }), tone: 'muted' };
}

const numberFormatCache = new Map();
function decimalFormat(locale, digits = 2) {
  const key = `${locale}:${digits}`;
  if (!numberFormatCache.has(key)) {
    numberFormatCache.set(
      key,
      new Intl.NumberFormat(locale, {
        minimumFractionDigits: 0,
        maximumFractionDigits: digits,
      })
    );
  }
  return numberFormatCache.get(key);
}

const compactFormatCache = new Map();
function compactFormat(locale) {
  if (!compactFormatCache.has(locale)) {
    compactFormatCache.set(
      locale,
      new Intl.NumberFormat(locale, {
        notation: 'compact',
        maximumFractionDigits: 1,
      })
    );
  }
  return compactFormatCache.get(locale);
}

/**
 * Format a major-unit amount, e.g. money(180.55) → "Rs 180.55".
 * Pass showSign to prefix income with + and expenses with −.
 */
export function money(value, { showSign = false, compact = false, trimZero = true } = {}) {
  const number = Number(value) || 0;
  const negative = number < 0;
  const abs = Math.abs(number);
  let body;
  if (compact && abs >= 10_000) {
    body = compactFormat(config.locale).format(abs);
  } else {
    body = decimalFormat(config.locale, trimZero ? 2 : 2).format(abs);
  }
  const space = config.symbol.length > 1 ? ' ' : '';
  let sign = '';
  if (showSign) {
    if (number > 0) sign = '+';
    else if (number < 0) sign = '−';
  } else if (negative) {
    sign = '−';
  }
  return `${sign}${config.symbol}${space}${body}`;
}

/** A compact version for stat cards. */
export function moneyShort(value) {
  const number = Number(value) || 0;
  if (Math.abs(number) < 100_000) return money(number);
  return money(number, { compact: true });
}

export function percent(value, digits = 0) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  return `${Math.round(number)}${digits ? '.' + '0'.repeat(digits) : ''}%`;
}

export function plural(count, singular, pluralWord = null) {
  return `${count} ${count === 1 ? singular : pluralWord || singular + 's'}`;
}

export function initials(name, fallback = 'C') {
  const clean = String(name || '').trim();
  if (!clean) return fallback;
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function greeting(date = config.today) {
  const hour = new Date().getHours();
  const day = new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(date);
  let phrase = 'Good evening';
  if (hour < 12) phrase = 'Good morning';
  else if (hour < 17) phrase = 'Good afternoon';
  return { phrase, day };
}

/** Days of a calendar grid (always whole weeks). */
export function calendarDays(month, { weekStart = config.weekStart } = {}) {
  const [y, m] = String(month).split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const offset = (first.getDay() - weekStart + 7) % 7;
  const total = daysInMonth(y, m - 1);
  const days = [];
  const start = new Date(y, m - 1, 1 - offset);
  const count = Math.ceil((offset + total) / 7) * 7;
  for (let i = 0; i < count; i++) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const iso = dateToIso(date);
    days.push({
      iso,
      day: date.getDate(),
      inMonth: date.getMonth() === m - 1,
      isToday: iso === isoToday(),
    });
  }
  return days;
}

export function weekdayOrder({ narrow = false, weekStart = config.weekStart } = {}) {
  const out = [];
  const base = new Date(2024, 0, 7); // a Sunday
  for (let i = 0; i < 7; i++) {
    const date = new Date(base.getFullYear(), base.getMonth(), base.getDate() + ((weekStart + i) % 7));
    out.push(
      new Intl.DateTimeFormat(undefined, { weekday: narrow ? 'narrow' : 'short' }).format(date)
    );
  }
  return out;
}

export function excerpt(markdown, max = 150) {
  return String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/[#>*_`~\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function wordCount(markdown) {
  const text = String(markdown || '').trim();
  if (!text) return 0;
  return text.split(/\s+/).filter(Boolean).length;
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
