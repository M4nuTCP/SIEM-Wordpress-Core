// Next run of a report automation. Shared by the panel and the Edge Functions,
// so it only uses Intl and has no imports.

const DAY_MS = 86_400_000;
const MONTHS_PER_PERIOD: Record<string, number> = { monthly: 1, quarterly: 3, annual: 12 };

/** Difference in ms between the wall clock of the zone and UTC at that instant. */
function zoneOffsetMs(timezone: string, instant: number): number {
  const parts: Record<string, number> = {};
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  for (const { type, value } of formatter.formatToParts(new Date(instant))) parts[type] = Number(value);
  const wallClock = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return wallClock - Math.floor(instant / 1000) * 1000;
}

function validTimezone(timezone: string): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return timezone || 'UTC';
  } catch {
    console.warn(`[calculateNextRun] Invalid time zone "${timezone}"; using UTC.`);
    return 'UTC';
  }
}

/**
 * Instant of a wall-clock time in a zone. A repeated hour (clocks go back) gives
 * the first one; a skipped hour (clocks go forward) moves to the hour after it.
 */
function wallClockToInstant(wallClock: number, timezone: string): number {
  const before = zoneOffsetMs(timezone, wallClock - DAY_MS);
  const after = zoneOffsetMs(timezone, wallClock + DAY_MS);
  for (const offset of [before, after]) {
    if (zoneOffsetMs(timezone, wallClock - offset) === offset) return wallClock - offset;
  }
  return wallClock - before;
}

/**
 * Next run, always later than `baseDate`, as an ISO string in UTC.
 * `day` is the day of the week (0 = Sunday) for 'weekly' and the day of the
 * month otherwise; a day the month does not have means its last day.
 * Unknown frequencies run every month.
 */
export function calculateNextRun(
  frequency: string,
  day: number,
  hour: number,
  minute: number = 0,
  timezone: string = 'UTC',
  baseDate: Date = new Date(),
): string {
  const zone = validTimezone(timezone);
  const now = baseDate.getTime();
  const local = new Date(now + zoneOffsetMs(zone, now));
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth();

  const candidate = (attempt: number): number => {
    if (frequency === 'weekly') {
      const daysAhead = (((day - local.getUTCDay()) % 7) + 7) % 7;
      return Date.UTC(year, month, local.getUTCDate() + daysAhead + attempt * 7, hour, minute);
    }
    const targetMonth = month + attempt * (MONTHS_PER_PERIOD[frequency] ?? 1);
    const lastDay = new Date(Date.UTC(year, targetMonth + 1, 0)).getUTCDate();
    return Date.UTC(year, targetMonth, Math.min(Math.max(day, 1), lastDay), hour, minute);
  };

  let attempt = 0;
  let next = wallClockToInstant(candidate(attempt), zone);
  while (next <= now) next = wallClockToInstant(candidate(++attempt), zone);
  return new Date(next).toISOString();
}
