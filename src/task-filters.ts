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
