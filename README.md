# Pending for Obsidian

Bring your Pending lists into Obsidian and turn lines in your notes into tasks you can check off in place. The plugin is in beta and connects to your [Pending account](https://pending.win).

## Install

Use Obsidian 1.11.4 or newer. Download `main.js`, `manifest.json`, and `styles.css` from the same [GitHub release](https://github.com/CharmSoftwareNet/pending-obsidian-plugin/releases).

1. Inside your vault, create the folder `.obsidian/plugins/pending-tasks/` and place the three files directly inside it.
2. Restart Obsidian. Open **Settings → Community plugins**, enable community plugins if prompted, and turn on **Pending**.
3. To update, replace those three files with the files from the new release and reload Obsidian. Keep the rest of the plugin folder so your settings are preserved.

## Connect your lists

1. Open **Settings → API** in Pending and create an API key. Give it access to the folders and lists you want to see. Choose read/write access for lists you want to edit.
2. In Obsidian, open **Settings → Pending → Connection**. Leave **Server URL** set to `https://pending.win` if that’s where you created the key.
3. Under **Pending API key**, store the key in Obsidian’s secret storage and select it. Click **Save connection**.

Open **Pending** from the desktop ribbon or the Pending button in an Android note header. You can also run **Pending: Open Pending** from the command palette. Browse your folder tree, open **Today** or **Upcoming**, or switch a list between List, Kanban, Calendar, and Grid. Use **Add task** for quick capture.

## Work from a note

- **Capture a new task.** Select a line of text and choose **Create Pending task** from the editor’s context menu, or run **Pending: Create task from selection**. Choose a destination and save. The note gets a live reference to the new task.
- **Reference an existing task.** Place the cursor in a sentence and run **Pending: Insert inline task reference**. Pick a task to show its title and completion control alongside your text.
- **Embed a task or list.** Run **Pending: Insert task or list embed** to place an interactive card in the note. Changes you make to a task are saved to Pending with your API key’s permissions.

To show today’s incomplete tasks in a daily note or template, paste this block:

```pending
view: today
status: incomplete
```

You can choose the Pending or Obsidian appearance separately for the workspace and note embeds in **Settings → Pending → Appearance**.
