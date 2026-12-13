import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";

const mod = { exports: {} };
const { outputFiles } = buildSync({
  stdin: { resolveDir: process.cwd(), contents: ["references", "offline", "source-notes", "store", "api", "forecasts", "priority"]
    .map(name => 'export * from "./src/' + name + '";').join("\n") },
  bundle: true, external: ["obsidian"], format: "cjs", write: false,
});
let request;
new Function("module", "require", outputFiles[0].text)(mod, () => ({ requestUrl: options => request(options) }));
const { parseReference, markdownReference, queryTasks, inlineId, inlineReference, linkSource, updateSources,
  sourceNote, OfflineCache, PendingStore, canWrite, lookahead, previewRequest, futureDates, priorityMark } = mod.exports;
const id = "019abcde-1111-2222-3333-444455556666";
const scheduled = { date: "2026-11-03", time: "08:00:00", timezone: "America/New_York" };
const task = { id, title: "Book a room", container_id: id, priority: 3, stage_category: "open",
  scheduled, labels: [{ name: "Team" }], effective_role: "editor", recurrence: { mode: "calendar", timezone: "UTC" } };
const data = { tasks: [task], containers: [], capabilities: { scopes: ["work:write"] } };
const local = () => ({ loadLocalStorage() { return this.value; }, saveLocalStorage(key, value) { this.value = value; } });

test("existing references, inline mentions and smart views round-trip without accepting malformed filters", () => {
  for (const ref of [{ type: "list", id }, { type: "task", id },
    { type: "view", id: "today", priority: 0, status: "completed", tag: "Team", search: "a:b", list: id }]) {
    assert.deepEqual(parseReference(markdownReference(ref).split("\n").slice(1, -1).join("\n")), ref);
  }
  for (const invalid of ["view: constructor", "view: all\npriority: urgent", "view: all\ntag: a\ntag: b",
    "task: " + id + "\nview: today", "view: today\nlist: missing", "view: all\nother: hi"])
    assert.equal(parseReference(invalid), null);
  assert.equal(inlineId(inlineReference(id).slice(1, -1)), id);
  assert.equal(inlineId("pending:" + id + "/"), null);
});

test("smart embeds share Pending overdue rules and intersect list, priority, tag and search", () => {
  const tasks = [task, { ...task, stage_category: "done" }, { ...task, priority: 1 },
    { ...task, container_id: "other" }, { ...task, labels: [] }, { ...task, title: "Buy milk" },
    { ...task, scheduled: { date: "2026-11-09" } }];
  const query = parseReference("view: today\npriority: high\nlist: " + id + "\ntag: team\nsearch: room");
  assert.deepEqual(queryTasks(tasks, query, new Map(), "2026-11-04"), [task]);
  assert.deepEqual(queryTasks(tasks, { ...query, id: "upcoming" }, new Map(), "2026-11-04"), [task, tasks[6]]);
});

test("source links stay local, follow folder renames and clear on deletion", () => {
  let opened;
  const app = { ...local(), vault: { getFileByPath: path => ({ path }) },
    workspace: { getLeaf: () => ({ openFile: async file => { opened = file.path; } }) } };
  const store = { taskUrl: key => "https://pending.win/" + key };
  linkSource(app, store, id, "Updates/Call.md");
  updateSources(app, "Updates", { path: "Meetings" });
  sourceNote(app, store, id)();
  assert.equal(opened, "Meetings/Call.md");
  assert.equal(sourceNote(app, { taskUrl: () => "http://localhost/" + id }, id), null);
  updateSources(app, "Meetings/Call.md");
  assert.equal(sourceNote(app, store, id), null);
});

test("offline snapshots are encrypted, bound to the connection and invalidated on clear", async () => {
  const app = local(), cache = new OfflineCache(app);
  await cache.save("origin\\key", data);
  assert.ok(!app.value.includes(task.title));
  assert.deepEqual(await cache.read("origin\\key"), data);
  assert.equal(await cache.read("other"), null);
  const writing = cache.save("origin\\key", data);
  cache.clear();
  await writing;
  assert.equal(app.value, null);
});

