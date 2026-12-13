import { displaySchedule, sourceDayForDrop } from "./display-schedule";
import { canWrite, type Mutation, type Snapshot, type Task } from "./api";
import { workspaceNavigation } from "./navigation";
import { moveToList } from "./list-actions";
import { upcomingGroups } from "./task-filters";

export const groups = {
  none: "None", status: "Status", scheduled_date: "Date & time", priority: "Priority",
  list: "List", assignee: "Assignee", tags: "Tags",
};
export type Group = keyof typeof groups;
export interface TaskGroup {
  name: string;
  tasks: Task[];
  value?: string;
}

export function groupTasks(field: Group, tasks: Task[], today: string, start: string, upcoming: boolean,
  paths: Map<string, string>, actor?: string, scope: string[] = [], zone?: string): TaskGroup[] {
  const group = (name: string, value: string, matches: (task: Task) => boolean) =>
    ({ name, value, tasks: tasks.filter(matches) });
  switch (field) {
    case "none": return [{ name: "All tasks", tasks }];
    case "status": return ["open", "pending", "done"].map((id, i) =>
      group(["Incomplete", "Pending", "Complete"][i], id, task => task.stage_category === id));
    case "priority": return ["No priority", "Low priority", "Medium priority", "High priority"].map((name, index) =>
      group(name, String(index), task => (task.priority ?? 0) === index));
    case "list": {
      const ids = new Set([...scope, ...tasks.map(task => task.container_id ?? "")]);
      return Array.from(ids, id => group(paths.get(id) ?? "Shared tasks", id, task => (task.container_id ?? "") === id));
    }
    case "assignee": {
      const ids = new Set(["", ...(actor ? [actor] : []), ...tasks.map(task => task.assignee_id ?? "")]);
      return Array.from(ids, id => group(!id ? "Unassigned" : id === actor ? "Me" :
        tasks.find(task => task.assignee_id === id)?.assignee_display || "Member", id,
      task => (task.assignee_id ?? "") === id));
    }
    case "tags": {
      const tags = new Set(tasks.flatMap(task => task.labels?.map(tag => tag.name) ?? []));
      const result = [...tags].sort((a, b) => a.localeCompare(b)).map(tag =>
        group(tag, tag, task => !!task.labels?.some(label => label.name === tag)));
      if (tasks.some(task => !task.labels?.length)) result.push(group("Untagged", "", task => !task.labels?.length));
      return result;
    }
    case "scheduled_date": {
      const buckets: TaskGroup[] = upcomingGroups(tasks, today, start, upcoming ? 8 : 7, zone)
        .map(({ name, date, tasks }) => ({ name, value: date, tasks }));
      if (!upcoming) {
        const index = buckets.findIndex(item => item.name === "Overdue") + 1;
        const history = tasks.filter(t => t.stage_category === "done" && t.scheduled && displaySchedule(t, zone)!.date < today);
        const undated = group("No date", "", task => !task.scheduled);
        buckets.splice(index, 0, ...(history.length ? [{ name: "Completed earlier", tasks: history }] : []), undated);
      }
      return buckets;
    }
  }
}

// Only advertise drops that can be expressed without losing other task data.
export function groupChange(field: Group, target: TaskGroup, task: Task, snapshot: Snapshot): Mutation | undefined {
  const { value } = target;
  if (value === undefined || target.tasks.includes(task) || !canWrite(snapshot, task)) return;
  const patch: Mutation["patch"] = {};
  const expected: Mutation["expected_fields"] = {};
  const base = { entity_id: task.id, space_id: task.space_id, base_version: task.version };
  if (field === "list") {
    const list = snapshot.containers.find(item => item.id === value);
    if (!list || list.container_type !== "list" || !canWrite(snapshot, list) || task.container_id === value ||
        list.space_id !== task.space_id || list.workflow_id !== task.workflow_id || task.parent_id ||
        workspaceNavigation(snapshot).workspaceRoots.has(list.id)) return;
    return moveToList(snapshot, task, list);
  }
  if (field === "scheduled_date") {
    const zone = snapshot.capabilities.account_timezone;
    if (task.turn_taking || (!value && task.recurrence) || (displaySchedule(task, zone)?.date ?? "") === value) return;
    const date = value && task.scheduled ? sourceDayForDrop(task.scheduled, value, zone) : value;
    if (date === undefined) return;
    const scheduled = value ? { time: null, duration_minutes: null,
      timezone: zone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", ...task.scheduled, date } : null;
    return { ...base, type: "task.schedule", expected_fields: {}, patch: { occurrence_id: task.occurrence_id, scheduled } };
  }
  if (field === "priority") {
    expected.priority = task.priority ?? 0;
    patch.priority = Number(value);
  } else if (field === "assignee") {
    if (task.turn_taking || (value && value !== snapshot.capabilities.sponsor_actor_id)) return;
    expected.assignee_id = task.assignee_id ?? null;
    patch.assignee_id = value || null;
  } else if (field === "tags" && value) {
    const tag = target.tasks.filter(item => item.space_id === task.space_id)
      .flatMap(item => item.labels ?? []).find(label => label.name === value);
    if (!tag || (task.labels?.length ?? 0) >= 20) return;
    const labels = (task.labels ?? []).map(({ id, name }) => ({ id, name }));
    expected.labels = labels;
    patch.labels = [...labels, { id: tag.id, name: tag.name }];
  } else return;
  return { ...base, type: "task.update", expected_fields: expected, patch };
}
