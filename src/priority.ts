// Same artwork and level count as Pending's priority-icon.js.
export function priorityMark(host: HTMLElement, level: number): void {
  host.empty();
  host.addClass("pending-bolts");
  host.dataset.level = String(level);
  host.setAttribute("aria-hidden", "true");
  for (let i = 0; i < Math.min(3, Math.max(1, level)); i++) {
    const svg = host.createSvg("svg", { attr: { viewBox: "0 0 24 24" } });
    svg.createSvg("path", { attr: { d: "m13 2-9 12h7l-1 8L21 9h-8z" } });
  }
}
