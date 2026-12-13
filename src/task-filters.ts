import { displaySchedule } from "./display-schedule";
import type { Schedule, Task } from "./api";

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
  all: { label: "All tasks", icon: "list" },
  today: { label: "Today", icon: "clock" },
  upcoming: { label: "Upcoming", icon: "calendar-days" },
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

export function scheduleLabel({ date, time }: Schedule, today = localDay()): string {
  const day = date === today ? "Today" : new Date(date + "T12:00:00Z").toLocaleDateString(undefined, {
    timeZone: "UTC", month: "short", day: "numeric",
    year: date.slice(0, 4) !== today.slice(0, 4) ? "numeric" : undefined,
  });
  return time ? day + " " + time.slice(0, 5) : day;
}

export function tasksForView(tasks: Task[], view: string, today: string,
  query: string, sort: TaskSort, names: Map<string, string>, zone?: string): Task[] {
  const search = query.trim().toLocaleLowerCase();
  const matching = tasks.filter((task) => {
    const date = displaySchedule(task, zone)?.date;
    if (search && ![task.title, task.description, names.get(task.container_id ?? ""), task.assignee_display,
      ...(task.labels ?? []).map((tag) => tag.name)].some((value) => value?.toLocaleLowerCase().includes(search))) return false;
    switch (view) {
      case "all": return true;
      case "today": return date === today || (!!date && date < today && task.stage_category !== "done");
      case "upcoming": return !!date && (date >= today || task.stage_category !== "done");
      default: return task.container_id === view;
    }
  });
  if (sort === "manual") return matching;
  return matching.sort((a, b) => {
    if (sort === "priority") return (b.priority ?? 0) - (a.priority ?? 0);
    if (sort === "title") return a.title.localeCompare(b.title, undefined, { numeric: true });
    const first = displaySchedule(a, zone), second = displaySchedule(b, zone);
    if (!first || !second) return Number(!!second) - Number(!!first);
    return first.date.localeCompare(second.date)
      || (first.time ?? "").localeCompare(second.time ?? "");
  });
}

export function shiftDay(day: string, delta: number): string {
  const date = new Date(day + "T12:00:00");
  date.setDate(date.getDate() + delta);
  return localDay(date);
}

export function upcomingGroups(tasks: Task[], today: string, start: string, dayCount = 8, zone?: string) {
  const dayOfTask = (task: Task) => displaySchedule(task, zone)?.date;
  const first = start < today ? today : start;
  const groups: { name: string; date?: string; tasks: Task[] }[] = [];
  const past = tasks.filter((task) => task.scheduled && dayOfTask(task)! < today && task.stage_category !== "done");
  const ongoing = past.filter((task) => task.scheduled_instant &&
    Date.parse(task.scheduled_instant) + (task.scheduled?.duration_minutes ?? 0) * 60000 > Date.now());
  if (ongoing.length) groups.push({ name: "In progress", tasks: ongoing });
  groups.push({ name: "Overdue", tasks: past.filter((task) => !ongoing.includes(task)) });
  const earlier = tasks.filter((task) => task.scheduled && dayOfTask(task)! >= today && dayOfTask(task)! < first);
  if (earlier.length) groups.push({ name: "Earlier", tasks: earlier });
  for (let i = 0; i < dayCount; i++) {
    const date = shiftDay(first, i);
    const day = new Date(date + "T12:00:00");
    const relative = date === today ? "Today" : date === shiftDay(today, 1) ? "Tomorrow"
      : day.toLocaleDateString(undefined, { weekday: "long" });
    const name = day.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + " - " + relative;
    groups.push({ name, date, tasks: tasks.filter((task) => dayOfTask(task) === date) });
  }
  const end = shiftDay(first, dayCount - 1);
  groups.push({ name: "Later", tasks: tasks.filter((task) => task.scheduled && dayOfTask(task)! > end) });
  return groups;
}
