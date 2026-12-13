import { futureDates, previewRequest, type Forecast, type PreviewResponse } from "./forecasts";
import { requestUrl } from "obsidian";

export const productionOrigin = "https://pending.win";

type Role = "viewer" | "editor" | "owner";
interface RecordBase {
  id: string;
  space_id: string;
  parent_id: string | null;
  order: number | string;
  version: number;
  effective_role: Role | null;
  deleted_at: string | null;
}

export interface Container extends RecordBase {
  kind: "containers";
  name: string;
  container_type: "folder" | "list";
  is_scratch: boolean;
  icon?: string;
  color?: string;
  workflow_id?: string | null;
}

export interface Schedule {
  date: string;
  time: string | null;
  timezone: string;
  duration_minutes: number | null;
}

export interface TaskLabel { id: string; name: string }
export type IconMode = "automatic" | "manual" | "none";
export interface TaskIcon { id: string; label: string; asset?: string }
export interface TaskReminder {
  anchor: "scheduled";
  minutes_before: number;
  channels: ("push" | "email")[];
}
export interface TaskNotifications {
  reminder?: TaskReminder;
  activity?: Record<string, boolean | string[]>;
}
export type RepeatUnit = "day" | "week" | "month" | "year";
export interface RepeatRule {
  unit: RepeatUnit;
  interval: number;
  weekdays?: string[];
  monthday?: number;
  weekday?: string;
  ordinal?: number;
  month?: number;
  yearday?: number;
}
export interface RepeatDefinition {
  rule: RepeatRule;
  mode: "calendar" | "completion";
  until: string | null;
  reset_descendants: boolean;
  anchor?: string;
  season?: { start: string; end: string };
}

export interface Stage {
  id: string;
  name: string;
  workflow_id: string;
  category: "open" | "pending" | "done";
}

export interface TaskComment {
  task_id: string | null;
  author_display: string;
  body: string;
  created_at: string;
  deleted_at: string | null;
}

export interface Task extends RecordBase {
  attachments?: { filename: string; size: number }[];
  kind: "tasks";
  container_id: string | null;
  title: string;
  description: string;
  stage_id: string | null;
  stage_category: "open" | "pending" | "done";
  occurrence_id: string;
  workflow_id?: string | null;
  priority?: number;
  labels?: TaskLabel[];
  assignee_id?: string | null;
  assignee_display?: string | null;
  icon?: string;
  icon_mode?: IconMode;
  icon_color?: string;
  notifications?: TaskNotifications | null;
  scheduled?: Schedule | null;
  scheduled_timezone?: string;
  scheduled_instant?: string | null;
  recurrence: (Partial<RepeatDefinition> & { phrase?: string | null; timezone?: string }) | null;
  recurrence_next?: Forecast[];
  recurrence_slot?: { date?: string } | null;
  turn_taking?: boolean;
}

export interface Capabilities {
  device_id: string;
  account_timezone?: string;
  scopes: string[];
  stages: Stage[];
  sponsor_actor_id?: string;
}

export interface Snapshot {
  capabilities: Capabilities;
  containers: Container[];
  tasks: Task[];
}

type Change = Task | Container;
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type Fields = Record<string, Json>;
export interface Mutation {
  type: "task.create" | "task.update" | "task.complete" | "task.reopen" | "task.stage"
    | "task.move" | "task.schedule" | "task.delete" | "container.update" | "container.create" | "container.move";
  entity_id?: string;
  space_id: string;
  base_version: number | null;
  expected_fields: Fields;
  patch: Fields;
}

interface Outcome {
  status: string;
  changes: Change[];
}

interface PendingSave {
  id: string;
  intent: string;
  body: string;
  count: number;
}

export class PendingError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export function isAccessDenied(error: unknown): boolean {
  return error instanceof PendingError && (error.status === 401 || error.status === 403);
}

export function verifyOrigin(value: string): string {
  const origin = value.trim().replace(/\/$/, "");
  if (origin === productionOrigin || /^http:\/\/(localhost|127\.0\.0\.1):[1-9]\d{0,4}$/.test(origin)) {
    new URL(origin);
    return origin;
  }
  throw new Error("Enter https://pending.win or an HTTP localhost URL with a port.");
}

export function canWrite(snapshot: Snapshot, record: Change): boolean {
  return snapshot.capabilities.scopes.includes("work:write")
    && (record.effective_role === "owner" || record.effective_role === "editor");
}

export function taskCompletion(task: Task): Mutation {
  return {
    type: task.stage_category === "done" ? "task.reopen" : "task.complete",
    entity_id: task.id,
    space_id: task.space_id,
    base_version: task.version,
    expected_fields: {},
    patch: { occurrence_id: task.occurrence_id, cascade: false, descendants: [] },
  };
}

export class PendingApi {
  private readonly origin: string;
  private sequence = 0;
  private uncertain: PendingSave | null = null;

  get unconfirmedId(): string | undefined { return this.uncertain?.id; }

  async retrySave(id: string): Promise<Outcome[]> {
    if (!this.uncertain || this.uncertain.id !== id) throw new Error("This save is no longer awaiting confirmation.");
    return this.send(this.uncertain);
  }

