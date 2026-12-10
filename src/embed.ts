import { App, FuzzySuggestModal, MarkdownRenderChild } from "obsidian";
import type { Snapshot } from "./api";
import { workspaceNavigation } from "./navigation";
import { type Reference } from "./references";
import type { PendingStore } from "./store";
import type { TaskFilter } from "./task-filters";
import { iconButton, renderList, renderTask, status } from "./ui";

export class PendingEmbed extends MarkdownRenderChild {
  private taskFilter: TaskFilter = "incomplete";

  constructor(
    private readonly app: App, element: HTMLElement,
    private readonly store: PendingStore, private readonly reference: Reference,
  ) {
    super(element);
  }

  onload(): void {
    this.containerEl.addClass("pending-embed");
    this.register(this.store.appearance.bind(this.containerEl, "embeds"));
    this.register(this.store.subscribe(() => this.render()));
    if (!this.store.snapshot) void this.store.refresh();
    this.render();
  }

  private render(): void {
    const { containerEl, store, reference } = this;
    containerEl.empty();
    const snapshot = store.snapshot;
    if (!snapshot && store.loading && !store.error) { status(containerEl, store); return; }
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
  private readonly choices: Choice[];

  constructor(app: App, snapshot: Snapshot, private readonly insert: (reference: Reference) => void) {
    super(app);
    this.setPlaceholder("Find a Pending task or list");
    const { containers: navigable } = workspaceNavigation(snapshot);
    const containers = new Map(navigable.map((item) => [item.id, item]));
    const path = (id: string | null): string => {
      const names: string[] = [];
      const visited = new Set<string>();
      while (id && !visited.has(id)) {
        visited.add(id);
        const item = containers.get(id);
        if (!item) break;
        names.unshift(item.name);
        id = item.parent_id;
      }
      return names.join(" / ");
    };
    this.choices = [
      ...navigable.filter((item) => item.container_type === "list")
        .map((item): Choice => ({ type: "list", id: item.id, label: `List · ${path(item.id)}` })),
      ...snapshot.tasks.map((item): Choice => ({
        type: "task", id: item.id,
        label: ["Task", item.title, path(item.container_id)].filter(Boolean).join(" · "),
      })),
    ];
  }

  getItems(): Choice[] { return this.choices; }
  getItemText(choice: Choice): string { return choice.label; }
  onChooseItem(choice: Choice): void { this.insert(choice); }
}
