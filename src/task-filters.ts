import type { Task } from "./api";

export const taskFilters = {
  incomplete: { label: "Incomplete", icon: "circle" },
  all: { label: "All tasks", icon: "list" },
  completed: { label: "Completed", icon: "circle-check" },
} as const;

export type TaskFilter = keyof typeof taskFilters;

export function readTaskFilter(value: unknown): TaskFilter {
  return value === "all" || value === "completed" ? value : "incomplete";
}

export function groupVisibleTasks(tasks: Task[], filter: TaskFilter): Map<string | null, Task[]> {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const visible = tasks.filter((task) => filter === "all" || (task.stage_category === "done") === (filter === "completed"));
  const visibleIds = new Set(visible.map((task) => task.id));
  const byParent = new Map<string | null, Task[]>();
  for (const task of visible) {
    let parent = task.parent_id;
    // Keep matching subtasks visible when the selected filter hides their parents.
    while (parent && !visibleIds.has(parent)) {
      parent = byId.get(parent)?.parent_id ?? null;
    }
    const siblings = byParent.get(parent) ?? [];
    siblings.push(task);
    byParent.set(parent, siblings);
  }
  return byParent;
}

export const smartViews = {
  all: { label: "All tasks", icon: "list-checks" },
  today: { label: "Today", icon: "calendar-check" },
  upcoming: { label: "Upcoming", icon: "calendar-days" },
  overdue: { label: "Overdue", icon: "calendar-clock" },
  assigned: { label: "Assigned to me", icon: "user-round" },
} as const;

export type SmartView = keyof typeof smartViews;
export const sortChoices = {
  manual: "List order", scheduled: "Scheduled date", priority: "Priority", title: "Title",
};
export type TaskSort = keyof typeof sortChoices;

export function localDay(date = new Date()): string {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")].join("-");
}

export function tasksForView(tasks: Task[], view: string, actor: string | undefined, today: string,
  query: string, sort: TaskSort, names: Map<string, string>): Task[] {
  const search = query.trim().toLocaleLowerCase();
  const matching = tasks.filter((task) => {
    const date = task.scheduled?.date;
    if (search && ![task.title, task.description, names.get(task.container_id ?? ""), task.assignee_display,
      ...(task.labels ?? []).map((tag) => tag.name)].some((value) => value?.toLocaleLowerCase().includes(search))) return false;
    switch (view) {
      case "all": return true;
      case "assigned": return !!actor && task.assignee_id === actor;
      case "today": return date === today;
      case "upcoming": return !!date && date > today;
      case "overdue": return !!date && date < today && task.stage_category !== "done";
      default: return task.container_id === view;
    }
  });
  if (sort === "manual") return matching;
  return matching.sort((a, b) => {
    if (sort === "priority") return (b.priority ?? 0) - (a.priority ?? 0);
    if (sort === "title") return a.title.localeCompare(b.title, undefined, { numeric: true });
    if (!a.scheduled || !b.scheduled) return Number(!!b.scheduled) - Number(!!a.scheduled);
    return a.scheduled.date.localeCompare(b.scheduled.date)
      || (a.scheduled.time ?? "").localeCompare(b.scheduled.time ?? "");
  });
}
