import { Notice, setIcon } from "obsidian";
import { groups, type Group } from "./view-groups";
import type { Layout } from "./list-views";
import { iconButton } from "./ui";

export const periods = { month: "Month", week: "Week", day: "Day", "three-days": "3 Days" };
export type Period = keyof typeof periods;
export interface ViewOptions {
  group: Group;
  compact: boolean;
  fields: boolean;
  overdue: boolean;
  period: Period;
  zoom: number;
}

export const viewOptionsKey = (view: string, layout: Layout) => "pending-tasks:options:" + view + ":" + layout;

export function readOptions(view: string, layout: Layout, value: unknown): ViewOptions {
  const saved = (value && typeof value === "object" ? value : {}) as Partial<ViewOptions>;
  const valid = saved.group && Object.prototype.hasOwnProperty.call(groups, saved.group) ? saved.group : undefined;
  const group = layout === "kanban" ? view === "upcoming" ? "scheduled_date" :
    valid && valid !== "none" ? valid : "status" : layout === "grid" && valid ? valid : "none";
  return { group, compact: layout === "list" && saved.compact !== false, fields: saved.fields !== false, overdue: saved.overdue !== false,
    period: layout === "calendar" && view === "today" ? "day" : saved.period && Object.prototype.hasOwnProperty.call(periods, saved.period) ? saved.period : "month",
    zoom: typeof saved.zoom === "number" && saved.zoom >= 50 && saved.zoom <= 150 ? saved.zoom : 100 };
}

