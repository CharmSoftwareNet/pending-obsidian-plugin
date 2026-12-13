import { accountDay } from "./display-schedule";
import { inheritAppearance } from "./appearance";
import { App, Modal, setIcon } from "obsidian";
import type { Period } from "./view-options";
import { periodDays, shiftMonth } from "./month";
import { localDay, shiftDay } from "./task-filters";

function tool(host: HTMLElement, icon: string, label: string, click: () => void, text = ""): HTMLButtonElement {
  const button = host.createEl("button", { cls: text ? "pending-calendar-label" : "clickable-icon pending-icon-button",
    attr: { type: "button", title: label, "aria-label": label } });
  setIcon(button.createSpan({ cls: "pending-leading-icon" }), icon);
  if (text) button.createSpan({ text });
  button.onclick = click;
  return button;
}

export function monthGrid(host: HTMLElement, month: string, go: (month: string) => void,
  fill: (cell: HTMLElement, date: string) => void, picker = false, period: Period = "month", today = localDay()): void {
  const header = host.createDiv({ cls: "pending-month-header" });
  const dates = periodDays(month, period);
  const span = period === "month" ? 7 : dates.length;
  const format = (iso: string, showDay: boolean) => new Date(iso + "T12:00:00").toLocaleDateString(undefined,
    { month: showDay ? "short" : "long", day: showDay ? "numeric" : undefined, year: "numeric" });
  const label = period === "month" ? format(month, false) : format(dates[0], true) +
    (span > 1 ? " – " + format(dates[span - 1], true) : "");
  header.createEl("strong", { text: label });
  const move = (step: number) => go(period === "month" ? shiftMonth(month, step) : shiftDay(month, step * span));
  const unit = period === "three-days" ? "3 days" : period;
  tool(header, "chevron-left", "Previous " + unit, () => move(-1));
  if (!picker) tool(header, "calendar-check", "Go to today", () => go(today), "Today");
  tool(header, "chevron-right", "Next " + unit, () => move(1));
  const grid = host.createDiv({ cls: "pending-month" });
  grid.dataset.period = period;
  for (const iso of dates.slice(0, span)) grid.createSpan({ text: new Date(iso + "T12:00:00").toLocaleDateString(undefined,
    { weekday: "short" }) });
  for (const date of dates) {
    const cell = grid.createDiv({ cls: "pending-day" });
    cell.toggleClass("is-outside", period === "month" && date.slice(0, 7) !== month.slice(0, 7));
    cell.toggleClass("is-today", date === today);
    fill(cell, date);
  }
}

class SchedulePicker extends Modal {
  constructor(app: App, private input: HTMLInputElement, private zone?: string) { super(app); }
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
      const today = accountDay(this.zone);
      this.setTitle(field.getAttribute("aria-label") || "Choose date");
      const render = (date: string) => {
        body.empty();
        monthGrid(body, date, render, (cell, iso) => {
          const button = cell.createEl("button", { text: String(Number(iso.slice(-2))),
            attr: { type: "button", "aria-label": iso, "aria-pressed": String(iso === field.value) } });
          button.onclick = () => choose(iso);
        }, true, "month", today);
      };
      render(field.value || today);
      const footer = this.contentEl.createDiv({ cls: "modal-button-container" });
      tool(footer, "calendar-check", "Choose today", () => choose(today), "Today");
      tool(footer, "calendar-plus", "Choose tomorrow", () => choose(shiftDay(today, 1)), "Tomorrow");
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

export function attachPicker(app: App, input: HTMLInputElement, zone?: () => string | undefined): () => void {
  const button = tool(input.parentElement!, input.type === "date" ? "calendar" : "clock",
    "Choose " + input.getAttribute("aria-label")!.toLowerCase(), () => new SchedulePicker(app, input, zone?.()).open());
  return () => { button.disabled = input.disabled; };
}
