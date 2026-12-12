import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";

const bundle = buildSync({
  entryPoints: ["src/settings.ts"], bundle: true, external: ["obsidian"], format: "cjs", write: false,
});
const mod = { exports: {} };
new Function("module", "require", bundle.outputFiles[0].text)(mod, () => ({ PluginSettingTab: class {} }));
const { savePastedKey } = mod.exports;

test("the vault reuses its own secret per server and preserves other saved keys", () => {
  const secrets = new Map([["pending-api-key", "existing-key"]]);
  const names = new Map();
  const app = {
    secretStorage: {
      listSecrets: () => [...secrets.keys()],
      setSecret: (id, key) => secrets.set(id, key),
    },
    loadLocalStorage: slot => names.get(slot) ?? null,
    saveLocalStorage: (slot, id) => names.set(slot, id),
  };
  const origin = "https://pending.win";
  assert.throws(() => savePastedKey(app, origin, "  "), /Paste your Pending API key/);
  const id = savePastedKey(app, origin, "  first-key  ");
  assert.equal(secrets.get(id), "first-key");
  assert.equal(savePastedKey(app, origin, "replacement"), id);
  assert.equal(secrets.get(id), "replacement");
  assert.equal(secrets.get("pending-api-key"), "existing-key");
  assert.notEqual(savePastedKey(app, "http://localhost:8000", "local-key"), id);
  assert.equal(secrets.size, 3);
  assert.deepEqual([...names.values()], [id, "pending-api-key-3"]);
});
