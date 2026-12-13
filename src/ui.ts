import { sourceNote } from "./source-notes";
import { priorityMark } from "./priority";
import { pendingIcon } from "./brand";
import { QuickAdd } from "./quick-add";
import { artwork } from "./artwork";
import { draggable } from "./drag";
import { creation } from "./list-actions";
import { App, Menu, Modal, Notice, Scope, Setting, setIcon } from "obsidian";
import { canWrite, describeError, type Container, type Snapshot, type Task } from "./api";
import { completionCheckbox } from "./completion";
import { ordered } from "./navigation";
import { inlineReference, markdownReference, type Reference } from "./references";
import type { PendingStore } from "./store";
import { TaskEditor } from "./task-editor";
import { displaySchedule } from "./display-schedule";
import { groupVisibleTasks, scheduleLabel, taskFilters, type TaskFilter } from "./task-filters";

export function iconButton(parent: HTMLElement, icon: string, label: string, action: () => void): HTMLButtonElement {
  const button = parent.createEl("button", {
    cls: "clickable-icon pending-icon-button",
    attr: { type: "button", title: label, "aria-label": label },
  });
  setIcon(button, icon);
  button.addEventListener("click", action);
  return button;
}

export function status(parent: HTMLElement, store: PendingStore): void {
  if (!store.error && store.loading && !store.snapshot) {
    const loading = parent.createDiv({ cls: "pending-startup", attr: { role: "status" } });
    setIcon(loading.createSpan({ cls: "pending-brand", attr: { "aria-hidden": "true" } }), pendingIcon);
    loading.createEl("p", { text: "Opening Pending…" });
    return;
  }
  const message = store.error
    || "Loading Pending…";
  parent.createEl("p", { text: message, cls: "pending-status", attr: { role: "status" } });
}

export function retrySaveButton(parent: HTMLElement, store: PendingStore, id: string, done?: () => void): void {
  const button = parent.createEl("button", { text: "Retry previous save", attr: { type: "button" } });
  setIcon(button.createSpan({ prepend: true, cls: "pending-leading-icon" }), "refresh-cw");
  button.onclick = async () => {
    button.disabled = true;
    try {
      await store.retrySave(id);
      new Notice("Previous save confirmed in Pending.");
      done?.();
    } catch (error) {
      new Notice(describeError(error));
    } finally { button.disabled = false; }
  };
}

export function copyReference(reference: Reference): void {
  void navigator.clipboard.writeText(markdownReference(reference)).then(
    () => new Notice("Pending embed copied."),
    () => new Notice("Couldn’t copy the embed. Use Pending: Insert task or list embed from the command palette."),
  );
}

export class ContainerDialog extends Modal {
  constructor(app: App, private readonly store: PendingStore, private readonly list: Container,
    private readonly create?: { kind: Container["container_type"]; done: (id: string) => void }) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("pending-dialog");
    this.store.appearance.apply(this.modalEl);
    const kind = this.create?.kind ?? "list";
    const label = kind === "folder" ? "Folder name" : "List name";
    this.setTitle(this.create ? "New " + kind + " in " + this.list.name : "Rename list");
    const id = crypto.randomUUID();
    const form = this.contentEl.createEl("form");
    const field = new Setting(form).setName(label);
    const name = field.controlEl.createEl("input", { attr: { type: "text", maxlength: "200", "aria-label": label } });
    name.value = this.create ? "" : this.list.name;
    setIcon(field.nameEl.createSpan({ prepend: true, cls: "pending-leading-icon" }), kind);
    const error = form.createDiv({ cls: "pending-form-error", attr: { role: "alert" } });
    const footer = form.createDiv({ cls: "modal-button-container" });
    const cancel = footer.createEl("button", { text: "Cancel", attr: { type: "button" } });
    cancel.addEventListener("click", () => this.close());
    const save = footer.createEl("button", { text: this.create ? "Create " + kind : "Save", cls: "mod-cta", attr: { type: "submit" } });
    setIcon(cancel.createSpan({ prepend: true, cls: "pending-leading-icon" }), "x");
    setIcon(save.createSpan({ prepend: true, cls: "pending-leading-icon" }), this.create ? "plus" : "check");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (save.disabled) return;
      const value = name.value.trim();
      if (!value) {
        error.setText("Enter a " + kind + " name.");
        name.focus();
        return;
      }
      save.disabled = true;
      try {
        if (this.create) {
          const snapshot = this.store.snapshot;
          if (!snapshot) throw new Error("Reconnect to Pending and try again.");
          await this.store.mutate(creation(snapshot, this.list, kind, value, id));
          this.create.done(id);
        } else if (value !== this.list.name) {
          await this.store.mutate({
            type: "container.update", entity_id: this.list.id, space_id: this.list.space_id,
            base_version: this.list.version, expected_fields: { name: this.list.name }, patch: { name: value },
          });
          new Notice("List renamed.");
        }
        this.close();
      } catch (reason) {
        error.setText(describeError(reason));
        save.disabled = false;
      }
    });
    name.focus();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export interface RowOptions {
  select?: (task: Task) => void;
  selectedId?: string;
  location?: string;
}

