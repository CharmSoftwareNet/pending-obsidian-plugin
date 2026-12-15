import { App, setIcon, FuzzySuggestModal, MarkdownRenderChild } from "obsidian";
import { connectionPrompt } from "./connection-prompt";
import type { Snapshot } from "./api";
import { listPaths, workspaceNavigation } from "./navigation";
import { queryTasks, type Reference } from "./references";
import type { PendingStore } from "./store";
import { readOptions, viewOptionsKey } from "./view-options";
import { smartViews, type TaskFilter } from "./task-filters";
import { iconButton, refreshTaskRows, renderTaskTree, renderTaskFilter, renderList, renderTask, status } from "./ui";

export class PendingEmbed extends MarkdownRenderChild {
  private taskFilter: TaskFilter = "incomplete";

  constructor(
    private readonly app: App, element: HTMLElement,
    private readonly store: PendingStore, private readonly reference: Reference,
  ) {
    super(element);
    if (reference.type === "view") this.taskFilter = reference.status ?? "incomplete";
  }

  onload(): void {
    this.containerEl.addClass("pending-embed");
    this.register(this.store.appearance.bind(this.containerEl, "embeds"));
    this.register(this.store.subscribe(() => refreshTaskRows(this.containerEl, this.store, () => this.render())));
    if (!this.store.snapshot || this.store.offline) void this.store.refresh();
    this.render();
  }

  private render(): void {
    const { containerEl, store, reference } = this;
    containerEl.empty();
    if (!store.connected) {
      connectionPrompt(containerEl, this.app);
      return;
    }
    const snapshot = store.snapshot;
    containerEl.toggleClass("is-compact", reference.type !== "task" &&
      readOptions(reference.id, "list", this.app.loadLocalStorage(viewOptionsKey(reference.id, "list"))).compact);
    if (!snapshot && store.loading && !store.error) { status(containerEl, store); return; }
    if (snapshot && reference.type === "view") {
      if (store.error) status(containerEl, store);
      const paths = listPaths(workspaceNavigation(snapshot).containers);
      const header = containerEl.createDiv({ cls: "pending-list-header" });
      const heading = header.createEl("h4", { cls: "pending-list-heading" });
      const view = smartViews[reference.id];
      setIcon(heading.createSpan(), view.icon);
      const priority = reference.priority === undefined ? "" : ["No", "Low", "Medium", "High"][reference.priority] + " priority";
      heading.createSpan({ text: [view.label, priority, reference.tag, reference.search, reference.list && (paths.get(reference.list) ?? "Unavailable list")].filter(Boolean).join(" · ") });
      const actions = header.createDiv({ cls: "pending-list-actions" });
      renderTaskFilter(actions, this.taskFilter, filter => { this.taskFilter = filter; this.render(); });
      iconButton(actions, "refresh-cw", "Refresh Pending embed", () => void store.refresh()).disabled = store.loading;
      renderTaskTree(containerEl, queryTasks(snapshot.tasks, reference, paths, store.today, snapshot.capabilities.account_timezone), this.taskFilter, snapshot, store, this.app, {}, paths);
      return;
    }
    const list = reference.type === "list"
      ? snapshot?.containers.find((item) => item.id === reference.id && item.container_type === "list")
      : null;
    if (list && snapshot) {
      if (store.error) status(containerEl, store);
      renderList(containerEl, list, snapshot, store, this.app, {
        refresh: true,
        filter: this.taskFilter,
        onFilterChange: (filter) => {
          this.taskFilter = filter;
          this.render();
          containerEl.querySelector<HTMLButtonElement>(".pending-filter-trigger")?.focus();
        },
      });
      return;
    }
    const refresh = iconButton(containerEl, "refresh-cw", "Refresh Pending embed", () => { void store.refresh(); });
    refresh.addClass("pending-embed-refresh");
    refresh.disabled = store.loading || !store.connected;
    if (!snapshot || store.error) status(containerEl, store);
    if (!snapshot) return;
    if (reference.type === "task") {
      const task = snapshot.tasks.find((item) => item.id === reference.id);
      if (task) {
        renderTask(containerEl, task, snapshot, store, this.app);
        return;
      }
    }
    containerEl.createEl("p", { text: "This item is unavailable to the connected Pending API key.", cls: "pending-status" });
  }
}

type Choice = Reference & { label: string };

export class EmbedPicker extends FuzzySuggestModal<Choice> {
  private choices: Choice[] = [];
  private snapshot: Snapshot | null = null;
  private unsubscribe?: () => void;

  constructor(app: App, private readonly store: PendingStore, private readonly insert: (reference: Reference) => void,
    private readonly inline = false) {
    super(app);
    this.setPlaceholder(inline ? "Find a Pending task" : "Find a Pending task, list or view");
  }

  onOpen(): void {
    this.snapshot = this.store.snapshot;
    if (!this.snapshot) { this.close(); return; }
    this.choices = this.referenceChoices(this.snapshot);
    this.unsubscribe = this.store.subscribe(() => {
      const next = this.store.snapshot;
      if (next === this.snapshot) return;
      if (!next || next.capabilities.device_id !== this.snapshot?.capabilities.device_id) {
        this.snapshot = null;
        this.choices = [];
        this.close();
        return;
      }
      this.snapshot = next;
      this.choices = this.referenceChoices(next);
      this.inputEl.dispatchEvent(new Event("input"));
    });
    super.onOpen();
  }

  onClose(): void {
    this.unsubscribe?.();
    super.onClose();
  }

  private referenceChoices(snapshot: Snapshot): Choice[] {
    const { containers: navigable } = workspaceNavigation(snapshot);
    const paths = listPaths(navigable);
    const views: Choice[] = [
      { type: "view", id: "today", label: "View · Today" },
      { type: "view", id: "upcoming", label: "View · Upcoming" },
      { type: "view", id: "all", label: "View · All tasks" },
      { type: "view", id: "all", priority: 3, label: "View · High priority" },
    ];
    const tasks = snapshot.tasks.map((item): Choice => ({
      type: "task", id: item.id,
      label: ["Task", item.title, paths.get(item.container_id ?? "")].filter(Boolean).join(" · "),
    }));
    if (this.inline) return tasks;
    const lists = navigable.filter(item => item.container_type === "list")
      .map((item): Choice => ({ type: "list", id: item.id, label: `List · ${paths.get(item.id)}` }));
    return [...views, ...lists, ...tasks];
  }

  getItems(): Choice[] { return this.choices; }
  getItemText(choice: Choice): string { return choice.label; }
  onChooseItem(choice: Choice): void {
    if (this.store.snapshot === this.snapshot && this.choices.includes(choice)) this.insert(choice);
  }
}
