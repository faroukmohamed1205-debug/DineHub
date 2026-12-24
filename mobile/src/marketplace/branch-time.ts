const minute = 60000;
const pad = (n: number) => String(n).padStart(2, '0');
const latin = (s: string) => s.replace(/[٠-٩۰-۹]/g, d => String(d.charCodeAt(0) - (d >= '۰' ? 1776 : 1632)));

export function wallTime(instant: number, zone: string) {
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
  });
  const p = Object.fromEntries(format.formatToParts(instant).map(x => [x.type, x.value]));
  return p.year + '-' + p.month + '-' + p.day + ' ' + p.hour + ':' + p.minute;
}

export function shiftDay(day: string, offset: number) {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

export function clockText(value: string) {
  const match = /^(?:الساعة|الساعه|at)?\s*(\d{1,2})(?::(\d{2}))?\s*(ص|م|صباحا?|مساء|مساءً|بالليل|am|pm)?$/.exec(latin(value.trim().toLowerCase()));
  if (!match) return undefined;
  let hour = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  if (hour > 23 || minutes > 59) return undefined;
  if (match[3]) {
    if (hour < 1 || hour > 12) return undefined;
    hour = hour % 12 + (/^(ص|am)/.test(match[3]) ? 0 : 12);
  }
  return pad(hour) + ':' + pad(minutes);
}

// Resolve the offset on both sides of a daylight-saving transition. Skip
// nonexistent or ambiguous wall times instead of silently moving the booking.
export function branchInstant(value: string, zone: string) {
  const wall = latin(value);
  if (!/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(wall)) return NaN;
  const asUtc = (s: string) => Date.parse(s.replace(' ', 'T') + ':00Z');
  const target = asUtc(wall);
  if (!Number.isFinite(target)) return NaN;
  const matches = new Set<number>();
  for (const delta of [-86400000, 86400000]) {
    const sample = target + delta;
    const candidate = target + sample - asUtc(wallTime(sample, zone));
    if (wallTime(candidate, zone) === wall) matches.add(candidate);
  }
  return matches.size === 1 ? [...matches][0] : NaN;
}

export function slotsNear(day: string, clock: string, zone: string, duration: number, now: number) {
  const time = clockText(clock);
  if (!time) return [];
  const [h, m] = time.split(':').map(Number);
  const result = [];
  for (const delta of [-30, 0, 30, 60]) {
    const total = h * 60 + m + delta;
    if (total < 0 || total >= 1440) continue;
    const label = pad(Math.floor(total / 60)) + ':' + pad(total % 60);
    const start = branchInstant(day + ' ' + label, zone);
    if (!Number.isFinite(start) || start <= now) continue;
    result.push({ label, slot: { startAt: new Date(start).toISOString(),
      endAt: new Date(start + duration * minute).toISOString() } });
  }
  return result;
}
