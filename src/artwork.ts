import { App, FuzzySuggestModal, setIcon, type FuzzyMatch } from "obsidian";
import type { TaskIcon } from "./api";
import type { PendingStore } from "./store";

const aliases: Record<string, string> = {
  shopping: "shopping-cart", fitness: "dumbbell", chat: "message-circle", card: "credit-card",
  chart: "bar-chart-3", graduation: "graduation-cap", tools: "wrench", paw: "paw-print",
  "family-friends": "users", "chores-cleaning": "sparkles", "personal-admin": "clipboard-list",
  train: "train-front", home: "house",
};

export function artwork(host: HTMLElement, store: PendingStore, id: string, color = "", fallback = "circle-check"): void {
  const span = host.createSpan({ cls: "pending-artwork", attr: { "aria-hidden": "true" } });
  const colors = color.split(":");
  const tint = colors[1] && host.doc.body.hasClass("theme-dark") ? colors[1] : colors[0];
  if (/^#[a-f0-9]{6}$/i.test(tint)) span.style.color = tint;
  else if (/^(red|orange|amber|lime|green|teal|cyan|blue|indigo|violet|pink|slate)$/.test(tint))
    span.style.color = "var(--pending-" + tint + ", var(--color-" + tint + "))";
  setIcon(span, aliases[id] ?? id);
  if (!span.firstChild) setIcon(span, fallback);
  if (!id || Object.prototype.hasOwnProperty.call(aliases, id)) return;
  void store.taskIcons().then((icons) => {
    const asset = icons.find((item) => item.id === id)?.asset;
    if (!asset || !span.isConnected) return;
    const url = store.artworkUrl(asset);
    if (!url) return;
    const img = span.doc.createElement("img");
    img.alt = "";
    img.draggable = false;
    img.referrerPolicy = "no-referrer";
    img.onload = () => span.replaceChildren(img);
    img.src = url;
  }).catch(() => { /* Keep the local glyph if the server is unavailable. */ });
}

export class IconPicker extends FuzzySuggestModal<TaskIcon> {
  constructor(app: App, private store: PendingStore, private icons: TaskIcon[], private choose: (icon: TaskIcon) => void) {
    super(app);
    this.setPlaceholder("Search Pending icons");
    this.limit = 36;
  }
  getItems(): TaskIcon[] { return this.icons; }
  getItemText(icon: TaskIcon): string { return icon.label; }
  renderSuggestion(match: FuzzyMatch<TaskIcon>, el: HTMLElement): void {
    el.addClass("pending-artwork-option");
    artwork(el, this.store, match.item.id);
    el.createSpan({ text: match.item.label });
  }
  onChooseItem(item: TaskIcon): void { this.choose(item); }
}
