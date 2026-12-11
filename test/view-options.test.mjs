import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";

const mod = { exports: {} };
const { outputFiles } = buildSync({
  stdin: { contents: 'export * from "./src/view-groups"; export * from "./src/view-options"; export * from "./src/month"; export * from "./src/today-calendar";',
    resolveDir: process.cwd() },
  bundle: true, external: ["obsidian"], format: "cjs", write: false,
});
new Function("module", "require", outputFiles[0].text)(mod, () => ({ Modal: class {}, FuzzySuggestModal: class {} }));
const { groupTasks, groupChange, readOptions, periodDays, todayCalendar } = mod.exports;

const today = "2028-02-28";
const task = { id: "t", space_id: "s", version: 1, effective_role: "editor", stage_category: "open", occurrence_id: "occ",
  container_id: "L", scheduled: null, labels: [{ id: "1", name: "Design" }] };
const next = { ...task, id: "n", stage_category: "pending", priority: 3, assignee_id: "me", container_id: "M",
  scheduled: { date: "2028-02-29", time: "10:30:00", timezone: "UTC", duration_minutes: 45 },
  labels: [...task.labels, { id: "2", name: "Urgent" }] };
const done = { ...task, id: "d", stage_category: "done", scheduled: { date: "2028-02-26" }, labels: [] };
const paths = new Map([["L", "Home / Inbox"], ["M", "Business / Inbox"]]);
const snapshot = { capabilities: { scopes: ["work:write"], sponsor_actor_id: "me" }, tasks: [task, next, done],
  containers: ["L", "M"].map(id => ({ id, order: 1, container_type: "list", effective_role: "editor", space_id: "s" })) };
const groups = field => groupTasks(field, snapshot.tasks, today, today, false, paths, "me");

test("list layouts default to compact, preserving an explicitly expanded view", () => {
  for (const view of ["L", "folder", "all", "today", "upcoming"]) {
    assert.equal(readOptions(view, "list", null).compact, true);
    assert.equal(readOptions(view, "list", { fields: false }).compact, true);
    assert.equal(readOptions(view, "list", { compact: false }).compact, false);
    assert.equal(readOptions(view, "grid", {}).compact, false);
  }
});

test("Today is a fixed day calendar and Upcoming keeps its selected period", () => {
  assert.equal(readOptions("today", "calendar", { period: "month" }).period, "day");
  assert.equal(readOptions("upcoming", "calendar", null).period, "month");
  assert.equal(readOptions("upcoming", "calendar", { period: "week" }).period, "week");
});

test("Grid and Kanban retain their own defaults and Upcoming Board always groups by date", () => {
  assert.equal(readOptions("L", "grid", null).group, "none");
  assert.equal(readOptions("L", "kanban", { group: "none" }).group, "status");
  assert.equal(readOptions("upcoming", "kanban", { group: "tags" }).group, "scheduled_date");
  assert.equal(readOptions("upcoming", "grid", { group: "tags" }).group, "tags");
  assert.equal(readOptions("today", "kanban", { group: "priority" }).group, "priority");
  assert.equal(readOptions("L", "grid", { group: "constructor", zoom: 500 }).zoom, 100);
  assert.equal(readOptions("L", "grid", { group: "constructor" }).group, "none");
});

test("Today places untimed tasks in All day and timed tasks in their hourly cells in time order", () => {
  const node = (props = {}) => ({
    ...props, children: [], getBoundingClientRect: () => ({ top: 0 }),
    createEl(tag, options = {}) {
      const child = node({ tag, ...options, parentElement: this });
      this.children.push(child);
      return child;
    },
    createDiv(props) { return this.createEl("div", props); },
    createSpan(props) { return this.createEl("span", props); },
  });
  const root = node(), placed = [];
  todayCalendar(root, today, [{ ...next, scheduled: { ...next.scheduled, date: today } }, { ...next, id: "all-day", scheduled: { date: today } },
    { ...next, id: "early", scheduled: { date: today, time: "10:15:00" } }],
    (event, task) => placed.push([event.parentElement.parentElement, task.id]));
  const [, allDay, hours] = root.children;
  assert.equal(hours.children.length, 24);
  assert.deepEqual(placed.map(([row, id]) => [row === allDay ? "All day" : hours.children.indexOf(row), id]),
    [["All day", "all-day"], [10, "early"], [10, "n"]]);
});

test("groupings keep all tasks, duplicate names use paths, tags can appear in multiple groups", () => {
  for (const field of ["status", "list", "assignee", "priority", "scheduled_date", "none"]) {
    assert.deepEqual(groups(field).flatMap(g => g.tasks.map(t => t.id)).sort(), ["d", "n", "t"]);
  }
  assert.deepEqual(groups("tags").map(g => [g.name, g.tasks.length]), [["Design", 2], ["Urgent", 1], ["Untagged", 1]]);
  assert.deepEqual(groups("list").map(g => g.name), [...paths.values()]);
  assert.deepEqual(groups("assignee").map(g => g.name), ["Unassigned", "Me"]);
  assert.equal(groups("scheduled_date").filter(g => g.value).length, 7);
  assert.equal(groups("scheduled_date").find(g => g.name === "Completed earlier").tasks[0], done);
});

test("group changes preserve dates, existing labels and expected values, with no invalid drop targets", () => {
  const change = (key, value, source = task) => groupChange(key, groups(key).find(g => g.value === value), source, snapshot);
  assert.deepEqual(change("priority", "3").expected_fields, { priority: 0 });
  assert.deepEqual(change("priority", "3").patch, { priority: 3 });
  assert.equal(change("priority", "0"), undefined);
  assert.equal(change("assignee", "me").patch.assignee_id, "me");
  assert.equal(change("list", "M").patch.container_id, "M");
  assert.equal(change("list", "M", { ...task, parent_id: "parent" }), undefined);
  assert.deepEqual(change("tags", "Urgent").patch.labels, next.labels);
  assert.equal(change("tags", ""), undefined);
  assert.equal(change("scheduled_date", today).patch.scheduled.date, today);
  assert.deepEqual(change("scheduled_date", today, next).patch.scheduled, { ...next.scheduled, date: today });
  assert.equal(change("scheduled_date", "", next).patch.scheduled, null);
  assert.equal(change("scheduled_date", "", { ...next, recurrence: {} }), undefined);
  assert.equal(change("priority", "3", { ...task, effective_role: "viewer" }), undefined);
});

test("calendar periods cross leap day, month and year boundaries", () => {
  assert.deepEqual(periodDays(today, "day"), [today]);
  assert.deepEqual(periodDays(today, "three-days"), [today, "2028-02-29", "2028-03-01"]);
  const week = periodDays("2026-12-31", "week");
  assert.equal(week.length, 7);
  assert.equal(week[0], "2026-12-27");
  assert.equal(week[6], "2027-01-02");
  assert.ok(periodDays(today, "month").includes("2028-02-29"));
});
