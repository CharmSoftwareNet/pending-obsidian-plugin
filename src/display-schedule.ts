import type { Schedule, Task } from "./api";

const formats = new Map<string, Intl.DateTimeFormat>();

function wallTime(instant: number, zone: string) {
  let format = formats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit",
      day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
    formats.set(zone, format);
  }
  const parts = Object.fromEntries(format.formatToParts(instant).map(part => [part.type, part.value]));
  return { date: `${parts.year.padStart(4, "0")}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}:${parts.second}` };
}

export function accountDay(zone?: string, now = Date.now()): string {
  return wallTime(now, zone || Intl.DateTimeFormat().resolvedOptions().timeZone).date;
}

// Match Pending when no resolved instant is supplied (old caches, forecasts, and calendar drops).
// Use the first instant in a DST fold and advance through a gap.
function resolveWallTime(date: string, time: string, zone: string): number {
  const wall = Date.parse(date + "T" + time + "Z");
  const offsets = [-36, 0, 36].map(hours => {
    const sample = wall + hours * 3600000;
    const local = wallTime(sample, zone);
    return Date.parse(local.date + "T" + local.time + "Z") - sample;
  });
  const candidates = [...new Set(offsets)].map(offset => wall - offset);
  const exact = candidates.filter(value => {
    const local = wallTime(value, zone);
    return Date.parse(local.date + "T" + local.time + "Z") === wall;
  });
  return exact.length ? Math.min(...exact) : Math.max(...candidates);
}

export function displayedTime(date: string, time: string, sourceZone: string, zone: string, instant?: string | null) {
  const resolved = instant ? Date.parse(instant) : NaN;
  return wallTime(Number.isFinite(resolved) ? resolved : resolveWallTime(date, time, sourceZone), zone);
}

const displayCache = new WeakMap<Task, { zone: string; schedule: Schedule }>();

export function displaySchedule(task: Task, accountZone?: string): Schedule | null {
  const schedule = task.scheduled;
  if (!schedule?.time) return schedule ?? null;
  const zone = accountZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const cached = displayCache.get(task);
  if (cached?.zone === zone) return cached.schedule;
  const sourceZone = schedule.timezone || task.scheduled_timezone || zone;
  const displayed = { ...schedule, ...displayedTime(schedule.date, schedule.time, sourceZone, zone, task.scheduled_instant), timezone: zone };
  displayCache.set(task, { zone, schedule: displayed });
  return displayed;
}

export function sourceDayForDrop(schedule: Schedule, target: string, accountZone?: string): string | undefined {
  if (!schedule.time) return target;
  const zone = accountZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const noon = Date.parse(target + "T12:00:00Z");
  for (const offset of [0, -1, 1, -2, 2]) {
    const candidate = new Date(noon + offset * 86400000).toISOString().slice(0, 10);
    if (displayedTime(candidate, schedule.time, schedule.timezone || zone, zone).date === target) return candidate;
  }
}
