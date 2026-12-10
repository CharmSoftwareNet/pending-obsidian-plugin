import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: ["src/task-filters.ts"],
  bundle: true,
  format: "esm",
  write: false,
});
const { groupVisibleTasks, readTaskFilter, tasksForView, localDay, smartViews, upcomingGroups } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`
);

const open = { id: "open", parent_id: null, stage_category: "open" };
const pending = { id: "pending", parent_id: "completed", stage_category: "pending" };
const completed = { id: "completed", parent_id: "open", stage_category: "done" };
const tasks = [open, completed, pending];

test("shows unfinished work by default, including Pending tasks", () => {
  assert.equal(readTaskFilter(undefined), "incomplete");
  assert.deepEqual([...groupVisibleTasks(tasks, "incomplete")], [[null, [open]], ["open", [pending]]]);
});

test("keeps completed subtasks reachable, even with their parent filtered out", () => {
  assert.deepEqual([...groupVisibleTasks(tasks, "completed")], [[null, [completed]]]);
  assert.deepEqual([...groupVisibleTasks(tasks, "all")], [
    [null, [open]], ["open", [completed]], ["completed", [pending]],
  ]);
});

test("treats a task with an unavailable parent as a top-level match", () => {
  assert.deepEqual([...groupVisibleTasks([pending], "incomplete")], [[null, [pending]]]);
  assert.equal(groupVisibleTasks([completed], "incomplete").size, 0);
});

const scheduled = [
  { ...open, id: "later", title: "Write", scheduled: { date: "2026-12-09" }, labels: [{ name: "Editorial" }] },
  { ...open, id: "due", title: "Read", scheduled: { date: "2026-12-08" }, assignee_id: "me", priority: 2 },
  { ...open, id: "late", title: "Check", scheduled: { date: "2026-12-07" }, container_id: "a", priority: 3 },
  { ...completed, id: "finished", title: "Archived", scheduled: { date: "2026-12-06" } },
  { ...open, id: "undated", title: "Plan", description: "Meeting agenda" },
];
const view = (id, search = "", sort = "manual") => tasksForView(
  scheduled, id, localDay(new Date(2026, 11, 8, 23, 59)), search, sort, new Map([["a", "Personal / Bills"]]),
).map((task) => task.id);

test("Today and Upcoming include overdue work without extra navigation items", () => {
  assert.deepEqual(Object.keys(smartViews), ["all", "today", "upcoming"]);
  assert.deepEqual(view("today"), ["due", "late"]);
  assert.deepEqual(view("upcoming"), ["later", "due", "late"]);
  assert.deepEqual(view("a"), ["late"]);
});

test("search includes tags, descriptions and list paths within the chosen view", () => {
  assert.deepEqual(view("all", " editorial "), ["later"]);
  assert.deepEqual(view("all", "AGENDA"), ["undated"]);
  assert.deepEqual(view("all", "bills"), ["late"]);
  assert.deepEqual(view("today", "bills"), ["late"]);
});

test("sorting preserves manual order on ties and puts undated tasks last", () => {
  assert.deepEqual(view("all", "", "scheduled"), ["finished", "late", "due", "later", "undated"]);
  assert.deepEqual(view("all", "", "priority"), ["late", "due", "later", "finished", "undated"]);
  assert.deepEqual(view("all", "", "title"), ["finished", "late", "undated", "due", "later"]);
  assert.equal(scheduled[0].id, "later");
});

test("Upcoming uses eight local dates, past-due work, and a later column", () => {
  const tasks = [...scheduled, { ...open, id: "future", scheduled: { date: "2026-12-16" } }];
  const lanes = upcomingGroups(tasks, "2026-12-08", "2026-12-08");
  assert.equal(lanes.length, 10);
  assert.deepEqual(lanes[0].tasks.map(t => t.id), ["late"]);
  assert.equal(lanes[1].tasks[0].id, "due");
  assert.equal(lanes[2].tasks[0].id, "later");
  assert.equal(lanes[8].date, "2026-12-15");
  assert.equal(lanes[9].tasks[0].id, "future");
});
