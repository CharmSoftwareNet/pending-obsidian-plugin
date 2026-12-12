import { readAppearance, type AppearanceSettings, type Surface, type Theme } from "./appearance";
import { App, Notice, PluginSettingTab, SecretComponent, Setting } from "obsidian";
import { describeError, productionOrigin, verifyOrigin } from "./api";
import type PendingPlugin from "./main";

export interface ConnectionSettings {
  origin: string;
  secretId: string;
}

export type PluginSettings = ConnectionSettings & AppearanceSettings;
export const defaultSettings: PluginSettings = { origin: productionOrigin, secretId: "", ...readAppearance() };

export function savePastedKey(storage: App["secretStorage"], value: string, retryId: string): string {
  const key = value.trim();
  if (!key) throw new Error("Paste your Pending API key to connect.");
  if (retryId && storage.getSecret(retryId) === key) return retryId;
  const occupied = new Set(storage.listSecrets());
  let id = "pending-api-key";
  for (let suffix = 2; occupied.has(id); suffix++) id = "pending-api-key-" + suffix;
  storage.setSecret(id, key);
  return id;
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
    let secretId = this.plugin.settings.secretId;
    new Setting(containerEl)
      .setName("Server URL")
      .setDesc("Use the server where you created the API key.")
      .addText((text) => {
        text.setValue(origin).onChange((value) => { origin = value; });
        text.inputEl.setAttribute("aria-label", "Server URL");
      });
    const keyRow = new Setting(containerEl)
      .setName("Pending API key")
      .setDesc("Create a key in Pending → Settings → API. Select read/write for the lists you want to edit.");
    let paste = !secretId || !this.app.secretStorage.getSecret(secretId);
    let input: HTMLInputElement | undefined;
    let pendingSecretId = "";
    const renderKey = () => {
      if (input) input.value = "";
      keyRow.clear();
      input = undefined;
      if (paste) {
        keyRow.addText(text => {
          input = text.inputEl;
          input.type = "password";
          input.autocomplete = "off";
          input.spellcheck = false;
          input.setAttribute("aria-label", "Pending API key");
          text.setPlaceholder("Paste API key");
        });
      } else {
        keyRow.addComponent(element => new SecretComponent(this.app, element)
          .setValue(secretId)
          .onChange(value => { secretId = value ?? ""; }));
      }
      keyRow.addButton(toggle => toggle
        .setButtonText(paste ? "Use saved key" : "Paste new key")
        .onClick(() => {
          paste = !paste;
          renderKey();
          keyRow.controlEl.querySelector<HTMLElement>("input, button")?.focus();
        }));
    };
    renderKey();
    new Setting(containerEl).addButton((button) => button
      .setButtonText("Connect")
      .setCta()
      .onClick(async () => {
        button.setDisabled(true);
        try {
          const verifiedOrigin = verifyOrigin(origin);
          let selected = secretId;
          if (paste) {
            pendingSecretId = savePastedKey(this.app.secretStorage, input?.value ?? "", pendingSecretId);
            selected = pendingSecretId;
          } else if (!selected && !this.plugin.settings.secretId) {
            throw new Error("Select a saved API key to connect.");
          } else if (verifiedOrigin !== this.plugin.settings.origin
              && selected && selected === this.plugin.settings.secretId) {
            throw new Error("Select a different API key when changing servers.");
          }
          await this.plugin.saveConnection({ origin: verifiedOrigin, secretId: selected });
          if (input) input.value = "";
          this.display();
          new Notice("Pending connection saved.");
        } catch (error) {
          new Notice(describeError(error));
        } finally {
          button.setDisabled(false);
        }
      }));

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
