import { App, Menu, Modal, Notice, Setting, setIcon } from "obsidian";
import { canWrite, describeError, taskCompletion, type Container, type Snapshot, type Task } from "./api";
import { ordered } from "./navigation";
import { markdownReference, type Reference } from "./references";
import type { PendingStore } from "./store";
import { TaskEditor } from "./task-editor";
import { groupVisibleTasks, taskFilters, type TaskFilter } from "./task-filters";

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
  const message = store.error
    || (store.loading ? "Loading Pendingâ€¦" : "Add a Pending API key in Settings â†’ Pending.");
  parent.createEl("p", { text: message, cls: "pending-status", attr: { role: "status" } });
}

export function copyReference(reference: Reference): void {
  void navigator.clipboard.writeText(markdownReference(reference)).then(
    () => new Notice("Pending embed copied."),
    () => new Notice("Couldnâ€™t copy the embed. Use Pending: Insert task or list embed from the command palette."),
  );
}

class RenameListDialog extends Modal {
  constructor(app: App, private readonly store: PendingStore, private readonly list: Container) {
    super(app);
  }

  onOpen(): void {
    this.setTitle("Rename list");
    const form = this.contentEl.createEl("form");
    const field = new Setting(form).setName("List name");
    const name = field.controlEl.createEl("input", { attr: { type: "text", maxlength: "200", "aria-label": "List name" } });
    name.value = this.list.name;
    const error = form.createDiv({ cls: "pending-form-error", attr: { role: "alert" } });
    const footer = form.createDiv({ cls: "modal-button-container" });
    const cancel = footer.createEl("button", { text: "Cancel", attr: { type: "button" } });
    cancel.addEventListener("click", () => this.close());
    const save = footer.createEl("button", { text: "Save", cls: "mod-cta", attr: { type: "submit" } });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (save.disabled) return;
      const value = name.value.trim();
      if (!value) {
        error.setText("Enter a list name.");
        name.focus();
        return;
      }
      save.disabled = true;
      try {
        if (value !== this.list.name) {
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

export function renderTask(
  parent: HTMLElement, task: Task, snapshot: Snapshot, store: PendingStore, app: App, copy: boolean,
): void {
  const row = parent.createDiv({ cls: "pending-task-row" });
  const writable = canWrite(snapshot, task);
  const done = task.stage_category === "done";
  const completion = row.createEl("input", {
    attr: { type: "checkbox", "aria-label": `${done ? "Reopen" : "Complete"} ${task.title}` },
  });
  completion.checked = done;
  completion.disabled = !writable || Boolean(task.recurrence || task.turn_taking);
  if (writable && completion.disabled) completion.title = "Manage recurring and turn-taking completions in Pending.";
  completion.addEventListener("change", async () => {
    completion.disabled = true;
    try {
      await store.mutate(taskCompletion(task));
    } catch (error) {
      completion.checked = done;
      completion.disabled = false;
      new Notice(describeError(error));
    }
  });
  const title = row.createEl("span", { text: task.title, cls: "pending-task-name" });
  if (done) title.addClass("is-done");
  if (task.stage_category === "pending") {
    const stage = snapshot.capabilities.stages.find((item) => item.id === task.stage_id);
    if (stage) row.createEl("span", { text: stage.name, cls: "pending-task-stage" });
  }
  if (writable) {
    iconButton(row, "pencil", `Edit ${task.title}`, () => new TaskEditor(app, store, snapshot, { task }).open());
  }
  if (copy) iconButton(row, "link", `Copy embed for ${task.title}`, () => copyReference({ type: "task", id: task.id }));
}

export function renderList(
  parent: HTMLElement, list: Container, snapshot: Snapshot, store: PendingStore, app: App,
  options: {
    filter: TaskFilter;
    onFilterChange: (filter: TaskFilter) => void;
    workspace?: boolean;
    workspaceRoot?: boolean;
    refresh?: boolean;
  },
): void {
  const { workspace, workspaceRoot, filter, onFilterChange } = options;
  const header = parent.createDiv({ cls: "pending-list-header" });
  const heading = header.createEl(workspace ? "h2" : "h4", { cls: "pending-list-heading" });
  const icon = heading.createSpan({ cls: "pending-leading-icon" });
  setIcon(icon, "list");
  heading.createSpan({ text: list.name });
  const actions = header.createDiv({ cls: "pending-list-actions" });
  renderTaskFilter(actions, filter, onFilterChange);
  if (canWrite(snapshot, list)) {
    iconButton(actions, "plus", `Add task to ${list.name}`, () => new TaskEditor(app, store, snapshot, { list }).open());
    if (workspace && !list.is_scratch && !workspaceRoot) {
      iconButton(actions, "pencil", `Rename ${list.name}`, () => new RenameListDialog(app, store, list).open());
    }
  }
  if (workspace) iconButton(actions, "link", `Copy embed for ${list.name}`, () => copyReference({ type: "list", id: list.id }));
  if (options.refresh) {
    const refresh = iconButton(actions, "refresh-cw", "Refresh Pending embed", () => { void store.refresh(); });
    refresh.disabled = store.loading || !store.connected;
  }
  const tasks = ordered(snapshot.tasks.filter((task) => task.container_id === list.id));
  const byParent = groupVisibleTasks(tasks, filter);
  if (!byParent.size) {
    const message = {
      incomplete: "No incomplete tasks.",
      completed: "No completed tasks.",
      all: "No tasks in this list.",
    }[filter];
    parent.createEl("p", { text: tasks.length ? message : "No tasks in this list.", cls: "pending-status" });
    return;
  }
  const appendTasks = (target: HTMLElement, parentId: string | null): void => {
    for (const task of byParent.get(parentId) ?? []) {
      renderTask(target, task, snapshot, store, app, Boolean(workspace));
      if (byParent.has(task.id)) appendTasks(target.createDiv({ cls: "pending-subtasks" }), task.id);
    }
  };
  appendTasks(parent.createDiv({ cls: "pending-task-list" }), null);
}

function renderTaskFilter(parent: HTMLElement, filter: TaskFilter, onChange: (next: TaskFilter) => void): void {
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
