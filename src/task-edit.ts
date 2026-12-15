import { taskCompletion, type Container, type IconMode, type Mutation, type RepeatDefinition, type Schedule, type Stage, type Task, type TaskLabel, type TaskNotifications } from "./api";

export type RepeatChange = "keep" | "replace" | "remove";

export interface TaskDraft {
  title: string;
  description: string;
  priority: number;
  labels: TaskLabel[];
  assigneeId: string | null;
  appearance?: { mode: IconMode; icon: string; color: string };
  notifications?: TaskNotifications | null;
  containerId: string | null;
  parentId: string | null;
  stageId: string | null;
  schedule: Schedule | null;
  repeat: RepeatChange;
  repeatDefinition?: RepeatDefinition;
}

export interface TaskEditorOrigin {
  task: Task | null;
  list: Container | null;
  stages: Stage[];
  newId: string;
  newOccurrenceId: string;
}

function sameSchedule(first: Schedule | null, second: Schedule | null): boolean {
  return first?.date === second?.date && first?.time === second?.time
    && first?.timezone === second?.timezone && first?.duration_minutes === second?.duration_minutes;
}

function notificationValue(value: TaskNotifications | null | undefined): Mutation["patch"][string] {
  if (!value) return null;
  return {
    ...(value.reminder ? { reminder: { ...value.reminder } } : {}),
    ...(value.activity ? { activity: { ...value.activity } } : {}),
  };
}

export function taskEditPlan(origin: TaskEditorOrigin, draft: TaskDraft): Mutation[] {
  const { task, list, stages, newId, newOccurrenceId } = origin;
  const title = draft.title.trim();
  if (!title) throw new Error("Enter a task title.");
  const space = task?.space_id ?? list?.space_id;
  if (!space) throw new Error("Choose a list for this task.");
  if (draft.labels.length > 20) throw new Error("A task can have up to 20 tags.");
  if (draft.schedule?.duration_minutes != null
      && (!draft.schedule.time || !Number.isInteger(draft.schedule.duration_minutes)
      || draft.schedule.duration_minutes < 1 || draft.schedule.duration_minutes > 10080)) {
    throw new Error("A duration needs a time and must be between 1 and 10,080 minutes.");
  }
  if (draft.repeat === "replace" && (!draft.schedule || !draft.repeatDefinition)) {
    throw new Error("Choose a scheduled date and set how often to repeat.");
  }
  if (!draft.schedule && draft.repeat === "keep" && task?.recurrence && task.scheduled) {
    throw new Error("Turn off Repeat before clearing the scheduled date.");
  }

  const commands: Mutation[] = [];
  const taskId = task?.id ?? newId;
  const occurrenceId = task?.occurrence_id ?? newOccurrenceId;
  let version = task?.version ?? 1;
  const add = (type: Mutation["type"], patch: Mutation["patch"], expected: Mutation["expected_fields"] = {}) => {
    commands.push({
      type, entity_id: taskId, space_id: space, base_version: type === "task.create" ? null : version++,
      expected_fields: expected, patch,
    });
  };
  const schedule = draft.schedule ? { ...draft.schedule } : null;
  const labels = draft.labels.map(({ id, name }) => ({ id, name }));
  const notifications = draft.notifications;
  const notificationPatch = notificationValue(notifications);
  const previousNotifications = notificationValue(task?.notifications);
  if (notifications?.reminder && !schedule?.time) throw new Error("Set a scheduled date and time before adding a reminder.");
  if (draft.appearance?.mode === "manual" && !draft.appearance.icon) throw new Error("Choose a Pending icon.");
  if (task) {
    const patch: Mutation["patch"] = {};
    const expected: Mutation["expected_fields"] = {};
    const field = (key: string, original: Mutation["patch"][string], value: Mutation["patch"][string]) => {
      if (JSON.stringify(original) === JSON.stringify(value)) return;
      expected[key] = original;
      patch[key] = value;
    };
    field("title", task.title, title);
    field("description", task.description, draft.description);
    field("priority", task.priority ?? 0, draft.priority);
    field("assignee_id", task.assignee_id ?? null, draft.assigneeId);
    field("labels", (task.labels ?? []).map(({ id, name }) => ({ id, name })), labels);
    if (draft.appearance) {
      field("icon_mode", task.icon_mode ?? "automatic", draft.appearance.mode);
      field("icon", task.icon ?? "", draft.appearance.icon);
      field("icon_color", task.icon_color ?? "", draft.appearance.color);
    }
    if (Object.keys(patch).length) add("task.update", patch, expected);
  } else {
    if (!draft.containerId) throw new Error("Choose a list for this task.");
    add("task.create", {
      title, description: draft.description, priority: draft.priority, labels,
      container_id: draft.containerId, parent_id: draft.parentId, occurrence_id: occurrenceId,
      ...(draft.assigneeId ? { assignee_id: draft.assigneeId } : {}),
      ...(schedule ? { scheduled: schedule } : {}),
      ...(notifications === undefined ? {} : { notifications: notificationPatch }),
      ...(draft.appearance ? {
        icon_mode: draft.appearance.mode, icon: draft.appearance.icon, icon_color: draft.appearance.color,
      } : {}),
    });
  }

  const scheduleChanged = !!task && !sameSchedule(task.scheduled ?? null, draft.schedule);
  if (scheduleChanged || draft.repeat !== "keep") {
    const patch: Mutation["patch"] = { occurrence_id: occurrenceId, scheduled: schedule };
    if (draft.repeat === "remove") patch.recurrence = null;
    if (draft.repeat === "replace" && draft.repeatDefinition) {
      patch.recurrence = {
        ...(draft.repeatDefinition.mode === "calendar" && task?.recurrence?.season ? { season: task.recurrence.season } : {}),
        ...draft.repeatDefinition, rule: { ...draft.repeatDefinition.rule },
      };
    }
    // Clear an explicit reminder before removing its time. Otherwise set the schedule first.
    if (task && notifications !== undefined && task.notifications?.reminder && !notifications?.reminder) {
      add("task.update", { notifications: notificationPatch }, { notifications: previousNotifications });
    }
    add("task.schedule", patch);
  }
  if (task && notifications !== undefined
      && (!(scheduleChanged || draft.repeat !== "keep") || !task.notifications?.reminder || notifications?.reminder)) {
    add("task.update", { notifications: notificationPatch }, { notifications: previousNotifications });
  }

  const repeating = draft.repeat === "replace" || (draft.repeat === "keep" && !!task?.recurrence);
  planStage(task, draft.stageId, stages, occurrenceId, repeating, add);

  if (task && list && (task.container_id !== draft.containerId || task.parent_id !== draft.parentId)) {
    if (!draft.containerId) throw new Error("Choose a list for this task.");
    add("task.move", { container_id: draft.containerId, parent_id: draft.parentId });
  }
  return commands;
}

