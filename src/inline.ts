import { displaySchedule } from "./display-schedule";
import { syntaxTree } from "@codemirror/language";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { editorLivePreviewField, MarkdownRenderChild, setIcon, type App } from "obsidian";
import { canWrite } from "./api";
import { scheduleLabel } from "./task-filters";
import { inlineId } from "./references";
import { completionCheckbox } from "./completion";
import { settingsButton } from "./connection-prompt";
import { TaskEditor } from "./task-editor";
import type { PendingStore } from "./store";

function mount(app: App, store: PendingStore, host: HTMLElement, id: string) {
  host.addClass("pending-inline");
  const unbind = store.appearance.bind(host, "embeds");
  const render = () => {
    const data = store.snapshot;
    const task = data?.tasks.find(item => item.id === id);
    host.empty();
    if (!store.connected) {
      host.title = "Add your API key to connect to Pending.";
      settingsButton(host, app);
      return;
    }
    if (!data || !task) {
      host.setText(store.loading ? "Pending…" : "Task unavailable");
      host.title = store.error || "Check access to this task in Pending.";
      return;
    }
    host.title = store.offline ? store.error : "";
    const writable = canWrite(data, task);
    completionCheckbox(host, task, writable, store, app);
    const button = host.createEl("button", { text: task.title, attr: { type: "button", title: task.title } });
    button.toggleClass("is-done", task.stage_category === "done");
    button.onclick = () => {
      if (writable) new TaskEditor(app, store, data, { task }, host).open();
      else if (!store.offline) window.open(store.taskUrl(id), "_blank", "noopener,noreferrer");
    };
    button.disabled = store.offline;
    const schedule = displaySchedule(task, data.capabilities.account_timezone);
    if (schedule) {
      const { date, time, timezone } = schedule;
      const label = scheduleLabel(schedule, store.today);
      const kind = task.recurrence && task.stage_category !== "done" ? "Next occurrence" : "Scheduled";
      const when = host.createEl("time", { cls: "pending-inline-date", attr: {
        datetime: time ? date + "T" + time : date,
        title: [kind, date, time?.slice(0, 5), time && timezone].filter(Boolean).join(" "),
        "aria-label": kind + " " + label,
      } });
      setIcon(when.createSpan({ attr: { "aria-hidden": "true" } }), task.recurrence ? "repeat" : "calendar");
      when.createSpan({ text: label });
    }
  };
  const unsubscribe = store.subscribe(render);
  if (!store.snapshot && !store.error) queueMicrotask(() => void store.refreshIfActive());
  render();
  return () => { unsubscribe(); unbind(); };
}

export class InlineTask extends MarkdownRenderChild {
  constructor(host: HTMLElement, private app: App, private store: PendingStore, private id: string) { super(host); }
  onload() { this.register(mount(this.app, this.store, this.containerEl, this.id)); }
}

const cleanup = new WeakMap<HTMLElement, () => void>();

class ReferenceWidget extends WidgetType {
  constructor(private app: App, private store: PendingStore, private id: string) { super(); }
  eq(other: ReferenceWidget) { return this.id === other.id && this.store === other.store; }
  toDOM(view: EditorView) {
    const span = view.dom.ownerDocument.createElement("span");
    cleanup.set(span, mount(this.app, this.store, span, this.id));
    return span;
  }
  destroy(host: HTMLElement) { cleanup.get(host)?.(); }
}

export function liveReferences(app: App, store: PendingStore) {
  function decorate(view: EditorView) {
    const { state } = view;
    if (!state.field(editorLivePreviewField, false)) return Decoration.none;
    const ranges = [];
    const tree = syntaxTree(state);
    for (const { from, to } of view.visibleRanges) {
      const source = state.sliceDoc(from, to);
      for (const match of source.matchAll(/(?<![\\`])`(pending:[\da-f-]{36})`(?!`)/gi)) {
        const id = inlineId(match[1]);
        const start = from + match.index!;
        const end = start + match[0].length;
        if (!id || state.selection.ranges.some(r => r.from < end && r.to > start)) continue;
        const token = tree.resolveInner(start + 2, 1);
        if (!/inline-code|inlinecode/i.test(token.name)) continue;
        ranges.push(Decoration.replace({ widget: new ReferenceWidget(app, store, id) }).range(start, end));
      }
    }
    return Decoration.set(ranges);
  }
  return ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = decorate(view); }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || update.selectionSet ||
          syntaxTree(update.startState) !== syntaxTree(update.state) ||
          update.startState.field(editorLivePreviewField, false) !== update.state.field(editorLivePreviewField, false))
        this.decorations = decorate(update.view);
    }
  }, { decorations: instance => instance.decorations });
}
