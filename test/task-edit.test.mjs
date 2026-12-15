import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: ["src/task-edit.ts"],
  bundle: true,
  external: ["obsidian"],
  format: "cjs",
  write: false,
});
const compiled = { exports: {} };
new Function("module", "require", outputFiles[0].text)(compiled, (name) => {
  assert.equal(name, "obsidian");
  return {};
});
const { taskEditPlan } = compiled.exports;

const list = { id: "list", space_id: "space" };
const stages = [
  { id: "open", category: "open" },
  { id: "pending", category: "pending" },
  { id: "done", category: "done" },
];
const date = { date: "2027-04-05", time: "14:30:00", timezone: "America/New_York", duration_minutes: 45 };
const reminder = { anchor: "scheduled", minutes_before: 15, channels: ["push"] };
const task = {
  id: "task", space_id: "space", version: 5, occurrence_id: "occurrence", container_id: list.id, parent_id: null,
  stage_id: "open", stage_category: "open", title: "Old title", description: "", priority: 0, labels: [],
  assignee_id: null, scheduled: null, recurrence: null,
};
const source = { task, list, stages, newId: "new", newOccurrenceId: "new-occurrence" };
const draft = {
  title: "Old title", description: "", priority: 0, labels: [], assigneeId: null, containerId: list.id,
  parentId: null, stageId: "open", schedule: null, repeat: "keep",
};

test("leaves existing fields untouched when the draft matches", () => {
  assert.deepEqual(taskEditPlan(source, draft), []);
});

test("plans atomic field, schedule, reminder, status and list changes", () => {
  const result = taskEditPlan(source, {
    ...draft, title: "Revised", priority: 3, labels: [{ id: "tag", name: "Work" }],
    schedule: date, notifications: { reminder }, stageId: "pending", containerId: "destination",
  });
  assert.deepEqual(result.map(({ type, base_version }) => [type, base_version]), [
    ["task.update", 5], ["task.schedule", 6], ["task.update", 7], ["task.stage", 8], ["task.move", 9],
  ]);
  assert.deepEqual(result[0].expected_fields, { title: "Old title", priority: 0, labels: [] });
  assert.deepEqual(result[1].patch, { occurrence_id: "occurrence", scheduled: date });
  assert.deepEqual(result[2].expected_fields, { notifications: null });
  assert.deepEqual(result[4].patch, { container_id: "destination", parent_id: null });
});

test("a date-only edit preserves the current recurrence", () => {
  const repeating = { ...task, scheduled: date, recurrence: { phrase: "every week" } };
  const [schedule] = taskEditPlan({ ...source, task: repeating }, {
    ...draft, schedule: { ...date, date: "2027-04-12" },
  });
  assert.equal(schedule.type, "task.schedule");
  assert.ok(!("recurrence" in schedule.patch));
});

test("changing calendar frequency keeps the season and switching to completion drops it", () => {
  const season = { start: "06-01", end: "08-31" };
  const recurrence = { mode: "calendar", rule: { unit: "week", interval: 1, weekdays: ["MO"] }, season };
  const origin = { ...source, task: { ...task, scheduled: date, recurrence } };
  for (const mode of ["calendar", "completion"]) {
    const replacement = { mode, rule: { unit: "month", interval: 2 }, until: null, reset_descendants: true };
    const [command] = taskEditPlan(origin, { ...draft, schedule: date, repeat: "replace", repeatDefinition: replacement });
    assert.equal(command.type, "task.schedule");
    assert.deepEqual(command.patch.recurrence, mode === "calendar" ? { ...replacement, season } : replacement);
  }
});

test("clears a task reminder and repeat rule before removing the schedule", () => {
  const existing = { ...task, scheduled: date, notifications: { reminder }, recurrence: { phrase: "every week" } };
  const result = taskEditPlan({ ...source, task: existing }, { ...draft, repeat: "remove", notifications: null });
  assert.deepEqual(result.map(({ type }) => type), ["task.update", "task.schedule"]);
  assert.equal(result[0].patch.notifications, null);
  assert.deepEqual(result[1].patch, { occurrence_id: "occurrence", scheduled: null, recurrence: null });
});

test("creates a dated subtask and applies the repeat rule to the same occurrence", () => {
  const result = taskEditPlan({ ...source, task: null }, {
    ...draft, parentId: "parent", schedule: date, repeat: "replace",
    repeatDefinition: { rule: { unit: "week", interval: 1 }, mode: "calendar", until: null, reset_descendants: true },
  });
  assert.deepEqual(result.map(({ type, base_version }) => [type, base_version]), [["task.create", null], ["task.schedule", 1]]);
  assert.equal(result[0].patch.parent_id, "parent");
  assert.equal(result[0].patch.occurrence_id, "new-occurrence");
  assert.equal(result[1].patch.occurrence_id, "new-occurrence");
  assert.deepEqual(result[1].patch.recurrence.rule, { unit: "week", interval: 1 });
});

test("reopens an ordinary task before changing its status", () => {
  const result = taskEditPlan({ ...source, task: { ...task, stage_id: "done", stage_category: "done" } }, {
    ...draft, stageId: "pending",
  });
  assert.deepEqual(result.map(({ type }) => type), ["task.reopen", "task.stage"]);
});

test("a scoped task with a hidden list can be renamed without moving it or detaching its parent", () => {
  const hidden = { ...task, container_id: null, parent_id: "shared-parent" };
  const plan = taskEditPlan({ ...source, task: hidden, list: null }, {
    ...draft, title: "Renamed", containerId: "another-writable-list", parentId: null,
  });
  assert.deepEqual(plan.map(command => command.type), ["task.update"]);
  assert.deepEqual(plan[0].patch, { title: "Renamed" });
});
