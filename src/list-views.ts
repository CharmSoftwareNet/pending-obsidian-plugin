import { App } from "obsidian";
import { type Container, type Snapshot, type Task } from "./api";
import { monthGrid } from "./calendar";
import { dropTarget } from "./drag";
import { changeStage } from "./list-actions";
import type { PendingStore } from "./store";
import { permittedStages } from "./task-edit";
import { localDay, shiftDay, upcomingGroups, type TaskFilter } from "./task-filters";
import { iconButton, renderTask, renderTaskTree, type RowOptions } from "./ui";

export const layouts = {
  list: ["List", "list"], kanban: ["Board", "columns-3"], calendar: ["Calendar", "calendar-days"], grid: ["Grid", "layout-grid"],
} as const;
export type Layout = keyof typeof layouts;

export function renderCards(host: HTMLElement, layout: Exclude<Layout, "list">, view: string, list: Container | undefined, tasks: Task[],
  filter: TaskFilter, snapshot: Snapshot, store: PendingStore, app: App, options: RowOptions,
  month: string, go: (date: string) => void, add: ((date: string) => void) | undefined, checkEdit: (task: Task) => void): void {
  let visible = tasks.filter((task) => filter === "all" || (task.stage_category === "done") === (filter === "completed"));
  const today = localDay();
  if (layout === "calendar" && (view === "today" || view === "upcoming")) {
    const past = visible.filter((task) => task.scheduled!.date < today);
    if (past.length) {
      host.createEl("h3", { cls: "pending-group-name", text: "Overdue" });
      renderTaskTree(host, past, "all", snapshot, store, app, options);
    }
    visible = visible.filter((task) => task.scheduled!.date >= today);
  }
  const card = (parent: HTMLElement, task: Task) => {
    const box = parent.createDiv({ cls: "pending-card" });
    renderTask(box, task, snapshot, store, app, options);
    if (task.description) box.createDiv({ cls: "pending-card-description", text: task.description });
  };
  if (layout === "grid") {
    const grid = host.createDiv({ cls: "pending-card-grid" });
    for (const task of visible) card(grid, task);
  } else if (layout === "kanban") {
    const start = month < today ? today : month;
    if (view === "upcoming") {
      const nav = host.createDiv({ cls: "pending-month-header" });
      const format = (date: string) => new Date(date + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
      nav.createEl("strong", { text: format(start) + " – " + format(shiftDay(start, 7)) });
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
    if (view === "upcoming") {
      for (const group of upcomingGroups(visible, today, start)) {
        const column = lane(group.name, group.tasks);
        const date = group.date;
        if (!date) continue;
        dropTarget(column, store, async (task) => {
          checkEdit(task);
          await store.mutate({ type: "task.schedule", entity_id: task.id, space_id: task.space_id,
            base_version: task.version, expected_fields: {}, patch: { occurrence_id: task.occurrence_id,
              scheduled: { ...task.scheduled!, date } } });
        }, "Schedule for " + group.name, (task) => !!task.scheduled && task.scheduled.date !== date && !task.turn_taking);
      }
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
      const key = task.scheduled?.date ?? "";
      if (!days.has(key)) days.set(key, []);
      days.get(key)!.push(task);
    }
    const calendar = host.createDiv({ cls: "pending-list-calendar" });
    const agenda = host.createDiv({ cls: "pending-agenda" });
    monthGrid(calendar, month, go, (cell, date) => {
      const number = String(Number(date.slice(-2)));
      if (add) {
        const day = cell.createEl("button", { cls: "pending-add-day", text: number,
          attr: { type: "button", title: "Add task on " + date, "aria-label": "Add task on " + date } });
        day.onclick = () => add(date);
      } else cell.createSpan({ text: number });
      const scheduled = days.get(date);
      if (!scheduled?.length) return;
      const group = agenda.createDiv();
      group.createEl("strong", { text: new Date(date + "T12:00:00").toLocaleDateString(undefined,
        { weekday: "short", month: "short", day: "numeric" }) });
      const count = cell.createEl("button", { cls: "pending-day-count", text: String(scheduled.length),
        attr: { type: "button", "aria-label": "Show tasks on " + date } });
      count.onclick = () => group.scrollIntoView({ block: "nearest" });
      for (const task of scheduled) {
        const entry = cell.createDiv();
        if (task.scheduled?.time) entry.createSpan({ cls: "pending-day-time", text: task.scheduled.time.slice(0, 5) });
        renderTask(entry, task, snapshot, store, app, options);
        renderTask(group, task, snapshot, store, app, options);
      }
    });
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
