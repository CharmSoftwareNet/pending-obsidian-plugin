import assert from "node:assert/strict";
import test from "node:test";
import { buildSync } from "esbuild";

const bundle = buildSync({
  stdin: { resolveDir: process.cwd(), contents: 'export { TaskEditor, TaskForm } from "./src/task-editor"; export { refreshTaskRows } from "./src/ui"; export { EmbedPicker } from "./src/embed";' },
  bundle: true, external: ["obsidian"], format: "cjs", write: false,
});
class Modal {
  modalEl = { toggleClass() {}, addClass() {} };
  setTitle(title) { this.title = title; }
  close() { this.closed = true; this.onClose(); }
}
const mod = { exports: {} };
class FuzzySuggestModal extends Modal {
  inputEl = new EventTarget();
  setPlaceholder() {}
  onOpen() {}
  onClose() {}
}
new Function("module", "require", bundle.outputFiles[0].text)(mod, () => ({ Modal, FuzzySuggestModal, MarkdownRenderChild: class {} }));
const { TaskEditor, TaskForm, refreshTaskRows, EmbedPicker } = mod.exports;
const task = { id: "task", effective_role: "editor", title: "Read me", description: "From a note" };
const snapshot = { tasks: [task], capabilities: { device_id: "first", scopes: ["work:write"] } };

test("open reference pickers discard revoked choices and reject queued selections", () => {
  const list = { id: "list", name: "Old list", container_type: "list", parent_id: null, order: 1 };
  for (const inline of [true, false]) {
    const listeners = new Set();
    const store = { snapshot: { ...snapshot, containers: [list] },
      subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
    const selected = [];
    const picker = new EmbedPicker({}, store, item => selected.push(item), inline);
    picker.onOpen();
    const previous = picker.getItems();
    assert.ok(previous.some(item => item.id === task.id));
    assert.equal(previous.some(item => item.id === list.id), !inline);
    store.snapshot = { ...store.snapshot, containers: [], tasks: [{ id: "other", title: "Remaining" }] };
    for (const notify of listeners) notify();
    assert.ok(picker.getItems().every(item => item.id !== task.id && item.id !== list.id));
    for (const item of previous) picker.onChooseItem(item);
    const remaining = picker.getItems().find(item => item.id === "other");
    picker.onChooseItem(remaining);
    store.snapshot = null;
    for (const notify of listeners) notify();
    assert.deepEqual(picker.getItems(), []);
    picker.onChooseItem(remaining);
    assert.deepEqual(selected, [remaining]);
    assert.ok(picker.closed);
    assert.equal(listeners.size, 0);
  }
});

test("readonly task dialogs show details, and close if the account changes", () => {
  for (const caps of [["work:read"], []]) {
    let notify, removed = false;
    const store = { snapshot: { ...snapshot, capabilities: { device_id: "first", scopes: caps } },
      taskUrl: () => "https://pending.win/app/tasks/task/", subscribe(fn) { notify = fn; return () => { removed = true; }; } };
    const dialog = new TaskEditor({}, store, store.snapshot, { task }, { closest: () => null });
    const elements = [];
    dialog.contentEl = { empty() { elements.length = 0; }, createDiv() {
      return { createEl(tag, options) { elements.push([tag, options.text]); } };
    } };
    dialog.onOpen();
    assert.equal(dialog.title, "Task details");
    assert.deepEqual(elements, [["h3", task.title], ["p", task.description], ["a", "Open in Pending"]]);
    store.snapshot = { ...snapshot, capabilities: { device_id: "second", scopes: caps } };
    notify();
    assert.ok(removed && dialog.closed);
  }
});

test("a mounted note editor survives an outage, but loses access on a confirmed downgrade", t => {
  let notify, mounts = 0, cleared = 0, offline;
  const store = { snapshot, offline: false, subscribe(fn) { notify = fn; return () => {}; },
    taskUrl: () => "https://pending.win/app/tasks/task/" };
  t.mock.method(TaskForm.prototype, "mount", function() {
    mounts++;
    this.dirty = true;
    this.updateActions = () => { offline = store.offline; };
  });
  const dialog = new TaskEditor({}, store, snapshot, { task }, { closest: () => null });
  dialog.contentEl = { empty() { cleared++; }, createDiv: () => ({ createEl() {} }) };
  dialog.onOpen();
  const readonly = { ...snapshot, capabilities: { ...snapshot.capabilities, scopes: [] } };
  for (const disconnected of [true, false]) {
    store.offline = disconnected;
    store.snapshot = disconnected ? readonly : snapshot;
    notify();
    assert.equal(offline, disconnected);
    assert.equal(cleared, 0);
    assert.equal(mounts, 1);
  }
  store.snapshot = readonly;
  notify();
  assert.equal(cleared, 1);
  assert.equal(dialog.title, "Task details");
});

test("refresh preserves inline edits during an outage and discards them when access changes", t => {
  const original = globalThis.CSS;
  globalThis.CSS ??= { escape: value => value };
  t.after(() => { if (!original) delete globalThis.CSS; });
  const row = { dataset: { task: "task" } };
  const focused = { focus() { this.restored = true; } };
  const save = {};
  const editor = { dataset: { device: "key" }, querySelector: () => save, closest: () => row, contains: target => target === focused };
  for (const [scopes, offline, device_id, expected] of [
    [["work:write"], false, "key", true], [[], true, "key", true], [[], false, "key", false], [[], true, "other", false],
  ]) {
    let rendered = false, attached;
    focused.restored = false;
    const body = { appendChild(node) { attached = node; } };
    const root = { doc: { activeElement: focused }, querySelectorAll(selector) {
      if (selector === ".pending-inline-rename") return [editor];
      assert.equal(selector, '[data-task="task"]');
      return rendered ? [{ querySelector: () => body }] : [row];
    } };
    refreshTaskRows(root, { offline, snapshot: { tasks: [task], capabilities: { scopes, device_id } } }, () => { rendered = true; });
    assert.ok(rendered);
    assert.equal(attached, expected ? editor : undefined);
    assert.equal(focused.restored, expected);
    if (attached) assert.equal(save.disabled, offline);
  }
});