test("offline fallback prevents edits, recovers on focus and purges revoked access", async () => {
  const app = local(), store = new PendingStore();
  store.cache = new OfflineCache(app);
  store.configure("https://pending.win", "key");
  await store.cache.save("https://pending.win\nkey", data);
  store.subscribe(() => {});
  request = () => { throw new Error("offline"); };
  await store.refresh();
  assert.equal(canWrite(store.snapshot, task), false);
  await assert.rejects(store.mutate({}), /Reconnect/);
  request = ({ url }) => ({ status: 200, json: url.endsWith("capabilities") ? data.capabilities :
    { records: url.endsWith("tasks") ? data.tasks : [] } });
  await store.refreshIfActive();
  assert.equal(canWrite(store.snapshot, task), true);
  request = () => ({ status: 403, json: {} });
  await store.refreshIfActive();
  assert.equal(store.snapshot, null);
  assert.equal(app.value, null);
});

for (const status of [401, 403]) {
  for (const denialFirst of [true, false]) {
    test(`a ${status} received ${denialFirst ? "before" : "after"} an outage clears visible and saved tasks`, async () => {
      const app = local(), store = new PendingStore();
      store.configure("https://pending.win", "key");
      store.cache = new OfflineCache(app);
      await store.cache.save("https://pending.win\nkey", data);
      store.snapshot = data;
      const seen = [];
      store.subscribe(() => seen.push(store.snapshot));

      const outage = Promise.withResolvers(), denial = Promise.withResolvers(), slow = Promise.withResolvers();
      request = ({ url }) => {
        if (url.endsWith("capabilities")) return outage.promise;
        if (url.endsWith("containers")) return slow.promise;
        if (url.endsWith("tasks")) return { status: 200, json: { records: [task], next_cursor: "next" } };
        assert.ok(url.endsWith("tasks?cursor=next"));
        return denial.promise;
      };
      const refreshing = store.refresh(true);
      const fail = () => status === 401 ? outage.reject(new Error("offline")) : outage.resolve({ status: 503, json: {} });
      if (!denialFirst) {
        fail();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(store.offline, false);
      }
      denial.resolve({ status, json: { user_message: "Access denied" } });
      await new Promise(resolve => setImmediate(resolve));
      // Even a pending sibling or a successful earlier page cannot delay the purge.
      assert.equal(store.snapshot, null);
      assert.deepEqual(seen, [null]);
      assert.equal(app.value, null);
      assert.equal(store.error, "Access denied");
      if (denialFirst) fail();
      slow.resolve({ status: 200, json: { records: [] } });
      await refreshing;
      assert.equal(store.offline, false);
      assert.equal(store.snapshot, null);

      const reopened = new PendingStore();
      reopened.configure("https://pending.win", "key");
      reopened.cache = new OfflineCache(app);
      request = () => { throw new Error("still offline"); };
      await reopened.refresh();
      assert.equal(reopened.snapshot, null);
    });
  }
}

test("forecasts use the saved rule, skip completed and current rows and reuse server results", async () => {
  const store = new PendingStore();
  store.configure("https://pending.win", "key");
  store.snapshot = data;
  const next = [{ ...scheduled, current: true }, { date: "2026-11-04", time: null }];
  let calls = 0;
  request = ({ url, body }) => {
    calls++;
    assert.ok(url.endsWith("/api/v1/recurrence/preview"));
    assert.deepEqual(JSON.parse(body), { task_id: id, recurrence: task.recurrence, date: scheduled.date,
      time: scheduled.time, current_timezone: scheduled.timezone, timezone: "UTC", count: 100 });
    return { status: 200, json: { next } };
  };
  assert.equal(previewRequest({ ...task, stage_category: "done" }), null);
  assert.deepEqual(await store.forecasts(task), [{ ...next[1], estimated: false }]);
  await store.forecasts(task);
  assert.equal(calls, 1);
  assert.equal(futureDates({ next }, { ...task, recurrence: { mode: "completion" } })[0].estimated, true);
});

