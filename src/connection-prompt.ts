import { type App, Notice, setIcon } from "obsidian";

// Obsidian exposes the settings controller at runtime, outside its public typings.
type SettingsController = { open(): void; openTabById(id: string): void };

export function settingsButton(parent: HTMLElement, app: App): void {
  const button = parent.createEl("button", { cls: "pending-settings-button", attr: { type: "button" } });
  setIcon(button.createSpan({ attr: { "aria-hidden": "true" } }), "settings");
  button.createSpan({ text: "Open Pending settings" });
  button.onclick = event => {
    event.stopPropagation();
    const settings = (app as App & { setting?: SettingsController }).setting;
    if (!settings?.open || !settings.openTabById) {
      new Notice("Open Settings → Pending to add your API key.");
      return;
    }
    settings.open();
    settings.openTabById("pending-tasks");
  };
}

export function connectionPrompt(parent: HTMLElement | DocumentFragment, app: App): void {
  const prompt = parent.createDiv({ cls: "pending-connection-prompt" });
  prompt.createSpan({ text: "Add your API key to connect to Pending." });
  settingsButton(prompt, app);
}

export function showConnectionNotice(app: App): void {
  const content = createFragment();
  connectionPrompt(content, app);
  new Notice(content, 10000);
}
