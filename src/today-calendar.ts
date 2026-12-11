import type { Task } from "./api";
import { iconButton } from "./ui";

export function todayCalendar(host: HTMLElement, today: string, tasks: Task[], render: (cell: HTMLElement, task: Task) => void,
  add?: (date: string) => void, upcoming?: () => void): void {
  const header = host.createDiv({ cls: "pending-month-header" });
  header.createEl("strong", { text: new Date(today + "T12:00:00").toLocaleDateString(undefined,
    { weekday: "long", month: "long", day: "numeric" }) });
  if (add) iconButton(header, "plus", "Add task on " + today, () => add(today));
  if (upcoming) {
    const button = iconButton(header, "calendar-days", "View Upcoming", upcoming);
    button.addClass("pending-calendar-label");
    button.createSpan({ text: "View Upcoming" });
  }
  const row = (parent: HTMLElement, label: string) => {
    const line = parent.createDiv({ cls: "pending-time-row" });
    line.createSpan({ cls: "pending-hour-label", text: label });
    return line.createDiv({ cls: "pending-hour-events" });
  };
  const allDay = row(host, "All day");
  const timeline = host.createDiv({ cls: "pending-day-timeline", attr: { tabindex: "0", role: "region", "aria-label": "Hourly schedule" } });
  const hours = Array.from({ length: 24 }, (_, hour) => row(timeline,
    new Date(2000, 0, 1, hour).toLocaleTimeString(undefined, { hour: "numeric" })));
  let firstHour = 24;
  for (const task of [...tasks].sort((a, b) => (a.scheduled?.time ?? "").localeCompare(b.scheduled?.time ?? ""))) {
    const time = task.scheduled?.time;
    const hour = time ? Number(time.slice(0, 2)) : -1;
    const cell = hours[hour] ?? allDay;
    const event = cell.createDiv({ cls: "pending-calendar-event" });
    if (time) event.createEl("time", { cls: "pending-day-time", text: time.slice(0, 5) });
    render(event, task);
    if (cell !== allDay) firstHour = Math.min(hour, firstHour);
  }
  const start = hours[firstHour < 24 ? firstHour : 8].parentElement!;
  timeline.scrollTop = start.getBoundingClientRect().top - timeline.getBoundingClientRect().top;
}
