import { describe, expect, it } from "vitest";
import { MemoryStore, ConcurrencyError } from "../src/core/store";
import { resolvePharmacy, ambiguityReport, streetName } from "../src/core/pharmacy";
import { matchMedication } from "../src/core/meds";
import { formulary, pharmacies } from "../src/core/reference";
import { seedClinic, DAY, NOW } from "../src/core/seed";
import { careLoops } from "../src/core/loop";
import { rxViews } from "../src/core/rx";
import { CommandError } from "../src/core/commands";
import { addMin } from "../src/core/time";

describe("event store", () => {
  it("same idempotency key appends once", () => {
    const s = new MemoryStore();
    const d = { type: "PatientMessage" as const, patientId: "x", text: "hi", at: "2026-12-15T15:00:00.000Z", actor: "t" };
    const a = s.appendSync([d], { idempotencyKey: "k1" });
    const b = s.appendSync([d], { idempotencyKey: "k1" });
    expect(b.duplicate).toBe(true);
    expect(b.events[0].id).toBe(a.events[0].id);
    expect(s.allSync()).toHaveLength(1);
  });
  it("rejects a stale stream version", () => {
    const s = new MemoryStore();
    const d = { type: "PatientMessage" as const, patientId: "x", text: "hi", at: "2026-12-15T15:00:00.000Z", actor: "t" };
    s.appendSync([d]);
    expect(() => s.appendSync([d], { expect: { stream: "patient:x", version: 0 } })).toThrow(ConcurrencyError);
  });
});

describe("pharmacy resolution on the NPPES extract", () => {
  it("'Walgreens on Lamar' matches three stores and is not guessed", () => {
    const r = resolvePharmacy("Walgreens on Lamar", pharmacies);
    expect(r.status).toBe("ambiguous");
    expect(r.candidates.map((c) => c.npi).sort()).toEqual(["1386659399", "1700893708", "1912912924"]);
  });
  it("adding the store number makes it unique", () => {
    const r = resolvePharmacy("walgreens #1933", pharmacies);
    expect(r.status).toBe("unique");
    expect(r.candidates[0].npi).toBe("1386659399");
  });
  it("a zip code narrows it", () => {
    expect(resolvePharmacy("Walgreens Lamar 78752", pharmacies).status).toBe("unique");
  });
  it("unknown text resolves to nothing", () => {
    expect(resolvePharmacy("the one by my house", pharmacies).status).toBe("none");
  });
  it("street names drop numbers, directions and suffixes", () => {
    expect(streetName("11300 N LAMAR BLVD")).toBe("LAMAR");
  });
  it("ambiguity report counts phrases with more than one match", () => {
    const rep = ambiguityReport(pharmacies);
    expect(rep.ambiguousPhrases).toBeGreaterThan(0);
    expect(rep.rows.find((r) => r.phrase === "Walgreens on Lamar")?.matches).toBe(3);
  });
});

describe("medication text on the RxNorm extract", () => {
  it("'bupropion 150 er' is ambiguous between 12 HR and 24 HR", () => {
    const m = matchMedication("bupropion 150 er", formulary);
    expect(m.status).toBe("ambiguous");
    expect(m.candidates.map((c) => c.name)).toEqual(expect.arrayContaining(["12 HR bupropion hydrochloride 150 MG Extended Release Oral Tablet", "24 HR bupropion hydrochloride 150 MG Extended Release Oral Tablet"]));
  });
  it("'bupropion XL 150' is one product", () => {
    expect(matchMedication("bupropion XL 150", formulary).status).toBe("unique");
  });
  it("'lithium 300' needs a dose form (capsule or tablet)", () => {
    const m = matchMedication("lithium 300", formulary);
    expect(m.status).toBe("ambiguous");
    expect(m.candidates).toHaveLength(2);
    expect(matchMedication("lithium 300 capsule", formulary).status).toBe("unique");
  });
  it("'sertraline 50' is one product", () => {
    const m = matchMedication("sertraline 50", formulary);
    expect(m.status).toBe("unique");
    expect(m.candidates[0].name).toBe("sertraline 50 MG Oral Tablet");
  });
});

