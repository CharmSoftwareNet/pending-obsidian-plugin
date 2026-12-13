import { sourceNote } from "./source-notes";
import { descriptionEditor, priorityEditor, titleEditor } from "./task-properties";
import { inheritAppearance } from "./appearance";
import { attachPicker } from "./calendar";
import { artwork, IconPicker } from "./artwork";
import { App, Modal, Notice, Setting, setIcon } from "obsidian";
import { canWrite, describeError, type Container, type IconMode, type RepeatDefinition, type RepeatUnit, type Schedule, type Snapshot, type Task, type TaskLabel, type TaskNotifications } from "./api";
import { ordered, workspaceNavigation } from "./navigation";
import type { PendingStore } from "./store";
import { deleteTask, permittedStages, taskEditPlan, type RepeatChange, type TaskDraft } from "./task-edit";

export interface TaskEditorTarget {
  task?: Task;
  list?: Container;
  parent?: Task;
  date?: string;
  assigneeId?: string;
}

type Option = [value: string, label: string, icon?: string];
const styledPicker = globalThis.CSS?.supports("appearance", "base-select")
  && CSS.supports("selector(::picker(select))");

function glyph(parent: HTMLElement, icon: string): void {
  setIcon(parent.createSpan({ prepend: true, cls: "pending-editor-icon", attr: { "aria-hidden": "true" } }), icon);
}

function setting(parent: HTMLElement, icon: string, label: string): Setting {
  const field = new Setting(parent).setName(label);
  field.settingEl.addClass("pending-editor-field");
  field.controlEl.dataset.icon = icon;
  return field;
}

function controlShell(parent: HTMLElement, icon: string): HTMLElement {
  const shell = parent.createDiv({ cls: "pending-editor-control" });
  glyph(shell, icon);
  return shell;
}

function select(field: Setting, label: string, options: Option[], value: string): HTMLSelectElement {
  const icon = field.controlEl.dataset.icon!;
  const control = controlShell(field.controlEl, icon).createEl("select", {
    attr: { "aria-label": label, "data-icon": icon },
  });
  if (styledPicker) {
    const trigger = control.createEl("button", { attr: { type: "button" } });
    trigger.append(control.doc.createElement("selectedcontent"));
  }
  setOptions(control, options, value);
  return control;
}

function setOptions(control: HTMLSelectElement, options: Option[], value: string): void {
  for (const option of Array.from(control.options)) option.remove();
  for (const [id, label, icon] of options) {
    const option = control.createEl("option", { text: label, value: id });
    if (styledPicker) glyph(option, icon ?? (id ? control.dataset.icon! : "minus"));
  }
  control.value = options.some(([id]) => id === value) ? value : options[0]?.[0] ?? "";
}

function input(field: Setting, label: string, type: string, value = ""): HTMLInputElement {
  const icon = field.controlEl.dataset.icon!;
  if (type === "checkbox") glyph(field.nameEl, icon);
  const parent = type === "checkbox" ? field.controlEl : controlShell(field.controlEl, icon);
  const control = parent.createEl("input", { attr: { type, "aria-label": label } });
  control.value = value;
  return control;
}

function action<T extends HTMLElement>(control: T, icon: string): T {
  control.addClass("pending-editor-action");
  glyph(control, icon);
  return control;
}

function pathName(record: Container, byId: Map<string, Container>): string {
  const segments = [record.name];
  let id = record.parent_id;
  while (id && byId.has(id)) {
    const parent = byId.get(id)!;
    segments.unshift(parent.name);
    id = parent.parent_id;
  }
  return segments.join(" / ");
}

export function readOnlyTask(host: HTMLElement, task: Task, store: PendingStore): void {
  const info = host.createDiv({ cls: "pending-readonly" });
  info.createEl("h3", { text: task.title });
  info.createEl("p", { text: task.description });
  info.createEl("a", { text: "Open in Pending", href: store.taskUrl(task.id),
    attr: { target: "_blank", rel: "noopener noreferrer" } });
}

export class TaskEditor extends Modal {
  private unsubscribe?: () => void;
  constructor(app: App, private readonly store: PendingStore, private readonly snapshot: Snapshot,
    private readonly target: TaskEditorTarget, source: HTMLElement) {
    super(app);
    inheritAppearance(this.modalEl, source);
  }