export function mountViewOptions(actions: HTMLElement, view: string, layout: Layout, current: ViewOptions,
  preview: (next: ViewOptions) => void, save: (next: ViewOptions) => void): void {
  const trigger = iconButton(actions, "settings-2", "View options", () => {
    if (panel.matches(":popover-open")) { panel.hidePopover(); return; }
    draft = { ...current };
    build();
    panel.showPopover();
    position();
    panel.querySelector<HTMLElement>("select:not(:disabled), input, button:not(.pending-panel-close)")?.focus();
  });
  trigger.addClass("pending-options-trigger");
  trigger.createSpan({ text: "View options" });
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.setAttribute("aria-expanded", "false");
  const panel = actions.createDiv({ cls: "pending-options", attr: { popover: "auto", role: "dialog", "aria-label": "View options" } });
  trigger.popoverTargetElement = panel;
  // Position the popover ourselves while retaining the native trigger relationship.
  trigger.addEventListener("click", event => event.preventDefault());
  let draft: ViewOptions;
  const position = () => {
    const rect = trigger.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.right - panel.offsetWidth, win.innerWidth - panel.offsetWidth - 8));
    const top = rect.bottom + 6 + panel.offsetHeight <= win.innerHeight - 8 ? rect.bottom + 6 :
      Math.max(8, Math.min(rect.top - panel.offsetHeight - 6, win.innerHeight - panel.offsetHeight - 8));
    panel.style.left = left + "px";
    panel.style.top = top + "px";
  };
  const win = panel.ownerDocument.defaultView!;
  panel.addEventListener("beforetoggle", event => {
    const open = (event as ToggleEvent).newState === "open";
    trigger.setAttribute("aria-expanded", String(open));
    if (open) win.addEventListener("resize", position);
    else win.removeEventListener("resize", position);
    if (!open && trigger.isConnected && JSON.stringify(draft) !== JSON.stringify(current)) preview(current);
  });
  panel.addEventListener("keydown", event => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); panel.hidePopover(); trigger.focus(); }
  });
  const build = () => {
    panel.empty();
    const header = panel.createDiv({ cls: "pending-option-line" });
    header.createEl("strong", { text: "View options" });
    const dismiss = () => { panel.hidePopover(); trigger.focus(); };
    iconButton(header, "x", "Close view options", dismiss).addClass("pending-panel-close");
    const line = (name: string, icon: string) => {
      const label = panel.createEl("label", { cls: "pending-option-line" });
      setIcon(label.createSpan({ cls: "pending-leading-icon" }), icon);
      label.createSpan({ text: name });
      return label;
    };
    const toggle = (key: "compact" | "fields" | "overdue", name: string, icon: string) => {
      const input = line(name, icon).createEl("input", { attr: { type: "checkbox", role: "switch", "aria-label": name } });
      input.checked = draft[key];
      input.onchange = () => { draft[key] = input.checked; preview(draft); };
    };
    const select = <T extends string>(name: string, icon: string, choices: Record<T, string>, value: T, change: (value: T) => void) => {
      const input = line(name, icon).createEl("select", { attr: { "aria-label": name } });
      const styled = CSS.supports("appearance", "base-select") && CSS.supports("selector(::picker(select))");
      if (styled) {
        const trigger = input.createEl("button", { attr: { type: "button" } });
        trigger.append(input.ownerDocument.createElement("selectedcontent"));
      }
      const symbols: Record<string, string> = {
        status: "circle-check", scheduled_date: "calendar-clock", tags: "tags", priority: "zap",
        assignee: "user-round", list: "list", none: "minus", month: "calendar-days",
        week: "calendar-range", day: "calendar", "three-days": "columns-3",
      };
      for (const key of Object.keys(choices) as T[]) {
        if (key === "none" && layout !== "grid") continue;
        const option = input.createEl("option", { value: key });
        if (styled) setIcon(option.createSpan({ cls: "pending-leading-icon", attr: { "aria-hidden": "true" } }), symbols[key]);
        option.append(choices[key]);
      }
      input.value = value;
      input.onchange = () => { change(input.value as T); preview(draft); };
      return input;
    };
    if (layout === "list") toggle("compact", "Compact rows", "list");
    if (layout === "list" || layout === "kanban") toggle("fields", "Show task fields", "sliders-horizontal");
    if (view === "today" || view === "upcoming") toggle("overdue", "Show overdue", "triangle-alert");
    if (layout === "kanban" || layout === "grid") {
      const group = select("Group by", "group", groups, draft.group, value => { draft.group = value; });
      group.disabled = layout === "kanban" && view === "upcoming";
    }
    if (layout === "calendar" && view !== "today") select("Calendar layout", "calendar", periods, draft.period, value => { draft.period = value; });
    if (layout === "grid") {
      const controls = panel.createDiv({ cls: "pending-option-line pending-grid-tools" });
      const out = iconButton(controls, "minus", "Zoom out", () => zoom(draft.zoom - 10));
      const number = controls.createEl("output");
      const plus = iconButton(controls, "plus", "Zoom in", () => zoom(draft.zoom + 10));
      const refresh = () => {
        number.setText(draft.zoom + "%");
        out.disabled = draft.zoom <= 50;
        plus.disabled = draft.zoom >= 150;
      };
      const zoom = (value: number) => { draft.zoom = Math.max(50, Math.min(150, value)); refresh(); preview(draft); };
      iconButton(controls, "scan", "Reset zoom and position", () => zoom(100));
      const root = actions.closest<HTMLElement>(".pending-workspace")!;
      if (root.doc.fullscreenEnabled) {
        const full = root.doc.fullscreenElement === root;
        iconButton(controls, full ? "minimize" : "maximize", full ? "Exit full screen" : "Enter full screen", () => {
          dismiss();
          void (full ? root.doc.exitFullscreen() : root.requestFullscreen()).catch(() => new Notice("Full screen is unavailable."));
        });
      }
      refresh();
    }
    const commit = panel.createEl("button", { cls: "mod-cta pending-options-save", attr: { type: "button" } });
    setIcon(commit.createSpan(), "check");
    commit.createSpan({ text: "Save" });
    commit.onclick = () => { Object.assign(current, draft); save(current); dismiss(); };
  };
}