// Store notifications rebuild task rows. Reattach active editors only to still-writable
// copies of the same task or its offline snapshot. Keep the original edit version.
export function refreshTaskRows(root: HTMLElement, store: PendingStore, render: () => void): void {
  const editors = Array.from(root.querySelectorAll<HTMLElement>(".pending-inline-rename"));
  const focused = root.doc.activeElement;
  const drafts = editors.map(editor => {
    const row = editor.closest<HTMLElement>("[data-task]")!;
    const selector = `[data-task="${CSS.escape(row.dataset.task!)}"]`;
    return { editor, selector, index: Array.from(root.querySelectorAll(selector)).indexOf(row), id: row.dataset.task };
  });
  render();
  const snapshot = store.snapshot;
  if (!snapshot) return;
  for (const { editor, selector, index, id } of drafts) {
    if (editor.isConnected) continue;
    const task = snapshot.tasks.find(item => item.id === id);
    if (!task || editor.dataset.device !== snapshot.capabilities.device_id || (!store.offline && !canWrite(snapshot, task))) continue;
    const save = editor.querySelector<HTMLButtonElement>('button[aria-label="Save title"]');
    if (save) save.disabled = store.offline;
    const host = root.querySelectorAll(selector)[index]?.querySelector(".pending-row-body");
    if (!host) continue;
    host.appendChild(editor);
    if (focused && editor.contains(focused)) (focused as HTMLElement).focus({ preventScroll: true });
  }
}

function editTitle(host: HTMLElement, task: Task, store: PendingStore): void {
  if (host.querySelector("input")) return;
  const editor = host.createDiv({ cls: "pending-inline-rename" });
  editor.dataset.device = store.snapshot?.capabilities.device_id;
  const field = editor.createEl("input", { attr: { type: "text", maxlength: "500", "aria-label": "Task title" } });
  field.value = task.title;
  const cancel = () => {
    const body = editor.parentElement;
    editor.remove();
    body?.querySelector("button")?.focus();
  };
  const save = async () => {
    const value = field.value.trim();
    if (field.disabled || store.offline) return;
    if (!value) { new Notice("Enter a task title."); field.focus(); return; }
    if (value === task.title) { cancel(); return; }
    field.disabled = true;
    try {
      await store.mutate({
        type: "task.update", entity_id: task.id, space_id: task.space_id, base_version: task.version,
        expected_fields: { title: task.title }, patch: { title: value },
      });
      cancel();
    } catch (error) {
      field.disabled = false;
      field.focus();
      new Notice(describeError(error));
    }
  };
  field.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter" || event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Enter") void save();
      else cancel();
    }
  });
  iconButton(editor, "check", "Save title", () => { void save(); });
  iconButton(editor, "x", "Cancel rename", cancel);
  field.focus();
  field.select();
}

