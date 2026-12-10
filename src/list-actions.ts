import { canWrite, type Container, type Mutation, type Snapshot, type Stage, type Task } from "./api";
import { planStage } from "./task-edit";
import { workspaceNavigation } from "./navigation";

export function creation(snapshot: Snapshot, parent: Container, kind: Container["container_type"], name: string, id: string): Mutation {
  if (!canWrite(snapshot, parent) || (parent.container_type !== "folder"
    && !workspaceNavigation(snapshot).workspaceRoots.has(parent.id))) throw new Error("Choose a writable folder.");
  if (!name.trim()) throw new Error("Enter a " + kind + " name.");
  return { type: "container.create", space_id: parent.space_id, entity_id: id, base_version: null,
    expected_fields: {}, patch: { parent_id: parent.id, name: name.trim(), container_type: kind } };
}

export function moveToList(snapshot: Snapshot, task: Task, list: Container): Mutation {
  if (!canWrite(snapshot, task) || !canWrite(snapshot, list) || list.container_type !== "list"
    || workspaceNavigation(snapshot).workspaceRoots.has(list.id)) throw new Error("Choose a writable list.");
  if (task.space_id !== list.space_id || task.workflow_id !== list.workflow_id)
    throw new Error("Open Pending to move between Spaces or workflows.");
  if (task.container_id === list.id) throw new Error("This task is already in that list.");
  return { type: "task.move", space_id: task.space_id, entity_id: task.id, base_version: task.version,
    expected_fields: {}, patch: { container_id: list.id, parent_id: null } };
}

// Reuse the editor's versioned completion/reopen rules, including recurring-task restrictions.
export function changeStage(task: Task, stage: Stage, stages: Stage[]): Mutation[] {
  if (stage.workflow_id !== task.workflow_id) throw new Error("Choose a status in this workflow.");
  const commands: Mutation[] = [];
  planStage(task, stage.id, stages, task.occurrence_id, !!task.recurrence, (type, patch) => {
    commands.push({ type, entity_id: task.id, space_id: task.space_id, base_version: task.version + commands.length,
      expected_fields: {}, patch });
  });
  return commands;
}

export function treePlacement(snapshot: Snapshot, source: Container, target: Container, fraction: number,
  roots: Set<string>) {
  const editable = (row: Container) => !row.is_scratch && canWrite(snapshot, row) && row.space_id === source.space_id;
  if (!editable(source) || roots.has(source.id) || !editable(target)) return;
  const records = new Map(snapshot.containers.map((row) => [row.id, row]));
  const seen = new Set([source.id]);
  let ancestor: Container | undefined = target;
  while (ancestor) {
    if (seen.has(ancestor.id)) return;
    seen.add(ancestor.id);
    ancestor = records.get(ancestor.parent_id ?? "");
  }
  const root = roots.has(target.id);
  const inside = root || (target.container_type === "folder" && fraction > .25 && fraction < .75);
  const parent = inside ? target : records.get(target.parent_id ?? "");
  if (!parent || !editable(parent) || (parent.container_type !== "folder" && !roots.has(parent.id))) return;
  const position = inside ? "inside" : fraction < .5 ? "before" : "after";
  const patch: Mutation["patch"] = { parent_id: parent.id };
  if (!inside) patch[position + "_id"] = target.id;
  const command: Mutation = { type: "container.move", entity_id: source.id, space_id: source.space_id,
    base_version: source.version, expected_fields: {}, patch };
  return { position, label: root ? "Move to top level" : "Move " + position + " " + target.name, command };
}
