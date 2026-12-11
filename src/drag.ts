import { inheritAppearance } from "./appearance";
import { Notice } from "obsidian";
import { canWrite, describeError, type Task, type Container } from "./api";
import { treePlacement } from "./list-actions";
import type { PendingStore } from "./store";

type Intent = { position: string; label: string; apply: () => Promise<void> };
type Target = { store: PendingStore; resolve: (source: Task | Container, fraction: number) => Intent | undefined };
const taskTargets = new WeakMap<HTMLElement, Target>();
const treeTargets = new WeakMap<HTMLElement, Target>();

export function dropTarget(el: HTMLElement, store: PendingStore, move: (task: Task) => Promise<void>,
  label: string, accepts: (task: Task) => boolean): void {
  el.addClass("pending-drop-zone");
  taskTargets.set(el, { store, resolve: (source) => source.kind === "tasks" && accepts(source)
    ? { position: "inside", label, apply: () => move(source) } : undefined });
}

export function treeTarget(el: HTMLElement, store: PendingStore, target: Container, roots: Set<string>,
  reveal: (id: string) => void): void {
  el.addClass("pending-tree-zone");
  treeTargets.set(el, { store, resolve: (source, fraction) => {
    if (source.kind !== "containers" || !store.snapshot) return;
    const placement = treePlacement(store.snapshot, source, target, fraction, roots);
    if (!placement) return;
    return { ...placement, apply: async () => {
      await store.mutate(placement.command);
      if (placement.position === "inside") reveal(target.id);
    } };
  } });
}

// Obsidian intercepts native drag events. Keep the gesture inside its originating
// document and resolve destinations from registered elements, never external drag data.
export function draggable(row: HTMLElement, task: Task | Container, store: PendingStore): void {
  row.addClass("is-movable");
  row.onpointerdown = (start) => {
    if (!start.isPrimary || start.button !== 0 || start.pointerType === "touch"
      || (start.target as Element).closest("input, a, .pending-row-actions, .pending-icon-button")) return;
    const doc = row.doc;
    const tree = task.kind === "containers";
    const targets = tree ? treeTargets : taskTargets;
    let intent: Intent | undefined;
    let hint: HTMLElement | undefined;
    const controller = new AbortController();
    const options = { signal: controller.signal, capture: true };
    let ghost: HTMLElement | undefined;
    let target: HTMLElement | null = null;
    let folder: HTMLElement | null = null;
    let timer: number | undefined;
    const locate = (event: PointerEvent) => {
      const hit = doc.elementFromPoint(event.clientX, event.clientY);
      const next = hit?.closest<HTMLElement>(tree ? ".pending-tree-zone" : ".pending-drop-zone") ?? null;
      const zone = next && targets.get(next);
      const rect = next?.getBoundingClientRect();
      intent = rect && zone?.store === store ? zone.resolve(task, (event.clientY - rect.top) / rect.height) : undefined;
      if (target && (target !== next || !intent)) delete target.dataset.pendingDrop;
      target = intent ? next : null;
      if (target && intent) target.dataset.pendingDrop = intent.position;
      if (hint) hint.setText(intent?.label ?? (tree ? "Choose a folder or insertion line" : "Choose a destination"));
      const header = hit?.closest<HTMLElement>(".pending-folder-row") ?? null;
      if (header !== folder) {
        window.clearTimeout(timer);
        folder = header;
        const toggle = header?.querySelector<HTMLButtonElement>(".pending-folder-toggle");
        if (toggle?.getAttribute("aria-expanded") === "false") timer = window.setTimeout(() => {
          if (toggle.isConnected && toggle.getAttribute("aria-expanded") === "false") toggle.click();
        }, 500);
      }
      const pane = hit?.closest<HTMLElement>(".pending-tree-scroll, .pending-results");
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
      if (target) delete target.dataset.pendingDrop;
      doc.body.removeClass("pending-tree-dragging");
      if (ghost) {
        ghost.remove();
        const block = (event: MouseEvent) => { event.preventDefault(); event.stopImmediatePropagation(); };
        row.addEventListener("click", block, true);
        window.setTimeout(() => row.removeEventListener("click", block, true), 0);
      }
      row.removeClass("is-dragging");
      if (row.hasPointerCapture(start.pointerId)) row.releasePointerCapture(start.pointerId);
    };
    doc.addEventListener("pointermove", (event) => {
      if (event.pointerId !== start.pointerId) return;
      if (!ghost) {
        if (Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 6) return;
        if (!row.isConnected || !(event.buttons & 1)) { cancel(); return; }
        row.setPointerCapture(start.pointerId);
        ghost = doc.body.createDiv({ cls: "pending-drag-preview" });
        inheritAppearance(ghost, row);
        ghost.createEl("strong", { text: tree ? task.name : task.title });
        hint = ghost.createSpan();
        if (tree) doc.body.addClass("pending-tree-dragging");
        row.addClass("is-dragging");
      }
      event.preventDefault();
      ghost.style.transform = "translate(" + (Math.max(4, Math.min(event.clientX + 12, doc.documentElement.clientWidth - ghost.offsetWidth - 8))) + "px," + (event.clientY + 10) + "px)";
      locate(event);
    }, options);
    doc.addEventListener("pointerup", (event) => {
      if (event.pointerId !== start.pointerId) return;
      if (!ghost && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 6) { cancel(); return; }
      locate(event);
      const destination = intent;
      cancel();
      if (!destination) return;
      const snapshot = store.snapshot;
      if (!snapshot || !(tree ? snapshot.containers : snapshot.tasks).some((row) => row === task) || !canWrite(snapshot, task)) {
        new Notice("This item changed. Try dragging it again.");
        return;
      }
      void destination.apply().catch((error) => new Notice(describeError(error)));
    }, options);
    doc.addEventListener("pointercancel", cancel, options);
    doc.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && ghost) { event.stopPropagation(); cancel(); }
    }, options);
    // A button may lose focus on pointerdown. Only leaving the window cancels the drag.
    doc.defaultView?.addEventListener("blur", cancel, { signal: controller.signal });
  };
}
