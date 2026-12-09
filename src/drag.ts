import { Notice } from "obsidian";
import { canWrite, describeError, type Task } from "./api";
import type { PendingStore } from "./store";

type Target = { store: PendingStore; move: (task: Task) => Promise<void> };
const targets = new WeakMap<HTMLElement, Target>();

export function dropTarget(el: HTMLElement, store: PendingStore, move: Target["move"]): void {
  el.addClass("pending-drop-zone");
  targets.set(el, { store, move });
}

// Obsidian intercepts native drag events. Keep the gesture inside its originating
// document and resolve destinations from registered elements, never external drag data.
export function draggable(row: HTMLElement, task: Task, store: PendingStore): void {
  row.addClass("is-movable");
  row.onpointerdown = (start) => {
    if (!start.isPrimary || start.button !== 0 || start.pointerType === "touch"
      || (start.target as Element).closest("input, a, .pending-row-actions, .pending-icon-button")) return;
    const doc = row.doc;
    const controller = new AbortController();
    const options = { signal: controller.signal, capture: true };
    let ghost: HTMLElement | undefined;
    let target: HTMLElement | null = null;
    let folder: HTMLElement | null = null;
    let timer: number | undefined;
    const locate = (event: PointerEvent) => {
      const hit = doc.elementFromPoint(event.clientX, event.clientY);
      const next = hit?.closest<HTMLElement>(".pending-drop-zone") ?? null;
      if (target !== next) {
        target?.removeClass("pending-drop-target");
        target = next && targets.get(next)?.store === store ? next : null;
        target?.addClass("pending-drop-target");
      }
      const summary = hit?.closest<HTMLElement>(".pending-tree summary") ?? null;
      if (summary !== folder) {
        window.clearTimeout(timer);
        folder = summary;
        const branch = folder?.closest("details");
        if (branch && !branch.open) timer = window.setTimeout(() => { branch.open = true; }, 500);
      }
      const pane = hit?.closest<HTMLElement>(".pending-tree, .pending-results");
      if (pane) {
        const rect = pane.getBoundingClientRect();
        if (event.clientY < rect.top + 24) pane.scrollTop -= 12;
        if (event.clientY > rect.bottom - 24) pane.scrollTop += 12;
        if (event.clientX < rect.left + 24) pane.scrollLeft -= 12;
        if (event.clientX > rect.right - 24) pane.scrollLeft += 12;
      }
    };
    const cancel = () => {
      controller.abort();
      window.clearTimeout(timer);
      target?.removeClass("pending-drop-target");
      ghost?.remove();
      row.removeClass("is-dragging");
      if (row.hasPointerCapture(start.pointerId)) row.releasePointerCapture(start.pointerId);
    };
    doc.addEventListener("pointermove", (event) => {
      if (event.pointerId !== start.pointerId) return;
      if (!ghost) {
        if (Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 6) return;
        if (!row.isConnected || !(event.buttons & 1)) { cancel(); return; }
        row.setPointerCapture(start.pointerId);
        ghost = doc.body.createDiv({ cls: "pending-drag-preview", text: task.title });
        row.addClass("is-dragging");
      }
      event.preventDefault();
      ghost.style.transform = "translate(" + (event.clientX + 12) + "px," + (event.clientY + 10) + "px)";
      locate(event);
    }, options);
    doc.addEventListener("pointerup", (event) => {
      if (event.pointerId !== start.pointerId) return;
      if (!ghost && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 6) { cancel(); return; }
      locate(event);
      const destination = target ? targets.get(target) : undefined;
      cancel();
      if (!destination) return;
      const snapshot = store.snapshot;
      if (!snapshot || !snapshot.tasks.includes(task) || !canWrite(snapshot, task)) {
        new Notice("This task changed. Try dragging it again.");
        return;
      }
      void destination.move(task).catch((error) => new Notice(describeError(error)));
    }, options);
    doc.addEventListener("pointercancel", cancel, options);
    doc.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && ghost) { event.stopPropagation(); cancel(); }
    }, options);
    // A button may lose focus on pointerdown. Only leaving the window cancels the drag.
    doc.defaultView?.addEventListener("blur", cancel, { signal: controller.signal });
  };
}
