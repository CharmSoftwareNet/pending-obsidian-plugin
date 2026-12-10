import { readAppearance, type Surface, type Theme } from "./appearance";
import { Notice, Plugin, addIcon } from "obsidian";
import { describeError, verifyOrigin } from "./api";
import { pendingIcon, pendingIconSvg } from "./brand";
import { EmbedPicker, PendingEmbed } from "./embed";
import { markdownReference, parseReference } from "./references";
import { defaultSettings, PendingSettings, type ConnectionSettings, type PluginSettings } from "./settings";
import { PendingStore } from "./store";
import { openPendingSidebar, PendingView, pendingViewType } from "./workspace";

export default class PendingPlugin extends Plugin {
  settings = defaultSettings;
  private readonly store = new PendingStore();

  async onload(): Promise<void> {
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
    this.addCommand({ id: "open", name: "Open Pending", callback: open });
    this.addCommand({
      id: "open-sidebar", name: "Open Pending in right sidebar",
      callback: () => { void openPendingSidebar(this.app); },
    });
    this.registerInterval(window.setInterval(() => {
      if (!document.hidden) void this.store.refreshIfActive();
    }, 90000));
    this.addCommand({
      id: "insert-embed",
      name: "Insert task or list embed",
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
          editor.replaceRange(`\n\n${markdown}\n\n`, from, to);
        });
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

  private async insertEmbed(insert: (markdown: string) => void): Promise<void> {
    if (!this.store.snapshot) await this.store.refresh();
    if (!this.store.snapshot) {
      new Notice(this.store.error || "Add a Pending API key in Settings → Pending.");
      return;
    }
    new EmbedPicker(this.app, this.store.snapshot, (reference) => insert(markdownReference(reference))).open();
  }
}
