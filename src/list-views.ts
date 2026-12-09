import { App } from "obsidian";
import { canWrite, type Container, type Snapshot, type Task } from "./api";
import { monthGrid } from "./calendar";
import { dropTarget } from "./drag";
import { changeStage } from "./list-actions";
import type { PendingStore } from "./store";
import { permittedStages } from "./task-edit";
import { taskFilters, type TaskFilter } from "./task-filters";
import { renderTask, type RowOptions } from "./ui";

export const layouts = {
  list: ["List", "list"], kanban: ["Kanban", "columns-3"], grid: ["Grid", "layout-grid"], calendar: ["Calendar", "calendar-days"],
} as const;
export type Layout = keyof typeof layouts;

export function renderCards(host: HTMLElement, layout: Exclude<Layout, "list">, list: Container, tasks: Task[],
  filter: TaskFilter, snapshot: Snapshot, store: PendingStore, app: App, options: RowOptions,
  month: string, go: (date: string) => void, add: (date: string) => void, checkEdit: (task: Task) => void): void {
  const visible = tasks.filter((task) => filter === "all" || (task.stage_category === "done") === (filter === "completed"));
  const card = (parent: HTMLElement, task: Task) => {
    const box = parent.createDiv({ cls: "pending-card" });
    renderTask(box, task, snapshot, store, app, options);
    if (task.description) box.createDiv({ cls: "pending-card-description", text: task.description });
  };
  if (layout === "grid") {
    const grid = host.createDiv({ cls: "pending-card-grid" });
    for (const task of visible) card(grid, task);
  } else if (layout === "kanban") {
    const board = host.createDiv({ cls: "pending-board" });
    const stages = permittedStages(snapshot.capabilities.stages, list.workflow_id, null);
    const groups = new Map(stages.map((stage) => [stage.id, [] as Task[]]));
    for (const task of visible) {
      const key = task.stage_id && groups.has(task.stage_id) ? task.stage_id
        : stages.find((stage) => stage.category === task.stage_category)?.id ?? task.stage_category;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(task);
    }
    for (const [id, items] of groups) {
      const stage = stages.find((item) => item.id === id);
      const column = board.createDiv({ cls: "pending-lane" });
      const label = stage?.name ?? ({ open: "Incomplete", pending: "Pending", done: "Completed" }[id] ?? "Other");
      const title = column.createDiv({ cls: "pending-lane-title" });
      title.createEl("strong", { text: label });
      title.createSpan({ text: String(items.length) });
      if (stage && canWrite(snapshot, list)) dropTarget(column, store, async (task) => {
        if (task.container_id !== list.id || task.stage_id === id) return;
        checkEdit(task);
        await store.mutate(changeStage(task, stage, stages));
      });
      for (const task of items) card(column, task);
      if (stage && filter !== "all" && (stage.category === "done") !== (filter === "completed"))
        column.createDiv({ cls: "pending-status", text: "Hidden by " + taskFilters[filter].label + " filter" });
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
      if (canWrite(snapshot, list)) {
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