export function renderTask(
  parent: HTMLElement, task: Task, snapshot: Snapshot, store: PendingStore, app: App, options: RowOptions = {},
): void {
  const row = parent.createDiv({ cls: "pending-task-row" });
  row.dataset.task = task.id;
  row.toggleClass("is-selected", options.selectedId === task.id);
  const writable = canWrite(snapshot, task);
  const done = task.stage_category === "done";
  completionCheckbox(row, task, writable, store, app);
  if (writable && options.select) draggable(row, task, store);
  if (task.icon && task.icon_mode !== "none") artwork(row, store, task.icon, task.icon_color);
  const body = row.createDiv({ cls: "pending-row-body" });
  const open = () => {
    if (options.select) options.select(task);
    else new TaskEditor(app, store, snapshot, { task }, row).open();
  };
  const title = body.createEl("button", { cls: "pending-task-name", attr: { type: "button" } });
  title.createSpan({ text: task.title });
  if (task.description && parent.closest(".pending-task-list")) {
    title.createSpan({ cls: "pending-task-snippet", text: task.description });
  }
  if (done) title.addClass("is-done");
  title.addEventListener("click", open);
  const metadata = title.createSpan({ cls: "pending-metadata" });
  const detail = (icon: string, label: string, cls = "") => {
    const part = metadata.createSpan({ cls });
    const mark = part.createSpan({ cls: "pending-leading-icon" });
    if (icon === "zap" && task.priority) priorityMark(mark, task.priority);
    else setIcon(mark, icon);
    part.createSpan({ text: label });
  };
  if (options.location) detail("list", options.location);
  const schedule = displaySchedule(task, snapshot.capabilities.account_timezone);
  if (schedule) {
    const today = store.today;
    detail("calendar", scheduleLabel(schedule, today), !done && schedule.date < today ? "is-overdue" : "");
  }
  if (task.priority) detail("zap", ["", "Low", "Medium", "High"][task.priority], "priority-" + task.priority);
  if (task.recurrence) detail("repeat", task.recurrence.phrase || "Repeats");
  if (task.stage_category === "pending") {
    detail("clock", snapshot.capabilities.stages.find((item) => item.id === task.stage_id)?.name ?? "Pending");
  }
  if (task.labels?.length) detail("tags", task.labels.map((item) => item.name).join(", "));
  if (task.assignee_display) detail("user-round", task.assignee_display);
  const menu = () => {
    const actions = new Menu();
    if (writable) {
      actions.addItem((item) => item.setTitle("Edit task").setIcon("pencil").onClick(open));
      actions.addItem((item) => item.setTitle("Rename task").setIcon("text-cursor-input").onClick(() => editTitle(body, task, store)));
      const list = snapshot.containers.find((item) => item.id === task.container_id);
      if (list && canWrite(snapshot, list)) actions.addItem((item) => item.setTitle("Add subtask").setIcon("list-plus")
        .onClick(() => new TaskEditor(app, store, snapshot, { list, parent: task }, row).open()));
    }
    const openSource = sourceNote(app, store, task.id);
    if (openSource) actions.addItem(item => item.setTitle("Open source note").setIcon("file-text").onClick(openSource));
    actions.addItem(item => item.setTitle("Copy inline reference").setIcon("text-cursor").onClick(() => {
      void navigator.clipboard.writeText(inlineReference(task.id)).then(() => new Notice("Inline reference copied."),
        () => new Notice("Use Pending: Insert inline task reference instead."));
    }));
    actions.addItem((item) => item.setTitle("Copy task embed").setIcon("link")
      .onClick(() => copyReference({ type: "task", id: task.id })));
    actions.addItem((item) => item.setTitle("Open in Pending").setIcon("external-link")
      .onClick(() => { window.open(store.taskUrl(task.id), "_blank", "noopener,noreferrer"); }));
    return actions;
  };
  if (writable) title.addEventListener("focus", () => {
    // Obsidian handles its Rename file shortcut before DOM keydown listeners.
    const scope = new Scope(app.scope);
    scope.register([], "F2", () => {
      editTitle(body, task, store);
      return false;
    });
    app.keymap.pushScope(scope);
    title.addEventListener("blur", () => app.keymap.popScope(scope), { once: true });
  });
  row.addEventListener("contextmenu", (event) => {
    if (body.querySelector("input")) return;
    event.preventDefault();
    event.stopPropagation();
    menu().showAtMouseEvent(event);
  });
  const more = iconButton(row, "more-horizontal", "Actions for " + task.title, () => showMenu(more, menu()));
  more.addClass("pending-row-actions");
}

