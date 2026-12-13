import { displaySchedule } from "./display-schedule";
import { mountViewOptions, readOptions, viewOptionsKey } from "./view-options";
import { artwork } from "./artwork";
import { draggable, dropTarget, treeTarget } from "./drag";
import { moveToList } from "./list-actions";
import { layouts, renderCards, type Layout } from "./list-views";
import { App, ItemView, Menu, Modal, Notice, WorkspaceLeaf, setIcon } from "obsidian";
import { canWrite, describeError, type Container, type Snapshot, type Task } from "./api";
import { pendingIcon } from "./brand";
import { folderContents, listPaths, ordered, workspaceNavigation } from "./navigation";
import type { PendingStore } from "./store";
import { readOnlyTask, TaskForm, type TaskEditorTarget } from "./task-editor";
import { capturePlan, defaultDestination } from "./capture";
import { ListPicker, QuickAdd } from "./quick-add";
import { readTaskFilter, smartViews, sortChoices, tasksForView,
  type SmartView, type TaskFilter, type TaskSort } from "./task-filters";
import { copyReference, iconButton, ContainerDialog, renderTaskFilter, renderTaskTree, showMenu, status, refreshTaskRows, retrySaveButton } from "./ui";
import { welcomeScreen } from "./connection-prompt";

export const pendingViewType = "pending-workspace";
export async function openPendingSidebar(app: App): Promise<void> {
  const workspace = app.workspace;
  const existing = workspace.getLeavesOfType(pendingViewType).find((leaf) => leaf.getRoot() === workspace.rightSplit);
  const leaf = existing ?? workspace.getRightLeaf(false);
  if (!leaf) {
    new Notice("Open Obsidian’s right sidebar and try again.");
    return;
  }
  if (!existing) await leaf.setViewState({ type: pendingViewType, active: true });
  await workspace.revealLeaf(leaf);
}

const taskFilterKey = "pending-tasks:workspace-filter";
const favoritesKey = "pending-tasks:favorite-lists";

class DiscardDialog extends Modal {
  constructor(app: App, private readonly discard: () => void, store: PendingStore) {
    super(app);
    store.appearance.apply(this.modalEl);
  }

  onOpen(): void {
    this.modalEl.addClass("pending-dialog");
    this.setTitle("Discard unsaved task changes?");
    const actions = this.contentEl.createDiv({ cls: "modal-button-container" });
    const keep = actions.createEl("button", { text: "Keep editing" });
    keep.onclick = () => this.close();
    actions.createEl("button", { text: "Discard changes", cls: "mod-warning" }).onclick = () => {
      this.close();
      this.discard();
    };
    keep.focus();
  }
}

function leadingIcon(host: HTMLElement, icon: string): void {
  setIcon(host.createSpan({ cls: "pending-leading-icon", attr: { "aria-hidden": "true" } }), icon);
}

export class PendingView extends ItemView {
  private selected = "all";
  private month = "";
  private readonly expandedOverdue = new Set<string>();

  private checkEdit(task: Task): void {
    for (const leaf of this.app.workspace.getLeavesOfType(pendingViewType)) {
      const view = leaf.view;
      if (view instanceof PendingView && view.selectedTask?.id === task.id && (view.editor?.dirty || view.editor?.saving))
        throw new Error("Save or cancel this task’s edits before moving it.");
    }
  }
  private taskFilter: TaskFilter = "incomplete";
  private sort: TaskSort = "manual";
  private search = "";
  private readonly collapsedSections = new Set<string>();
  private readonly folderState = new Map<string, boolean>();
  private readonly quickDrafts = new Map<string, { title: string; newId: string; newOccurrenceId: string }>();
  private readonly favorites = new Set<string>();
  private quickDestination?: string;
  private nav!: HTMLElement;
  private browserLink!: HTMLAnchorElement;
  private center!: HTMLElement;
  private details!: HTMLElement;
  private editor?: TaskForm;
  private selectedTask?: Task;
  private lastSnapshot: Snapshot | null = null;

  constructor(leaf: WorkspaceLeaf, private readonly store: PendingStore) {
    super(leaf);
  }

