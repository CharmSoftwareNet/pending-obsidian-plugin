export type Theme = "pending" | "obsidian";
export type Surface = "workspace" | "embeds";
export type AppearanceSettings = Record<Surface, Theme>;

export function readAppearance(data?: Partial<AppearanceSettings> | null): AppearanceSettings {
  return {
    workspace: data?.workspace === "obsidian" ? "obsidian" : "pending",
    embeds: data?.embeds === "obsidian" ? "obsidian" : "pending",
  };
}

// Update mounted views in place. Rebuilding the view would discard unsaved editor input.
export class Appearance {
  private settings = readAppearance();
  private readonly roots = new Map<HTMLElement, Surface>();

  update(settings: AppearanceSettings): void {
    this.settings = settings;
    for (const [root, surface] of this.roots) this.apply(root, surface);
  }

  apply(root: HTMLElement, surface: Surface = "workspace"): void {
    root.toggleClass("pending-native", this.settings[surface] === "obsidian");
  }

  bind(root: HTMLElement, surface: Surface): () => void {
    this.roots.set(root, surface);
    this.apply(root, surface);
    return () => {
      this.roots.delete(root);
      root.removeClass("pending-native");
    };
  }
}

export function inheritAppearance(root: HTMLElement, source: HTMLElement): void {
  root.toggleClass("pending-native", !!source.closest(".pending-native"));
}