describe("the seeded clinic day", () => {
  const { clinic, blocked } = seedClinic();
  const loops = careLoops(clinic.events, NOW, formulary, pharmacies, DAY);
  const by = (id: string) => loops.find((l) => l.patient.patientId === id)!;

  it("has 14 visits and closes the clean ones", () => {
    expect(loops).toHaveLength(14);
    for (const id of ["p01", "p02", "p07", "p09"]) expect(by(id).status).toBe("closed");
  });
  it("never calls a prescription sent without a pharmacy receipt", () => {
    for (const r of rxViews(clinic.events, NOW)) {
      if (r.state === "at-pharmacy" || r.state === "dispensed") {
        const proof = clinic.events.find((e) => e.id === r.proof)!;
        expect(proof.type).toBe("PharmacyReceipt");
      }
    }
    const p03 = by("p03").rx[0];
    expect(p03.state).toBe("no-receipt");
    expect(p03.naiveLabel).toBe("Sent");
  });
  it("holds a renewal when the pharmacy text matches more than one store", () => {
    const s = by("p05").steps.find((x) => x.key === "rx")!;
    expect(s.state).toBe("open");
    expect(s.text).toContain("matches 3 pharmacies");
  });
  it("opens the follow-up step when nothing is booked", () => {
    expect(by("p06").steps.find((x) => x.key === "followup")!.state).toBe("open");
  });
  it("flags a link that expires before the visit", () => {
    expect(by("p13").steps.find((x) => x.key === "link")!.state).toBe("open");
  });
  it("blocks the double-clicked transmit", () => {
    expect(blocked).toHaveLength(1);
    const sends = clinic.events.filter((e) => e.type === "RxTransmitted" && e.rxId === blocked[0].rxId);
    expect(sends).toHaveLength(1);
  });

  it("each open loop closes with its in-app fix", () => {
    // p03: resend after the outage ended
    let v = clinic.store.version("rx:" + by("p03").rx[0].rxId);
    clinic.run({ kind: "transmitRx", rxId: by("p03").rx[0].rxId, messageId: "msg-resend", screenVersion: v });
    // p04: reroute to a store that stocks it
    const rej = by("p04").rx[0];
    clinic.run({ kind: "reroute", rxId: rej.rxId, newRxId: "rx-new-p04", npi: "1386659399", messageId: "msg-reroute" });
    // p05: pick one NPI, then order
    clinic.run({ kind: "selectPharmacy", patientId: "p05", npi: "1912912924" }, "NP Rivera");
    clinic.run({ kind: "orderRx", rxId: "rx-p05", apptId: "p05-t", medId: "m05a", quantity: 30, refills: 1 });
    clinic.run({ kind: "signRx", rxId: "rx-p05" });
    clinic.run({ kind: "transmitRx", rxId: "rx-p05", messageId: "msg-p05", screenVersion: clinic.store.version("rx:rx-p05") });
    // p06: book the follow-up
    clinic.run({ kind: "book", apptId: "p06-n", patientId: "p06", start: "2027-01-26T17:30:00.000Z", minutes: 30, visit: "follow-up", afterApptId: "p06-t" });
    // p08: stop the outside duplicate
    clinic.run({ kind: "stopMed", patientId: "p08", medId: "m08c", reason: "Duplicate of sertraline 100 mg; confirmed with patient" });
    // p13: new link
    clinic.run({ kind: "issueLink", apptId: "p13-t", token: "p13-new" }, "front desk");
    clinic.advance(addMin(NOW, 30));
    const after = careLoops(clinic.events, clinic.now, formulary, pharmacies, DAY);
    const a = (id: string) => after.find((l) => l.patient.patientId === id)!;
    for (const id of ["p03", "p04", "p05", "p06", "p08", "p10"]) expect(a(id).status, id).toBe("closed");
    expect(a("p13").steps.find((x) => x.key === "link")!.state).toBe("done");
  });
});

