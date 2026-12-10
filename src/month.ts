import type { Period } from "./view-options";
import { localDay, shiftDay } from "./task-filters";

export function shiftMonth(date: string, offset: number): string {
  const day = new Date(date + "T12:00:00");
  day.setDate(1);
  day.setMonth(day.getMonth() + offset);
  return localDay(day);
}

export function monthDays(date: string): string[] {
  const day = new Date(shiftMonth(date, 0) + "T12:00:00");
  const month = day.getMonth();
  day.setDate(1 - day.getDay());
  const days: string[] = [];
  do {
    days.push(localDay(day));
    day.setDate(day.getDate() + 1);
  } while (day.getMonth() === month || day.getDay() !== 0);
  return days;
}

export function periodDays(day: string, period: Period): string[] {
  if (period === "month") return monthDays(day);
  const start = period === "week" ? shiftDay(day, -new Date(day + "T12:00:00").getDay()) : day;
  const length = period === "week" ? 7 : period === "three-days" ? 3 : 1;
  return Array.from({ length }, (_, i) => shiftDay(start, i));
}
