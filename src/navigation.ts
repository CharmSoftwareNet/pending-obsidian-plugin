import type { Container, Snapshot } from "./api";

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

export function folderContents(containers: Container[], folder: Container) {
  const children = new Map<string, Container[]>();
  for (const item of containers) {
    if (!item.parent_id) continue;
    const group = children.get(item.parent_id) ?? [];
    group.push(item);
    children.set(item.parent_id, group);
  }
  const result: { item: Container; depth: number }[] = [];
  const seen = new Set<string>();
  const visit = (item: Container, depth: number) => {
    if (seen.has(item.id)) return;
    seen.add(item.id);
    result.push({ item, depth });
    for (const child of ordered(children.get(item.id) ?? [])) visit(child, depth + 1);
  };
  visit(folder, 0);
  return result;
}

export function listPaths(containers: Container[]): Map<string, string> {
  const byId = new Map(containers.map((item) => [item.id, item]));
  const paths = new Map<string, string>();
  for (const list of containers) {
    if (list.container_type !== "list") continue;
    const parts = [list.name];
    let parent = list.parent_id;
    const seen = new Set<string>();
    while (parent && byId.has(parent) && !seen.has(parent)) {
      seen.add(parent);
      const folder = byId.get(parent)!;
      parts.unshift(folder.name);
      parent = folder.parent_id;
    }
    paths.set(list.id, parts.join(" / "));
  }
  return paths;
}
