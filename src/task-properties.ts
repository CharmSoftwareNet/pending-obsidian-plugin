import DOMPurify from "dompurify";
import MarkdownIt from "markdown-it";
import { priorityMark } from "./priority";
import { setIcon } from "obsidian";
import { artwork } from "./artwork";
import type { Task } from "./api";
import type { PendingStore } from "./store";

const markdown = new MarkdownIt({ html: false, linkify: false, typographer: false, breaks: true });
markdown.renderer.rules.image = (tokens, index) =>
  "[Image: " + markdown.utils.escapeHtml(tokens[index].content || "external media") + " - not loaded]";

// Treat shared descriptions as untrusted. Never run vault embeds or plugin code blocks.
export function renderDescription(text: string, preview: HTMLElement): void {
  const fragment = DOMPurify.sanitize(markdown.render(text.slice(0, 50000)), {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: ["h1", "h2", "h3", "h4", "h5", "h6", "p", "ul", "ol", "li", "em", "strong",
      "s", "code", "pre", "blockquote", "a", "hr", "br", "table", "thead", "tbody", "tr", "th", "td"],
    ALLOWED_ATTR: ["href", "title"], ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
  });
  if (!fragment) { preview.setText(text); return; }
  for (const link of Array.from(fragment.querySelectorAll("a"))) {
    if (!/^(https?:\/\/|mailto:)/i.test(link.getAttribute("href") ?? "")) link.removeAttribute("href");
    link.target = "_blank";
    link.rel = "noopener noreferrer";
  }
  preview.replaceChildren(fragment);
}

function editButton(host: HTMLElement, label: string, symbol: string) {
  const button = host.createEl("button", { cls: "pending-property-button", attr: { type: "button", "aria-label": label, title: label } });
  setIcon(button.createSpan(), symbol);
  return button;
}

export function titleEditor(header: HTMLElement, store: PendingStore, task: Task, field: HTMLElement, input: HTMLInputElement) {
  header.empty();
  header.addClass("pending-record-title");
  if (task.icon_mode !== "none") artwork(header, store, task.icon || "square-check", task.icon_color);
  const name = header.createEl("strong", { text: task.title });
  name.title = task.title;
  const edit = editButton(header, "Rename task", "pencil");
  field.hidden = true;
  edit.onclick = () => {
    field.hidden = false;
    input.focus();
    input.select();
  };
  input.oninput = () => { name.title = input.value.trim() || task.title; name.setText(name.title); };
  input.onblur = () => { field.hidden = !!input.value.trim(); };
  input.onkeydown = (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    edit.focus();
  };
  return edit;
}

export function descriptionEditor(host: HTMLElement, initial: string) {
  const heading = host.createDiv({ cls: "pending-description-heading" });
  heading.createSpan({ text: "Description" });
  setIcon(heading.createSpan({ attr: { title: "Markdown supported" } }), "file-text");
  const toggle = editButton(heading, "Edit description", "pencil");
  const label = toggle.createSpan();
  const body = host.createDiv({ cls: "pending-description-body" });
  const preview = body.createDiv({ cls: "pending-description-preview" });
  const more = editButton(body, "See more", "chevron-down");
  const moreLabel = more.createSpan();
  const input = host.createEl("textarea", { cls: "pending-description-input", attr: {
    "aria-label": "Markdown description", rows: "7", maxlength: "50000", placeholder: "Add a description…",
  } });
  input.value = initial;
  const expand = (expanded: boolean) => {
    const text = expanded ? "See less" : "See more";
    more.setAttribute("aria-expanded", String(expanded));
    more.setAttribute("aria-label", text);
    more.title = text;
    moreLabel.setText(text);
    preview.toggleClass("is-collapsed", !expanded);
  };
  more.onclick = () => expand(more.getAttribute("aria-expanded") !== "true");
  const edit = (editing: boolean) => {
    body.hidden = editing;
    input.hidden = !editing;
    const text = editing ? "Preview" : "Edit";
    toggle.setAttribute("aria-label", text + " description");
    toggle.title = text + " description";
    setIcon(toggle.firstElementChild as HTMLElement, editing ? "eye" : "pencil");
    label.setText(text);
    if (editing) { input.focus(); return; }
    const empty = !input.value.trim();
    if (empty) preview.setText("Add a description…");
    else renderDescription(input.value, preview);
    body.toggleClass("is-empty", empty);
    body.onclick = empty ? () => edit(true) : null;
    more.hidden = true;
    expand(false);
    requestAnimationFrame(() => {
      if (preview.isConnected && !body.hidden) more.hidden = preview.scrollHeight <= preview.clientHeight + 1;
    });
  };
  toggle.onclick = () => edit(input.hidden);
  edit(false);
  return input;
}

export function priorityEditor(host: HTMLElement, value: number) {
  const row = host.createDiv({ cls: "pending-priority", attr: { role: "radiogroup", "aria-label": "Priority" } });
  row.createSpan({ text: "Priority" });
  const choices = row.createDiv();
  const radios = ["None", "Low", "Med", "High"].map((name, level) => {
    const option = choices.createEl("label", { cls: "priority-" + level });
    const radio = option.createEl("input", { attr: { type: "radio", name: "priority", value: String(level),
      "aria-label": level === 2 ? "Medium" : name } });
    radio.checked = value === level;
    priorityMark(option.createSpan(), level);
    option.createSpan({ text: name });
    return radio;
  });
  return () => Math.max(0, radios.findIndex((radio) => radio.checked));
}
