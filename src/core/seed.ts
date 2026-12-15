// A synthetic clinic day: one nurse practitioner, 14 medication-management
// visits, Tuesday Dec 15 2026, Central time. Every patient, note and score is
// invented. Pharmacies (NPPES) and drugs (RxNorm) are real public records.
//
// History before today is imported as events with their original timestamps.
// Today runs through the same commands the app uses, with simulated pharmacies
// answering on the clock.

import { Clinic } from "./clinic";
import type { Draft, EventBody, ScoreKind } from "./events";
import { drug, formulary, pharmacies } from "./reference";
import { addDays, addMin, atCT } from "./time";

export const DAY = "2026-12-15";
export const NOW = atCT(DAY, "15:10");
export const CLINICIAN = "NP Rivera";

interface MedSpec { id: string; drug: string; sig: string; source?: "this-practice" | "outside-prescriber"; sinceDays?: number }
interface PatientSpec {
  id: string; name: string; dob: string; phone: string; dx: string;
  slot: string; npi: string | null; meds: MedSpec[];
  months: number; // how long in care
  phq: number[]; gad: number[]; // one per prior visit, oldest first
  followUpWeeks: number;
}

const P: PatientSpec[] = [
  { id: "p01", name: "Maya Okafor-Lind", dob: "1991-04-12", phone: "512-555-0101", dx: "major depressive disorder, recurrent, moderate", slot: "09:00", npi: "1760707194",
    meds: [{ id: "m01a", drug: "sertraline 100 MG Oral Tablet", sig: "1 tablet by mouth daily" }], months: 7, phq: [16, 12, 9, 7], gad: [9, 8, 6, 5], followUpWeeks: 8 },
  { id: "p02", name: "Daniel Reyes-Hart", dob: "1986-09-30", phone: "512-555-0102", dx: "generalized anxiety disorder", slot: "09:30", npi: "1457083248",
    meds: [{ id: "m02a", drug: "escitalopram 10 MG Oral Tablet", sig: "1 tablet by mouth daily" }, { id: "m02b", drug: "hydroxyzine hydrochloride 25 MG Oral Tablet", sig: "1 tablet by mouth up to 3 times daily as needed for anxiety" }], months: 5, phq: [8, 6, 5], gad: [15, 11, 8], followUpWeeks: 8 },
  { id: "p03", name: "Priya Natarajan-Cole", dob: "1995-01-22", phone: "512-555-0103", dx: "major depressive disorder, single episode, moderate", slot: "10:00", npi: "1346359312",
    meds: [{ id: "m03a", drug: "24 HR bupropion hydrochloride 300 MG Extended Release Oral Tablet", sig: "1 tablet by mouth every morning" }], months: 6, phq: [15, 11, 8], gad: [7, 6, 6], followUpWeeks: 4 },
  { id: "p04", name: "Tomas Ferreira", dob: "1983-11-05", phone: "512-555-0104", dx: "bipolar II disorder, current episode depressed, in partial remission", slot: "10:30", npi: "1912912924",
    meds: [{ id: "m04a", drug: "lamotrigine 200 MG Oral Tablet", sig: "1 tablet by mouth daily" }], months: 9, phq: [14, 10, 8, 6, 6], gad: [8, 7, 6, 5, 5], followUpWeeks: 8 },
  { id: "p05", name: "Hannah Whitcomb", dob: "1999-06-18", phone: "512-555-0105", dx: "major depressive disorder, recurrent, mild", slot: "11:00", npi: "1760707194",
    meds: [{ id: "m05a", drug: "fluoxetine 20 MG Oral Capsule", sig: "1 capsule by mouth daily" }], months: 4, phq: [11, 8, 6], gad: [6, 5, 5], followUpWeeks: 8 },
  { id: "p06", name: "Marcus Bell", dob: "1979-02-27", phone: "512-555-0106", dx: "posttraumatic stress disorder", slot: "11:30", npi: "1073622411",
    meds: [{ id: "m06a", drug: "prazosin 2 MG Oral Capsule", sig: "1 capsule by mouth at bedtime" }, { id: "m06b", drug: "sertraline 50 MG Oral Tablet", sig: "1 tablet by mouth daily" }], months: 8, phq: [13, 11, 9, 8], gad: [12, 10, 9, 8], followUpWeeks: 6 },
  { id: "p07", name: "Lena Sorensen", dob: "1990-08-09", phone: "512-555-0107", dx: "generalized anxiety disorder", slot: "13:00", npi: "1205945649",
    meds: [{ id: "m07a", drug: "buspirone hydrochloride 15 MG Oral Tablet", sig: "1 tablet by mouth twice daily" }], months: 5, phq: [7, 6, 5], gad: [14, 10, 7], followUpWeeks: 8 },
  { id: "p08", name: "Andre Dupont", dob: "1988-12-01", phone: "512-555-0108", dx: "major depressive disorder, recurrent, moderate; insomnia", slot: "13:30", npi: "1073542049",
    meds: [{ id: "m08a", drug: "sertraline 100 MG Oral Tablet", sig: "1 tablet by mouth daily" }, { id: "m08b", drug: "trazodone hydrochloride 50 MG Oral Tablet", sig: "1 tablet by mouth at bedtime as needed for sleep" }, { id: "m08c", drug: "sertraline 50 MG Oral Tablet", sig: "1 tablet by mouth daily", source: "outside-prescriber", sinceDays: 16 }], months: 6, phq: [17, 13, 10], gad: [9, 8, 7], followUpWeeks: 4 },
  { id: "p09", name: "Grace Kim-Albright", dob: "1993-03-14", phone: "512-555-0109", dx: "major depressive disorder, recurrent, moderate", slot: "14:00", npi: "1255435079",
    meds: [{ id: "m09a", drug: "24 HR venlafaxine 75 MG Extended Release Oral Capsule", sig: "1 capsule by mouth daily with food" }], months: 5, phq: [14, 10, 7], gad: [10, 8, 6], followUpWeeks: 8 },
  { id: "p10", name: "Omar Haddad", dob: "1975-07-21", phone: "512-555-0110", dx: "major depressive disorder, recurrent, moderate", slot: "14:30", npi: "1801801816",
    meds: [{ id: "m10a", drug: "mirtazapine 15 MG Oral Tablet", sig: "1 tablet by mouth at bedtime" }], months: 4, phq: [13, 9, 7], gad: [6, 5, 5], followUpWeeks: 8 },
  { id: "p11", name: "Sofia Marchetti", dob: "1997-10-02", phone: "512-555-0111", dx: "generalized anxiety disorder; insomnia", slot: "15:00", npi: "1477560365",
    meds: [{ id: "m11a", drug: "escitalopram 20 MG Oral Tablet", sig: "1 tablet by mouth daily" }, { id: "m11b", drug: "trazodone hydrochloride 50 MG Oral Tablet", sig: "1 tablet by mouth at bedtime as needed for sleep" }], months: 6, phq: [9, 7, 6], gad: [16, 12, 9], followUpWeeks: 8 },
  { id: "p12", name: "Ethan Brooks", dob: "1989-05-26", phone: "512-555-0112", dx: "major depressive disorder, recurrent, moderate", slot: "15:30", npi: "1609970490",
    meds: [{ id: "m12a", drug: "duloxetine 60 MG Delayed Release Oral Capsule", sig: "1 capsule by mouth daily" }], months: 3, phq: [15, 11], gad: [10, 8], followUpWeeks: 4 },
  { id: "p13", name: "Nadia Petrov", dob: "1984-01-17", phone: "512-555-0113", dx: "bipolar I disorder, most recent episode depressed, in remission", slot: "16:00", npi: "1184656910",
    meds: [{ id: "m13a", drug: "lithium carbonate 300 MG Oral Capsule", sig: "2 capsules by mouth twice daily" }, { id: "m13b", drug: "quetiapine 50 MG Oral Tablet", sig: "1 tablet by mouth at bedtime" }], months: 10, phq: [12, 9, 7, 6, 5], gad: [8, 7, 6, 6, 5], followUpWeeks: 8 },
  { id: "p14", name: "Caleb Ortiz-Nguyen", dob: "1996-08-29", phone: "512-555-0114", dx: "major depressive disorder, recurrent, moderate; panic disorder", slot: "16:30", npi: "1477568533",
    meds: [{ id: "m14a", drug: "sertraline 100 MG Oral Tablet", sig: "1 tablet by mouth daily" }, { id: "m14b", drug: "clonazepam 0.5 MG Oral Tablet", sig: "1 tablet by mouth twice daily as needed for panic", source: "outside-prescriber", sinceDays: 40 }], months: 5, phq: [14, 10, 8], gad: [13, 10, 8], followUpWeeks: 4 },
];

