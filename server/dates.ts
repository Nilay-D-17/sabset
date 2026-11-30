// All business dates are plain ISO dates (YYYY-MM-DD) in the business's time zone.
const TZ = process.env.APP_TIMEZONE || 'Asia/Kolkata';

export function todayISO(): string {
  if (process.env.SABSET_TODAY) return process.env.SABSET_TODAY; // fixed date for tests
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export const nowISO = () => new Date().toISOString();

export function addDays(iso: string, n: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const weekdayOf = (iso: string) => new Date(iso + 'T00:00:00Z').getUTCDay();

/** Whole days from a to b (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}

export function isValidISODate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function isValidDayMonth(day: number, month: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  const max = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day <= max;
}

/** Next date (today or later) on which month/day falls. Feb 29 falls back to Feb 28 in non-leap years. */
export function nextOccurrence(month: number, day: number, from = todayISO()): string {
  const year = Number(from.slice(0, 4));
  for (const y of [year, year + 1, year + 2]) {
    let d = day;
    if (month === 2 && day === 29 && !isLeap(y)) d = 28;
    const iso = `${y}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (iso >= from) return iso;
  }
  return from;
}
const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

const WEEKDAY_WORDS: Array<[RegExp, number]> = [
  [/\b(sunday|ravivar|raviwar|itwar|itvaar)\b/, 0],
  [/\b(monday|somvar|somwar)\b/, 1],
  [/\b(tuesday|mangalvar|mangalwar)\b/, 2],
  [/\b(wednesday|budhvar|budhwar)\b/, 3],
  [/\b(thursday|guruvar|guruwar|brihaspativar)\b/, 4],
  [/\b(friday|shukravar|shukrawar)\b/, 5],
  [/\b(saturday|shanivar|shaniwar)\b/, 6],
];

export const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

/** Finds a "15 December" / "December 15" / "15/12" style day and month in text. */
export function findDayMonth(text: string): { day: number; month: number } | null {
  const t = text.toLowerCase();
  let m = t.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH_RE}\\b`));
  if (m) return check(Number(m[1]), MONTHS[m[2]]);
  m = t.match(new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`));
  if (m) return check(Number(m[2]), MONTHS[m[1]]);
  m = t.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-]\d{2,4})?\b/);
  if (m) return check(Number(m[1]), Number(m[2]));
  return null;
}
const check = (day: number, month: number) => (isValidDayMonth(day, month) ? { day, month } : null);

/**
 * Resolves a spoken date phrase to an ISO date relative to today.
 * "kal" means tomorrow, or yesterday when the sentence is in the past tense.
 */
export function resolveDate(text: string, opts: { pastTense?: boolean } = {}, today = todayISO()): string | null {
  const t = text.toLowerCase();
  if (/\b(aaj|aj|today|abhi)\b/.test(t)) return today;
  if (/\b(parso|parson|day after tomorrow)\b/.test(t)) return addDays(today, opts.pastTense ? -2 : 2);
  if (/\b(yesterday)\b/.test(t)) return addDays(today, -1);
  if (/\b(tomorrow|kal)\b/.test(t)) return addDays(today, opts.pastTense ? -1 : 1);
  const dm = findDayMonth(t);
  if (dm) return nextOccurrence(dm.month, dm.day, opts.pastTense ? addDays(today, -364) : today);
  const nextWeek = /\b(next|agle|agla)\s+(week|hafte|hafta)\b/.test(t);
  for (const [re, wd] of WEEKDAY_WORDS) {
    if (re.test(t)) {
      let diff = (wd - weekdayOf(today) + 7) % 7;
      if (diff === 0) diff = 7;
      if (nextWeek && diff < 7) diff += 7;
      return addDays(today, diff);
    }
  }
  return null;
}

export function resolveTime(text: string): string | null {
  const t = text.toLowerCase();
  const m = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|baje)\b/);
  if (m) {
    let h = Number(m[1]);
    const min = m[2] ? Number(m[2]) : 0;
    if (m[3] === 'pm' && h < 12) h += 12;
    if (m[3] === 'am' && h === 12) h = 0;
    if (m[3] === 'baje') {
      if (/\b(shaam|sham|raat|evening|night)\b/.test(t) && h < 12) h += 12;
      else if (!/\b(subah|morning)\b/.test(t) && h >= 1 && h <= 7) h += 12;
    }
    if (h < 24 && min < 60) return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  }
  if (/\b(subah|morning)\b/.test(t)) return '10:00';
  if (/\b(dopahar|dopehar|afternoon)\b/.test(t)) return '14:00';
  if (/\b(shaam|sham|evening)\b/.test(t)) return '18:00';
  return null;
}

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return 'no date';
  const d = new Date(iso + 'T00:00:00Z');
  const y = d.getUTCFullYear();
  return `${WD[d.getUTCDay()]}, ${d.getUTCDate()} ${MN[d.getUTCMonth()]}${String(y) !== todayISO().slice(0, 4) ? ` ${y}` : ''}`;
}
export const formatDayMonth = (day: number, month: number) => `${day} ${MN[month - 1]}`;
