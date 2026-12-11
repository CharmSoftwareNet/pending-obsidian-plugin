import { Notice, type App, type TAbstractFile } from "obsidian";
import type { PendingStore } from "./store";

const key = "pending-tasks:source-notes";
function links(app: App): Record<string, string> { return app.loadLocalStorage(key) ?? {}; }

export function linkSource(app: App, store: PendingStore, id: string, path: string) {
  app.saveLocalStorage(key, { ...links(app), [store.taskUrl(id)]: path });
}

export function updateSources(app: App, old: string, file?: TAbstractFile) {
  const entries = links(app);
  let changed = false;
  for (const [url, path] of Object.entries(entries)) {
    if (path === old || path.startsWith(old + "/")) {
      if (file) entries[url] = file.path + path.slice(old.length);
      else delete entries[url];
      changed = true;
    }
  }
  if (changed) app.saveLocalStorage(key, entries);
}

export function sourceNote(app: App, store: PendingStore, id: string) {
  const path = links(app)[store.taskUrl(id)];
  const file = path && app.vault.getFileByPath(path);
  if (!file) return null;
  return () => {
    void app.workspace.getLeaf("tab").openFile(file).catch(() => new Notice("Couldn’t open the source note."));
  };
}
