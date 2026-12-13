import { displaySchedule } from "./display-schedule";
import { inheritAppearance } from "./appearance";
import { App, Modal, Notice, setIcon } from "obsidian";
import { describeError, taskCompletion, type Task } from "./api";
import type { PendingStore } from "./store";

export function earlyOccurrence(task: Task, now = new Date()): string | undefined {
  if (!task.recurrence || task.stage_category === "done") return;
  const day = task.recurrence_slot?.date || task.scheduled?.date;
  if (!day) return;
  const timeZone = task.recurrence.timezone || task.scheduled?.timezone || task.scheduled_timezone || "UTC";
  const parts = new Intl.DateTimeFormat("en", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const today = ["year", "month", "day"].map((key) => parts.find((part) => part.type === key)?.value).join("-");
  return day > today ? day : undefined;
}

function displayDay(day: string): string {
  return new Date(day + "T12:00:00Z").toLocaleDateString(undefined, {
    timeZone: "UTC", year: "numeric", month: "long", day: "numeric",
  });
}

class EarlyCompletion extends Modal {
  private confirmed = false;
  constructor(app: App, private task: Task, private day: string, private source: HTMLElement, private resolve: (yes: boolean) => void) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("pending-dialog");
    inheritAppearance(this.modalEl, this.source);
    this.setTitle("Complete this occurrence early?");
    const date = displayDay(this.day);
    this.contentEl.createEl("p", { text: "This completes the " + date + " occurrence of “" + this.task.title + "”." });
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
    const cancel = buttons.createEl("button", { text: "Cancel" });
    setIcon(cancel.createSpan({ prepend: true, cls: "pending-leading-icon" }), "x");
    cancel.onclick = () => this.close();
    const accept = buttons.createEl("button", { cls: "mod-cta", text: "Complete early" });
    setIcon(accept.createSpan({ prepend: true, cls: "pending-leading-icon" }), "check");
    accept.onclick = () => { this.confirmed = true; this.close(); };
    cancel.focus();
  }

  onClose(): void { this.resolve(this.confirmed); }
}

export function completionCheckbox(row: HTMLElement, task: Task, writable: boolean, store: PendingStore, app: App): void {
  const done = task.stage_category === "done";
  const label = done ? "Reopen" : task.recurrence ? "Complete this occurrence of" : "Complete";
  const input = row.createEl("input", {
    attr: { type: "checkbox", "aria-label": label + " " + task.title },
  });
  input.checked = done;
  input.disabled = !writable || !!task.turn_taking;
  if (!writable) input.title = "This task is read-only.";
  else if (task.turn_taking) input.title = "Manage turn-taking completions in Pending.";
  else if (task.recurrence) input.title = done ? "Reopen this task" : "Complete this occurrence";
  input.addEventListener("click", (event) => event.stopPropagation());
  input.addEventListener("change", async () => {
    if (input.disabled) return;
    input.disabled = true;
    input.checked = done;
    try {
      const day = earlyOccurrence(task);
      if (day && !await new Promise<boolean>((resolve) => new EarlyCompletion(app, task, day, row, resolve).open())) return;
      if (!input.isConnected) {
        new Notice("The task view changed. Check the current occurrence and try again.");
        return;
      }
      await store.mutate(taskCompletion(task));
      const updated = store.snapshot?.tasks.find((item) => item.id === task.id);
      if (task.recurrence && !done && updated && updated.occurrence_id !== task.occurrence_id) {
        const next = displaySchedule(updated, store.snapshot?.capabilities.account_timezone);
        new Notice("Occurrence completed." + (next ? " Next scheduled for " + displayDay(next.date) + "." : ""));
      }
    } catch (error) {
      new Notice(describeError(error));
    } finally {
      // Successful saves normally replace this entire row with Pending's latest occurrence.
      if (input.isConnected) input.disabled = false;
    }
  });
}