  constructor(origin: string, private readonly token: string) {
    this.origin = verifyOrigin(origin);
  }

  async read(): Promise<Snapshot> {
    const reads = [
      this.request<Capabilities>("capabilities"),
      this.pages<Container>("containers"),
      this.pages<Task>("tasks"),
    ] as const;
    try {
      const [capabilities, containers, tasks] = await Promise.all(reads);
      return { capabilities, containers, tasks };
    } catch (firstError) {
      // A denial invalidates the offline copy as soon as it arrives. An outage
      // can use that copy only after every remaining read has ruled out a denial.
      await Promise.all(reads.map(read => read.catch(error => {
        if (isAccessDenied(error)) throw error;
      })));
      throw firstError;
    }
  }

  async forecasts(task: Task, zone?: string) {
    const request = previewRequest(task);
    if (!request) return [];
    return futureDates(await this.request<PreviewResponse>("recurrence/preview", JSON.stringify(request)), task, zone);
  }

  async comments(taskId: string): Promise<TaskComment[]> {
    // The REST collection is scoped to the key, with no task filter. Retain only this task's rows.
    const rows = await this.pages<TaskComment>("comments", (row) => row.task_id === taskId && !row.deleted_at);
    return rows.sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  async taskIcons(): Promise<TaskIcon[]> {
    const response = await requestUrl({ url: `${this.origin}/static/pending/icon-catalog.json`, throw: false });
    if (response.status !== 200 || !Array.isArray(response.json)) return [];
    return response.json.filter((item): item is TaskIcon =>
      typeof item?.id === "string" && typeof item.label === "string");
  }

  async write(device: string, mutations: Mutation[]): Promise<Outcome[]> {
    const intent = JSON.stringify(mutations);
    if (this.uncertain && this.uncertain.intent !== intent) {
      throw new Error("A previous save could not be confirmed. Choose Retry previous save in Pending before making another change.");
    }
    if (this.uncertain) return this.send(this.uncertain);
    const body = JSON.stringify({
      commands: mutations.map((mutation) => ({
        command: {
          ...mutation,
          operation_id: crypto.randomUUID(),
          device_id: device,
          device_sequence: ++this.sequence,
          entity_id: mutation.entity_id ?? crypto.randomUUID(),
          patch: mutation.type === "task.create"
            ? { occurrence_id: crypto.randomUUID(), ...mutation.patch }
            : mutation.patch,
          depends_on_operations: [],
          performed_at: new Date().toISOString(),
        },
      })),
    });
    return this.send({ intent, body, count: mutations.length, id: crypto.randomUUID() });
  }

  private async send(save: PendingSave): Promise<Outcome[]> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const { outcomes } = await this.request<{ outcomes: Outcome[] }>("commands", save.body);
        if (outcomes?.length !== save.count
          || outcomes.some((outcome) => outcome.status !== "applied" && outcome.status !== "duplicate")) {
          throw new PendingError("Pending did not confirm the save.", 0);
        }
        this.uncertain = null;
        return outcomes;
      } catch (error) {
        if (error instanceof PendingError && error.status > 0 && error.status < 500) {
          if (error.status === 429 && (attempt > 0 || this.uncertain)) this.uncertain = save;
          else this.uncertain = null;
          throw error;
        }
      }
    }
    this.uncertain = save;
    throw new Error("The save could not be confirmed. Retry this edit, or choose Retry previous save in Pending.");
  }

  private async pages<T>(resource: string, accept?: (row: T) => boolean): Promise<T[]> {
    const records: T[] = [];
    let cursor: string | null = null;
    do {
      const page: { records: T[]; next_cursor: string | null } = await this.request(
        cursor ? `${resource}?cursor=${encodeURIComponent(cursor)}` : resource,
      );
      records.push(...(accept ? page.records.filter(accept) : page.records));
      cursor = page.next_cursor;
    } while (cursor);
    return records;
  }

  private async request<T>(path: string, body?: string): Promise<T> {
    let response;
    try {
      response = await requestUrl({
        url: `${this.origin}/api/v1/${path}`,
        method: body ? "POST" : "GET",
        headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
        contentType: body ? "application/json" : undefined,
        body,
        throw: false,
      });
    } catch {
      throw new PendingError("Couldn’t reach Pending. Check your connection and try again.", 0);
    }
    let payload;
    try {
      payload = response.json;
    } catch {
      if (response.status >= 200 && response.status < 300) {
        throw new PendingError("Pending returned an unexpected response.", 0);
      }
    }
    if (response.status >= 200 && response.status < 300 && payload) return payload as T;
    const messages: Record<number, string> = {
      401: "Check the Pending API key in Settings → Pending.",
      403: "This API key may have expired or may not have permission for this action. Check Settings → API in Pending.",
      404: "This item is unavailable to the connected API key.",
      409: "Pending couldn’t apply this change. Refresh and review the current item before saving again.",
      429: "Pending is receiving too many requests. Wait a moment and try again.",
    };
    const message = typeof payload?.user_message === "string" ? payload.user_message : null;
    throw new PendingError(message ?? messages[response.status] ?? `Pending returned an error (${response.status}).`, response.status);
  }
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : "Pending couldn’t complete the request.";
}
