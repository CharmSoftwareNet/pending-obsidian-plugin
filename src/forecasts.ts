import { setIcon } from "obsidian";
import type { Task } from "./api";
import type { PendingStore } from "./store";
import { localDay } from "./task-filters";

export interface Forecast {
  date: string;
  time: string | null;
  estimated: boolean;
}

export function previewRequest(task: Task) {
  const schedule = task.scheduled;
  if (!schedule || !task.recurrence || task.stage_category === "done") return null;
  return {
    task_id: task.id, recurrence: task.recurrence, date: schedule.date, time: schedule.time,
    timezone: task.recurrence.timezone || schedule.timezone || task.scheduled_timezone || "UTC",
    current_timezone: schedule.timezone || task.scheduled_timezone, count: 100,
  };
}

export type PreviewResponse = { next: (Forecast & { current?: boolean })[]; estimated?: boolean };

export function futureDates(response: PreviewResponse, task: Task): Forecast[] {
  return response.next.filter(row => !row.current && row.date !== task.scheduled?.date).map(row => ({
    date: row.date, time: row.time,
    estimated: !!(row.estimated || response.estimated || task.recurrence?.mode === "completion"),
  }));
}

// The task payload includes a short server-computed lookahead. A moved or
// overdue occurrence needs a fresh preview to account for catch-up rules.
export function lookahead(task: Task, end: string, offline: boolean, today = localDay()): Forecast[] | null {
  const next = task.recurrence_next;
  if (!next?.length || !task.scheduled || task.scheduled.date < today ||
      task.recurrence_slot?.date !== task.scheduled.date) return null;
  if (!offline && next[next.length - 1].date < end) return null;
  return futureDates({ next }, task);
}

export function forecastRow(host: HTMLElement, task: Task, row: Forecast) {
  const label = row.estimated ? "Estimated forecast" : "Forecast";
  const entry = host.createDiv({ cls: "pending-forecast", attr: {
    title: label + " · " + task.title + " · Becomes active after the current occurrence",
  } });
  setIcon(entry.createSpan({ attr: { "aria-hidden": "true" } }), "repeat");
  entry.createSpan({ text: [row.time?.slice(0, 5), task.title].filter(Boolean).join(" · ") });
  entry.createSpan({ text: label, cls: "pending-forecast-label" });
}

// Reuse the server's forecast when switching periods. Stop consuming work for detached calendars.
export async function fillForecasts(calendar: HTMLElement, store: PendingStore, tasks: Task[],
  slots: Map<string, (task: Task, row: Forecast) => void>) {
  const end = Array.from(slots.keys()).pop();
  if (!end || end <= localDay()) return;
  const queue = tasks.filter(task => task.scheduled && task.scheduled.date < end && previewRequest(task));
  let failed = false, truncated = false;
  const worker = async () => {
    while (queue.length && calendar.isConnected) {
      const task = queue.shift()!;
      try {
        const rows = lookahead(task, end, store.offline) ?? await store.forecasts(task);
        if (!calendar.isConnected) return;
        if (rows.length === 100 && rows[99].date < end) truncated = true;
        for (const row of rows) slots.get(row.date)?.(task, row);
      } catch { failed = true; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker));
  if (!calendar.isConnected) return;
  if (failed) calendar.createEl("p", { cls: "pending-status", text: "Some forecasts are unavailable. Refresh Pending to retry." });
  if (truncated) calendar.createEl("p", { cls: "pending-status", text: "Forecasts show up to 100 future dates per task." });
}
