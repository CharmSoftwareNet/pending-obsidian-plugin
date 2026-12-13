import assert from "node:assert/strict";
import test from "node:test";
import { buildSync } from "esbuild";

const bundle = buildSync({
  stdin: { resolveDir: process.cwd(), contents: 'export { TaskEditor } from "./src/task-editor"; export { refreshTaskRows } from "./src/ui";' },
  bundle: true, external: ["obsidian"], format: "cjs", write: false,
});
class Modal {
  modalEl = { toggleClass() {}, addClass() {} };
  setTitle(title) { this.title = title; }
  close() { this.closed = true; this.onClose(); }
}
const mod = { exports: {} };
new Function("module", "require", bundle.outputFiles[0].text)(mod, () => ({ Modal, FuzzySuggestModal: class {} }));
const { TaskEditor, refreshTaskRows } = mod.exports;
const task = { id: "task", effective_role: "editor", title: "Read me", description: "From a note" };
const snapshot = { tasks: [task], capabilities: { device_id: "first", scopes: ["work:write"] } };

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

test("refresh preserves the original inline editor and its focus only while the task remains writable", t => {
  const original = globalThis.CSS;
  globalThis.CSS ??= { escape: value => value };
  t.after(() => { if (!original) delete globalThis.CSS; });
  const row = { dataset: { task: "task" } };
  const focused = { focus() { this.restored = true; } };
  const editor = { closest: () => row, contains: target => target === focused };
  for (const [scopes, expected] of [[["work:write"], true], [[], false]]) {
    let rendered = false, attached;
    focused.restored = false;
    const body = { appendChild(node) { attached = node; } };
    const root = { doc: { activeElement: focused }, querySelectorAll(selector) {
      if (selector === ".pending-inline-rename") return [editor];
      assert.equal(selector, '[data-task="task"]');
      return rendered ? [{ querySelector: () => body }] : [row];
    } };
    refreshTaskRows(root, { snapshot: { tasks: [task], capabilities: { scopes } } }, () => { rendered = true; });
    assert.ok(rendered);
    assert.equal(attached, expected ? editor : undefined);
    assert.equal(focused.restored, expected);
  }
});
