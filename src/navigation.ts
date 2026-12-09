import type { Snapshot } from "./api";

export function ordered<T extends { order: number | string; id: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const orderA = BigInt(a.order);
    const orderB = BigInt(b.order);
    if (orderA === orderB) return a.id.localeCompare(b.id);
    return orderA < orderB ? -1 : 1;
  });
}

export function workspaceNavigation(snapshot: Pick<Snapshot, "containers" | "tasks">) {
  const parentIds = new Set(snapshot.containers.map((container) => container.parent_id));
  const listsWithTasks = new Set(snapshot.tasks.map((task) => task.container_id));
  // Pending's personal workspace root is serialized as a list, even though it can have children.
  const workspaceRoots = new Set(snapshot.containers
    .filter((container) => container.parent_id === null && container.container_type === "list" && parentIds.has(container.id))
    .map((container) => container.id));
  const containers = ordered(snapshot.containers
    .filter((container) => !workspaceRoots.has(container.id) || listsWithTasks.has(container.id))
    .map((container) => container.parent_id && workspaceRoots.has(container.parent_id)
      ? { ...container, parent_id: null }
      : container));
  return { containers, workspaceRoots, listsWithTasks };
}
