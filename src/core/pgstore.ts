import pg from "pg";
import { ClinicEvent, Draft, streamOf } from "./events";
import { AppendOptions, AppendResult, ConcurrencyError, EventStore } from "./store";

/**
 * The same append-only store on Postgres. One row per event; (stream, stream_version) is unique,
 * so two writers that read the same version cannot both append to that stream.
 */
export const SCHEMA = `
create table if not exists events (
  seq            bigserial primary key,
  stream         text        not null,
  stream_version integer     not null,
  type           text        not null,
  at             timestamptz not null,
  actor          text        not null,
  body           jsonb       not null,
  recorded_at    timestamptz not null default now(),
  unique (stream, stream_version)
);
create table if not exists idempotency (
  key        text primary key,
  event_seqs bigint[] not null
);`;

const idOf = (seq: number) => `ev-${String(seq).padStart(5, "0")}`;

function toEvent(r: { seq: string; stream: string; body: Draft }): ClinicEvent {
  const seq = Number(r.seq);
  return { ...r.body, id: idOf(seq), seq, stream: r.stream } as ClinicEvent;
}

export class PgStore implements EventStore {
  constructor(private pool: pg.Pool) {}

  async migrate() {
    await this.pool.query(SCHEMA);
  }

  async version(stream: string): Promise<number> {
    const r = await this.pool.query("select coalesce(max(stream_version), 0) as v from events where stream = $1", [stream]);
    return Number(r.rows[0].v);
  }

  async append(drafts: Draft[], opts: AppendOptions = {}): Promise<AppendResult> {
    const c = await this.pool.connect();
    try {
      await c.query("begin");
      if (opts.idempotencyKey) {
        // Serialize writers that share a key, then answer the second one with the first result.
        await c.query("select pg_advisory_xact_lock(hashtext($1))", [`key:${opts.idempotencyKey}`]);
        const seen = await c.query("select event_seqs from idempotency where key = $1", [opts.idempotencyKey]);
        if (seen.rowCount) {
          const rows = await c.query("select seq, stream, body from events where seq = any($1) order by seq", [seen.rows[0].event_seqs]);
          await c.query("commit");
          return { events: rows.rows.map(toEvent), duplicate: true };
        }
      }
      const streams = [...new Set(drafts.map((d) => streamOf(d)))].sort();
      for (const s of streams) await c.query("select pg_advisory_xact_lock(hashtext($1))", [`stream:${s}`]);
      if (opts.expect) {
        const r = await c.query("select coalesce(max(stream_version), 0) as v from events where stream = $1", [opts.expect.stream]);
        const actual = Number(r.rows[0].v);
        if (actual !== opts.expect.version) throw new ConcurrencyError(opts.expect.stream, opts.expect.version, actual);
      }
      const out: ClinicEvent[] = [];
      for (const d of drafts) {
        const stream = streamOf(d);
        const r = await c.query(
          `insert into events (stream, stream_version, type, at, actor, body)
           values ($1, (select coalesce(max(stream_version), 0) + 1 from events where stream = $1), $2, $3, $4, $5)
           returning seq`,
          [stream, d.type, d.at, d.actor, JSON.stringify(d)],
        );
        out.push(toEvent({ seq: r.rows[0].seq, stream, body: d }));
      }
      if (opts.idempotencyKey) {
        await c.query("insert into idempotency (key, event_seqs) values ($1, $2)", [opts.idempotencyKey, out.map((e) => e.seq)]);
      }
      await c.query("commit");
      return { events: out, duplicate: false };
    } catch (err) {
      await c.query("rollback");
      throw err;
    } finally {
      c.release();
    }
  }

  async all(): Promise<ClinicEvent[]> {
    const r = await this.pool.query("select seq, stream, body from events order by seq");
    return r.rows.map(toEvent);
  }
}
