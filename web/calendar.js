// Both calendars offer the same few functions, so months can be real Ethiopian
// months and not just translated names. Dates are always stored as YYYY-MM-DD.
const DAY = 864e5;
const pad = (n) => String(n).padStart(2, '0');
const epochDay = (iso) => Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY);
const isoDay = (n) => new Date(n * DAY).toISOString().slice(0, 10);
const split = (key) => key.split('-').map(Number);

const gregorian = {
  parts(iso) { const [year, month, day] = split(iso.slice(0, 10)); return { year, month, day }; },
  iso(key, day) { return `${key}-${pad(day)}`; },
  daysIn(key) { const [y, m] = split(key); return new Date(Date.UTC(y, m, 0)).getUTCDate(); },
  months: 12,
};

// 1 Meskerem of year 1, as days since 1970-01-01.
const ETHIOPIC_START = 1724221 - 2440588;
const yearStart = (y) => ETHIOPIC_START + 365 * (y - 1) + Math.floor(y / 4);
const ethiopian = {
  parts(iso) {
    const n = epochDay(iso);
    const year = Math.floor((4 * (n - ETHIOPIC_START) + 1463) / 1461);
    const day = n - yearStart(year);
    return { year, month: Math.floor(day / 30) + 1, day: (day % 30) + 1 };
  },
  iso(key, day) { const [y, m] = split(key); return isoDay(yearStart(y) + 30 * (m - 1) + day - 1); },
  daysIn(key) { const [y, m] = split(key); return m < 13 ? 30 : yearStart(y + 1) - yearStart(y) - 360; },
  months: 13,
};

const complete = (c) => ({
  ...c,
  monthOf(iso) { const { year, month } = c.parts(iso); return `${year}-${pad(month)}`; },
  dayOf(iso) { return c.parts(iso).day; },
  shift(key, by) {
    const [y, m] = split(key);
    const n = y * c.months + m - 1 + by;
    return `${Math.floor(n / c.months)}-${pad((n % c.months) + 1)}`;
  },
  // The month to compare with. Pagume has only five or six days, so it is skipped.
  before(key) {
    if (c.months === 13 && key.endsWith('-13')) return null;
    const previous = this.shift(key, -1);
    return c.months === 13 && previous.endsWith('-13') ? this.shift(key, -2) : previous;
  },
});

export const CALENDARS = { gregorian: complete(gregorian), ethiopian: complete(ethiopian) };
