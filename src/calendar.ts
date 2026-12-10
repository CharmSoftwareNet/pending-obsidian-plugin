import { inheritAppearance } from "./appearance";
import { App, Modal, setIcon } from "obsidian";
import { monthDays, shiftMonth } from "./month";
import { localDay } from "./task-filters";

function tool(host: HTMLElement, icon: string, label: string, click: () => void, text = ""): HTMLButtonElement {
  const button = host.createEl("button", { cls: text ? "pending-calendar-label" : "clickable-icon pending-icon-button",
    attr: { type: "button", title: label, "aria-label": label } });
  setIcon(button.createSpan({ cls: "pending-leading-icon" }), icon);
  if (text) button.createSpan({ text });
  button.onclick = click;
  return button;
}

export function monthGrid(host: HTMLElement, month: string, go: (month: string) => void,
  fill: (cell: HTMLElement, date: string) => void, picker = false): void {
  const header = host.createDiv({ cls: "pending-month-header" });
  const start = new Date(month + "T12:00:00");
  header.createEl("strong", { text: start.toLocaleDateString(undefined, { month: "long", year: "numeric" }) });
  tool(header, "chevron-left", "Previous month", () => go(shiftMonth(month, -1)));
  if (!picker) tool(header, "calendar-check", "Go to today", () => go(localDay()), "Today");
  tool(header, "chevron-right", "Next month", () => go(shiftMonth(month, 1)));
  const grid = host.createDiv({ cls: "pending-month" });
  const today = localDay();
  for (let i = 0; i < 7; i++) grid.createSpan({ text: new Date(2024, 0, 7 + i).toLocaleDateString(undefined,
    { weekday: "short" }) });
  for (const date of monthDays(month)) {
    const cell = grid.createDiv({ cls: "pending-day" });
    cell.toggleClass("is-outside", date.slice(0, 7) !== month.slice(0, 7));
    cell.toggleClass("is-today", date === today);
    fill(cell, date);
  }
}

class SchedulePicker extends Modal {
  constructor(app: App, private input: HTMLInputElement) { super(app); }
  onOpen(): void {
    const field = this.input;
    inheritAppearance(this.modalEl, field);
    const choose = (value: string) => {
      field.value = value;
      field.dispatchEvent(new Event("change", { bubbles: true }));
      this.close();
    };
    this.modalEl.addClass("pending-schedule-picker");
    const body = this.contentEl.createDiv();
    if (field.type === "date") {
      this.setTitle(field.getAttribute("aria-label") || "Choose date");
      const render = (date: string) => {
        body.empty();
        monthGrid(body, date, render, (cell, iso) => {
          const button = cell.createEl("button", { text: String(Number(iso.slice(-2))),
            attr: { type: "button", "aria-label": iso, "aria-pressed": String(iso === field.value) } });
          button.onclick = () => choose(iso);
        }, true);
      };
      render(field.value || localDay());
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      const footer = this.contentEl.createDiv({ cls: "modal-button-container" });
      tool(footer, "calendar-check", "Choose today", () => choose(localDay()), "Today");
      tool(footer, "calendar-plus", "Choose tomorrow", () => choose(localDay(tomorrow)), "Tomorrow");
      tool(footer, "x", "Clear date", () => choose(""), "Clear");
    } else {
      this.setTitle("Choose time");
      body.addClass("pending-times");
      const current = field.value.slice(0, 5);
      for (let minute = 0; minute < 1440; minute += 15) {
        const date = new Date(2024, 0, 1, 0, minute);
        const value = date.toTimeString().slice(0, 5);
        const button = body.createEl("button", { text: date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }),
          attr: { type: "button", "aria-pressed": String(value === current) } });
        button.onclick = () => choose(value);
        if (value === (current || "09:00")) requestAnimationFrame(() => button.scrollIntoView({ block: "center" }));
      }
      tool(this.contentEl.createDiv({ cls: "modal-button-container" }), "x", "Clear time", () => choose(""), "Clear");
    }
  }
}

export function attachPicker(app: App, input: HTMLInputElement): () => void {
  const button = tool(input.parentElement!, input.type === "date" ? "calendar" : "clock",
    "Choose " + input.getAttribute("aria-label")!.toLowerCase(), () => new SchedulePicker(app, input).open());
  return () => { button.disabled = input.disabled; };
}