  getViewType(): string { return pendingViewType; }
  getDisplayText(): string { return "Pending"; }
  getIcon(): string { return pendingIcon; }

  async onOpen(): Promise<void> {
    this.taskFilter = readTaskFilter(this.app.loadLocalStorage(taskFilterKey));
    this.readFavorites();
    const preferences = this.app.loadLocalStorage("pending-tasks:view");
    if (typeof preferences === "string") this.selected = preferences;
    if (["today", "upcoming"].includes(this.selected)) this.sort = "scheduled";
    const root = this.contentEl;
    root.addClass("pending-workspace");
    this.register(this.store.appearance.bind(root, "workspace"));
    const sidebar = root.createEl("nav", { cls: "pending-tree", attr: { "aria-label": "Pending navigation" } });
    this.nav = sidebar.createDiv({ cls: "pending-tree-scroll" });
    const footer = sidebar.createDiv({ cls: "pending-tree-footer" });
    this.browserLink = footer.createEl("a", {
      href: this.store.workspaceUrl,
      attr: { target: "_blank", rel: "noopener noreferrer" },
    });
    leadingIcon(this.browserLink, "external-link");
    this.browserLink.createSpan({ text: "Open Pending in browser" });
    this.center = root.createEl("section", { cls: "pending-center" });
    this.details = root.createEl("aside", { cls: "pending-details pending-task-editor-modal",
      attr: { "aria-label": "Task details" } });
    this.register(this.store.appearance.bind(this.details, "workspace"));
    this.registerDomEvent(root, "keydown", (event) => {
      if (event.key !== "Escape" || event.defaultPrevented || root.querySelector(".pending-options:popover-open")) return;
      if (root.hasClass("is-browsing")) root.removeClass("is-browsing");
      else if (root.hasClass("has-details")) this.guard(() => this.closeDetails());
      else return;
      event.stopPropagation();
    });
    this.register(this.store.subscribe(() => refreshTaskRows(this.center, this.store, () => this.render())));
    if (!this.store.snapshot || this.store.offline) void this.store.refresh();
    this.render();
  }

  private readFavorites(): void {
    const saved = this.app.loadLocalStorage(favoritesKey);
    this.favorites.clear();
    if (Array.isArray(saved)) {
      for (const id of saved) if (typeof id === "string") this.favorites.add(id);
    }
  }

  private guard(next: () => void): void {
    if (this.editor?.saving) return;
    if (this.editor?.dirty) new DiscardDialog(this.app, next, this.store).open();
    else next();
  }

  private closeDetails(): void {
    const id = this.selectedTask?.id;
    this.details.empty();
    this.editor = undefined;
    this.selectedTask = undefined;
    this.contentEl.removeClass("has-details");
    const rows = Array.from(this.center.querySelectorAll<HTMLElement>(".pending-task-row.is-selected"));
    rows.forEach((row) => row.removeClass("is-selected"));
    if (id) rows.find((row) => row.offsetWidth)?.querySelector<HTMLButtonElement>(".pending-task-name")?.focus({ preventScroll: true });
  }

  private showDetails(target: TaskEditorTarget): void {
    const snapshot = this.store.snapshot;
    if (!snapshot) return;
    const { task } = target;
    if (task && this.selectedTask?.id === task.id && this.selectedTask.version === task.version) {
      this.details.querySelector<HTMLElement>(".pending-record-title button")?.focus();
      return;
    }
    this.guard(() => {
      if (this.store.snapshot !== snapshot) return;
      this.closeDetails();
      this.selectedTask = task;
      this.contentEl.addClass("has-details");
      this.contentEl.removeClass("is-browsing");
      for (const row of Array.from(this.center.querySelectorAll<HTMLElement>(".pending-task-row"))) {
        row.toggleClass("is-selected", row.dataset.task === task?.id);
      }
      const header = this.details.createDiv({ cls: "pending-pane-heading" });
      const title = header.createDiv({ cls: "pending-record-title" });
      if (!task || !canWrite(snapshot, task)) {
        leadingIcon(title, task ? "list-checks" : "list-plus");
        title.createEl("strong", { text: task ? "Task details" : "Add task" });
      }
      const close = iconButton(header, "x", "Close task details", () => this.guard(() => this.closeDetails()));
      if (task && !canWrite(snapshot, task)) {
        readOnlyTask(this.details, task, this.store);
        close.focus();
        return;
      }
      const editor = new TaskForm(this.app, this.store, snapshot, target, () => {
        if (this.editor === editor) this.closeDetails();
      });
      this.editor = editor;
      editor.mount(this.details, title);
    });
  }

