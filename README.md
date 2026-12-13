# Pending for Obsidian

Bring your [Pending](https://pending.win) folders, lists, and tasks into Obsidian. Keep a project board beside your notes, turn selected text into a task, or check off a task right inside a paragraph. The plugin is in beta for desktop and Android.

![The Launch brief note and Website launch Kanban board open side by side in Obsidian, both showing the task Review the launch checklist](assets/screenshots/desktop-note.png)

## How to get started

You’ll need a Pending account and Obsidian 1.11.4 or newer.

### Install from Community plugins

For now, use the manual installation below. Pending doesn’t have a community-directory listing yet. Once it’s listed, open **Settings → Community plugins → Browse**, search for **Pending** by **Charm Software**, then select **Install → Enable**. You can also browse the [Obsidian community directory](https://community.obsidian.md/).

### Install manually

1. Open [GitHub Releases](https://github.com/CharmSoftwareNet/pending-obsidian-plugin/releases). From the **Assets** section of a published release, download `main.js`, `manifest.json`, and `styles.css` together.
2. Open your vault folder. Inside `.obsidian/plugins/`, create a folder named `pending-tasks` and put the three files directly inside it. If `.obsidian` is hidden, turn on **Show hidden files** in your file manager.
3. Restart Obsidian and open **Settings → Community plugins**. Turn on community plugins if prompted, then enable **Pending** under **Installed plugins**.

To update a manual installation, replace those same three files and reload Obsidian. Keep the rest of the folder to preserve your settings.

### Connect your lists

1. Sign in to Pending or [create an account](https://pending.win/accounts/register/). Open [Pending’s API settings](https://pending.win/app/?settings=api&createKey=obsidian). The Create API key form suggests **Obsidian** as the name. You can change it before choosing your folders and lists. Choose **Read/write** for lists you want to edit. Choose an expiration, create the key, and copy it.
2. In Obsidian, click **Open Pending settings** in the empty workspace, or open **Settings → Pending**. Scroll to **Connection**. Keep the default server URL, `https://pending.win`, if that’s where you created your key.
3. Under **Pending API key**, add your key to Obsidian’s secret storage. In release **0.10.6**, create or select the secret and choose **Save connection**. If you see a **Paste API key** field, paste the key there and choose **Connect**.

Open the workspace using the **Pending** icon in the desktop ribbon or the **Pending** button in an Android note header. The command **Pending: Open Pending** works on either platform.

## Feature showcase

### Plan your day

Open **Today** to see what needs attention, or **Upcoming** to plan ahead. Browse your existing folders and lists and switch a list between List, Kanban, Calendar, and Grid. Filter to incomplete tasks when you want to focus on what’s left.

On Android, the same **Website launch** list shows each task’s date and priority, with **Add a task** at the bottom.

<img src="assets/screenshots/android-list.png" alt="Website launch in Obsidian on Android with four incomplete tasks and their dates and priorities" width="320">

### Work from a note

- **Turn a sentence into a task.** Select text in a note and run **Pending: Create task from selection**. Quick Add starts with your words. Pick the destination, set a date or priority, and save. Choose **Replace selection** to put the live task in place of the original text.
- **Mention an existing task.** Run **Pending: Insert inline task reference** to put a task’s title and completion control inside a sentence. Checking it off there updates the task in Pending.
- **Keep a project list in view.** Run **Pending: Insert task or list embed** to place an interactive task card or list in your note. Choose the Pending or Obsidian appearance for embeds under **Settings → Pending → Appearance**.

Here, selecting **Send preview link** in a launch note opens Quick Add. **Replace selection** puts the task reference back into the note when you save.

<img src="assets/screenshots/android-quick-add.png" alt="Android Quick Add showing the full title Send preview link, the Website launch list, and Replace selection checked" width="320">

### Show today’s tasks in a daily note

Paste this block into a daily note template. Each time you open the note, the embed shows the incomplete tasks in your Pending Today view.

```pending
view: today
status: incomplete
```
