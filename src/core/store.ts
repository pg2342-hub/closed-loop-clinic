import { ClinicEvent, Draft, streamOf } from "./events";

export class ConcurrencyError extends Error {
  constructor(public stream: string, public expected: number, public actual: number) {
    super(`stream ${stream} is at version ${actual}, expected ${expected}`);
  }
}

export interface AppendOptions {
  /** Same key twice = the second append is a no-op that returns the first result. */
  idempotencyKey?: string;
  /** Optimistic concurrency: the stream must be at exactly this version. */
  expect?: { stream: string; version: number };
}

export interface AppendResult {
  events: ClinicEvent[];
  duplicate: boolean;
}

export interface EventStore {
  append(drafts: Draft[], opts?: AppendOptions): Promise<AppendResult>;
  all(): Promise<ClinicEvent[]>;
}

/** In-memory store. Used by tests, the seed, and the in-browser demo. */
export class MemoryStore implements EventStore {
  private events: ClinicEvent[] = [];
  private versions = new Map<string, number>();
  private keys = new Map<string, ClinicEvent[]>();

  constructor(initial: ClinicEvent[] = []) {
    for (const e of initial) this.load(e);
  }

  private load(e: ClinicEvent) {
    this.events.push(e);
    this.versions.set(e.stream, (this.versions.get(e.stream) ?? 0) + 1);
  }

  version(stream: string): number {
    return this.versions.get(stream) ?? 0;
  }

  async append(drafts: Draft[], opts: AppendOptions = {}): Promise<AppendResult> {
    return this.appendSync(drafts, opts);
  }

  appendSync(drafts: Draft[], opts: AppendOptions = {}): AppendResult {
    if (opts.idempotencyKey && this.keys.has(opts.idempotencyKey)) {
      return { events: this.keys.get(opts.idempotencyKey)!, duplicate: true };
    }
    if (opts.expect) {
      const actual = this.version(opts.expect.stream);
      if (actual !== opts.expect.version) throw new ConcurrencyError(opts.expect.stream, opts.expect.version, actual);
    }
    const out: ClinicEvent[] = [];
    for (const d of drafts) {
      const seq = this.events.length + 1;
      const e = { ...d, id: `ev-${String(seq).padStart(5, "0")}`, seq, stream: streamOf(d) } as ClinicEvent;
      this.load(e);
      out.push(e);
    }
    if (opts.idempotencyKey) this.keys.set(opts.idempotencyKey, out);
    return { events: out, duplicate: false };
  }

  async all(): Promise<ClinicEvent[]> {
    return this.events.slice();
  }

  allSync(): ClinicEvent[] {
    return this.events.slice();
  }

  idempotencyKeys(): [string, string[]][] {
    return [...this.keys.entries()].map(([k, v]) => [k, v.map((e) => e.id)]);
  }
}