  private navigate(id: string, layout?: Layout): void {
    this.guard(() => {
      this.closeDetails();
      this.contentEl.removeClass("is-browsing");
      this.selected = id;
      if (layout) this.app.saveLocalStorage("pending-tasks:layout:" + id, layout);
      this.month = this.store.today;
      this.search = "";
      this.sort = ["today", "upcoming"].includes(id) ? "scheduled" : "manual";
      this.app.saveLocalStorage("pending-tasks:view", id);
      this.render(true);
    });
  }

  private render(resetScroll = false): void {
    const { center, nav, store, contentEl: root } = this;
    const snapshot = store.snapshot;
    this.browserLink.href = store.workspaceUrl;
    const navScroll = nav.scrollTop;
    const listScroll = resetScroll ? 0 : center.querySelector(".pending-results")?.scrollTop ?? 0;
    if (!snapshot) {
      this.closeDetails();
      this.quickDrafts.clear();
      this.quickDestination = undefined;
      this.search = "";
      nav.empty();
      center.empty();
      root.toggleClass("is-starting", !store.connected || (store.loading && !store.error));
      if (!store.connected) {
        welcomeScreen(center, this.app, store.workspaceUrl);
        this.lastSnapshot = null;
        return;
      }
      status(center, store);
      if (store.loading && !store.error) return;
      const retry = iconButton(center, "refresh-cw", "Refresh Pending", () => { void store.refresh(); });
      retry.disabled = store.loading || !store.connected;
      this.lastSnapshot = null;
      return;
    }
    root.removeClass("is-starting");
    if (snapshot === this.lastSnapshot && store.loading) return;
    const active = center.doc.activeElement;
    const focused = active === center.querySelector(".pending-search input") ? ".pending-search input"
      : active === center.querySelector(".pending-quick input") ? ".pending-quick input" : "";
    const caret = focused ? (active as HTMLInputElement).selectionStart : null;
    if (!this.lastSnapshot || this.lastSnapshot.capabilities.account_timezone !== snapshot.capabilities.account_timezone) this.month = store.today;
    this.lastSnapshot = snapshot;
    const { containers, workspaceRoots } = workspaceNavigation(snapshot);
    const lists = containers.filter((item) => item.container_type === "list");
    const list = lists.find((item) => item.id === this.selected);
    const folder = containers.find((item) => item.id === this.selected && item.container_type === "folder");
    const currentContainer = folder ?? list;
    const contents = folder ? folderContents(containers, folder) : [];
    const scope = new Set(contents.map(({ item }) => item.id));
    if (!currentContainer && !Object.prototype.hasOwnProperty.call(smartViews, this.selected)) this.selected = "all";
    const current = this.selectedTask;
    this.editor?.updateActions();
    if (current && !this.editor?.saving) {
      const latest = snapshot.tasks.find((item) => item.id === current.id);
      if (!latest || (this.editor && !store.offline && !canWrite(snapshot, latest))) this.closeDetails();
      else if (latest.version !== current.version && !this.editor?.dirty) this.showDetails({ task: latest });
    }
    nav.empty();
    center.empty();
    const paths = listPaths(containers);
    const destinations = lists.filter((item) => canWrite(snapshot, item) && !workspaceRoots.has(item.id));
    const preferred = defaultDestination(snapshot, this.selected);
    const createTask = (date?: string) => {
      if (preferred) new QuickAdd(this.app, store, preferred, date).open();
    };
    this.renderNavigation(containers, lists, snapshot,
      preferred ? () => createTask(this.selected === "today" ? this.store.today : undefined) : undefined);
    nav.scrollTop = navScroll;
    const smart = smartViews[this.selected as SmartView];
    const header = center.createDiv({ cls: "pending-pane-heading" });
    iconButton(header, "panel-left", "Show lists", () => {
      const compact = this.contentEl.clientWidth < 700 || (this.contentEl.hasClass("has-details") && this.contentEl.clientWidth < 1040);
      const cls = compact ? "is-browsing" : "is-collapsed";
      this.contentEl.toggleClass(cls, !this.contentEl.hasClass(cls));
    }).addClass("pending-show-lists");
    const heading = header.createEl("h2", { cls: "pending-list-heading" });
    heading.dataset.view = currentContainer?.container_type ?? this.selected;
    if (currentContainer) artwork(heading, store, currentContainer.icon || currentContainer.container_type, currentContainer.color);
    else leadingIcon(heading, smart.icon);
    heading.createSpan({ text: currentContainer?.name ?? smart.label });
    if (list) {
      const favorite = this.favorites.has(list.id);
      const star = iconButton(header, "star", favorite ? "Remove from favorites" : "Add to favorites", () => {
        this.readFavorites();
        if (favorite) this.favorites.delete(list.id);
        else this.favorites.add(list.id);
        this.app.saveLocalStorage(favoritesKey, [...this.favorites]);
        for (const leaf of this.app.workspace.getLeavesOfType(pendingViewType)) {
          if (leaf.view instanceof PendingView) {
            leaf.view.readFavorites();
            leaf.view.render();
          }
        }
      });
      star.toggleClass("is-favorite", favorite);
      star.setAttribute("aria-pressed", String(favorite));
    }
    const writable = destinations.filter((item) =>
      (!folder || scope.has(item.id)) && (!list || list.id === item.id));
    const addTask = writable.length ? createTask : undefined;
    if (addTask) iconButton(header, "plus", "Add task", () => addTask(this.selected === "today" ? this.store.today : undefined));
    if (this.leaf.getRoot() === this.app.workspace.rootSplit) {
      iconButton(header, "panel-right", "Open Pending in right sidebar", () => {
        void openPendingSidebar(this.app);
      }).addClass("pending-dock");
    }
    const refresh = iconButton(header, "refresh-cw", "Refresh Pending", () => { void store.refresh(); });
    refresh.disabled = store.loading;
    if (list) {
      const more = iconButton(header, "more-horizontal", "List actions", () => {
        const menu = new Menu();
        if (canWrite(snapshot, list) && !list.is_scratch && !workspaceRoots.has(list.id)) {
          menu.addItem((item) => item.setTitle("Rename list").setIcon("pencil")
            .onClick(() => new ContainerDialog(this.app, store, list).open()));
        }
        menu.addItem((item) => item.setTitle("Copy list embed").setIcon("link")
          .onClick(() => copyReference({ type: "list", id: list.id })));
        showMenu(more, menu);
      });
    }
    const bar = center.createDiv({ cls: "pending-search-bar" });
    const searchBox = bar.createDiv({ cls: "pending-search" });
    leadingIcon(searchBox, "search");
    const search = searchBox.createEl("input", { attr: { type: "search", placeholder: "Search tasks", "aria-label": "Search tasks in this view" } });
    search.value = this.search;
    const layoutKey = "pending-tasks:layout:" + this.selected;
    const saved = this.app.loadLocalStorage(layoutKey);
    const layout: Layout = saved === "calendar" || saved === "kanban" || saved === "grid" || saved === "list"
      ? saved : this.selected === "upcoming" ? "kanban" : "list";
    const switcher = bar.createDiv({ cls: "pending-view-toggle", attr: { role: "group", "aria-label": "View" } });
    for (const key of Object.keys(layouts) as Layout[]) {
      const [title, icon] = layouts[key];
      const name = key === "kanban" && this.selected === "upcoming" ? "Board" : title;
      const button = iconButton(switcher, icon, name, () => {
        if (key === layout) return;
        this.app.saveLocalStorage(layoutKey, key);
        this.month = this.store.today;
        this.render(true);
        center.querySelector<HTMLButtonElement>(".pending-view-toggle [aria-pressed=true]")?.focus();
      });
      button.setAttribute("aria-pressed", String(key === layout));
      button.createSpan({ text: name });
    }
    const filter = this.taskFilter;
    if (store.unconfirmedId) retrySaveButton(center, store, store.unconfirmedId);
    if (store.error) status(center, store);
    const results = center.createDiv({ cls: "pending-results" });
    const optionsKey = viewOptionsKey(this.selected, layout);
    const overdueKey = "pending-tasks:overdue:" + this.selected;
    const datedView = this.selected === "today" || this.selected === "upcoming";
    const savedOptions = readOptions(this.selected, layout, this.app.loadLocalStorage(optionsKey));
    if (datedView) savedOptions.overdue = this.app.loadLocalStorage(overdueKey) !== false;
    let settings = savedOptions;
    const tasks = ordered(snapshot.tasks);
    const renderResults = () => {
      results.empty();
      const today = this.store.today;
      results.toggleClass("is-compact", layout === "list" && settings.compact);
      results.toggleClass("hide-task-fields", (layout === "list" || layout === "kanban") && !settings.fields);
      const matches = tasksForView(folder ? tasks.filter((task) => scope.has(task.container_id ?? "")) : tasks,
        folder ? "all" : this.selected, today, this.search, this.sort, paths, snapshot.capabilities.account_timezone)
        .filter(task => layout === "calendar" || !datedView || settings.overdue || displaySchedule(task, snapshot.capabilities.account_timezone)!.date >= today);
      const options = { select: (task: Task) => this.showDetails({ task }), selectedId: this.selectedTask?.id };
      if (layout !== "list") {
        renderCards(results, layout, this.selected, list, matches, filter, snapshot, store, this.app, options,
          this.month, (date) => { this.month = date; results.scrollLeft = 0; renderResults(); },
          addTask, (task) => this.checkEdit(task), settings, paths,
          folder || list ? lists.filter(item => folder ? scope.has(item.id) : item.id === list?.id).map(item => item.id) : [],
          this.expandedOverdue, () => this.navigate("upcoming", "calendar"));
      } else if (folder && !this.search.trim()) {
        const bodies = new Map<string, HTMLElement>([[folder.id, results]]);
        const groups = new Map<string, Task[]>();
        for (const task of matches) {
          const id = task.container_id!;
          if (!groups.has(id)) groups.set(id, []);
          groups.get(id)!.push(task);
        }
        for (const { item } of contents) {
          const rows = groups.get(item.id) ?? [];
          if (item.id === folder.id) {
            if (rows.length) renderTaskTree(results, rows, filter, snapshot, store, this.app, options);
            continue;
          }
          const parent = bodies.get(item.parent_id!)!;
          const section = parent.createDiv({ cls: "pending-folder-section" });
          const head = section.createDiv({ cls: "pending-group-heading" });
          const body = section.createDiv({ cls: "pending-folder-body" });
          bodies.set(item.id, body);
          const toggle = iconButton(head, "chevron-down", "Toggle " + item.name, () => {
            if (body.hidden) this.collapsedSections.delete(item.id);
            else this.collapsedSections.add(item.id);
            sync();
          });
          const sync = () => {
            body.hidden = this.collapsedSections.has(item.id);
            toggle.setAttribute("aria-expanded", String(!body.hidden));
            setIcon(toggle, body.hidden ? "chevron-right" : "chevron-down");
          };
          sync();
          const link = head.createEl("button", { cls: "pending-group-link", attr: { type: "button" } });
          artwork(link, store, item.icon || item.container_type, item.color);
          link.createSpan({ text: item.name });
          link.onclick = () => this.navigate(item.id);
          if (item.container_type === "list" && canWrite(snapshot, item))
            iconButton(head, "plus", "Add task to " + item.name, () => new QuickAdd(this.app, store, item).open());
          if (rows.length || item.container_type === "list") renderTaskTree(body, rows, filter, snapshot, store, this.app, options);
        }
        if (contents.length === 1 && !matches.length) results.createEl("p", { cls: "pending-status", text: "No folders or lists yet." });
      } else if (this.selected === "today" || this.selected === "upcoming") {
        const visible = matches.filter((task) => filter === "all" || (task.stage_category === "done") === (filter === "completed"));
        const groups = new Map<string, Task[]>();
        for (const task of visible) {
          const date = displaySchedule(task, snapshot.capabilities.account_timezone)!.date;
          const key = date < today ? "Overdue" : date === today ? "Today" : date;
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key)!.push(task);
        }
        for (const [label, rows] of groups) {
          results.createEl("h3", { cls: "pending-group-name", text: label });
          renderTaskTree(results, rows, "all", snapshot, store, this.app, options, paths);
        }
        if (!visible.length) renderTaskTree(results, [], filter, snapshot, store, this.app, options);
      } else renderTaskTree(results, matches, filter, snapshot, store, this.app, options, list ? undefined : paths);
    };
    const actions = bar.createDiv({ cls: "pending-view-actions" });
    mountViewOptions(actions, this.selected, layout, savedOptions, next => {
      settings = next;
      results.scrollTo(0, 0);
      renderResults();
    }, next => {
      this.app.saveLocalStorage(optionsKey, next);
      if (datedView) this.app.saveLocalStorage(overdueKey, next.overdue);
    });
    renderTaskFilter(actions, filter, (next) => {
      this.taskFilter = next;
      this.app.saveLocalStorage(taskFilterKey, next);
      this.render(true);
      center.querySelector<HTMLButtonElement>(".pending-filter-trigger")?.focus();
    });
    const sort = iconButton(actions, "arrow-down-wide-narrow", "Sort by " + sortChoices[this.sort], () => {
      const menu = new Menu();
      for (const key of Object.keys(sortChoices) as TaskSort[]) {
        menu.addItem((item) => item.setTitle(sortChoices[key]).setChecked(this.sort === key)
          .setIcon({ manual: "list", priority: "zap", scheduled: "calendar", title: "arrow-down-a-z" }[key])
          .onClick(() => { this.sort = key; this.render(true); }));
      }
      showMenu(sort, menu);
    });
    if (layout === "calendar" || this.selected === "upcoming") sort.remove();
    search.oninput = () => { this.search = search.value; renderResults(); };
    renderResults();
    results.scrollTop = listScroll;
    if (list && writable.length) {
      this.quickAdd(center, list);
    } else if (!list && ["all", "today"].includes(this.selected) && writable.length) {
      const destination = writable.find((item) => item.id === this.quickDestination)
        ?? writable.find((item) => item.is_scratch) ?? writable[0];
      this.quickAdd(center, destination, () => new ListPicker(this.app, writable, paths, (choice) => {
        this.quickDestination = choice.id;
        this.render();
        center.querySelector<HTMLInputElement>(".pending-quick input")?.focus();
      }).open());
    }
    if (!resetScroll && focused) {
      const field = center.querySelector<HTMLInputElement>(focused);
      field?.focus({ preventScroll: true });
      if (caret != null) field?.setSelectionRange(caret, caret);
    }
  }

  private quickAdd(parent: HTMLElement, list: Container, pick?: () => void): void {
    const form = parent.createEl("form", { cls: "pending-quick" });
    leadingIcon(form, "plus");
    const input = form.createEl("input", { attr: { type: "text", maxlength: "500", placeholder: "Add a task", "aria-label": "Add task to " + list.name } });
    const view = this.selected;
    if (pick) {
      const destination = form.createEl("button", { cls: "pending-destination", attr: {
        type: "button", "aria-label": "Change destination list: " + list.name, title: list.name,
      } });
      leadingIcon(destination, "list");
      destination.createSpan({ text: list.name });
      destination.onclick = pick;
    }
    const draft = this.quickDrafts.get(view) ?? {
      title: "", newId: crypto.randomUUID(), newOccurrenceId: crypto.randomUUID(),
    };
    input.value = draft.title;
    input.oninput = () => {
      draft.title = input.value;
      this.quickDrafts.set(view, draft);
    };
    const submit = iconButton(form, "corner-down-left", "Create task", () => form.requestSubmit());
    const { newId, newOccurrenceId } = draft;
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (input.disabled || !input.value.trim()) return;
      input.disabled = submit.disabled = true;
      try {
        if (!this.store.snapshot) throw new Error("Reconnect to Pending before adding tasks.");
        await this.store.mutate(capturePlan(this.store.snapshot, {
          newId, newOccurrenceId, listId: list.id, title: input.value, priority: 0,
          assigneeId: null, date: view === "today" ? this.store.today : "", time: "",
        }));
        this.quickDrafts.delete(view);
        if (this.selected === view) {
          this.render(true);
          this.center.querySelector<HTMLInputElement>(".pending-quick input")?.focus();
        }
        new Notice("Task added to Pending.");
      } catch (error) {
        new Notice(describeError(error));
        input.disabled = submit.disabled = false;
        input.focus();
      }
    };
  }

  private renderNavigation(containers: Container[], lists: Container[], snapshot: Snapshot, addTask?: () => void): void {
    const nav = this.nav;
    const top = nav.createDiv({ cls: "pending-pane-heading" });
    const brand = top.createEl("strong", { cls: "pending-brand" });
    leadingIcon(brand, pendingIcon);
    brand.createSpan({ text: "pending" });
    iconButton(top, "panel-left-close", "Hide lists", () => {
      this.contentEl.removeClass("is-browsing");
      this.contentEl.addClass("is-collapsed");
    });
    const { workspaceRoots } = workspaceNavigation(snapshot);
    const newChild = (parent: Container, kind: Container["container_type"]) => {
      new ContainerDialog(this.app, this.store, parent, { kind, done: (id) => {
        this.folderState.set(parent.id, true);
        if (kind === "list") this.navigate(id);
        else {
          this.render();
          this.nav.querySelector<HTMLElement>('[data-folder="' + id + '"]')?.scrollIntoView({ block: "nearest" });
        }
      } }).open();
    };
    const createMenu = (parent: Container) => {
      const menu = new Menu();
      menu.addItem((entry) => entry.setTitle("New list").setIcon("list-plus").onClick(() => newChild(parent, "list")));
      menu.addItem((entry) => entry.setTitle(workspaceRoots.has(parent.id) ? "New folder" : "New subfolder")
        .setIcon("folder-plus").onClick(() => newChild(parent, "folder")));
      return menu;
    };
    const byId = new Map(lists.map((item) => [item.id, item]));
    const records = new Map(snapshot.containers.map((item) => [item.id, item]));
    const reveal = (id: string) => {
      this.folderState.set(id, true);
      this.render();
    };
    const bindTree = (el: HTMLElement, id: string) => {
      const item = records.get(id)!;
      if (!item.is_scratch && !workspaceRoots.has(id) && canWrite(snapshot, item)) {
        draggable(el, item, this.store);
        treeTarget(el, this.store, item, workspaceRoots, reveal);
      }
    };
    const attachActions = (host: HTMLElement, name: string, buildMenu: () => Menu) => {
      const more = iconButton(host, "more-horizontal", "Actions for " + name, () => {
        const menu = buildMenu();
        more.setAttribute("aria-expanded", "true");
        menu.onHide(() => more.setAttribute("aria-expanded", "false"));
        showMenu(more, menu);
      });
      more.addClass("pending-tree-more");
      more.setAttribute("aria-haspopup", "menu");
      more.setAttribute("aria-expanded", "false");
      host.oncontextmenu = event => {
        event.preventDefault();
        event.stopPropagation();
        buildMenu().showAtMouseEvent(event);
      };
    };
    const listMenu = (list: Container) => {
      const menu = new Menu();
      if (canWrite(snapshot, list)) {
        menu.addItem(entry => entry.setTitle("New task").setIcon("list-plus")
          .onClick(() => new QuickAdd(this.app, this.store, list).open()));
        if (!list.is_scratch) menu.addItem(entry => entry.setTitle("Rename list").setIcon("pencil")
          .onClick(() => new ContainerDialog(this.app, this.store, list).open()));
      }
      menu.addItem(entry => entry.setTitle("Copy list embed").setIcon("link")
        .onClick(() => copyReference({ type: "list", id: list.id })));
      return menu;
    };
    const row = (parent: HTMLElement, id: string, icon: string, name: string) => {
      const list = byId.get(id);
      const hasActions = list && !workspaceRoots.has(id);
      const host = hasActions ? parent.createDiv({ cls: "pending-tree-item" }) : parent;
      const button = host.createEl("button", { cls: "pending-tree-row", attr: { type: "button", "aria-current": String(id === this.selected) } });
      if (!list) button.dataset.view = id;
      if (list && icon !== "star") artwork(button, this.store, list.icon || icon, list.color);
      else leadingIcon(button, icon);
      button.createSpan({ text: name });
      button.onclick = () => this.navigate(id);
      if (hasActions) {
        if (icon !== "star") bindTree(host, id);
        attachActions(host, name, () => listMenu(list));
        if (canWrite(snapshot, list)) dropTarget(host, this.store, async (task) => {
          if (task.container_id === id) return;
          this.checkEdit(task);
          await this.store.mutate(moveToList(snapshot, task, list));
        }, "Move to " + list.name, (task) => task.container_id !== id &&
          task.space_id === list.space_id && task.workflow_id === list.workflow_id);
      }
    };
    if (addTask) {
      const add = nav.createEl("button", { cls: "pending-nav-add", attr: { type: "button" } });
      leadingIcon(add, "circle-plus");
      add.createSpan({ text: "Add task" });
      add.onclick = addTask;
    }
    for (const id of Object.keys(smartViews) as SmartView[]) {
      row(nav, id, smartViews[id].icon, smartViews[id].label);
    }
    const favorites = lists.filter((list) => this.favorites.has(list.id));
    if (favorites.length) {
      nav.createDiv({ cls: "pending-section", text: "Favorites" });
      for (const list of favorites) row(nav, list.id, "star", list.name);
    }
    const section = nav.createDiv({ cls: "pending-section pending-list-section" });
    section.createSpan({ text: "Your folders & lists" });
    const root = snapshot.containers.find((item) => workspaceRoots.has(item.id) && canWrite(snapshot, item));
    if (root) {
      treeTarget(section, this.store, root, workspaceRoots, reveal);
      const add = iconButton(section, "plus", "New folder or list at root", () => showMenu(add, createMenu(root)));
    }
    const children = new Map<string | null, Container[]>();
    const ids = new Set(containers.map((item) => item.id));
    const ancestors = new Set<string>();
    let parent = containers.find((item) => item.id === this.selected)?.parent_id;
    while (parent && !ancestors.has(parent)) {
      ancestors.add(parent);
      parent = containers.find((item) => item.id === parent)?.parent_id;
    }
    for (const item of containers) {
      const id = item.parent_id && ids.has(item.parent_id) ? item.parent_id : null;
      const branch = children.get(id) ?? [];
      branch.push(item);
      children.set(id, branch);
    }
    const append = (host: HTMLElement, id: string | null) => {
      for (const item of children.get(id) ?? []) {
        if (item.container_type === "list") {
          row(host, item.id, "list", item.name);
          continue;
        }
        const header = host.createDiv({ cls: "pending-tree-item pending-folder-row" });
        const childrenEl = host.createDiv({ cls: "pending-tree-children" });
        const toggle = iconButton(header, "chevron-right", "Toggle " + item.name, () => {
          const open = childrenEl.hidden;
          this.folderState.set(item.id, open);
          displayChildren(open);
        });
        toggle.addClass("pending-folder-toggle");
        const displayChildren = (open: boolean) => {
          childrenEl.hidden = !open;
          toggle.setAttribute("aria-expanded", String(open));
          setIcon(toggle, open ? "chevron-down" : "chevron-right");
        };
        displayChildren(this.folderState.get(item.id) ?? ancestors.has(item.id));
        const button = header.createEl("button", { cls: "pending-tree-row", attr: {
          type: "button", "aria-current": String(this.selected === item.id),
        } });
        button.dataset.folder = item.id;
        bindTree(header, item.id);
        button.onclick = () => {
          this.folderState.set(item.id, true);
          this.navigate(item.id);
        };
        artwork(button, this.store, item.icon || "folder", item.color);
        button.createSpan({ text: item.name });
        if (canWrite(snapshot, item)) attachActions(header, item.name, () => createMenu(item));
        append(childrenEl, item.id);
      }
    };
    append(nav, null);
  }
}
