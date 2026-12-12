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