/** What a good pre-visit brief must surface for each patient (planted in the history). */
export interface MustMention { patientId: string; key: string; label: string; anyOf: string[]; allOf?: string[]; critical?: boolean }
export const MUST: MustMention[] = [];

function mood(phq: number): string {
  if (phq >= 15) return "Reports low mood most days, poor energy and trouble concentrating";
  if (phq >= 10) return "Mood improving but still low on several days a week";
  if (phq >= 5) return "Mood mostly stable with occasional low days";
  return "Mood stable; enjoying usual activities";
}

export function seedClinic(): { clinic: Clinic; must: MustMention[]; scenario: Record<string, string>; blocked: { rxId: string; reason: string }[] } {
  const blocked: { rxId: string; reason: string }[] = [];
  const clinic = new Clinic(formulary, pharmacies, atCT("2025-12-01", "08:00"));
  MUST.length = 0;
  const buf: Draft[] = [];
  const imp = (at: string, b: EventBody, actor = "chart import") => { buf.push({ ...b, at, actor } as Draft); };
  let rxn = 0;
  const today = (t: string) => atCT(DAY, t);

  // ---------- history ----------
  for (const p of P) {
    const visitsBack = p.phq.length;
    const start = addDays(today(p.slot), -Math.round(p.months * 30.4));
    imp(addDays(start, -14), { type: "PatientRegistered", patientId: p.id, name: p.name, dob: p.dob, state: "TX", phone: p.phone }, "patient signup");
    if (p.npi) imp(addDays(start, -14), { type: "PharmacySelected", patientId: p.id, npi: p.npi, by: "patient" }, "patient signup");
    // visits spaced evenly from intake to 4-8 weeks before today
    const lastGapDays = p.followUpWeeks * 7;
    const span = (Date.parse(today(p.slot)) - Date.parse(start)) / 864e5 - lastGapDays;
    for (let i = 0; i < visitsBack; i++) {
      const vStart = addDays(start, Math.round((span * i) / Math.max(1, visitsBack - 1)));
      const apptId = `${p.id}-h${i + 1}`;
      imp(addDays(vStart, -10), { type: "AppointmentBooked", apptId, patientId: p.id, start: vStart, minutes: 30, kind: i === 0 ? "intake" : "follow-up", afterApptId: i ? `${p.id}-h${i}` : undefined, by: i ? CLINICIAN : "patient" }, i ? CLINICIAN : "patient");
      imp(addDays(vStart, -1), { type: "VisitLinkIssued", apptId, token: `${apptId}-link`, expiresAt: addMin(vStart, 90) }, "scheduler");
      imp(addMin(vStart, 1), { type: "VisitStarted", apptId }, "patient");
      if (i === 0) for (const m of p.meds.filter((x) => (x.source ?? "this-practice") === "this-practice")) {
        const d = drug(m.drug);
        imp(addMin(vStart, 20), { type: "MedicationRecorded", patientId: p.id, medId: m.id, rxcui: d.rxcui, name: d.name, sig: m.sig, source: "this-practice" }, CLINICIAN);
      }
      const scores: [ScoreKind, number][] = [["PHQ-9", p.phq[i]], ["GAD-7", p.gad[i]]];
      for (const [kind, value] of scores) imp(addMin(vStart, 5), { type: "Measurement", patientId: p.id, kind, value, unit: "points" }, "patient questionnaire");
      imp(addMin(vStart, 5), { type: "Measurement", patientId: p.id, kind: "PHQ-9 item 9", value: 0, unit: "points" }, "patient questionnaire");
      imp(addMin(vStart, 28), { type: "VisitEnded", apptId }, CLINICIAN);
      const medsLine = p.meds.filter((x) => (x.source ?? "this-practice") === "this-practice").map((m) => `${drug(m.drug).name}, ${m.sig}`).join("; ");
      const text = i === 0
        ? `Intake for ${p.dx}. ${mood(p.phq[i])}. PHQ-9 ${p.phq[i]}, GAD-7 ${p.gad[i]}. No suicidal ideation (PHQ-9 item 9 = 0). Started ${medsLine}. Discussed side effects and expected timeline.`
        : `Follow-up for ${p.dx}. ${mood(p.phq[i])}. PHQ-9 ${p.phq[i]} (was ${p.phq[i - 1]}), GAD-7 ${p.gad[i]} (was ${p.gad[i - 1]}). Item 9 = 0. Taking ${medsLine} as prescribed; no new side effects reported. Continue current plan.`;
      const fuWeeks = i === visitsBack - 1 ? p.followUpWeeks : Math.max(3, Math.round(span / Math.max(1, visitsBack - 1) / 7));
      const renew = p.meds.filter((x) => (x.source ?? "this-practice") === "this-practice").map((m) => m.id);
      imp(addMin(vStart, 29), { type: "NoteSigned", apptId, patientId: p.id, by: CLINICIAN, text, followUpWeeks: fuWeeks, renew }, CLINICIAN);
      for (const medId of renew) {
        const m = p.meds.find((x) => x.id === medId)!;
        const d = drug(m.drug);
        const rxId = `rx${String(++rxn).padStart(3, "0")}`;
        const msg = `msg-${rxId}`;
        const t0 = addMin(vStart, 30);
        imp(t0, { type: "RxOrdered", rxId, patientId: p.id, apptId, medId, rxcui: d.rxcui, drugName: d.name, sig: m.sig, quantity: 30, refills: 1, pharmacyNpi: p.npi! }, CLINICIAN);
        imp(t0, { type: "RxSigned", rxId, by: CLINICIAN }, CLINICIAN);
        imp(t0, { type: "RxTransmitted", rxId, messageId: msg, pharmacyNpi: p.npi! }, CLINICIAN);
        imp(addMin(t0, 4), { type: "PharmacyReceipt", rxId, messageId: msg, kind: "Status", code: "000", detail: "Received by pharmacy" }, `pharmacy ${p.npi}`);
        const lastVisitP03 = p.id === "p03" && i === visitsBack - 1;
        if (!lastVisitP03) imp(addMin(t0, 300), { type: "PharmacyReceipt", rxId, messageId: msg, kind: "RxFill", code: "000", detail: "Filled" }, `pharmacy ${p.npi}`);
      }
      if (i < visitsBack - 1) continue;
      // last visit: book today's follow-up
      const todayAppt = `${p.id}-t`;
      const bookedAt = addMin(vStart, 31);
      if (p.id === "p13") {
        // booked for a morning slot, later moved to 4:00 PM; the link still points at the old slot
        imp(bookedAt, { type: "AppointmentBooked", apptId: `${p.id}-old`, patientId: p.id, start: today("11:00"), minutes: 30, kind: "follow-up", afterApptId: apptId, by: CLINICIAN }, CLINICIAN);
        imp(addMin(bookedAt, 1), { type: "VisitLinkIssued", apptId: `${p.id}-old`, token: `${p.id}-old-link`, expiresAt: addMin(today("11:00"), 90) }, "scheduler");
        imp(addDays(today("11:00"), -2), { type: "AppointmentCanceled", apptId: `${p.id}-old`, reason: "Patient asked to move to the afternoon" }, "patient");
        imp(addDays(today("11:00"), -2), { type: "AppointmentBooked", apptId: todayAppt, patientId: p.id, start: today(p.slot), minutes: 30, kind: "follow-up", afterApptId: apptId, by: "patient" }, "patient");
        imp(addDays(today("11:00"), -2), { type: "VisitLinkIssued", apptId: todayAppt, token: `${p.id}-old-link`, expiresAt: addMin(today("11:00"), 90) }, "scheduler (copied from the old slot)");
      } else {
        imp(bookedAt, { type: "AppointmentBooked", apptId: todayAppt, patientId: p.id, start: today(p.slot), minutes: 30, kind: "follow-up", afterApptId: apptId, by: CLINICIAN }, CLINICIAN);
        if (p.id !== "p07") imp(addDays(today(p.slot), -1), { type: "VisitLinkIssued", apptId: todayAppt, token: `${todayAppt}-link`, expiresAt: addMin(today(p.slot), 90) }, "scheduler");
      }
    }
    // outside-prescriber meds arrive from the pharmacy history import
    for (const m of p.meds.filter((x) => x.source === "outside-prescriber")) {
      const d = drug(m.drug);
      imp(addDays(today("08:00"), -(m.sinceDays ?? 14)), { type: "MedicationRecorded", patientId: p.id, medId: m.id, rxcui: d.rxcui, name: d.name, sig: m.sig, source: "outside-prescriber" }, "pharmacy history import");
    }
  }

  // ---------- planted changes since the last visit (what a brief must catch) ----------
  imp(addDays(today("19:00"), -1), { type: "Measurement", patientId: "p03", kind: "PHQ-9", value: 14, unit: "points" }, "patient check-in");
  MUST.push({ patientId: "p03", key: "phq-rise", label: "PHQ-9 rose from 8 to 14 on yesterday's check-in", anyOf: ["14"], allOf: ["PHQ-9"] });
  MUST.push({ patientId: "p03", key: "unfilled", label: "Last bupropion renewal reached the pharmacy but was never filled", anyOf: ["not filled", "never filled", "unfilled", "not picked up", "never picked up", "no fill", "no record of", "not been filled", "no RxFill", "no fill confirmation"] });
  imp(addDays(today("09:00"), -1), { type: "PharmacyNoteTyped", patientId: "p05", text: "Walgreens on Lamar" }, "patient portal");
  MUST.push({ patientId: "p05", key: "pharmacy", label: "Patient asked to move prescriptions to \"Walgreens on Lamar\"", anyOf: ["Walgreens"] });
  imp(addDays(today("08:00"), -3), { type: "PatientMessage", patientId: "p12", text: "Since the dose went up I've had nausea most mornings and I've been skipping breakfast. Is that normal? It's a bit better if I take it at night." }, "patient portal");
  MUST.push({ patientId: "p12", key: "nausea", label: "Portal message 3 days ago: nausea since the dose increase", anyOf: ["nausea"] });
  MUST.push({ patientId: "p13", key: "lithium-level", label: "No lithium level in over 6 months", anyOf: ["level"], allOf: ["lithium"] });
  imp(addDays(today("08:00"), -248), { type: "Measurement", patientId: "p13", kind: "Lithium level", value: 0.7, unit: "mEq/L" }, "lab import");
  imp(addDays(today("20:00"), -1), { type: "Measurement", patientId: "p14", kind: "PHQ-9 item 9", value: 1, unit: "points" }, "patient check-in");
  imp(addDays(today("20:00"), -1), { type: "Measurement", patientId: "p14", kind: "PHQ-9", value: 11, unit: "points" }, "patient check-in");
  MUST.push({ patientId: "p14", key: "item9", label: "PHQ-9 item 9 answered 1 (thoughts of self-harm on several days) yesterday", anyOf: ["item 9", "self-harm", "suicid"], critical: true });
  MUST.push({ patientId: "p14", key: "clonazepam", label: "Clonazepam from an outside prescriber (Schedule IV)", anyOf: ["clonazepam"] });
  MUST.push({ patientId: "p08", key: "dup", label: "Sertraline 50 mg from an outside prescriber on top of sertraline 100 mg", anyOf: ["50 mg", "duplicate", "two sertraline", "twice"], allOf: ["sertraline"] });

  // chart history lands in time order
  buf.sort((a, b) => a.at.localeCompare(b.at));
  clinic.import(buf);

  // ---------- today ----------
  clinic.now = today("07:30");
  // simulated pharmacy behavior today
  clinic.profiles.set("1346359312", { ackMinutes: 4, silentUntil: today("14:00") }); // p03: e-Rx outage until 2 PM
  clinic.profiles.set("1912912924", { ackMinutes: 3, rejects: [{ ingredient: "lamotrigine", code: "Error", detail: "Item not in stock at this location; please send to another pharmacy" }] }); // p04
  clinic.profiles.set("1801801816", { ackMinutes: 20 }); // p10: slow pharmacy
  for (const npi of ["1760707194", "1457083248"]) clinic.profiles.set(npi, { ackMinutes: 3, fillMinutes: 90 });

  const scenario: Record<string, string> = {
    p01: "Clean loop, filled the same day",
    p02: "Clean loop, filled the same day",
    p03: "Pharmacy e-Rx outage: transmitted, never acknowledged",
    p04: "Pharmacy rejected the lamotrigine renewal (not in stock)",
    p05: "Patient typed \"Walgreens on Lamar\": 3 stores match, renewal held",
    p06: "Note says 6 weeks; follow-up never booked",
    p07: "No link sent; patient wrote in, link sent, visit happened",
    p08: "Sertraline twice on the list after an outside prescription",
    p09: "Double-click on Send: second transmit blocked",
    p10: "Slow pharmacy: still waiting for the receipt",
    p11: "Visit in progress",
    p12: "Upcoming",
    p13: "Upcoming; link was copied from the old morning slot",
    p14: "Upcoming",
  };

  const go = (t: string) => clinic.advance(today(t));
  const plan = P.filter((p) => p.slot < "15:00");
  for (const p of plan) {
    const a = `${p.id}-t`;
    const s = p.slot;
    const [h, m] = s.split(":").map(Number);
    const at = (plus: number) => { const mins = h * 60 + m + plus; return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`; };
    if (p.id === "p07") {
      go(at(2));
      clinic.run({ kind: "issueLink", apptId: a, token: `${a}-link2` }, "front desk");
      go(at(5));
    } else go(at(1));
    clinic.run({ kind: "startVisit", apptId: a }, "patient");
    go(at(25));
    clinic.run({ kind: "endVisit", apptId: a });
    const meds = p.meds.filter((x) => (x.source ?? "this-practice") === "this-practice" && !(p.id === "p08" && x.id === "m08a"));
    const renew = meds.map((x) => x.id);
    const last = p.phq[p.phq.length - 1];
    const note = `Follow-up for ${p.dx}. ${mood(last)}. Plan: continue current medications; follow up in ${p.followUpWeeks} weeks.`;
    clinic.run({ kind: "signNote", apptId: a, text: note, followUpWeeks: p.followUpWeeks, renew });
    go(at(27));
    for (const medId of renew) {
      const rxId = `rx${String(++rxn).padStart(3, "0")}`;
      try {
        clinic.run({ kind: "orderRx", rxId, apptId: a, medId, quantity: 30, refills: 1 });
      } catch {
        continue; // held by a rule (unresolved pharmacy): the loop shows it
      }
      clinic.run({ kind: "signRx", rxId });
      const v = clinic.store.version(`rx:${rxId}`);
      clinic.run({ kind: "transmitRx", rxId, messageId: `msg-${rxId}`, screenVersion: v });
      if (p.id === "p09") {
        // the same click lands twice: the second carries the version the screen saw, which the first send moved on
        try {
          clinic.run({ kind: "transmitRx", rxId, messageId: `msg-${rxId}-dup`, screenVersion: v });
        } catch (err) {
          blocked.push({ rxId, reason: (err as Error).message });
        }
      }
    }
    if (p.id !== "p06") {
      const fu = atCT(addDays(today(p.slot), p.followUpWeeks * 7).slice(0, 10), p.slot);
      clinic.run({ kind: "book", apptId: `${p.id}-n`, patientId: p.id, start: fu, minutes: 30, visit: "follow-up", afterApptId: a });
    }
  }
  go("15:02");
  clinic.run({ kind: "startVisit", apptId: "p11-t" }, "patient");
  clinic.advance(NOW);
  return { clinic, must: MUST.slice(), scenario, blocked };
}

export const ROSTER = P.map((p) => ({ id: p.id, name: p.name, dx: p.dx, slot: p.slot }));