describe("rules", () => {
  it("a controlled medication cannot be renewed on this path", () => {
    const { clinic } = seedClinic();
    clinic.run({ kind: "startVisit", apptId: "p14-t" }, "patient");
    expect(() => clinic.run({ kind: "signNote", apptId: "p14-t", text: "x", followUpWeeks: 4, renew: ["m14b"], safetyAssessed: true })).toThrow(/Schedule/);
  });
  it("two visits cannot overlap on the clinician's calendar", () => {
    const { clinic } = seedClinic();
    expect(() => clinic.run({ kind: "book", apptId: "x1", patientId: "p01", start: "2026-12-15T21:40:00.000Z", minutes: 30, visit: "follow-up" })).toThrow(/overlaps/);
  });
  it("an order without a resolved pharmacy is refused", () => {
    const { clinic } = seedClinic();
    expect(() => clinic.run({ kind: "orderRx", rxId: "z", apptId: "p05-t", medId: "m05a", quantity: 30, refills: 1 })).toThrow(/not resolved/);
  });
  it("a note cannot be signed after a self-harm answer without a documented safety assessment", () => {
    const { clinic } = seedClinic();
    clinic.run({ kind: "startVisit", apptId: "p14-t" }, "patient");
    expect(() => clinic.run({ kind: "signNote", apptId: "p14-t", text: "x", followUpWeeks: 4, renew: [] })).toThrow(/safety assessment/);
    clinic.run({ kind: "signNote", apptId: "p14-t", text: "x", followUpWeeks: 4, renew: [], safetyAssessed: true });
  });
  it("lithium is not renewed when the last level is over six months old", () => {
    const { clinic } = seedClinic();
    clinic.run({ kind: "issueLink", apptId: "p13-t", token: "t" }, "front desk");
    clinic.run({ kind: "startVisit", apptId: "p13-t" }, "patient");
    const lith = clinic.events.find((e) => e.type === "MedicationRecorded" && e.patientId === "p13" && /lithium/.test(e.name)) as { medId: string };
    expect(() => clinic.run({ kind: "signNote", apptId: "p13-t", text: "x", followUpWeeks: 4, renew: [lith.medId] })).toThrow(/draw a level/);
  });
  it("a second send from the same screen is refused as stale", () => {
    const { blocked } = seedClinic();
    expect(blocked[0].reason).toMatch(/stale screen/);
  });
  it("a canceled prescription stays open until the old pharmacy confirms the cancel", () => {
    const { clinic } = seedClinic();
    const loops = () => careLoops(clinic.events, clinic.now, formulary, pharmacies, DAY);
    const old = loops().find((l) => l.patient.patientId === "p03")!.rx[0];
    clinic.run({ kind: "reroute", rxId: old.rxId, newRxId: "rx-r", npi: "1386659399", messageId: "m-r" });
    let v = rxViews(clinic.events, clinic.now).find((r) => r.rxId === old.rxId)!;
    expect(v.state).toBe("cancel-sent");
    expect(loops().find((l) => l.patient.patientId === "p03")!.status).not.toBe("closed");
    // the old pharmacy comes back online and fills it anyway: that is a duplicate fill, never "closed"
    clinic.run({ kind: "receipt", rxId: old.rxId, messageId: `msg-${old.rxId}`, receipt: "RxFill", code: "000", detail: "Filled" }, "pharmacy");
    v = rxViews(clinic.events, clinic.now).find((r) => r.rxId === old.rxId)!;
    expect(v.state).toBe("filled-after-cancel");
    clinic.advance(addMin(NOW, 60));
    const step = loops().find((l) => l.patient.patientId === "p03")!.steps.find((s) => s.key === "rx")!;
    expect(step.state).toBe("open");
    expect(step.text).toMatch(/filled after it was canceled/);
  });
  it("the old pharmacy's cancel approval lets the rerouted loop close", () => {
    const { clinic } = seedClinic();
    const old = careLoops(clinic.events, clinic.now, formulary, pharmacies, DAY).find((l) => l.patient.patientId === "p03")!.rx[0];
    clinic.run({ kind: "reroute", rxId: old.rxId, newRxId: "rx-r", npi: "1386659399", messageId: "m-r" });
    clinic.advance(addMin(NOW, 30));
    expect(rxViews(clinic.events, clinic.now).find((r) => r.rxId === old.rxId)!.state).toBe("canceled");
    expect(careLoops(clinic.events, clinic.now, formulary, pharmacies, DAY).find((l) => l.patient.patientId === "p03")!.status).toBe("closed");
  });
  it("a filled prescription cannot be canceled from here", () => {
    const { clinic } = seedClinic();
    const filled = rxViews(clinic.events, clinic.now).find((r) => r.state === "dispensed")!;
    expect(() => clinic.run({ kind: "cancelRx", rxId: filled.rxId, reason: "x" })).toThrow(/already filled/);
  });
});
