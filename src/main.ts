import { InlineTask, liveReferences } from "./inline";
import { showConnectionNotice } from "./connection-prompt";
import { linkSource, updateSources } from "./source-notes";
import { defaultDestination } from "./capture";
import { QuickAdd } from "./quick-add";
import { OfflineCache } from "./offline";
import { readAppearance, type Surface, type Theme } from "./appearance";
import { MarkdownView, Notice, Platform, Plugin, addIcon, type Editor, type MarkdownFileInfo } from "obsidian";
import { describeError, verifyOrigin } from "./api";
import { pendingIcon, pendingIconSvg } from "./brand";
import { EmbedPicker, PendingEmbed } from "./embed";
import { inlineReference, inlineId, markdownReference, parseReference } from "./references";
import { defaultSettings, PendingSettings, type ConnectionSettings, type PluginSettings } from "./settings";
import { PendingStore } from "./store";
import { openPendingSidebar, PendingView, pendingViewType } from "./workspace";

export default class PendingPlugin extends Plugin {
  settings = defaultSettings;
  private readonly store = new PendingStore();

  async onload(): Promise<void> {
    this.store.cache = new OfflineCache(this.app);
    const data: Partial<PluginSettings> | null = await this.loadData();
    try {
      this.settings = {
        ...readAppearance(data),
        origin: verifyOrigin(data?.origin ?? defaultSettings.origin),
        secretId: typeof data?.secretId === "string" ? data.secretId : "",
      };
      this.configureStore();
    } catch {
      this.settings = { ...defaultSettings, ...readAppearance(data) };
    }
    this.store.appearance.update(this.settings);
    addIcon(pendingIcon, pendingIconSvg);
    this.registerView(pendingViewType, (leaf) => new PendingView(leaf, this.store));
    this.addSettingTab(new PendingSettings(this.app, this));
    const open = () => { void this.openWorkspace().catch((error: unknown) => new Notice(describeError(error))); };
    const ribbon = this.addRibbonIcon(pendingIcon, "Open Pending", open);
    ribbon.addClass("pending-brand");
    this.register(this.store.appearance.bind(ribbon, "workspace"));
    if (Platform.isAndroidApp) this.registerNoteShortcut(open);
    this.addCommand({ id: "open", name: "Open Pending", callback: open });
    this.addCommand({
      id: "open-sidebar", name: "Open Pending in right sidebar",
      callback: () => { void openPendingSidebar(this.app); },
    });
    const sync = () => { if (!document.hidden) void this.store.refreshIfActive(); };
    this.registerDomEvent(window, "focus", sync);
    this.registerDomEvent(window, "online", sync);
    this.registerDomEvent(document, "visibilitychange", sync);
    this.registerInterval(window.setInterval(sync, 90000));
    this.registerEvent(this.app.vault.on("rename", (file, old) => updateSources(this.app, old, file)));
    this.registerEvent(this.app.vault.on("delete", file => updateSources(this.app, file.path)));
    this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor, view) => {
      if (view.file && editor.getSelection().trim()) menu.addItem(item => item.setTitle("Create Pending task")
        .setIcon(pendingIcon).onClick(() => void this.captureSelection(editor, view)));
    }));
    this.addCommand({ id: "capture-selection", name: "Create task from selection", icon: pendingIcon,
      editorCheckCallback: (checking, editor, view) => {
        if (!view.file || !editor.getSelection().trim()) return false;
        if (!checking) void this.captureSelection(editor, view);
        return true;
      },
    });
    this.registerEditorExtension(liveReferences(this.app, this.store));
    this.registerMarkdownPostProcessor((root, ctx) => {
      for (const code of Array.from(root.querySelectorAll("code"))) {
        if (code.closest("pre, a, .pending-inline")) continue;
        const id = inlineId(code.textContent ?? "");
        if (!id) continue;
        const host = code.ownerDocument.createElement("span");
        code.replaceWith(host);
        ctx.addChild(new InlineTask(host, this.app, this.store, id));
      }
    });
    for (const inline of [false, true]) this.addCommand({
      id: inline ? "insert-inline" : "insert-embed",
      name: inline ? "Insert inline task reference" : "Insert task or list embed",
      editorCallback: (editor, view) => {
        const filePath = view.file?.path;
        const from = editor.getCursor("from");
        const to = editor.getCursor("to");
        const selection = editor.getRange(from, to);
        void this.insertEmbed((markdown) => {
          if (view.file?.path !== filePath || editor.getRange(from, to) !== selection) {
            new Notice("The note changed. Run Insert task or list embed again.");
            return;
          }
          editor.replaceRange(inline ? markdown : `\n\n${markdown}\n\n`, from, to);
        }, inline);
      },
    });
    this.registerMarkdownCodeBlockProcessor("pending", (source, element, context) => {
      const reference = parseReference(source);
      if (reference) context.addChild(new PendingEmbed(this.app, element, this.store, reference));
      else element.createEl("p", { text: "Use Pending: Insert task or list embed to add a Pending reference." });
    });
  }

  onunload(): void {
    this.app.workspace.detachLeavesOfType(pendingViewType);
  }

  private registerNoteShortcut(open: () => void): void {
    const { workspace } = this.app;
    let owner: MarkdownView | null = null;
    let clear: (() => void) | undefined;
    const update = () => {
      const view = workspace.getActiveViewOfType(MarkdownView);
      if (view === owner) return;
      clear?.();
      clear = undefined;
      owner = view;
      if (!view) return;
      const action = view.addAction(pendingIcon, "Open Pending", open);
      action.addClass("pending-note-shortcut", "pending-brand");
      action.createSpan({ text: "Pending" });
      const unbind = this.store.appearance.bind(action, "workspace");
      clear = () => { unbind(); action.remove(); };
    };
    this.registerEvent(workspace.on("active-leaf-change", update));
    this.registerEvent(workspace.on("layout-change", update));
    workspace.onLayoutReady(update);
    this.register(() => clear?.());
  }

  private saving = Promise.resolve();

  private saveSettings(change: Partial<PluginSettings>): Promise<void> {
    const save = this.saving.then(async () => {
      const next = { ...this.settings, ...change };
      await this.saveData(next);
      this.settings = next;
      this.store.appearance.update(next);
    });
    this.saving = save.catch(() => {});
    return save;
  }

  saveAppearance(key: Surface, theme: Theme): Promise<void> {
    return this.saveSettings({ [key]: theme });
  }

  async saveConnection(settings: ConnectionSettings): Promise<void> {
    await this.saveSettings(settings);
    this.configureStore();
  }

  private configureStore(): void {
    const token = this.settings.secretId ? this.app.secretStorage.getSecret(this.settings.secretId) : null;
    this.store.configure(this.settings.origin, token?.trim() ?? "");
  }

  private async openWorkspace(): Promise<void> {
    const { workspace } = this.app;
    const leaf = workspace.getLeavesOfType(pendingViewType).find((item) => item.getRoot() === workspace.rootSplit) ?? workspace.getLeaf("tab");
    if (leaf.getViewState().type !== pendingViewType) {
      await leaf.setViewState({ type: pendingViewType, active: true });
    }
    await workspace.revealLeaf(leaf);
  }

  private async captureSelection(editor: Editor, view: MarkdownFileInfo) {
    const file = view.file;
    const from = editor.getCursor("from"), to = editor.getCursor("to");
    const text = editor.getRange(from, to);
    if (!file || !text.trim()) return;
    if (!this.store.connected) { showConnectionNotice(this.app); return; }
    const title = text.trim().replace(/\s+/g, " ");
    if (title.length > 500) { new Notice("Select a shorter task title (up to 500 characters)."); return; }
    if (!this.store.snapshot || this.store.offline) await this.store.refresh();
    const list = this.store.snapshot && defaultDestination(this.store.snapshot, this.app.loadLocalStorage("pending-tasks:view"));
    if (!list) { new Notice(this.store.error || "Connect to a writable Pending list first."); return; }
    new QuickAdd(this.app, this.store, list, "", "embeds", {
      title, saved: (id, replace) => {
        linkSource(this.app, this.store, id, file.path);
        if (view.file !== file || view.editor !== editor || editor.getRange(from, to) !== text) {
          new Notice("Task saved. The note changed, so use Copy inline reference to insert the link.");
          return;
        }
        const markdown = (replace ? "" : text + " ") + inlineReference(id);
        const start = editor.getCursor("from");
        if (start.line === from.line && start.ch === from.ch && editor.getSelection() === text) {
          editor.replaceSelection(markdown);
        } else {
          editor.replaceRange(markdown, from, to);
        }
      },
    }).open();
  }

  private async insertEmbed(insert: (markdown: string) => void, inline: boolean): Promise<void> {
    if (!this.store.connected) { showConnectionNotice(this.app); return; }
    if (!this.store.snapshot) await this.store.refresh();
    if (!this.store.snapshot) {
      new Notice(this.store.error || "Couldn’t load Pending tasks.");
      return;
    }
    new EmbedPicker(this.app, this.store.snapshot, (reference) => insert(inline ? inlineReference(reference.id) : markdownReference(reference)), inline).open();
  }
}
