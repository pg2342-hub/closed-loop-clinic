import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { PgStore } from "../src/core/pgstore";
import { ConcurrencyError } from "../src/core/store";
import { seedClinic, NOW, DAY } from "../src/core/seed";
import { careLoops } from "../src/core/loop";
import { activeMedList } from "../src/core/meds";
import { decide } from "../src/core/commands";
import { formulary, pharmacies } from "../src/core/reference";
import type { ClinicEvent, Draft } from "../src/core/events";

const url = process.env.TEST_DATABASE_URL;
const strip = (e: ClinicEvent): Draft => {
  const { id: _i, seq: _s, stream: _st, ...rest } = e;
  return rest as Draft;
};

describe.skipIf(!url)("Postgres event store", () => {
  let pool: pg.Pool;
  let store: PgStore;

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    await pool.query("drop table if exists events, idempotency");
    store = new PgStore(pool);
    await store.migrate();
  });
  afterAll(async () => pool?.end());

  it("holds the whole seeded day and projects the same care loops as memory", async () => {
    const { clinic } = seedClinic();
    const mem = clinic.events;
    for (const e of mem) await store.append([strip(e)]);
    const rows = await store.all();
    expect(rows.map((e) => e.id)).toEqual(mem.map((e) => e.id));
    expect(rows.map((e) => e.stream)).toEqual(mem.map((e) => e.stream));
    const view = (ev: ClinicEvent[]) => careLoops(ev, NOW, formulary, pharmacies, DAY).map((l) => [l.patient.patientId, l.status, l.steps.map((s) => s.state).join("")]);
    expect(view(rows)).toEqual(view(mem));
  });

  it("refuses a second send of the same prescription from the same screen, even when both arrive at once", async () => {
    const events = await store.all();
    const rxId = "rx-pg-1";
    const ctx = { now: NOW, actor: "NP Rivera", formulary, pharmacies };
    // p11's visit is in progress at NOW: order and sign a renewal so it sits in the "signed" state.
    const appt = events.filter((e) => e.type === "AppointmentBooked" && e.patientId === "p11").at(-1) as { apptId: string };
    const apptId = appt.apptId;
    const med = { medId: activeMedList(events, "p11", formulary, NOW).find((m) => !m.schedule)!.medId };
    const tmp = [...events];
    for (const cmd of [
      { kind: "orderRx", rxId, apptId, medId: med.medId, quantity: 30, refills: 1 } as const,
      { kind: "signRx", rxId } as const,
    ]) {
      try {
        const d = decide(tmp, cmd, ctx);
        const r = await store.append(d.drafts, d.opts);
        tmp.push(...r.events);
      } catch (err) {
        throw new Error(`could not set up a signed prescription: ${(err as Error).message}`);
      }
    }
    const version = await store.version(`rx:${rxId}`);
    const send = () => {
      const d = decide(tmp, { kind: "transmitRx", rxId, messageId: "m-pg", screenVersion: version }, ctx);
      return store.append(d.drafts, d.opts);
    };
    const [a, b] = await Promise.all([send(), send()]);
    expect([a.duplicate, b.duplicate].sort()).toEqual([false, true]);
    const sends = (await store.all()).filter((e) => e.type === "RxTransmitted" && e.rxId === rxId);
    expect(sends).toHaveLength(1);
  });

  it("rejects a write from a stale screen", async () => {
    const stream = "patient:p01";
    const v = await store.version(stream);
    const draft = { type: "PatientMessage", patientId: "p01", text: "Thanks", at: NOW, actor: "patient" } as Draft;
    await store.append([draft], { expect: { stream, version: v } });
    await expect(store.append([draft], { expect: { stream, version: v } })).rejects.toBeInstanceOf(ConcurrencyError);
  });
});
