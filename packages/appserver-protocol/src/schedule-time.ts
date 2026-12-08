/** Calendar rules belong to the Host; clients only preview the same calculation. */
export interface ScheduleCalendar {
  period: "daily" | "weekly" | "monthly";
  times: string[];
  days: number[];
}
export interface ScheduleWindow { startAt: number | null; endAt: number | null; weekdays: number[]; }

export function validScheduleCalendar(value: unknown): value is ScheduleCalendar {
  if (!value || typeof value !== "object") return false;
  const c = value as ScheduleCalendar;
  return ["daily", "weekly", "monthly"].includes(c.period)
    && Array.isArray(c.times) && c.times.length > 0 && c.times.length <= 24
    && c.times.every(t => typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t))
    && Array.isArray(c.days) && c.days.length <= 31
    && (c.period === "daily" || c.days.length > 0)
    && c.days.every(d => Number.isInteger(d) && d >= (c.period === "monthly" ? 1 : 0) && d <= (c.period === "monthly" ? 31 : 6));
}
export function validScheduleWindow(value: unknown): value is ScheduleWindow {
  if (!value || typeof value !== "object") return false;
  const w = value as ScheduleWindow;
  return (w.startAt === null || Number.isSafeInteger(w.startAt)) && (w.endAt === null || Number.isSafeInteger(w.endAt))
    && (w.startAt === null || w.endAt === null || w.startAt < w.endAt)
    && Array.isArray(w.weekdays) && w.weekdays.length > 0 && w.weekdays.length <= 7
    && w.weekdays.every(d => Number.isInteger(d) && d >= 0 && d <= 6);
}
function parts(format: Intl.DateTimeFormat, stamp: number) {
  return Object.fromEntries(format.formatToParts(stamp).map(p => [p.type, p.value]));
}
/** At most 370 calendar days; missing month days and DST gaps are skipped.
 * Ambiguous wall times execute once: the earliest matching instant for that date. */
export function nextCalendarRun(calendar: ScheduleCalendar, zone: string, after: number, scheduleWindow?: ScheduleWindow | null): number | null {
  return nextWallTimeRun(calendar.times, zone, Math.max(after, scheduleWindow?.startAt ?? after), 370,
    date => {
      const weekday = date.getUTCDay();
      return (calendar.period !== "weekly" || calendar.days.includes(weekday))
        && (calendar.period !== "monthly" || calendar.days.includes(date.getUTCDate()))
        && (!scheduleWindow || scheduleWindow.weekdays.includes(weekday));
    }, scheduleWindow?.endAt);
}

function nextWallTimeRun(times: readonly string[], zone: string, start: number, horizonDays: number,
  includesDay: (date: Date) => boolean, until?: number | null): number | null {
  const format = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const local = parts(format, start);
  const first = Date.UTC(Number(local.year), Number(local.month) - 1, Number(local.day));
  const firstMinute = Number(local.hour) * 60 + Number(local.minute);
  const sortedTimes = [...new Set(times)].sort();
  for (let day = 0; day <= horizonDays; day++) {
    const date = new Date(first + day * 86400000);
    if (!includesDay(date)) continue;
    for (const time of sortedTimes) {
      const [hour, minute] = time.split(":").map(Number);
      const minuteOfDay = hour! * 60 + minute!;
      if (day === 0 && minuteOfDay < firstMinute) continue;
      const target = date.getTime() + minuteOfDay * 60_000;
      const candidates: number[] = [];
      // Offsets on both sides of a transition, including half-hour zones.
      for (const delta of [-86400000, 0, 86400000]) {
        const p = parts(format, target + delta);
        const offset = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!) - (target + delta);
        const candidate = target - offset, actual = parts(format, candidate);
        if (+actual.year! === date.getUTCFullYear() && +actual.month! === date.getUTCMonth() + 1 && +actual.day! === date.getUTCDate() && `${actual.hour}:${actual.minute}` === time) candidates.push(candidate);
      }
      if (!candidates.length) continue;
      const candidate = Math.min(...candidates);
      if (candidate >= start && (until == null || candidate < until)) return candidate;
    }
  }
  return null;
}

export function nextIntervalRun(anchor: number, intervalMinutes: number, zone: string, after: number, scheduleWindow?: ScheduleWindow | null): number | null {
  const step = intervalMinutes * 60000, start = Math.max(after, scheduleWindow?.startAt ?? after);
  let candidate = anchor + Math.max(0, Math.ceil((start - anchor) / step)) * step;
  if (!scheduleWindow) return candidate;
  const formatter = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short" });
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  for (let i = 0; i < 10081; i++, candidate += step) {
    if (scheduleWindow.endAt !== null && candidate >= scheduleWindow.endAt) return null;
    if (scheduleWindow.weekdays.includes(days.indexOf(formatter.format(candidate)))) return candidate;
  }
  return null;
}

const limits = [[0,59],[0,23],[1,31],[1,12],[0,6]] as const;
/** Five-field cron, numeric lists/ranges/steps. Sunday=0; DOM and DOW use cron OR semantics. */
export function automationCronFields(expression: string): Set<number>[] {
  const fields = expression.trim().split(/\s+/u);
  if (fields.length !== 5) throw new TypeError('invalid_cron');
  return fields.map((field, index) => {
    const [min,max] = limits[index]!, values = new Set<number>();
    for (const part of field.split(',')) {
      const match = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/u.exec(part);
      if (!match) throw new TypeError('invalid_cron');
      const step = Number(match[2] ?? 1), range = match[1] === '*' ? [min,max] : match[1]!.split('-').map(Number);
      const start = range[0]!, end = range[1] ?? (match[2] ? max : start);
      if (!Number.isInteger(step) || step < 1 || step > max-min+1 || start < min || end > max || start > end) throw new TypeError('invalid_cron');
      for (let n=start;n<=end;n+=step) values.add(n);
    }
    return values;
  });
}

/** Project the next wall-clock occurrence with the execution lane's cron grammar. */
export function nextAutomationCronRun(expression: string, zone: string, after: number): number | null {
  const [minutes, hours, days, months, weekdays] = automationCronFields(expression);
  const fields = expression.trim().split(/\s+/u);
  const times = [...hours!].flatMap(hour => [...minutes!].map(minute =>
    `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
  ));
  // A February 29 schedule may cross a non-leap century.
  return nextWallTimeRun(times, zone, after, 8 * 366, date => {
    if (!months!.has(date.getUTCMonth() + 1)) return false;
    const day = days!.has(date.getUTCDate()), weekday = weekdays!.has(date.getUTCDay());
    return fields[2] === "*" ? weekday : fields[4] === "*" ? day : day || weekday;
  });
}
