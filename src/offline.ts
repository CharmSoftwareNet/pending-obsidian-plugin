import type { App } from "obsidian";
import type { Snapshot } from "./api";

const slot = "pending-tasks:offline:v1";
const day = 86400000;

function base64(bytes: Uint8Array): string {
  let result = "";
  for (let i = 0; i < bytes.length; i += 8192)
    result += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(result);
}

// Vault-local storage never contains plaintext task data or the API key.
export class OfflineCache {
  private revision = 0;
  private async key(connection: string) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(connection));
    return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
  }

  constructor(private app: Pick<App, "loadLocalStorage" | "saveLocalStorage">) {}

  clear(): void {
    this.revision++;
    this.app.saveLocalStorage(slot, null);
  }

  async save(connection: string, snapshot: Snapshot): Promise<void> {
    const revision = ++this.revision;
    try {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const payload = new Blob([JSON.stringify({ snapshot, saved: Date.now() })]);
      const compressed = await new Response(payload.stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
      const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await this.key(connection), compressed);
      if (revision === this.revision) this.app.saveLocalStorage(slot, base64(iv) + base64(new Uint8Array(data)));
    } catch {
      // A full local storage quota must never turn a confirmed save into a failed edit.
      if (revision === this.revision) this.clear();
    }
  }

  async read(connection: string): Promise<Snapshot | null> {
    try {
      const value = this.app.loadLocalStorage(slot);
      if (!value) return null;
      const bytes = Uint8Array.from(atob(value), c => c.charCodeAt(0));
      const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) },
        await this.key(connection), bytes.slice(12));
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"));
      const { saved, snapshot } = await new Response(stream).json();
      return Date.now() - saved < 7 * day ? snapshot : null;
    } catch { return null; }
  }
}