  onOpen(): void {
    this.setTitle(this.target.task ? this.target.task.title : this.target.parent ? "Add subtask" : "Add task");
    this.modalEl.addClass("pending-task-editor-modal");
    const task = this.target.task;
    let editor: TaskForm | undefined;
    const updateAccess = () => {
      const current = this.store.snapshot;
      if (!current || current.capabilities.device_id !== this.snapshot.capabilities.device_id) {
        this.close();
        return false;
      }
      if (task) {
        const latest = current.tasks.find(item => item.id === task.id);
        if (!latest) { this.close(); return false; }
        if (!canWrite(current, latest) && !(this.store.offline && editor)) {
          editor = undefined;
          this.setTitle("Task details");
          this.contentEl.empty();
          readOnlyTask(this.contentEl, latest, this.store);
          return false;
        }
      }
      if (!task && this.target.list && !this.store.offline) {
        const destination = current.containers.find(item => item.id === this.target.list!.id);
        if (!destination || !canWrite(current, destination)) { this.close(); return false; }
      }
      editor?.updateActions();
      return true;
    };
    this.unsubscribe = this.store.subscribe(updateAccess);
    if (updateAccess()) {
      editor = new TaskForm(this.app, this.store, this.snapshot, this.target, () => this.close());
      editor.mount(this.contentEl, this.titleEl);
    }
  }

  onClose(): void {
    this.unsubscribe?.();
    this.contentEl.empty();
  }
}

export class TaskForm {
  updateActions = () => {};
  dirty = false;
  saving = false;
  private readonly newId = crypto.randomUUID();
  private readonly newOccurrenceId = crypto.randomUUID();

  constructor(
    private readonly app: App, private readonly store: PendingStore,
    private readonly snapshot: Snapshot, readonly target: TaskEditorTarget,
    private readonly close: () => void,
  ) {}

