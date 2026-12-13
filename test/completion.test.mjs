import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";

const bundled = buildSync({
  entryPoints: ["src/completion.ts"], bundle: true, external: ["obsidian"], format: "cjs", write: false,
}).outputFiles[0].text;

const daily = {
  title: "Daily task", id: "task", occurrence_id: "current", space_id: "space", version: 4,
  stage_category: "open", recurrence: { timezone: "America/New_York" }, scheduled: { date: "2020-01-01" },
};

function fixture(task = daily, writable = true) {
  const notices = [], writes = [], events = {}, mod = { exports: {} };
  class Modal { open() { this.onClose(); } }
  class Notice { constructor(message) { notices.push(message); } }
  new Function("module", "require", bundled)(mod, () => ({ Modal, Notice }));
  const input = { isConnected: true, addEventListener(name, handler) { events[name] = handler; } };
  const store = {
    snapshot: { tasks: [task], capabilities: {} },
    async mutate(command) {
      writes.push(command);
      this.snapshot.tasks = [{ ...task, occurrence_id: "next", scheduled: { date: "2020-01-02" } }];
      input.isConnected = false;
    },
  };
  mod.exports.completionCheckbox({ createEl: () => input }, task, writable, store, {});
  return { input, events, store, writes, notices, earlyOccurrence: mod.exports.earlyOccurrence };
}

test("a repeating checkbox completes only the current occurrence and reports the next one", async () => {
  const { input, events, writes, notices } = fixture();
  assert.equal(input.disabled, false);
  await Promise.all([events.change(), events.change()]);
  assert.deepEqual(writes, [{
    type: "task.complete", entity_id: "task", space_id: "space", base_version: 4,
    expected_fields: {}, patch: { occurrence_id: "current", cascade: false, descendants: [] },
  }]);
  assert.match(notices[0], /Occurrence completed.*Next scheduled/);
});

test("early completion uses the original occurrence day in its local timezone", () => {
  const { earlyOccurrence } = fixture();
  const task = { ...daily, recurrence_slot: { date: "2026-01-02" } };
  assert.equal(earlyOccurrence(task, new Date("2026-01-02T04:59:00Z")), "2026-01-02");
  assert.equal(earlyOccurrence(task, new Date("2026-01-02T05:00:00Z")), undefined);
});

test("dismissing early completion restores the checkbox without a write", async () => {
  const { input, events, writes } = fixture({ ...daily, scheduled: { date: "2999-01-01" } });
  input.checked = true;
  await events.change();
  assert.equal(input.checked, false);
  assert.equal(input.disabled, false);
  assert.equal(writes.length, 0);
});

test("read-only and turn-taking tasks stay protected", async () => {
  for (const { input, events, writes } of [fixture(daily, false), fixture({ ...daily, turn_taking: true })]) {
    assert.equal(input.disabled, true);
    await events.change();
    assert.equal(writes.length, 0);
  }
});

test("ordinary tasks can reopen and failed saves restore the previous state", async () => {
  const { input, events, store, notices, writes } = fixture({ ...daily, recurrence: null, stage_category: "done" });
  const save = store.mutate;
  store.mutate = async () => { throw new Error("Write failed"); };
  input.checked = false;
  await events.change();
  assert.equal(input.checked, true);
  assert.equal(input.disabled, false);
  assert.deepEqual(notices, ["Write failed"]);
  store.mutate = save;
  await events.change();
  assert.equal(writes[0].type, "task.reopen");
});
