import { readAppearance, type AppearanceSettings, type Surface, type Theme } from "./appearance";
import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import { describeError, productionOrigin, verifyOrigin } from "./api";
import { apiKeySetupUrl } from "./connection-prompt";
import type PendingPlugin from "./main";

export interface ConnectionSettings {
  origin: string;
  secretId: string;
}

export type PluginSettings = ConnectionSettings & AppearanceSettings;
export const defaultSettings: PluginSettings = { origin: productionOrigin, secretId: "", ...readAppearance() };

export function savePastedKey(app: Pick<App, "secretStorage" | "loadLocalStorage" | "saveLocalStorage">,
  origin: string, value: string): string {
  const key = value.trim();
  if (!key) throw new Error("Paste your Pending API key to connect.");
  // Remember which secret this plugin owns on this device, even after disconnecting.
  const slot = "pending-tasks:api-key:" + origin;
  const id: unknown = app.loadLocalStorage(slot);
  if (typeof id === "string" && /^pending-api-key(-[0-9]+)?$/.test(id)) {
    app.secretStorage.setSecret(id, key);
    return id;
  }
  const occupied = new Set(app.secretStorage.listSecrets());
  let next = "pending-api-key";
  for (let suffix = 2; occupied.has(next); suffix++) next = "pending-api-key-" + suffix;
  app.saveLocalStorage(slot, next);
  app.secretStorage.setSecret(next, key);
  return next;
}

export class PendingSettings extends PluginSettingTab {
  constructor(app: App, private readonly plugin: PendingPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl).setName("Connection").setHeading();
    let origin = this.plugin.settings.origin;
    const { secretId } = this.plugin.settings;
    const hasKey = Boolean(secretId && this.app.secretStorage.getSecret(secretId));
    new Setting(containerEl)
      .setName("Server URL")
      .setDesc("Use the server where you created the API key.")
      .addText((text) => {
        text.setValue(origin).onChange((value) => { origin = value; });
        text.inputEl.setAttribute("aria-label", "Server URL");
      });
    let input: HTMLInputElement;
    const keyRow = new Setting(containerEl)
      .setName("Pending API key")
      .setDesc(hasKey ? "This vault already has a key. Paste a new one to replace it."
        : "Paste the key you created in Pending to connect this vault.")
      .addText(text => {
        input = text.inputEl;
        input.type = "password";
        input.autocomplete = "off";
        input.spellcheck = false;
        input.setAttribute("aria-label", "Pending API key");
        text.setPlaceholder(hasKey ? "Paste replacement key" : "Paste API key");
      });
    keyRow.descEl.appendText(" ");
    keyRow.descEl.createEl("a", {
      text: "Create API key in Pending",
      href: apiKeySetupUrl(this.plugin.settings.origin).href,
      attr: { target: "_blank", rel: "noopener noreferrer" },
    });
    keyRow.addButton(button => button
      .setButtonText(hasKey ? "Replace key" : "Connect")
      .setCta()
      .onClick(async () => {
        button.setDisabled(true);
        try {
          const verifiedOrigin = verifyOrigin(origin);
          const selected = savePastedKey(this.app, verifiedOrigin, input.value);
          await this.plugin.saveConnection({ origin: verifiedOrigin, secretId: selected });
          input.value = "";
          this.display();
          new Notice("Pending connection saved.");
        } catch (error) {
          new Notice(describeError(error));
        } finally {
          button.setDisabled(false);
        }
      }));
    if (secretId) {
      new Setting(containerEl).addButton(button => button.setButtonText("Disconnect").onClick(async () => {
        button.setDisabled(true);
        try {
          await this.plugin.saveConnection({ origin: this.plugin.settings.origin, secretId: "" });
          this.display();
        } catch (error) {
          new Notice(describeError(error));
        } finally {
          button.setDisabled(false);
        }
      }));
    }

    new Setting(containerEl).setName("Appearance").setHeading();
    const theme = (key: Surface, label: string) => {
      new Setting(containerEl).setName(label).addDropdown((dropdown) => dropdown
        .addOption("pending", "Pending")
        .addOption("obsidian", "Obsidian")
        .setValue(this.plugin.settings[key])
        .onChange(async (value) => {
          dropdown.setDisabled(true);
          try {
            await this.plugin.saveAppearance(key, value as Theme);
          } catch (error) {
            dropdown.setValue(this.plugin.settings[key]);
            new Notice(describeError(error));
          } finally {
            dropdown.setDisabled(false);
          }
        }));
    };
    theme("workspace", "Workspace");
    theme("embeds", "Note embeds");

    new Setting(containerEl).setName("Support").setHeading();
    const support = containerEl.createEl("p");
    support.appendText("Found a problem with the plugin? ");
    support.createEl("a", {
      text: "Report an issue on GitHub",
      href: "https://github.com/CharmSoftwareNet/pending-obsidian-plugin/issues/new",
      attr: { target: "_blank", rel: "noopener noreferrer" },
    });
  }
}
