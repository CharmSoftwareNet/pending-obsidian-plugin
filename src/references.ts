import type { Task } from "./api";
import { localDay, tasksForView, type SmartView, type TaskFilter } from "./task-filters";

export interface Query {
  type: "view";
  id: SmartView;
  priority?: number;
  tag?: string;
  list?: string;
  search?: string;
  status?: TaskFilter;
}

export type Reference = { type: "task" | "list"; id: string } | Query;
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const priorities = ["none", "low", "medium", "high"];

export function parseReference(source: string): Reference | null {
  const fields = new Map<string, string>();
  for (const line of source.trim().split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = /^(\w+):\s*(.+)$/.exec(line.trim());
    if (!match || fields.has(match[1].toLowerCase())) return null;
    fields.set(match[1].toLowerCase(), match[2].trim());
  }
  const id = fields.get("view")?.toLowerCase();
  if (!id) {
    const type = fields.has("task") ? "task" : "list";
    const value = fields.get(type);
    return fields.size === 1 && value && uuid.test(value) ? { type, id: value.toLowerCase() } : null;
  }
  if (id !== "all" && id !== "today" && id !== "upcoming") return null;
  const query: Query = { type: "view", id };
  for (const [key, raw] of fields) {
    const value = raw.toLowerCase();
    if (key === "view") continue;
    if (key === "priority" && priorities.includes(value)) query.priority = priorities.indexOf(value);
    else if (key === "list" && uuid.test(value)) query.list = value;
    else if (key === "status" && (value === "incomplete" || value === "completed" || value === "all")) query.status = value;
    else if (key === "tag" || key === "search") query[key] = raw;
    else return null;
  }
  return query;
}

export function queryTasks(tasks: Task[], query: Query, paths: Map<string, string>, today = localDay(), zone?: string) {
  return tasksForView(tasks, query.id, today, query.search ?? "", "scheduled", paths, zone).filter(task =>
    (!query.list || task.container_id === query.list) &&
    (query.priority === undefined || (task.priority ?? 0) === query.priority) &&
    (!query.tag || task.labels?.some(tag => tag.name.toLocaleLowerCase() === query.tag!.toLocaleLowerCase())));
}

export function markdownReference(reference: Reference): string {
  const lines = [reference.type + ": " + reference.id];
  if (reference.type === "view") {
    if (reference.priority !== undefined) lines.push("priority: " + priorities[reference.priority]);
    for (const key of ["list", "tag", "search", "status"] as const)
      if (reference[key]) lines.push(key + ": " + reference[key]);
  }
  return ["```pending", ...lines, "```"].join("\n");
}

export function inlineReference(id: string): string { return "`pending:" + id + "`"; }

export function inlineId(code: string): string | null {
  const id = code.slice(8);
  return code.startsWith("pending:") && uuid.test(id) ? id.toLowerCase() : null;
}
