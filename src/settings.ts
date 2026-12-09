import { App, Notice, PluginSettingTab, SecretComponent, Setting } from "obsidian";
import { describeError, productionOrigin, verifyOrigin } from "./api";
import type PendingPlugin from "./main";

export interface ConnectionSettings {
  origin: string;
  secretId: string;
}

export const defaultSettings: ConnectionSettings = { origin: productionOrigin, secretId: "" };

export class PendingSettings extends PluginSettingTab {
  constructor(app: App, private readonly plugin: PendingPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    let origin = this.plugin.settings.origin;
    let secretId = this.plugin.settings.secretId;
    new Setting(containerEl)
      .setName("Server URL")
      .setDesc("Use the server where you created the API key.")
      .addText((text) => {
        text.setValue(origin).onChange((value) => { origin = value; });
        text.inputEl.setAttribute("aria-label", "Server URL");
      });
    new Setting(containerEl)
      .setName("Pending API key")
      .setDesc("Create a key in Pending → Settings → API. Select read/write for the lists you want to edit.")
      .addComponent((element) => new SecretComponent(this.app, element)
        .setValue(secretId)
        .onChange((value) => { secretId = value ?? ""; }));
    new Setting(containerEl).addButton((button) => button
      .setButtonText("Save connection")
      .setCta()
      .onClick(async () => {
        button.setDisabled(true);
        try {
          const verifiedOrigin = verifyOrigin(origin);
          if (verifiedOrigin !== this.plugin.settings.origin
              && secretId && secretId === this.plugin.settings.secretId) {
            throw new Error("Select a different API key when changing servers.");
          }
          await this.plugin.saveConnection({ origin: verifiedOrigin, secretId });
          new Notice("Pending connection saved.");
        } catch (error) {
          new Notice(describeError(error));
        } finally {
          button.setDisabled(false);
        }
      }));
  }
}
