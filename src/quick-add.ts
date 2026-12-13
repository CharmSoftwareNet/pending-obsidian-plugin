import { retrySaveButton } from "./ui";
import { priorityMark } from "./priority";
import { App, FuzzySuggestModal, Menu, Modal, Notice, setIcon } from "obsidian";
import { describeError, type Container } from "./api";
import type { Surface } from "./appearance";
import { attachPicker } from "./calendar";
import { captureLists, capturePlan } from "./capture";
import type { PendingStore } from "./store";
import { accountDay } from "./display-schedule";

export class ListPicker extends FuzzySuggestModal<Container> {
  constructor(app: App, private readonly lists: Container[], private readonly paths: Map<string, string>,
    private readonly choose: (list: Container) => void) {
    super(app);
    this.setPlaceholder("Choose a list for the new task");
  }

  getItems(): Container[] {
    const collator = new Intl.Collator(undefined, { numeric: true });
    return [...this.lists].sort((a, b) => collator.compare(this.getItemText(a), this.getItemText(b)));
  }
  getItemText(item: Container): string { return this.paths.get(item.id) ?? item.name; }
  onChooseItem(item: Container): void { this.choose(item); }
}


const closeKey = "pending-tasks:close-after-adding";

function icon(host: HTMLElement, name: string) {
  const el = host.createSpan({ cls: "pending-leading-icon", attr: { "aria-hidden": "true" } });
  setIcon(el, name);
}

function chip(host: HTMLElement, symbol: string, label: string) {
  const button = host.createEl("button", { cls: "pending-capture-chip", attr: { type: "button" } });
  icon(button, symbol);
  const caption = button.createSpan({ cls: "pending-capture-caption" });
  icon(button, "chevron-down");
  const display = (value: string, selected = false) => {
    caption.setText(value);
    button.title = value;
    button.setAttribute("aria-label", label === value ? label : label + ", " + value);
    button.toggleClass("has-value", selected);
  };
  display(label);
  return { button, display };
}

function choice(host: HTMLElement, symbol: string, label: string, values: string[], initial: number) {
  const { button, display } = chip(host, symbol, label);
  let current = initial;
  const isPriority = label === "Priority";
  const update = () => {
    display(values[current], current !== 0);
    if (isPriority) priorityMark(button.querySelector<HTMLElement>(".pending-leading-icon")!, current);
  };
  update();
  button.setAttribute("aria-haspopup", "menu");
  button.onclick = () => {
    const menu = new Menu().setUseNativeMenu(false);
    for (const index of isPriority ? [0, 3, 2, 1] : values.keys()) {
      menu.addItem((item) => {
        if (isPriority) {
          const fragment = button.ownerDocument.createDocumentFragment();
          const row = fragment.createSpan({ cls: "pending-priority-choice" });
          priorityMark(row.createSpan(), index);
          row.createSpan({ text: index ? values[index] + " priority" : "No priority" });
          item.setTitle(fragment);
        } else item.setTitle(values[index]).setIcon(index ? symbol : "minus");
        item.setChecked(index === current).onClick(() => { current = index; update(); });
      });
    }
    const rect = button.getBoundingClientRect();
    menu.showAtPosition({ x: rect.left, y: rect.bottom }, button.ownerDocument);
  };
  return () => current;
}

function schedule(app: App, options: HTMLElement, host: HTMLElement, initial: string, zone?: string) {
  const { button, display } = chip(options, "calendar", "Date & time");
  const panel = host.createDiv({ cls: "pending-capture-schedule" });
  panel.hidden = true;
  const field = (type: "date" | "time", label: string) => {
    const shell = panel.createDiv({ cls: "pending-editor-control" });
    const input = shell.createEl("input", { attr: { type, "aria-label": label } });
    attachPicker(app, input, () => zone);
    return input;
  };
  const date = field("date", "Scheduled date");
  const time = field("time", "Scheduled time");
  date.value = initial;
  const refresh = () => {
    const day = date.value === accountDay(zone) ? "Today" : date.value
      ? new Date(date.value + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "";
    display(day ? [day, time.value].filter(Boolean).join(" ") : "Date & time", !!day);
  };
  refresh();
  date.onchange = () => { if (!date.value) time.value = ""; refresh(); };
  time.onchange = () => { if (time.value && !date.value) date.value = accountDay(zone); refresh(); };
  button.setAttribute("aria-expanded", "false");
  button.onclick = () => {
    panel.hidden = !panel.hidden;
    button.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden) date.focus();
  };
  return { date, time };
}

type NoteCapture = { title: string; saved: (id: string, replace: boolean) => void };

