import { canWrite, type Container, type Snapshot } from "./api";
import { folderContents, listPaths, workspaceNavigation } from "./navigation";
import { taskEditPlan } from "./task-edit";

export function captureLists(snapshot: Snapshot) {
  const { containers, workspaceRoots } = workspaceNavigation(snapshot);
  const paths = listPaths(containers);
  const lists = containers.filter((item) => item.container_type === "list"
    && !workspaceRoots.has(item.id) && canWrite(snapshot, item));
  return { lists, paths, containers };
}

export function defaultDestination(snapshot: Snapshot, selected?: string): Container | undefined {
  const { lists, containers } = captureLists(snapshot);
  const current = lists.find((item) => item.id === selected);
  if (current) return current;
  const folder = containers.find((item) => item.container_type === "folder" && item.id === selected);
  if (folder) {
    const ids = new Set(folderContents(containers, folder).map(({ item }) => item.id));
    const child = lists.find((item) => ids.has(item.id));
    if (child) return child;
  }
  return lists.find((item) => item.is_scratch) ?? lists[0];
}

export interface CaptureDraft {
  listId: string;
  title: string;
  priority: number;
  assigneeId: string | null;
  date: string;
  time: string;
  newId: string;
  newOccurrenceId: string;
}

export function capturePlan(snapshot: Snapshot, draft: CaptureDraft) {
  const list = captureLists(snapshot).lists.find((item) => item.id === draft.listId);
  if (!list) throw new Error("Choose a list you can edit.");
  if (draft.assigneeId && draft.assigneeId !== snapshot.capabilities.sponsor_actor_id)
    throw new Error("Choose an available assignee.");
  if (draft.time && !draft.date) throw new Error("Choose a date for this time.");
  const { newId, newOccurrenceId, title, priority, assigneeId, date, time } = draft;
  return taskEditPlan({ task: null, list, stages: [], newId, newOccurrenceId }, {
    title, priority, assigneeId, description: "", labels: [], containerId: list.id,
    parentId: null, stageId: null, repeat: "keep",
    schedule: date ? { date, time: time ? time + ":00" : null, duration_minutes: null,
      timezone: snapshot.capabilities.account_timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" } : null,
  });
}
