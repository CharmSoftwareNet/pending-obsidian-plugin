import { ItemView, WorkspaceLeaf, setIcon } from "obsidian";
import type { Container } from "./api";
import { pendingIcon } from "./brand";
import { workspaceNavigation } from "./navigation";
import type { PendingStore } from "./store";
import { readTaskFilter, type TaskFilter } from "./task-filters";
import { iconButton, renderList, status } from "./ui";

export const pendingViewType = "pending-workspace";
const taskFilterKey = "pending-tasks:workspace-filter";

export class PendingView extends ItemView {
  private selectedList: string | null = null;
  private taskFilter: TaskFilter = "incomplete";
  private readonly folderState = new Map<string, boolean>();

  constructor(leaf: WorkspaceLeaf, private readonly store: PendingStore) {
    super(leaf);
  }

  getViewType(): string { return pendingViewType; }
  getDisplayText(): string { return "Pending"; }
  getIcon(): string { return pendingIcon; }

  async onOpen(): Promise<void> {
    this.taskFilter = readTaskFilter(this.app.loadLocalStorage(taskFilterKey));
    this.contentEl.addClass("pending-workspace");
    this.register(this.store.subscribe(() => this.render()));
    if (!this.store.snapshot) void this.store.refresh();
    this.render();
  }

  private render(): void {
    const selected = this.selectedList;
    const { contentEl, store } = this;
    contentEl.empty();
    const toolbar = contentEl.createDiv({ cls: "pending-toolbar" });
    const heading = toolbar.createEl("h1", { text: "Pending" });
    const icon = heading.createSpan({ prepend: true, cls: "pending-leading-icon" });
    setIcon(icon, pendingIcon);
    const refresh = iconButton(toolbar, "refresh-cw", "Refresh Pending", () => { void store.refresh(); });
    refresh.disabled = store.loading || !store.connected;
    const snapshot = store.snapshot;
    if (!snapshot || store.error) status(contentEl, store);
    if (!snapshot) return;
    const { containers, workspaceRoots, listsWithTasks } = workspaceNavigation(snapshot);
    const lists = containers.filter((item) => item.container_type === "list");
    if (!lists.length) {
      contentEl.createEl("p", { text: "No lists are available to this API key.", cls: "pending-status" });
      return;
    }
    const list = lists.find((item) => item.id === selected)
      ?? lists.find((item) => listsWithTasks.has(item.id) && !workspaceRoots.has(item.id))
      ?? lists[0];
    this.selectedList = list.id;
    const columns = contentEl.createDiv({ cls: "pending-columns" });
    const navigation = columns.createEl("nav", { cls: "pending-tree", attr: { "aria-label": "Pending folders and lists" } });
    const visible = new Map(containers.map((item) => [item.id, item]));
    const children = new Map<string | null, Container[]>();
    const selectedAncestors = new Set<string>();
    let parent = list.parent_id;
    while (parent && !selectedAncestors.has(parent)) {
      selectedAncestors.add(parent);
      parent = visible.get(parent)?.parent_id ?? null;
    }
    for (const item of containers) {
      const parentId = item.parent_id && visible.has(item.parent_id) ? item.parent_id : null;
      const siblings = children.get(parentId) ?? [];
      siblings.push(item);
      children.set(parentId, siblings);
    }
    const branch = (element: HTMLElement, parentId: string | null): void => {
      for (const item of children.get(parentId) ?? []) {
        if (item.container_type === "folder") {
          const group = element.createEl("details");
          group.open = this.folderState.get(item.id) ?? selectedAncestors.has(item.id);
          const summary = group.createEl("summary", { cls: "pending-tree-row" });
          setIcon(summary.createSpan({ cls: "pending-leading-icon" }), "folder");
          summary.createSpan({ text: item.name });
          group.addEventListener("toggle", () => { if (group.isConnected) this.folderState.set(item.id, group.open); });
          branch(group.createDiv({ cls: "pending-tree-children" }), item.id);
        } else {
          const button = element.createEl("button", { cls: "pending-tree-row", attr: { type: "button" } });
          button.setAttribute("aria-current", item.id === list.id ? "true" : "false");
          setIcon(button.createSpan({ cls: "pending-leading-icon" }), "list");
          button.createSpan({ text: item.name });
          button.addEventListener("click", () => {
            this.selectedList = item.id;
            this.render();
            this.contentEl.querySelector<HTMLButtonElement>('.pending-tree button[aria-current="true"]')?.focus();
          });
        }
      }
    };
    branch(navigation, null);
    renderList(columns.createEl("section", { cls: "pending-list" }),
      list, snapshot, store, this.app, {
        workspace: true,
        workspaceRoot: workspaceRoots.has(list.id),
        filter: this.taskFilter,
        onFilterChange: (filter) => {
          this.taskFilter = filter;
          this.app.saveLocalStorage(taskFilterKey, filter);
          this.render();
          this.contentEl.querySelector<HTMLButtonElement>(".pending-filter-trigger")?.focus();
        },
      });
  }
}
