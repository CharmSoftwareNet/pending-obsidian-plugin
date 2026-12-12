import { type App, Notice, setIcon } from "obsidian";
import { pendingIcon } from "./brand";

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

export function apiKeySetupUrl(workspaceUrl: string): URL {
  return new URL("/app/?settings=api&createKey=obsidian", workspaceUrl);
}

export function welcomeScreen(parent: HTMLElement, app: App, workspaceUrl: string): void {
  const scroll = parent.createDiv({ cls: "pending-welcome" });
  const guide = scroll.createDiv({ cls: "pending-welcome-guide" });
  const heading = guide.createEl("h1");
  setIcon(heading.createSpan({ cls: "pending-brand", attr: { "aria-hidden": "true" } }), pendingIcon);
  heading.createSpan({ text: "Welcome to Pending!" });
  guide.createEl("p", { cls: "pending-welcome-intro", text: "Bring your Pending lists into this vault." });

  const steps = guide.createEl("ol");
  const account = steps.createEl("li");
  account.createEl("h2", { text: "Start with your Pending account" });
  const access = account.createEl("p");
  const apiSettings = apiKeySetupUrl(workspaceUrl);
  const accountLink = (path: string, text: string) => {
    const url = new URL(path, workspaceUrl);
    url.searchParams.set("next", apiSettings.pathname + apiSettings.search);
    access.createEl("a", { text, href: url.href, attr: { target: "_blank", rel: "noopener noreferrer" } });
  };
  accountLink("/accounts/register/", "Create an account");
  access.appendText(" if you’re new to Pending, or ");
  accountLink("/accounts/login/", "sign in");
  access.appendText(" if you already have one.");

  const create = steps.createEl("li");
  create.createEl("h2", { text: "Choose your lists in Pending" });
  create.createEl("p", { text:
    "The key name starts as “Obsidian”. You can change it. Select the folders or lists you want in this vault. Choose Read/write to edit tasks, or Read to view them." });
  create.createEl("p", { text:
    "Choose an expiration, then select Create and Copy key. Pending shows the key only once." });
  const link = create.createEl("a", { cls: "pending-welcome-link", href: apiSettings.href,
    attr: { target: "_blank", rel: "noopener noreferrer" } });
  setIcon(link.createSpan({ attr: { "aria-hidden": "true" } }), "external-link");
  link.createSpan({ text: "Open API settings in Pending" });

  const connect = steps.createEl("li");
  connect.createEl("h2", { text: "Connect this vault" });
  connect.createEl("p", { text:
    "Open Pending settings below. Paste your API key and choose Connect." });
  settingsButton(connect, app);
}

export function showConnectionNotice(app: App): void {
  const content = createFragment();
  connectionPrompt(content, app);
  new Notice(content, 10000);
}