  mount(host: HTMLElement, header: HTMLElement): void {
    const { task, parent } = this.target;
    const { snapshot, store } = this;
    const list = this.target.list ?? snapshot.containers.find((item) => item.id === task?.container_id) ?? null;
    const form = host.createEl("form", { cls: "pending-task-editor", attr: { novalidate: "" } });
    form.addEventListener("input", () => { this.dirty = true; });
    form.addEventListener("change", () => { this.dirty = true; });
    const scroll = form.createDiv({ cls: "pending-editor-scroll" });
    const fields = scroll.createEl("fieldset", { cls: "pending-editor-fields" });
    const section = (name: string, icon: string, open = false) => {
      const panel = fields.createEl("details", { cls: "pending-editor-appearance" });
      panel.open = open;
      const summary = panel.createEl("summary");
      glyph(summary, icon);
      summary.createSpan({ text: name });
      return panel;
    };
    const taskFields = fields.createEl("section", { cls: "pending-properties" });
    const heading = taskFields.createDiv({ cls: "pending-property-heading" });
    glyph(heading, "square-check");
    heading.createSpan({ text: "Task details" });
    const titleField = setting(taskFields, "text-cursor-input", "Title").setClass("pending-editor-stacked");
    const title = input(titleField, "Title", "text", task?.title);
    title.maxLength = 500;
    const rename = task ? titleEditor(header, store, task, titleField.settingEl, title) : null;
    const description = descriptionEditor(taskFields, task?.description ?? "");
    const priority = priorityEditor(taskFields, task?.priority ?? 0);
    const pair = taskFields.createDiv({ cls: "pending-property-pair" });
    const statusField = setting(pair, "square", "Status");
    const status = select(statusField, "Status", [], "");
    const subtasks = section("Subtasks", "list-tree");
    const tree = workspaceNavigation(snapshot);
    const byId = new Map(tree.containers.map((item) => [item.id, item]));
    const locations = tree.containers.filter((item) => item.container_type === "list"
      && !tree.workspaceRoots.has(item.id)
      && item.space_id === (task?.space_id ?? list?.space_id)
      && canWrite(snapshot, item)
      && (!task || item.workflow_id === task.workflow_id));
    if (list && !locations.some((location) => list.id === location.id)) locations.unshift(list);
    const locationField = setting(taskFields, "list", "List");
    locationField.settingEl.addClass("pending-property-list");
    const location = select(locationField, "List",
      list && locations.length ? locations.map((item) => [item.id, pathName(item, byId)]) : [["", "Current list"]],
      list?.id ?? "");
    location.disabled = !list;
    const parentPicker = select(setting(subtasks, "git-branch", "Parent task"), "Parent task", [], "");
    parentPicker.disabled = !list;
    const blocked = new Set(task ? [task.id] : []);
    const descendants = new Map<string, string[]>();
    for (const row of snapshot.tasks) {
      if (!row.parent_id) continue;
      const children = descendants.get(row.parent_id) ?? [];
      children.push(row.id);
      descendants.set(row.parent_id, children);
    }
    const queue = task ? [task.id] : [];
    for (const id of queue) {
      for (const child of descendants.get(id) ?? []) {
        if (blocked.has(child)) continue;
        blocked.add(child);
        queue.push(child);
      }
    }
    let stages = permittedStages(snapshot.capabilities.stages, task?.workflow_id ?? list?.workflow_id, task ?? null);
    const updateLocation = (keepParent: string | null, keepStage: string | null) => {
      const destination = snapshot.containers.find((item) => item.id === location.value);
      stages = permittedStages(snapshot.capabilities.stages, task?.workflow_id ?? destination?.workflow_id, task ?? null);
      const stageIcons = { open: "circle", pending: "clock", done: "circle-check" };
      const choices: Option[] = stages.map((stage) => [stage.id, stage.name, stageIcons[stage.category]]);
      if (keepStage && !choices.some(([id]) => id === keepStage)) {
        choices.unshift([keepStage, "Current status"]);
      }
      setOptions(status, choices.length ? choices : [["", "Current status"]],
        keepStage ?? stages.find((stage) => stage.category === "open")?.id ?? "");
      status.disabled = !stages.length;
      const candidates: [string, string][] = ordered(snapshot.tasks.filter((row) =>
        !!destination && row.container_id === destination.id && !blocked.has(row.id)))
        .map((row) => [row.id, row.title]);
      if (keepParent && !candidates.some(([id]) => id === keepParent)) candidates.unshift([keepParent, "Current parent"]);
      setOptions(parentPicker, [["", "Top-level task"], ...candidates], keepParent ?? "");
    };
    const syncStatus = () => {
      const category = stages.find((item) => item.id === status.value)?.category ?? task?.stage_category ?? "open";
      statusField.settingEl.dataset.stage = category;
      setIcon(status.parentElement!.querySelector<HTMLElement>(".pending-editor-icon")!,
        { open: "square", pending: "clock", done: "square-check" }[category]);
    };
    status.addEventListener("change", syncStatus);
    updateLocation(task?.parent_id ?? parent?.id ?? null, task?.stage_id ?? null);
    syncStatus();
    location.addEventListener("change", () => { updateLocation(null, task ? status.value : null); syncStatus(); });
    const actorId = snapshot.capabilities.sponsor_actor_id;
    const people: [string, string][] = [["", "Unassigned"]];
    if (actorId) people.push([actorId, "Me"]);
    if (task?.assignee_id && task.assignee_id !== actorId) people.push([task.assignee_id, task.assignee_display ?? "Current assignee"]);
    const assigneeField = setting(pair, "user-round", "Assignee");
    pair.prepend(assigneeField.settingEl);
    const assignee = select(assigneeField, "Assignee", people, task?.assignee_id ?? this.target.assigneeId ?? "");
    assignee.disabled = !!task?.turn_taking;
    assignee.title = "Assign to yourself or clear the assignment. Choose other members in Pending.";
    if (task) location.title = "Move within this Space and workflow. Use Pending for other destinations.";
    const scheduleFields = taskFields.createEl("details", { cls: "pending-property-schedule" });
    const scheduleHeading = scheduleFields.createEl("summary");
    glyph(scheduleHeading, "calendar");
    const scheduleCaption = scheduleHeading.createSpan();
    setIcon(scheduleHeading.createSpan({ cls: "pending-schedule-arrow" }), "chevron-down");
    taskFields.append(locationField.settingEl);
    const tags = this.tags(taskFields, task?.space_id ?? list?.space_id);
    const date = input(setting(scheduleFields, "calendar", "Scheduled date"), "Scheduled date", "date", task?.scheduled?.date ?? this.target.date);
    const time = input(setting(scheduleFields, "clock", "Time"), "Time", "time", task?.scheduled?.time ?? "");
    time.step = "1";
    const zone = input(setting(scheduleFields, "globe", "Time zone"), "Time zone", "text",
      task?.scheduled?.timezone ?? task?.scheduled_timezone ?? snapshot.capabilities.account_timezone ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"));
    const duration = input(setting(scheduleFields, "timer", "Duration in minutes"), "Duration in minutes", "number",
      task?.scheduled?.duration_minutes?.toString());
    duration.min = "1";
    duration.max = "10080";
    const recurring = section("Recurring task", "repeat", !!task?.recurrence);
    fields.append(subtasks);
    const repeatOptions: [string, string][] = [[
      "keep",
      task?.recurrence ? "Keep current repeat" : "Does not repeat",
    ], ["replace", task?.recurrence ? "Change repeat" : "Set repeat"]];
    if (task?.recurrence) repeatOptions.push(["remove", "Turn off repeat"]);
    const repeatSetting = setting(recurring, "repeat", "Repeat");
    if (task?.recurrence) {
      const { phrase, rule, mode, until } = task.recurrence;
      const summary = phrase || (rule ? `Every ${rule.interval} ${rule.unit}${rule.interval === 1 ? "" : "s"}` : "Repeating task");
      repeatSetting.setDesc([summary, !phrase && mode === "completion" ? "after completion" : "", until ? `through ${until}` : ""].filter(Boolean).join(" "));
    }
    const repeat = select(repeatSetting, "Repeat", repeatOptions, "keep");
    const toggle = recurring.querySelector("summary")!.createEl("input", {
      cls: "pending-repeat-switch", attr: { type: "checkbox", role: "switch", "aria-label": "Recurring task" },
    });
    toggle.onchange = () => {
      repeat.value = toggle.checked ? (task?.recurrence ? "keep" : "replace") : (task?.recurrence ? "remove" : "keep");
      recurring.open = toggle.checked;
      if (toggle.checked && !date.value) scheduleFields.open = true;
      repeat.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const repeatDetails = recurring.createDiv({ cls: "pending-repeat-details" });
    const mode = select(setting(repeatDetails, "repeat-2", "Repeat mode"), "Repeat mode", [
      ["calendar", "Calendar schedule"], ["completion", "After completion"],
    ], task?.recurrence?.mode ?? "calendar");
    const interval = input(setting(repeatDetails, "hash", "Repeat every"), "Repeat interval", "number", String(task?.recurrence?.rule?.interval ?? 1));
    interval.min = "1";
    interval.max = "1000";
    interval.required = true;
    const unit = select(setting(repeatDetails, "calendar-range", "Repeat unit"), "Repeat unit", [
      ["day", "Days"], ["week", "Weeks"], ["month", "Months"], ["year", "Years"],
    ], task?.recurrence?.rule?.unit ?? "day");
    const weekdays = setting(repeatDetails, "calendar-days", "Weekdays");
    glyph(weekdays.nameEl, "calendar-days");
    const days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
    const dayFields = days.map((day) => {
      const label = weekdays.controlEl.createEl("label", { cls: "pending-editor-weekday" });
      const choice = label.createEl("input", { attr: { type: "checkbox", "aria-label": day } });
      choice.checked = task?.recurrence?.rule?.weekdays?.includes(day) ?? false;
      label.createSpan({ text: day.slice(0, 3) });
      return choice;
    });
    const until = input(setting(repeatDetails, "calendar-x", "Repeat until"), "Repeat until", "date", task?.recurrence?.until ?? "");
    const reset = input(setting(repeatDetails, "list-restart", "Reset subtasks on repeat"), "Reset subtasks on repeat", "checkbox");
    reset.checked = task?.recurrence?.reset_descendants ?? true;
    const scheduleSupported = task ? "scheduled" in task : snapshot.tasks.some((row) => "scheduled" in row) || !snapshot.tasks.length;
    if (!scheduleSupported) scheduleFields.createEl("p", {
      text: "Use the task link below to schedule this item in Pending.",
      cls: "pending-editor-note",
    });
    const pickers = [date, time, until].map((control) => attachPicker(this.app, control));
    const updateSchedule = () => {
      const day = date.value && new Date(date.value + "T12:00:00").toLocaleDateString(undefined,
        { month: "short", day: "numeric", year: "numeric" });
      scheduleCaption.setText(day ? [day, time.value.slice(0, 5)].filter(Boolean).join(" · ") : "Date & time");
      scheduleHeading.setAttribute("aria-label", day ? "Date & time, " + scheduleCaption.textContent : "Date & time");
      date.disabled = !scheduleSupported;
      time.disabled = !scheduleSupported || !date.value;
      zone.disabled = time.disabled;
      duration.disabled = time.disabled || !time.value;
      repeat.disabled = !scheduleSupported || !!task?.turn_taking;
      toggle.checked = repeat.value === "replace" || (repeat.value === "keep" && !!task?.recurrence);
      toggle.disabled = repeat.disabled;
      repeatDetails.hidden = repeat.disabled || repeat.value !== "replace";
      interval.disabled = repeatDetails.hidden;
      weekdays.settingEl.hidden = mode.value !== "calendar" || unit.value !== "week";
      until.disabled = repeatDetails.hidden || mode.value !== "calendar";
      pickers.forEach((sync) => sync());
    };
    date.addEventListener("change", () => {
      if (!date.value) { time.value = ""; duration.value = ""; }
      updateSchedule();
    });
    time.addEventListener("change", () => {
      if (!time.value) duration.value = "";
      updateSchedule();
    });
    repeat.addEventListener("change", updateSchedule);
    mode.addEventListener("change", updateSchedule);
    unit.addEventListener("change", updateSchedule);
    updateSchedule();
    if (task) {
      const children = ordered(snapshot.tasks.filter((item) => item.parent_id === task.id));
      const summary = subtasks.querySelector("summary")!;
      summary.createSpan({ cls: "pending-child-count", text: String(children.length) });
      for (const child of children) {
        const row = subtasks.createEl("button", { cls: "pending-child", attr: { type: "button" } });
        glyph(row, child.stage_category === "done" ? "circle-check" : "circle");
        row.createSpan({ text: child.title });
        row.disabled = !canWrite(snapshot, child);
        row.onclick = () => {
          const fresh = store.snapshot;
          const item = fresh?.tasks.find((item) => item.id === child.id);
          if (fresh && item && canWrite(fresh, item)) new TaskEditor(this.app, store, fresh, { task: item }, host).open();
        };
      }
    }
    if (task) {
      const files = section("Attachments", "paperclip", true);
      const attachments = task.attachments ?? [];
      files.querySelector("summary")!.createSpan({ cls: "pending-child-count", text: String(attachments.length) });
      for (const file of attachments) files.createDiv({ cls: "pending-file-name", text: file.filename });
      if (!attachments.length) files.createEl("p", { cls: "pending-status", text: "No attachments." });
      action(files.createEl("a", { text: "Manage attachments in Pending",
        href: store.taskUrl(task.id), attr: { target: "_blank", rel: "noopener noreferrer" } }), "external-link");
    }
    const reminder = this.reminder(section("Notifications", "bell", !!task?.notifications?.reminder), scheduleSupported);
    if (task) {
      const comments = section("Comments", "message-square");
      const thread = comments.createDiv({ cls: "pending-thread" });
      let loaded = false;
      comments.ontoggle = async () => {
        if (!comments.open || loaded) return;
        loaded = true;
        thread.setAttribute("aria-busy", "true");
        try {
          const entries = await store.comments(task.id);
          if (!thread.isConnected) return;
          thread.empty();
          if (!entries.length) thread.createEl("p", { cls: "pending-status", text: "No comments yet." });
          for (const entry of entries) {
            const post = thread.createEl("article");
            post.createEl("strong", { text: entry.author_display });
            post.createEl("time", { text: new Date(entry.created_at).toLocaleString() });
            post.createEl("p", { text: entry.body });
          }
        } catch (error) {
          thread.setText(describeError(error));
          loaded = false;
        } finally { thread.removeAttribute("aria-busy"); }
      };
      action(comments.createEl("a", { text: "Reply in Pending", href: store.taskUrl(task.id),
        attr: { target: "_blank", rel: "noopener noreferrer" } }), "external-link");
    }
    const appearance = this.appearance(fields);

    const error = form.createDiv({ cls: "pending-form-error", attr: { role: "alert" } });
    const footer = form.createDiv({ cls: "pending-editor-actions" });
    const tools = footer.createDiv({ cls: "pending-editor-tools" });
    const commit = footer.createDiv({ cls: "pending-editor-commit" });
    const addSubtask = task && list && canWrite(snapshot, list)
      ? subtasks.createEl("button", { text: "Add subtask", cls: "is-quiet", attr: { type: "button" } }) : null;
    addSubtask?.addEventListener("click", () => {
      if (!task || !list || !store.snapshot) return;
      new TaskEditor(this.app, store, store.snapshot, { list, parent: task }, host).open();
    });
    if (addSubtask) action(addSubtask, "list-plus");
    const url = task ? store.taskUrl(task.id) : "";
    if (url) {
      const link = tools.createEl("a", {
        text: "Open in Pending", cls: "is-quiet", href: url,
        attr: { target: "_blank", rel: "noopener noreferrer" },
      });
      action(link, "external-link");
    }
    const openSource = task && sourceNote(this.app, store, task.id);
    if (openSource) {
      const note = tools.createEl("button", { text: "Source note", cls: "is-quiet", attr: { type: "button" } });
      action(note, "file-text");
      note.onclick = () => {
        if (host.closest(".modal") && !this.dirty && !this.saving) this.close();
        openSource();
      };
    }
    const trash = task?.effective_role === "owner"
      ? tools.createEl("button", { text: "Move to Trash", cls: "is-quiet is-danger", attr: { type: "button" } }) : null;
    trash?.addEventListener("click", () => {
      if (task) new TrashTaskDialog(this.app, store, task, () => this.close(), host).open();
    });
    if (trash) action(trash, "trash-2");
    const cancel = action(commit.createEl("button", { text: "Cancel", attr: { type: "button" } }), "x");
    cancel.addEventListener("click", () => this.close());
    const save = action(commit.createEl("button", {
      text: task ? "Save" : "Add task", cls: "mod-cta is-primary", attr: { type: "submit" },
    }), task ? "check" : "plus");

    this.updateActions = () => {
      const blocked = this.saving || store.offline;
      save.disabled = blocked;
      save.title = store.offline ? "Reconnect to save your changes." : "";
      if (trash) trash.disabled = blocked;
      if (addSubtask) addSubtask.disabled = blocked;
      cancel.disabled = this.saving;
      fields.disabled = this.saving;
    };
    this.updateActions();

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (save.disabled) return;
      if (!title.value.trim()) {
        titleField.settingEl.hidden = false;
        title.focus();
        error.setText("Enter a task title.");
        return;
      }
      const invalid = form.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
        "input:invalid, select:invalid, textarea:invalid",
      );
      if (invalid) {
        const group = invalid.closest("details");
        if (group) group.open = true;
        error.setText(invalid.validationMessage);
        invalid.focus();
        return;
      }
      const timeValue = time.value && time.value.length === 5 ? time.value + ":00" : time.value || null;
      const schedule: Schedule | null = date.value ? {
        date: date.value, time: timeValue, timezone: zone.value.trim(),
        duration_minutes: timeValue && duration.value ? duration.valueAsNumber : null,
      } : null;
      const draft: TaskDraft = {
        title: title.value, description: description.value, priority: priority(),
        labels: tags(), assigneeId: assignee.value || null, containerId: location.value || null,
        parentId: parentPicker.value || null, stageId: status.value || null, schedule,
        repeat: repeat.value as RepeatChange, notifications: reminder(), appearance: appearance(),
      };
      if (draft.repeat === "replace") {
        const recurring = task?.recurrence;
        const repeatUnit = unit.value as RepeatUnit;
        const repeatMode = mode.value as RepeatDefinition["mode"];
        const existingRule = repeatMode === "calendar" && recurring?.mode === "calendar" && recurring.rule?.unit === repeatUnit
          ? recurring.rule : null;
        const rule = { ...existingRule, unit: repeatUnit, interval: interval.valueAsNumber };
        if (repeatMode === "calendar" && repeatUnit === "week") {
          const selectedDays = days.filter((_, index) => dayFields[index].checked);
          if (selectedDays.length) rule.weekdays = selectedDays;
          else delete rule.weekdays;
        }
        draft.repeatDefinition = {
          mode: repeatMode, rule, until: repeatMode === "calendar" ? until.value || null : null, reset_descendants: reset.checked,
          ...(existingRule && recurring?.anchor ? { anchor: recurring.anchor } : {}),
          ...(existingRule && recurring?.season ? { season: recurring.season } : {}),
        };
      }
      error.empty();
      this.saving = true;
      this.updateActions();
      try {
        const plan = taskEditPlan({ task: task ?? null, list, stages, newId: this.newId, newOccurrenceId: this.newOccurrenceId }, draft);
        if (plan.length) {
          await store.mutate(plan);
          new Notice(task ? "Saved in Pending." : parent ? "Subtask added to Pending." : "Task added to Pending.");
        }
        this.close();
      } catch (reason) {
        error.setText(describeError(reason));
        this.saving = false;
        this.updateActions();
        if (draft.repeat === "replace" && !date.value) { scheduleFields.open = true; date.focus(); }
      }
    });
    (rename ?? title).focus({ preventScroll: true });
  }

  private reminder(section: HTMLElement, enabled: boolean): () => TaskNotifications | null | undefined {
    const existing = this.target.task?.notifications;
    const prior = existing?.reminder;
    const field = setting(section, "bell", "Reminder");
    if (prior) field.setDesc(`${prior.minutes_before} min before, via ${prior.channels.join(" and ")}`);
    const control = select(field, "Reminder", [
      ["keep", prior ? "Keep current reminder" : "Use existing settings"],
      ["replace", "Set reminder"],
      ...(prior ? [["remove", "Clear task reminder"] as [string, string]] : []),
    ], "keep");
    const details = section.createDiv({ cls: "pending-repeat-details" });
    const minutes = input(setting(details, "timer", "Minutes before"), "Minutes before", "number", String(prior?.minutes_before ?? 15));
    minutes.min = "0";
    minutes.max = "525600";
    minutes.required = true;
    const channels = select(setting(details, "send", "Delivery"), "Reminder delivery", [
      ["push", "Push"], ["email", "Email"], ["both", "Push and email"],
    ], prior?.channels.length === 2 ? "both" : prior?.channels[0] ?? "push");
    const render = () => {
      details.hidden = control.value !== "replace";
      minutes.disabled = details.hidden;
      channels.disabled = details.hidden;
    };
    control.disabled = !enabled;
    control.addEventListener("change", render);
    render();
    return () => {
      if (control.value === "keep") return undefined;
      const notifications: TaskNotifications = existing?.activity ? { activity: existing.activity } : {};
      if (control.value === "replace") {
        notifications.reminder = {
          anchor: "scheduled", minutes_before: minutes.valueAsNumber,
          channels: channels.value === "both" ? ["email", "push"] : [channels.value === "email" ? "email" : "push"],
        };
      }
      return Object.keys(notifications).length ? notifications : null;
    };
  }

  private appearance(form: HTMLElement): () => TaskDraft["appearance"] {
    const task = this.target.task;
    const details = form.createEl("details", { cls: "pending-editor-appearance" });
    const summary = details.createEl("summary");
    glyph(summary, "palette");
    summary.createSpan({ text: "Appearance" });
    const mode = select(setting(details, "shapes", "Task icon"), "Task icon mode", [
      ["automatic", "Automatic"], ["manual", "Choose icon"], ["none", "No icon"],
    ], task?.icon_mode ?? "automatic");
    const iconField = setting(details, "image", "Icon");
    const initialIcon = task?.icon_mode === "manual" ? task.icon ?? "" : "";
    let selected = initialIcon;
    let label = selected;
    const choose = iconField.controlEl.createEl("button", { cls: "pending-icon-choice", attr: { type: "button" } });
    choose.onclick = async () => {
      const icons = await this.store.taskIcons();
      if (!icons.length) { iconField.setDesc("Couldn’t load Pending icons. Check the connection and try again."); return; }
      if (!details.isConnected) return;
      iconField.setDesc("");
      new IconPicker(this.app, this.store, icons, (item) => {
        selected = item.id;
        label = item.label;
        this.dirty = true;
        render();
      }).open();
    };
    const colors: [string, string][] = [
      ["", "Default"], ["red", "Red"], ["orange", "Orange"], ["amber", "Amber"], ["lime", "Lime"],
      ["green", "Green"], ["teal", "Teal"], ["cyan", "Cyan"], ["blue", "Blue"], ["indigo", "Indigo"],
      ["violet", "Violet"], ["pink", "Pink"], ["slate", "Slate"],
    ];
    if (task?.icon_color && !colors.some(([value]) => task.icon_color === value)) {
      colors.push([task.icon_color, "Current color"]);
    }
    const color = select(setting(details, "palette", "Icon color"), "Icon color", colors, task?.icon_color ?? "");
    const render = () => {
      iconField.settingEl.hidden = mode.value !== "manual";
      choose.empty();
      artwork(choose, this.store, selected || "image", color.value);
      choose.createSpan({ text: label || "Choose an icon" });
      color.disabled = mode.value === "none";
    };
    if (selected) void this.store.taskIcons().then((icons) => {
      label = icons.find((item) => item.id === selected)?.label ?? selected;
      render();
    });
    mode.addEventListener("change", render);
    color.addEventListener("change", render);
    render();
    return () => {
      if (mode.value === (task?.icon_mode ?? "automatic")
          && selected === initialIcon && color.value === (task?.icon_color ?? "")) return undefined;
      const name = mode.value === "manual" ? selected : mode.value === task?.icon_mode ? task.icon ?? "" : "";
      return { mode: mode.value as IconMode, icon: name, color: color.value };
    };
  }

  private tags(section: HTMLElement, spaceId: string | undefined): () => TaskLabel[] {
    let chosen = [...(this.target.task?.labels ?? [])];
    const known = new Map<string, TaskLabel>();
    for (const task of this.snapshot.tasks) {
      if (task.space_id !== spaceId) continue;
      for (const tag of task.labels ?? []) known.set(tag.name, tag);
    }
    const field = setting(section, "tags", "Tags");
    field.settingEl.addClass("pending-editor-tag-field");
    const wrap = field.controlEl.createDiv({ cls: "pending-editor-tags" });
    const selected = wrap.createDiv({ cls: "pending-editor-tag-list" });
    const inputRow = wrap.createDiv({ cls: "pending-editor-tag-input" });
    const text = controlShell(inputRow, "tags").createEl("input", {
      attr: { type: "text", maxlength: "60", "aria-label": "Tag to add", placeholder: "Type a tag and press Enter", list: `pending-tags-${this.newId}` },
    });
    const suggestions = inputRow.createEl("datalist", { attr: { id: `pending-tags-${this.newId}` } });
    for (const name of [...known.keys()].sort()) suggestions.createEl("option", { value: name });

    const render = () => {
      selected.empty();
      for (const tag of chosen) {
        const remove = selected.createEl("button", {
          text: tag.name, attr: { type: "button", "aria-label": `Remove tag ${tag.name}` },
        });
        action(remove, "x");
        remove.addEventListener("click", () => {
          this.dirty = true;
          chosen = chosen.filter((item) => item.id !== tag.id);
          render();
          text.focus();
        });
      }
    };
    const addTag = () => {
      const name = text.value.trim();
      if (!name) return;
      this.dirty = true;
      if (!chosen.some((tag) => tag.name === name)) {
        const tag = known.get(name) ?? { id: crypto.randomUUID(), name };
        known.set(name, tag);
        chosen = [...chosen, tag].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
      }
      text.value = "";
      render();
      text.focus();
    };
    text.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); addTag(); }
    });

    render();
    return () => {
      if (text.value.trim()) addTag();
      return chosen;
    };
  }
}

