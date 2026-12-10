import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  stdin: { contents: 'export * from "./src/list-actions"; export * from "./src/month"; export * from "./src/api"', resolveDir: process.cwd() },
  bundle: true, external: ["obsidian"], format: "cjs", write: false,
});
const mod = { exports: {} };
const obsidian = {};
new Function("module", "require", outputFiles[0].text)(mod, () => obsidian);
const { creation, moveToList, changeStage, monthDays, shiftMonth } = mod.exports;
const root = { id: "root", parent_id: null, space_id: "space", effective_role: "owner", workflow_id: "workflow",
  container_type: "list", order: 1 };
const list = { ...root, id: "list", parent_id: root.id, order: 2 };
const folder = { ...list, id: "folder", container_type: "folder", order: 3 };
const snapshot = { capabilities: { scopes: ["work:write"] }, containers: [root, list, folder], tasks: [] };
const task = { id: "task", title: " Original ", parent_id: "parent", container_id: "old", space_id: root.space_id,
  workflow_id: root.workflow_id, effective_role: "editor", version: 8, stage_id: "open", stage_category: "open",
  occurrence_id: "occurrence" };
const stages = ["open", "pending", "done"].map((category) => ({ category, id: category, workflow_id: root.workflow_id }));

test("creation targets the real workspace anchor or folder, never a normal list", () => {
  for (const parent of [root, folder]) for (const kind of ["folder", "list"]) {
    const command = creation(snapshot, parent, kind, " Work ", "new-id");
    assert.deepEqual(command.patch, { name: "Work", parent_id: parent.id, container_type: kind });
    assert.equal(command.base_version, null);
    assert.equal(command.entity_id, "new-id");
  }
  assert.throws(() => creation(snapshot, list, "list", "Work", "id"));
  assert.throws(() => creation(snapshot, folder, "list", "  ", "id"));
  assert.throws(() => creation(snapshot, { ...folder, effective_role: "viewer" }, "folder", "A", "id"));
});

test("sidebar drops detach a subtask and use its version without changing other fields", () => {
  assert.deepEqual(moveToList(snapshot, task, list), { type: "task.move", base_version: 8,
    entity_id: task.id, space_id: root.space_id, expected_fields: {}, patch: { parent_id: null, container_id: list.id } });
  for (const invalid of [root, folder, { ...list, workflow_id: "other" }, { ...list, space_id: "other" },
    { ...list, effective_role: "viewer" }, { ...list, id: "old" }]) {
    assert.throws(() => moveToList(snapshot, task, invalid));
  }
  assert.throws(() => moveToList({ ...snapshot, capabilities: { scopes: [] } }, task, list));
});

test("board moves preserve the occurrence, increment versions, and never edit task content", () => {
  const done = { ...task, stage_id: "done", stage_category: "done" };
  assert.deepEqual(changeStage(task, stages[0], stages), []);
  const complete = changeStage(task, stages[2], stages);
  assert.equal(complete.length, 1);
  assert.equal(complete[0].type, "task.complete");
  assert.deepEqual(complete[0].patch, { occurrence_id: "occurrence", cascade: false, descendants: [] });
  const reopen = changeStage(done, stages[1], stages);
  assert.deepEqual(reopen.map((m) => [m.type, m.base_version]), [["task.reopen", 8], ["task.stage", 9]]);
  for (const protectedTask of [{ ...task, recurrence: {} }, { ...task, turn_taking: true }])
    assert.throws(() => changeStage(protectedTask, stages[2], stages));
});

test("months contain whole local weeks, leap days and year boundaries", () => {
  assert.equal(shiftMonth("2026-12-31", 1), "2027-01-01");
  assert.equal(shiftMonth("2026-01-31", -1), "2025-12-01");
  assert.ok(monthDays("2028-02-10").includes("2028-02-29"));
  for (const month of ["2026-02-01", "2026-03-18", "2026-11-30", "2027-05-01"]) {
    const days = monthDays(month);
    assert.equal(days.length % 7, 0);
    assert.equal(new Set(days).size, days.length);
    assert.equal(new Date(days[0] + "T12:00:00").getDay(), 0);
    assert.equal(new Date(days.at(-1) + "T12:00:00").getDay(), 6);
    assert.ok(days.includes(month));
  }
});

test("comment pages keep only the opened task's live discussion in chronological order", async () => {
  const paths = [];
  obsidian.requestUrl = async ({ url }) => {
    paths.push(url);
    const first = { task_id: "a", created_at: "2026-12-01", body: "First" };
    return { status: 200, json: paths.length === 1 ? {
      records: [{ ...first, task_id: "b" }, { ...first, deleted_at: "2026-12-02" },
        { ...first, created_at: "2026-12-03", body: "Second" }], next_cursor: "page/2",
    } : { records: [first], next_cursor: null } };
  };
  const api = new mod.exports.PendingApi("http://localhost:8000", "fixture");
  assert.deepEqual((await api.comments("a")).map((item) => item.body), ["First", "Second"]);
  assert.equal(paths.length, 2);
  assert.ok(paths[1].endsWith("/comments?cursor=page%2F2"));
});

test("explorer uses edge insertion, folder centers and the real root", () => {
  const place = (source, target, y) => mod.exports.treePlacement(snapshot, source, target, y, new Set([root.id]));
  assert.deepEqual(place(list, folder, .1).command.patch, { parent_id: root.id, before_id: folder.id });
  assert.deepEqual(place(list, folder, .9).command.patch, { parent_id: root.id, after_id: folder.id });
  assert.deepEqual(place(list, folder, .5).command.patch, { parent_id: folder.id });
  assert.deepEqual(place(folder, root, .5).command.patch, { parent_id: root.id });
  assert.equal(place(folder, { ...list, parent_id: folder.id }, .1), undefined);
  assert.equal(place(folder, folder, .5), undefined);
  assert.equal(place({ ...list, is_scratch: true }, folder, .5), undefined);
  assert.equal(place(list, { ...folder, effective_role: "viewer" }, .5), undefined);
  assert.equal(place(list, { ...folder, space_id: "other" }, .5), undefined);
});
