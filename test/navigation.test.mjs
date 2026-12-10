import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: ["src/navigation.ts"],
  bundle: true,
  format: "esm",
  write: false,
});
const { workspaceNavigation, folderContents } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`
);

const workspace = { id: "workspace", parent_id: null, container_type: "list", order: -1 };
const folder = { id: "folder", parent_id: workspace.id, container_type: "folder", order: 1 };
const scratch = { id: "scratch", parent_id: workspace.id, container_type: "list", order: 0 };
const nestedList = { id: "nested", parent_id: folder.id, container_type: "list", order: "9007199254740993" };

test("promotes folders and lists under an empty Pending workspace root", () => {
  const result = workspaceNavigation({ containers: [workspace, nestedList, folder, scratch], tasks: [] });

  assert.deepEqual(result.containers, [
    { ...scratch, parent_id: null },
    { ...folder, parent_id: null },
    nestedList,
  ]);
  assert.deepEqual(result.workspaceRoots, new Set([workspace.id]));
  assert.equal(folder.parent_id, workspace.id);
});

test("keeps direct workspace tasks reachable without swallowing child lists", () => {
  const result = workspaceNavigation({
    containers: [workspace, scratch],
    tasks: [{ container_id: workspace.id }],
  });

  assert.deepEqual(result.containers, [workspace, { ...scratch, parent_id: null }]);
  assert.deepEqual(result.listsWithTasks, new Set([workspace.id]));
});

test("preserves standalone lists and folders returned by narrowly scoped keys", () => {
  const namedWorkspace = { id: "shared-list", name: "Workspace", parent_id: null, container_type: "list", order: 0 };
  const scopedFolder = { ...folder, parent_id: null };
  const result = workspaceNavigation({ containers: [scopedFolder, nestedList, namedWorkspace], tasks: [] });

  assert.deepEqual(result.containers, [namedWorkspace, scopedFolder, nestedList]);
  assert.equal(result.workspaceRoots.size, 0);
});

test("folder scope preserves nested order, empty folders and excludes other branches", () => {
  const child = { ...folder, id: "child", parent_id: folder.id };
  const sub = { ...nestedList, id: "sub", parent_id: child.id };
  const empty = { ...child, id: "empty", order: 5 };
  const rows = folderContents([scratch, nestedList, empty, child, sub, folder], folder);
  assert.deepEqual(rows.map(({ item, depth }) => [item.id, depth]),
    [["folder", 0], ["child", 1], ["sub", 2], ["empty", 1], ["nested", 1]]);
});
