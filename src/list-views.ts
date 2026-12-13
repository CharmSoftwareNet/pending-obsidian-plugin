import { displaySchedule } from "./display-schedule";
import { fillForecasts, forecastRow, type Forecast } from "./forecasts";
import { App } from "obsidian";
import { type Container, type Snapshot, type Task } from "./api";
import { todayCalendar } from "./today-calendar";
import { monthGrid } from "./calendar";
import { dropTarget } from "./drag";
import { changeStage } from "./list-actions";
import type { PendingStore } from "./store";
import { permittedStages } from "./task-edit";
import { groupChange, groupTasks } from "./view-groups";
import type { ViewOptions } from "./view-options";
import { shiftDay, type TaskFilter } from "./task-filters";
import { iconButton, renderTask, renderTaskTree, type RowOptions } from "./ui";

export const layouts = {
  list: ["List", "list"], kanban: ["Kanban", "columns-3"], calendar: ["Calendar", "calendar-days"], grid: ["Grid", "layout-grid"],
} as const;
export type Layout = keyof typeof layouts;

export function renderCards(host: HTMLElement, layout: Exclude<Layout, "list">, view: string, list: Container | undefined, tasks: Task[],
  filter: TaskFilter, snapshot: Snapshot, store: PendingStore, app: App, options: RowOptions,
  month: string, go: (date: string) => void, add: ((date: string) => void) | undefined, checkEdit: (task: Task) => void,
  settings: ViewOptions, paths: Map<string, string>, scope: string[], expandedOverdue = new Set<string>(), openUpcoming?: () => void): void {
  let visible = tasks.filter((task) => filter === "all" || (task.stage_category === "done") === (filter === "completed"));
  const today = store.today;
  const zone = snapshot.capabilities.account_timezone;
  let past: Task[] = [];
  if (layout === "calendar" && (view === "today" || view === "upcoming")) {
    if (settings.overdue) past = visible.filter(task => task.scheduled && displaySchedule(task, zone)!.date < today && task.stage_category !== "done");
    visible = visible.filter(task => task.scheduled && displaySchedule(task, zone)!.date >= today);
  }
  const card = (parent: HTMLElement, task: Task) => {
    const box = parent.createDiv({ cls: "pending-card" });
    renderTask(box, task, snapshot, store, app, options);
    if (task.description) box.createDiv({ cls: "pending-card-description", text: task.description });
  };
  const groups = (start: string, upcoming: boolean) => groupTasks(settings.group, visible, today, start,
    upcoming, paths, snapshot.capabilities.sponsor_actor_id, scope, zone);
  if (layout === "grid") {
    const surface = host.createDiv({ cls: "pending-grid-surface" });
    surface.style.setProperty("zoom", settings.zoom + "%");
    for (const group of groups(today, false)) {
      if (!group.tasks.length) continue;
      if (settings.group !== "none") {
        const heading = surface.createEl("h3", { cls: "pending-group-name", text: group.name });
        heading.createSpan({ cls: "pending-child-count", text: " (" + group.tasks.length + ")" });
      }
      const grid = surface.createDiv({ cls: "pending-card-grid" });
      for (const task of group.tasks) card(grid, task);
    }
  } else if (layout === "kanban") {
    const start = month < today ? today : month;
    if (settings.group === "scheduled_date") {
      const nav = host.createDiv({ cls: "pending-month-header" });
      const format = (date: string) => new Date(date + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
      nav.createEl("strong", { text: format(start) + " – " + format(shiftDay(start, view === "upcoming" ? 7 : 6)) });
      iconButton(nav, "chevron-left", "Previous week", () => go(shiftDay(start, -7))).disabled = start === today;
      iconButton(nav, "calendar-check", "Today", () => go(today));
      iconButton(nav, "chevron-right", "Next week", () => go(shiftDay(start, 7)));
    }
    const board = host.createDiv({ cls: "pending-board" });
    const lane = (name: string, items: Task[]) => {
      const column = board.createDiv({ cls: "pending-lane" });
      const title = column.createDiv({ cls: "pending-lane-title" });
      title.createEl("strong", { text: name });
      title.createSpan({ text: String(items.length) });
      for (const task of items) card(column, task);
      return column;
    };
    if (settings.group !== "status") {
      for (const group of groups(start, view === "upcoming")) {
        if (settings.group === "scheduled_date" && group.name === "Overdue" && !settings.overdue && (view === "today" || view === "upcoming")) continue;
        const column = lane(group.name, group.tasks);
        const change = (task: Task) => groupChange(settings.group, group, task, snapshot);
        dropTarget(column, store, async (task) => {
          checkEdit(task);
          const mutation = change(task);
          if (mutation) await store.mutate(mutation);
        }, (settings.group === "tags" ? "Add tag " : "Move to ") + group.name,
        task => tasks.includes(task) && !!change(task));
      }
      if (!board.childElementCount) host.createEl("p", { cls: "pending-status", text: "No matching tasks." });
      return;
    }
    const stages = permittedStages(snapshot.capabilities.stages, list?.workflow_id, null);
    const columns = stages.length ? stages : [
      { id: "open", name: "Incomplete" }, { id: "pending", name: "Pending" }, { id: "done", name: "Complete" },
    ];
    for (const { id, name } of columns) {
      const matches = (task: Task) => stages.length ? task.stage_id === id ||
        (!stages.some((s) => s.id === task.stage_id) && task.stage_category === stages.find((s) => s.id === id)?.category)
        : task.stage_category === id;
      const column = lane(name, visible.filter(matches));
      const resolve = (task: Task) => {
        const choices = permittedStages(snapshot.capabilities.stages, task.workflow_id, task);
        const stage = choices.find((item) => stages.length ? item.id === id : item.category === id);
        return { choices, stage };
      };
      dropTarget(column, store, async (task) => {
        checkEdit(task);
        const { stage, choices } = resolve(task);
        if (stage) await store.mutate(changeStage(task, stage, choices));
      }, "Move to " + name, (task) => !matches(task) && tasks.includes(task) && !!resolve(task).stage);
    }
  } else {
    const days = new Map<string, Task[]>();
    for (const task of visible) {
      const key = displaySchedule(task, zone)?.date ?? "";
      if (!days.has(key)) days.set(key, []);
      days.get(key)!.push(task);
    }
    const calendar = host.createEl("section", { cls: "pending-list-calendar", attr: { "aria-label": "Task calendar" } });
    if (past.length) {
      const overdue = host.createEl("details", { cls: "pending-unscheduled pending-calendar-overdue is-compact" });
      overdue.createEl("summary", { text: "Overdue (" + past.length + ")" });
      const body = overdue.createDiv();
      const show = () => { if (!body.childElementCount) renderTaskTree(body, past, "all", snapshot, store, app, options); };
      if (expandedOverdue.has(view)) { overdue.open = true; show(); }
      overdue.ontoggle = () => {
        if (!overdue.isConnected) return;
        if (overdue.open) { expandedOverdue.add(view); show(); }
        else expandedOverdue.delete(view);
      };
    }
    if (view === "today") {
      todayCalendar(calendar, today, days.get(today) ?? [], (cell, task) => renderTask(cell, task, snapshot, store, app, options), add, openUpcoming, zone);
      return;
    }
    const agenda = host.createDiv({ cls: "pending-agenda" });
    const slots = new Map<string, (task: Task, row: Forecast) => void>();
    monthGrid(calendar, month, go, (cell, date) => {
      const number = String(Number(date.slice(-2)));
      if (add) {
        const day = cell.createEl("button", { cls: "pending-add-day", text: number,
          attr: { type: "button", title: "Add task on " + date, "aria-label": "Add task on " + date } });
        day.onclick = () => add(date);
      } else cell.createSpan({ text: number });
      const scheduled = days.get(date) ?? [];
      const group = agenda.createDiv();
      group.hidden = !scheduled.length;
      group.createEl("strong", { text: new Date(date + "T12:00:00").toLocaleDateString(undefined,
        { weekday: "short", month: "short", day: "numeric" }) });
      const count = cell.createEl("button", { cls: "pending-day-count", text: String(scheduled.length),
        attr: { type: "button", "aria-label": "Show tasks on " + date } });
      count.hidden = !scheduled.length;
      let size = scheduled.length;
      slots.set(date, (task, row) => {
        group.hidden = count.hidden = false;
        count.setText(String(++size));
        forecastRow(cell, task, row);
        forecastRow(group, task, row);
      });
      count.onclick = () => group.scrollIntoView({ block: "nearest" });
      for (const task of scheduled) {
        const entry = cell.createDiv();
        const time = displaySchedule(task, zone)?.time;
        if (time) entry.createSpan({ cls: "pending-day-time", text: time.slice(0, 5) });
        renderTask(entry, task, snapshot, store, app, options);
        renderTask(group, task, snapshot, store, app, options);
      }
    }, false, settings.period, today);
    if (filter !== "completed") void fillForecasts(calendar, store, tasks, slots);
    if (days.has("")) {
      const unscheduled = host.createEl("details", { cls: "pending-unscheduled" });
      unscheduled.open = days.size === 1;
      unscheduled.createEl("summary", { text: "Unscheduled (" + days.get("")!.length + ")" });
      for (const task of days.get("")!) renderTask(unscheduled, task, snapshot, store, app, options);
    }
    return;
  }
  if (!visible.length) host.createEl("p", { cls: "pending-status", text: "No matching tasks." });
}