export class QuickAdd extends Modal {
  readonly #noteCapture?: NoteCapture;

  constructor(app: App, private store: PendingStore, private list: Container,
    private date = "", private surface: Surface = "workspace",
    noteCapture?: NoteCapture) {
    super(app);
    this.#noteCapture = noteCapture;
  }

  onOpen(): void {
    const { store, modalEl, contentEl } = this;
    const capture = this.#noteCapture;
    const snapshot = store.snapshot;
    if (!snapshot) { this.close(); return; }
    modalEl.addClass("pending-dialog", "pending-capture");
    store.appearance.apply(modalEl, this.surface);
    this.setTitle("Add task");
    this.modalEl.setAttribute("aria-label", "Add task");
    if (store.unconfirmedId) {
      this.setTitle("Confirm previous save");
      modalEl.setAttribute("aria-label", "Confirm previous save");
      contentEl.createEl("p", { text: "Retry the previous save before adding another task." });
      retrySaveButton(contentEl, store, store.unconfirmedId, () => this.close());
      return;
    }
    const form = contentEl.createEl("form", { attr: { novalidate: "" } });
    const fields = form.createEl("fieldset");
    const entry = fields.createDiv({ cls: "pending-capture-entry" });
    const box = entry.createDiv({ cls: "pending-capture-title" });
    icon(box, "list");
    const title = box.createEl("input", { attr: { type: "text", maxlength: "500", "aria-label": "Task title",
      placeholder: "That thing you need to get done", autocomplete: "off" } });
    if (capture) title.value = capture.title;
    const submit = entry.createEl("button", { cls: "pending-capture-submit", attr: { type: "submit", "aria-label": "Add task", title: "Add task" } });
    setIcon(submit, "arrow-up");
    const options = fields.createDiv({ cls: "pending-capture-options" });
    const destination = chip(options, "list", "Choose list");
    destination.button.addClass("pending-capture-destination");
    const setList = (list: Container, paths: Map<string, string>) => {
      this.list = list;
      destination.display(paths.get(list.id) ?? list.name);
    };
    setList(this.list, captureLists(snapshot).paths);
    destination.button.onclick = () => {
      if (!store.snapshot) return;
      const { lists, paths } = captureLists(store.snapshot);
      new ListPicker(this.app, lists, paths, (list) => setList(list, paths)).open();
    };
    const { date, time } = schedule(this.app, options, fields, this.date, snapshot.capabilities.account_timezone);
    const priority = choice(options, "zap", "Priority", ["Priority", "Low", "Medium", "High"], 0);
    const actor = snapshot.capabilities.sponsor_actor_id;
    const assign = actor ? choice(options, "user-round", "Assignee", ["Unassigned", "Me"], 1) : () => 0;
    const label = options.createEl("label", { cls: "pending-capture-close" });
    const close = label.createEl("input", { attr: { type: "checkbox" } });
    close.checked = capture ? true : this.app.loadLocalStorage(closeKey) !== false;
    if (!capture) close.onchange = () => this.app.saveLocalStorage(closeKey, close.checked);
    label.createSpan({ text: capture ? "Replace selection" : "Close after adding" });
    const error = form.createDiv({ cls: "pending-form-error", attr: { role: "alert" } });
    let newId = crypto.randomUUID();
    let newOccurrenceId = crypto.randomUUID();
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (fields.disabled) return;
      error.empty();
      try {
        if (!store.snapshot || snapshot.capabilities.device_id !== store.snapshot.capabilities.device_id)
          throw new Error("The Pending connection changed. Reopen Add task.");
        if (date.validity.badInput || time.validity.badInput) throw new Error("Check the date and time.");
        const plan = capturePlan(store.snapshot, {
          newId, newOccurrenceId, title: title.value, listId: this.list.id, date: date.value, time: time.value,
          assigneeId: assign() && actor ? actor : null, priority: priority(),
        });
        fields.disabled = true;
        await store.mutate(plan);
        new Notice("Task added to " + this.list.name + ".");
        if (capture) {
          this.close();
          try { capture.saved(newId, close.checked); }
          catch { new Notice("Task saved. The note link couldn’t be added. Use Copy inline reference."); }
          return;
        }
        if (close.checked) { this.close(); return; }
        title.value = "";
        newId = crypto.randomUUID();
        newOccurrenceId = crypto.randomUUID();
      } catch (reason) {
        if (!form.isConnected) new Notice(describeError(reason));
        else error.setText(describeError(reason));
      } finally {
        fields.disabled = false;
        if (title.isConnected) title.focus();
      }
    };
    title.focus();
  }

  onClose(): void { this.contentEl.empty(); }
}
