import { OfflineCache } from "./offline";
import { accountDay } from "./display-schedule";
import { Appearance } from "./appearance";
import { describeError, isAccessDenied, PendingApi, PendingError, productionOrigin, verifyOrigin, type Task, type Mutation, type Snapshot, type TaskIcon } from "./api";

export class PendingStore {
  readonly appearance = new Appearance();
  snapshot: Snapshot | null = null;
  error = "";
  cache?: OfflineCache;
  offline = false;
  private lastRead = 0;
  private lastDay = "";
  private api: PendingApi | null = null;
  private connection = "";
  private origin = productionOrigin;
  private reading: Promise<void> | null = null;
  private writer: PendingApi | null = null;

  get unconfirmedId(): string | undefined { return this.api?.unconfirmedId; }
  private readonly listeners = new Set<() => void>();

  get connected(): boolean {
    return this.api !== null;
  }

  get today(): string { return accountDay(this.snapshot?.capabilities.account_timezone); }

  get workspaceUrl(): string {
    return this.origin + "/app/";
  }

  taskUrl(id: string): string {
    const [origin] = this.connection.split("\n", 1);
    return origin ? `${origin}/app/tasks/${encodeURIComponent(id)}/` : "";
  }

  async comments(id: string) {
    const api = this.api;
    if (!api) throw new Error("Reconnect to Pending to read comments.");
    const comments = await api.comments(id);
    if (api !== this.api || !this.snapshot?.tasks.some((task) => task.id === id))
      throw new Error("Reopen the task to check access.");
    return comments;
  }

  private previews = new WeakMap<Task, ReturnType<PendingApi["forecasts"]>>();

  forecasts(task: Task) {
    if (!this.api || this.offline || !this.snapshot?.tasks.includes(task)) return Promise.resolve([]);
    const cached = this.previews.get(task);
    if (cached) return cached;
    const result = this.api.forecasts(task, this.snapshot.capabilities.account_timezone).catch(error => {
      this.previews.delete(task);
      throw error;
    });
    this.previews.set(task, result);
    return result;
  }

  private catalog?: Promise<TaskIcon[]>;

  taskIcons(): Promise<TaskIcon[]> {
    if (!this.api) return Promise.resolve([]);
    if (!this.catalog) {
      const api = this.api;
      this.catalog = api.taskIcons().catch(() => []).then((icons) => {
        if (!icons.length && this.api === api) this.catalog = undefined;
        return icons;
      });
    }
    return this.catalog;
  }

  artworkUrl(asset: string): string | null {
    if (!this.api || !/^[a-z]+-icons\/[a-z0-9_-]+\.svg$/i.test(asset)) return null;
    return this.connection.split("\n", 1)[0] + "/static/pending/" + asset;
  }

  get loading(): boolean {
    return this.reading !== null;
  }

  configure(origin: string, token: string): void {
    this.origin = verifyOrigin(origin);
    const connection = token ? `${origin}\n${token}` : "";
    if (connection === this.connection && token) return;
    if (this.connection || !connection) this.cache?.clear();
    this.offline = false;
    this.connection = connection;
    this.catalog = undefined;
    this.api = token ? new PendingApi(origin, token) : null;
    this.snapshot = null;
    this.error = "";
    this.reading = null;
    if (this.api && this.listeners.size) void this.refresh();
    else this.notify();
  }

  subscribe(listener: () => void): () => void {
    const resume = !this.listeners.size && this.snapshot && Date.now() - this.lastRead > 15000;
    this.listeners.add(listener);
    if (resume) queueMicrotask(() => void this.refreshIfActive());
    return () => this.listeners.delete(listener);
  }

  async refreshIfActive(): Promise<void> {
    if (this.listeners.size) await this.refresh(true);
  }

  async refresh(background = false): Promise<void> {
    const api = this.api;
    if (!api || this.writer === api) return;
    if (this.reading) return this.reading;
    const previousError = this.error;
    let changed = false;
    this.reading = api.read().then((snapshot) => {
      if (this.api !== api) return;
      const today = accountDay(snapshot.capabilities.account_timezone);
      changed = !background || this.lastDay !== today || this.offline || JSON.stringify(this.snapshot) !== JSON.stringify(snapshot);
      this.lastDay = today;
      this.lastRead = Date.now();
      this.error = "";
      this.offline = false;
      if (changed) void this.cache?.save(this.connection, snapshot);
      if (changed) this.snapshot = snapshot;
    }).catch(async (error: unknown) => {
      if (this.api !== api) return;
      if (isAccessDenied(error)) {
        changed = this.snapshot !== null;
        this.cache?.clear();
        this.offline = false;
        this.snapshot = null;
      } else if (error instanceof PendingError && (error.status === 0 || error.status >= 500)) {
        const saved = this.snapshot ?? await this.cache?.read(this.connection);
        if (this.api !== api) return;
        if (saved) {
          this.offline = true;
          this.snapshot = { ...saved, capabilities: { ...saved.capabilities, scopes: [] } };
          this.error = "Offline · Showing the last saved copy. Reconnect to edit.";
          return;
        }
      }
      this.error = describeError(error);
    }).finally(() => {
      if (this.api !== api) return;
      this.reading = null;
      if (!background || changed || previousError !== this.error) this.notify();
    });
    if (!background) this.notify();
    return this.reading;
  }

  async mutate(mutation: Mutation | Mutation[]): Promise<void> {
    const mutations = Array.isArray(mutation) ? mutation : [mutation];
    if (!mutations.length) return;
    await this.save((api, device) => api.write(device, mutations));
  }

  async retrySave(id: string): Promise<void> {
    if (this.offline) await this.refresh();
    await this.save(api => api.retrySave(id));
  }

  private async save(write: (api: PendingApi, device: string) => ReturnType<PendingApi["write"]>): Promise<void> {
    const api = this.api;
    const snapshot = this.snapshot;
    if (!api || !snapshot) throw new Error("Connect to Pending and refresh before editing.");
    if (this.writer === api) throw new Error("Another edit is being saved. Try again in a moment.");
    this.writer = api;
    const previousUnconfirmed = api.unconfirmedId;
    let refresh = false;
    try {
      await this.reading;
      if (this.api !== api || !this.snapshot) throw new Error("The Pending connection changed. Reopen the item before editing.");
      if (this.offline) throw new Error("Reconnect to Pending before editing.");
      const outcomes = await write(api, snapshot.capabilities.device_id);
      if (this.api !== api) throw new Error("The connection changed. Check Pending before trying again.");
      const changes = outcomes.flatMap((outcome) => outcome.changes);
      if (changes.length && !previousUnconfirmed) {
        const tasks = new Map(this.snapshot.tasks.map((task) => [task.id, task]));
        const containers = new Map(this.snapshot.containers.map((container) => [container.id, container]));
        for (const change of changes) {
          if (change.kind === "tasks") {
            if (change.deleted_at) tasks.delete(change.id);
            else tasks.set(change.id, change);
          } else if (change.kind === "containers") {
            if (change.deleted_at) containers.delete(change.id);
            else containers.set(change.id, change);
          }
        }
        this.snapshot = { ...this.snapshot, tasks: [...tasks.values()], containers: [...containers.values()] };
        void this.cache?.save(this.connection, this.snapshot);
        this.notify();
      } else {
        refresh = true;
      }
    } catch (error) {
      refresh = error instanceof PendingError && [401, 403, 409].includes(error.status);
      throw error;
    } finally {
      if (this.writer === api) this.writer = null;
      if (this.api === api) {
        if (refresh) void this.refresh();
        else if (api.unconfirmedId !== previousUnconfirmed) this.notify();
      }
    }
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}
