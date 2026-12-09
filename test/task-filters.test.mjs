import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: ["src/task-filters.ts"],
  bundle: true,
  format: "esm",
  write: false,
});
const { groupVisibleTasks, readTaskFilter } = await import(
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
