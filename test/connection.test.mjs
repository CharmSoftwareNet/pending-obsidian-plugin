import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";

const bundle = buildSync({
  entryPoints: ["src/settings.ts"], bundle: true, external: ["obsidian"], format: "cjs", write: false,
});
const mod = { exports: {} };
new Function("module", "require", bundle.outputFiles[0].text)(mod, () => ({ PluginSettingTab: class {} }));
const { savePastedKey } = mod.exports;

test("pasted keys get an unused name and a retry reuses the same secret", () => {
  const secrets = new Map([["pending-api-key", "another-plugin-key"]]);
  const storage = {
    listSecrets: () => [...secrets.keys()],
    getSecret: id => secrets.get(id) ?? null,
    setSecret: (id, key) => secrets.set(id, key),
  };
  assert.throws(() => savePastedKey(storage, "  ", ""), /Paste your Pending API key/);
  const id = savePastedKey(storage, "  first-key  ", "");
  assert.equal(id, "pending-api-key-2");
  assert.equal(savePastedKey(storage, "first-key", id), id);
  assert.equal(secrets.size, 2);
  const replacement = savePastedKey(storage, "second-key", id);
  assert.equal(secrets.get(replacement), "second-key");
  assert.equal(secrets.get(id), "first-key");
  assert.equal(secrets.get("pending-api-key"), "another-plugin-key");
});
