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
}

export interface Task extends RecordBase {
  kind: "tasks";
  container_id: string | null;
  title: string;
  description: string;
  stage_id: string | null;
  stage_category: "open" | "pending" | "done";
  occurrence_id: string;
  recurrence: object | null;
  turn_taking?: boolean;
}

interface Capabilities {
  device_id: string;
  scopes: string[];
  stages: { id: string; name: string }[];
}

export interface Snapshot {
  capabilities: Capabilities;
  containers: Container[];
  tasks: Task[];
}

type Change = Task | Container;
type Fields = Record<string, string | boolean | []>;
export interface Mutation {
  type: "task.create" | "task.update" | "task.complete" | "task.reopen" | "container.update";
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

export class PendingError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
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
  private uncertain: { intent: string; body: string } | null = null;

  constructor(origin: string, private readonly token: string) {
    this.origin = verifyOrigin(origin);
  }

  async read(): Promise<Snapshot> {
    const [capabilities, containers, tasks] = await Promise.all([
      this.request<Capabilities>("capabilities"),
      this.pages<Container>("containers"),
      this.pages<Task>("tasks"),
    ]);
    return { capabilities, containers, tasks };
  }

  async write(device: string, mutation: Mutation): Promise<Outcome> {
    const intent = JSON.stringify(mutation);
    if (this.uncertain && this.uncertain.intent !== intent) {
      throw new Error("A previous save could not be confirmed. Retry that edit before making another change.");
    }
    const body = this.uncertain?.body ?? JSON.stringify({
      commands: [{
        command: {
          ...mutation,
          operation_id: crypto.randomUUID(),
          device_id: device,
          device_sequence: ++this.sequence,
          entity_id: mutation.entity_id ?? crypto.randomUUID(),
          patch: mutation.type === "task.create"
            ? { ...mutation.patch, occurrence_id: crypto.randomUUID() }
            : mutation.patch,
          depends_on_operations: [],
          performed_at: new Date().toISOString(),
        },
      }],
    });
    this.uncertain = { intent, body };
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const { outcomes } = await this.request<{ outcomes: Outcome[] }>("commands", body);
        const outcome = outcomes?.[0];
        if (outcome?.status !== "applied" && outcome?.status !== "duplicate") {
          throw new PendingError("Pending did not confirm the save.", 0);
        }
        this.uncertain = null;
        return outcome;
      } catch (error) {
        if (error instanceof PendingError && error.status > 0 && error.status < 500) {
          this.uncertain = null;
          throw error;
        }
      }
    }
    throw new Error("The save could not be confirmed. Retry the same edit to check it without creating a duplicate.");
  }

  private async pages<T>(resource: string): Promise<T[]> {
    const records: T[] = [];
    let cursor: string | null = null;
    do {
      const page: { records: T[]; next_cursor: string | null } = await this.request(
        cursor ? `${resource}?cursor=${encodeURIComponent(cursor)}` : resource,
      );
      records.push(...page.records);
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