class TrashTaskDialog extends Modal {
  constructor(app: App, private readonly store: PendingStore, private readonly task: Task, private readonly saved: () => void, source: HTMLElement) {
    super(app);
    inheritAppearance(this.modalEl, source);
  }

  onOpen(): void {
    this.modalEl.addClass("pending-task-trash-modal");
    this.setTitle("Move task to Trash?");
    this.contentEl.createEl("p", { text: `“${this.task.title}” and its subtasks will move to Trash. You can restore them in Pending.` });
    const status = this.contentEl.createDiv({ cls: "pending-form-error", attr: { role: "alert" } });
    const actions = this.contentEl.createDiv({ cls: "pending-editor-commit" });
    const cancel = action(actions.createEl("button", { text: "Cancel", attr: { type: "button" } }), "x");
    cancel.addEventListener("click", () => this.close());
    const confirm = action(actions.createEl("button", {
      text: "Move to Trash", cls: "is-danger", attr: { type: "button" },
    }), "trash-2");
    confirm.addEventListener("click", async () => {
      confirm.disabled = true;
      cancel.disabled = true;
      try {
        await this.store.mutate(deleteTask(this.task));
        new Notice("Task moved to Trash.");
        this.close();
        this.saved();
      } catch (error) {
        status.setText(describeError(error));
        confirm.disabled = false;
        cancel.disabled = false;
      }
    });
    cancel.focus();
  }
}
