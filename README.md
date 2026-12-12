# Pending for Obsidian

Pending brings the folders, lists, and tasks from your [Pending account](https://pending.win) into Obsidian. Plan your day in the workspace, turn a line from a meeting note into a task, or check it off right beside the paragraph that gave it context. The plugin is in beta for desktop and Android.

The plugin is free for personal use and for use at work. Selling or redistributing copies requires Charm Software’s prior written permission, except for the internal deployment and copying allowed by the [plugin license](LICENSE).

## How to get started

You’ll need a Pending account and Obsidian 1.11.4 or newer.

### Install from Community plugins

Pending doesn’t have a community-directory listing yet. Once it’s listed, open **Settings → Community plugins → Browse**, search for **Pending** by **Charm Software**, then select **Install → Enable**. You can also browse the [Obsidian community directory](https://community.obsidian.md/).

### Install manually

1. Open [GitHub Releases](https://github.com/CharmSoftwareNet/pending-obsidian-plugin/releases). From the **Assets** section of a published release, download `main.js`, `manifest.json`, and `styles.css` together.
2. Open your vault folder. Inside `.obsidian/plugins/`, create a folder named `pending-tasks` and put the three files directly inside it. If `.obsidian` is hidden, turn on **Show hidden files** in your file manager.
3. Restart Obsidian and open **Settings → Community plugins**. Turn on community plugins if prompted, then enable **Pending** under **Installed plugins**.

To update a manual installation, replace those same three files and reload Obsidian. Keep the rest of the folder to preserve your settings.

### Connect your lists

1. Open [Pending’s API settings](https://pending.win/app/?settings=api) and create a key for the folders and lists you want in Obsidian. Give the key read/write access to any list you want to edit.
2. In Obsidian, click **Open Pending settings** in the empty workspace, or open **Settings → Pending**. Scroll to **Connection**. Keep the default server URL, `https://pending.win`, if that’s where you created your key.
3. Under **Pending API key**, save the key in Obsidian’s secret storage, select it, and choose **Save connection**.

Open the workspace using the **Pending** icon in the desktop ribbon or the **Pending** button in an Android note header. The command **Pending: Open Pending** works on either platform.

## Feature showcase

### Plan your day

Open **Today** to see what needs attention, or **Upcoming** to plan ahead. Browse your existing folders and lists and switch a list between List, Kanban, Calendar, and Grid. Filter to incomplete tasks when you want to focus on what’s left.

### Work from a note

- **Turn a sentence into a task.** Select text in a note and run **Pending: Create task from selection**. Quick Add starts with your words. Pick the destination, set a date or priority, and save. Choose **Replace selection** to put the live task in place of the original text.
- **Mention an existing task.** Run **Pending: Insert inline task reference** to put a task’s title and completion control inside a sentence. Checking it off there updates the task in Pending.
- **Keep a project list in view.** Run **Pending: Insert task or list embed** to place an interactive task card or list in your note. Choose the Pending or Obsidian appearance for embeds under **Settings → Pending → Appearance**.

**Desktop** · A recurring task card shows its date, priority, and repeat interval. The list below has its own completion filter.

![Obsidian desktop note with a recurring Pending task card and an embedded list filtered to incomplete tasks](assets/screenshots/desktop-note.png)

**Android** · Open a list in the workspace, or capture a task while writing a note.

<p>
  <img src="assets/screenshots/android-list.png" alt="Pending’s Scratch list on Android, with view controls and an Add task field above Obsidian’s navigation" width="260">
  <img src="assets/screenshots/android-quick-add.png" alt="Quick Add over an Android note with Check route selected and options for destination, date, priority, and replacing the selection" width="260">
</p>

### Show today’s tasks in a daily note

Paste this block into a daily note template. Each time you open the note, the embed shows the incomplete tasks in your Pending Today view.

```pending
view: today
status: incomplete
```
