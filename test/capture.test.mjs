import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";

const mod = { exports: {} };
const { outputFiles } = buildSync({
  stdin: { contents: 'export * from "./src/appearance";export * from "./src/capture";export * from "./src/quick-add";',
    resolveDir: process.cwd() },
  bundle: true, external: ["obsidian"], format: "cjs", write: false,
});
class Picker { setPlaceholder() {} }
new Function("module", "require", outputFiles[0].text)(mod, () => ({ FuzzySuggestModal: Picker, Modal: class {} }));
const { Appearance, readAppearance, capturePlan, defaultDestination, captureLists, ListPicker } = mod.exports;

const container = (id, parent_id, order, extra) => ({
  id, name: id, parent_id, order, space_id: "space", container_type: "list", effective_role: "owner", ...extra,
});
const snapshot = {
  capabilities: { scopes: ["work:write"], sponsor_actor_id: "me" }, tasks: [],
  containers: [container("Root", null, 0), container("Zebra", "Root", 1),
    container("Scratch", "Root", 2, { is_scratch: true }),
    container("Business", "Root", 3, { container_type: "folder" }),
    container("Read only", "Business", 4, { effective_role: "viewer" }),
    container("Bugs", "Business", 5, { effective_role: "editor" })],
};
const draft = { newId: "task", newOccurrenceId: "occ", listId: "Bugs", title: "  Follow up  ",
  date: "2027-04-20", time: "14:30", priority: 3, assigneeId: "me" };

test("capture follows writable lists and folders and prefers Scratch in general views", () => {
  assert.equal(defaultDestination(snapshot, "Zebra").id, "Zebra");
  assert.equal(defaultDestination(snapshot, "Business").id, "Bugs");
  for (const id of ["all", "today", "upcoming", "Read only"]) assert.equal(defaultDestination(snapshot, id).id, "Scratch");
  assert.equal(defaultDestination({ ...snapshot, capabilities: { scopes: [] } }), undefined);
});

test("the optional destination picker sorts by full path and excludes inaccessible lists and the workspace root", () => {
  const { lists, paths } = captureLists(snapshot);
  const picker = new ListPicker({}, lists, paths, () => {});
  assert.deepEqual(picker.getItems().map(item => picker.getItemText(item)), ["Business / Bugs", "Scratch", "Zebra"]);
});

test("capture creates the title, schedule, priority and assignment in one command", () => {
  const commands = capturePlan(snapshot, draft);
  assert.equal(commands.length, 1);
  const [command] = commands;
  assert.equal(command.type, "task.create");
  assert.equal(command.entity_id, "task");
  assert.equal(command.patch.occurrence_id, "occ");
  assert.equal(command.patch.title, "Follow up");
  assert.equal(command.patch.assignee_id, "me");
  assert.equal(command.patch.priority, 3);
  assert.equal(command.patch.scheduled.time, "14:30:00");
  assert.equal(command.patch.scheduled.date, draft.date);
  assert.ok(command.patch.scheduled.timezone);
  const [simple] = capturePlan(snapshot, { ...draft, date: "", time: "", assigneeId: null });
  assert.equal(simple.patch.scheduled, undefined);
  assert.equal(simple.patch.assignee_id, undefined);
});

test("capture checks permissions again at submission and never silently changes lists", () => {
  for (const listId of ["Read only", "Root", "Removed", "Business"]) {
    assert.throws(() => capturePlan(snapshot, { ...draft, listId }), /list you can edit/);
  }
  assert.throws(() => capturePlan(snapshot, { ...draft, title: " " }), /task title/);
  assert.throws(() => capturePlan(snapshot, { ...draft, date: "" }), /date/);
  assert.throws(() => capturePlan(snapshot, { ...draft, assigneeId: "someone-else" }), /assignee/);
});

test("old settings keep Pending defaults and workspace and note themes update independently in place", () => {
  const appearance = new Appearance();
  const root = () => ({ toggleClass(key, value) { this[key] = value; }, removeClass(key) { delete this[key]; } });
  const workspace = root(), embed = root();
  appearance.bind(workspace, "workspace");
  const detach = appearance.bind(embed, "embeds");
  assert.deepEqual(readAppearance({ origin: "https://example.org" }), { workspace: "pending", embeds: "pending" });
  appearance.update(readAppearance({ embeds: "obsidian" }));
  assert.equal(embed["pending-native"], true);
  assert.equal(workspace["pending-native"], false);
  detach();
  appearance.update(readAppearance({ workspace: "obsidian" }));
  assert.equal(workspace["pending-native"], true);
  assert.equal(embed["pending-native"], undefined);
});