test("use server lookahead only when the current slot still matches and covers the requested period", () => {
  const saved = { ...task, recurrence_slot: scheduled, recurrence_next: [{ date: "2026-11-04", time: null }] };
  assert.equal(lookahead(saved, "2026-11-04", false, "2026-11-03").length, 1);
  assert.equal(lookahead(saved, "2026-11-05", false, "2026-11-03"), null);
  assert.equal(lookahead(saved, "2026-11-05", true, "2026-11-03").length, 1);
  assert.equal(lookahead(saved, "2026-11-04", false, "2026-11-04"), null);
  assert.equal(lookahead({ ...saved, recurrence_slot: { date: "2026-11-01" } }, "2026-11-04", false, "2026-11-03"), null);
});

test("priority markers match the web app bolt counts", () => {
  for (let level = 0; level <= 3; level++) {
    let bolts = 0;
    const host = { dataset: {}, addClass() {}, empty() {}, setAttribute() {},
      createSvg() { return { createSvg() { bolts++; } }; } };
    priorityMark(host, level);
    assert.equal(bolts, Math.max(1, level));
    assert.equal(host.dataset.level, String(level));
  }
});

test("recover a lost acknowledgement after closing capture without sending a second create", async () => {
  const store = new PendingStore();
  const command = { type: "task.create", space_id: "space", entity_id: id, patch: { title: "Capture" } };
  const bodies = [];
  let reachable = false;
  store.configure("https://pending.win", "key");
  request = ({ url, body }) => {
    if (!body) return { status: 200, json: url.endsWith("capabilities") ? data.capabilities : { records: [] } };
    bodies.push(body);
    if (!reachable) throw new Error("Response lost");
    return { status: 200, json: { outcomes: [{ status: "duplicate", changes: [] }] } };
  };
  await store.refresh();
  await assert.rejects(store.mutate(command), /Retry/);
  const receipt = store.unconfirmedId;
  assert.ok(receipt);
  await assert.rejects(store.mutate({ ...command, entity_id: "reopened" }), /Retry previous save/);
  reachable = true;
  await store.retrySave(receipt);
  assert.deepEqual(bodies, [bodies[0], bodies[0], bodies[0]]);
  assert.equal(store.unconfirmedId, undefined);
  await assert.rejects(store.retrySave(receipt), /no longer/);
  await store.mutate({ ...command, entity_id: "next" });
  assert.equal(bodies.length, 4);
  assert.notEqual(bodies[3], bodies[0]);
});

test("a connection switch clears visible data and reads the new key while the old save is in flight", async () => {
  const store = new PendingStore();
  const first = Promise.withResolvers(), second = Promise.withResolvers();
  const called = [], views = [];
  request = async ({ headers, body, url }) => {
    const name = headers.Authorization.slice(7);
    if (body) {
      called.push(name);
      return (name === "old" ? first : second).promise;
    }
    return { status: 200, json: url.endsWith("capabilities") ? { ...data.capabilities, device_id: name }
      : { records: url.endsWith("tasks") ? [{ ...task, title: name }] : [] } };
  };
  store.subscribe(() => views.push(store.snapshot?.tasks[0]?.title ?? null));
  store.configure("https://pending.win", "old");
  await store.refresh();
  const oldSave = store.mutate({});
  await new Promise(setImmediate);
  store.configure("https://pending.win", "new");
  assert.equal(views.at(-1), null);
  await store.refresh();
  assert.equal(views.at(-1), "new");
  const newSave = store.mutate({});
  await new Promise(setImmediate);
  first.resolve({ status: 200, json: { outcomes: [{ status: "applied", changes: [task] }] } });
  await assert.rejects(oldSave, /connection changed/);
  assert.equal(store.snapshot.tasks[0].title, "new");
  await assert.rejects(store.mutate({}), /Another edit/);
  second.resolve({ status: 200, json: { outcomes: [{ status: "applied", changes: [] }] } });
  await newSave;
  assert.deepEqual(called, ["old", "new"]);
});

test("rate limiting a retry preserves a previously unconfirmed save", async () => {
  const store = new PendingStore();
  store.configure("https://pending.win", "key");
  store.snapshot = data;
  let count = 0;
  request = () => {
    if (++count === 1) throw new Error("Response lost");
    return { status: 429, json: {} };
  };
  await assert.rejects(store.mutate({}), /too many requests/);
  const id = store.unconfirmedId;
  assert.ok(id);
  await assert.rejects(store.retrySave(id), /too many requests/);
  assert.equal(store.unconfirmedId, id);
});