export function permittedStages(stages: Stage[], workflow: string | null | undefined, task: Task | null): Stage[] {
  if (!workflow) return [];
  const matches = stages.filter((stage) => stage.workflow_id === workflow);
  const completed = matches.find((stage) => stage.id === task?.stage_id && stage.category === "done")
    ?? matches.find((stage) => stage.category === "done");
  return matches.filter((stage) => stage.category !== "done" || stage.id === completed?.id);
}

export function deleteTask(task: Task): Mutation {
  const { entity_id, space_id, base_version } = taskCompletion(task);
  return { type: "task.delete", entity_id, space_id, base_version, expected_fields: {}, patch: {} };
}

export function planStage(task: Task | null, stageId: string | null, stages: Stage[], occurrenceId: string,
  repeating: boolean, add: (type: Mutation["type"], patch: Mutation["patch"]) => void): void {
  const firstOpen = stages.find((stage) => stage.category === "open");
  const originalStage = task ? task.stage_id : firstOpen?.id;
  if (stageId && stageId !== originalStage) {
    const stage = stages.find((item) => item.id === stageId);
    if (!stage) throw new Error("Choose a status from this task’s workflow.");
    const wasComplete = task?.stage_category === "done";
    if (wasComplete || stage.category === "done") {
      if (task?.turn_taking) throw new Error("Manage turn-taking completions in Pending.");
      if (repeating) throw new Error("Save the repeating task first, then use its checkbox to complete or reopen it.");
      add(wasComplete ? "task.reopen" : "task.complete", { occurrence_id: occurrenceId, cascade: false, descendants: [] });
    }
    if (stage.category !== "done" && (!wasComplete || stage.id !== firstOpen?.id)) {
      add("task.stage", { stage_id: stage.id });
    }
  }
}