export function showMenu(trigger: HTMLElement, menu: Menu): void {
  const rect = trigger.getBoundingClientRect();
  menu.showAtPosition({ x: rect.left, y: rect.bottom }, trigger.ownerDocument);
}

export function renderTaskTree(parent: HTMLElement, tasks: Task[], filter: TaskFilter, snapshot: Snapshot,
  store: PendingStore, app: App, options: RowOptions = {}, names?: Map<string, string>): void {
  const byParent = groupVisibleTasks(tasks, filter);
  if (!byParent.size) {
    const message = filter === "completed" ? "No completed tasks." : filter === "incomplete" ? "No incomplete tasks." : "No tasks.";
    parent.createEl("p", { text: message, cls: "pending-status" });
    return;
  }
  const appendTasks = (target: HTMLElement, parentId: string | null): void => {
    for (const task of byParent.get(parentId) ?? []) {
      renderTask(target, task, snapshot, store, app, { ...options, location: names?.get(task.container_id ?? "") });
      if (byParent.has(task.id)) appendTasks(target.createDiv({ cls: "pending-subtasks" }), task.id);
    }
  };
  appendTasks(parent.createDiv({ cls: "pending-task-list" }), null);
}

export function renderList(
  parent: HTMLElement, list: Container, snapshot: Snapshot, store: PendingStore, app: App,
  options: {
    filter: TaskFilter;
    onFilterChange: (filter: TaskFilter) => void;
    refresh?: boolean;
  },
): void {
  const { filter, onFilterChange } = options;
  const header = parent.createDiv({ cls: "pending-list-header" });
  const heading = header.createEl("h4", { cls: "pending-list-heading" });
  artwork(heading, store, list.icon || "list", list.color);
  heading.createSpan({ text: list.name });
  const actions = header.createDiv({ cls: "pending-list-actions" });
  renderTaskFilter(actions, filter, onFilterChange);
  if (canWrite(snapshot, list)) {
    iconButton(actions, "plus", `Add task to ${list.name}`, () => new QuickAdd(app, store, list, "", "embeds").open());
  }
  if (options.refresh) {
    const refresh = iconButton(actions, "refresh-cw", "Refresh Pending embed", () => { void store.refresh(); });
    refresh.disabled = store.loading || !store.connected;
  }
  const tasks = ordered(snapshot.tasks.filter((task) => task.container_id === list.id));
  renderTaskTree(parent, tasks, filter, snapshot, store, app);
}

export function renderTaskFilter(parent: HTMLElement, filter: TaskFilter, onChange: (next: TaskFilter) => void): void {
  const button = parent.createEl("button", {
    cls: "pending-filter-trigger",
    attr: {
      type: "button",
      "aria-label": `Filter tasks: ${taskFilters[filter].label}`,
      "aria-haspopup": "menu",
      "aria-expanded": "false",
    },
  });
  setIcon(button.createSpan({ cls: "pending-leading-icon" }), "sliders-horizontal");
  button.createSpan({ text: taskFilters[filter].label });
  setIcon(button.createSpan({ cls: "pending-leading-icon" }), "chevron-down");
  button.addEventListener("click", () => {
    const menu = new Menu().setUseNativeMenu(false);
    for (const key of Object.keys(taskFilters) as TaskFilter[]) {
      const { icon, label } = taskFilters[key];
      menu.addItem((item) => item.setTitle(label).setIcon(icon).setChecked(key === filter).onClick(() => onChange(key)));
    }
    menu.onHide(() => button.setAttribute("aria-expanded", "false"));
    button.setAttribute("aria-expanded", "true");
    const rect = button.getBoundingClientRect();
    menu.showAtPosition({ x: rect.left, y: rect.bottom }, button.ownerDocument);
  });
}
