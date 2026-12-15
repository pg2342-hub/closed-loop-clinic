// The care loop for one visit: booked -> link works -> visit + signed note ->
// meds reconciled -> every renewal confirmed by the pharmacy -> follow-up on the calendar.
// A loop is closed only when every step is proven by an event.

import type { ClinicEvent } from "./events";
import { activeMedList, type FormularyDrug } from "./meds";
import { rxViews, type RxView } from "./rx";
import type { Pharmacy } from "./pharmacy";
import { resolvePharmacy } from "./pharmacy";
import { dateLabel, hhmm, ct } from "./time";

export type StepState = "done" | "pending" | "open";
export type StepKey = "booked" | "link" | "visit" | "meds" | "rx" | "followup";
export const STEPS: { key: StepKey; label: string }[] = [
  { key: "booked", label: "Booked" },
  { key: "link", label: "Visit link" },
  { key: "visit", label: "Visit and note" },
  { key: "meds", label: "Med list" },
  { key: "rx", label: "Rx at pharmacy" },
  { key: "followup", label: "Follow-up booked" },
];

export interface Step {
  key: StepKey;
  state: StepState;
  text: string;
  /** What staff would do outside the platform if this stayed open. */
  fallback?: string;
  /** The in-app command that closes it. */
  fix?: { action: string; label: string; ref?: string };
  proof?: string;
}

export interface Appointment {
  apptId: string;
  patientId: string;
  start: string;
  minutes: number;
  kind: "intake" | "follow-up";
  afterApptId?: string;
  canceled: boolean;
  link: { token: string; expiresAt: string; event: string } | null;
  linkFailed: { reason: string; event: string } | null;
  started: string | null;
  ended: string | null;
  note: Extract<ClinicEvent, { type: "NoteSigned" }> | null;
  bookedEvent: string;
}

export interface PatientInfo {
  patientId: string;
  name: string;
  dob: string;
  state: string;
  phone: string;
  pharmacyNpi: string | null;
  pharmacyEvent: string | null;
  /** Free text the patient typed that has not been turned into one NPI yet. */
  pharmacyText: string | null;
  pharmacyTextEvent: string | null;
}

export function patients(events: ClinicEvent[]): Map<string, PatientInfo> {
  const m = new Map<string, PatientInfo>();
  for (const e of events) {
    if (e.type === "PatientRegistered")
      m.set(e.patientId, { patientId: e.patientId, name: e.name, dob: e.dob, state: e.state, phone: e.phone, pharmacyNpi: null, pharmacyEvent: null, pharmacyText: null, pharmacyTextEvent: null });
    if (e.type === "PharmacyNoteTyped") {
      // A newer note from the patient supersedes the pharmacy on file until someone picks one NPI.
      const p = m.get(e.patientId)!;
      p.pharmacyText = e.text; p.pharmacyTextEvent = e.id; p.pharmacyNpi = null; p.pharmacyEvent = null;
    }
    if (e.type === "PharmacySelected") {
      const p = m.get(e.patientId)!;
      p.pharmacyNpi = e.npi; p.pharmacyEvent = e.id; p.pharmacyText = null; p.pharmacyTextEvent = null;
    }
  }
  return m;
}

export function appointments(events: ClinicEvent[]): Map<string, Appointment> {
  const m = new Map<string, Appointment>();
  for (const e of events) {
    switch (e.type) {
      case "AppointmentBooked":
        m.set(e.apptId, { apptId: e.apptId, patientId: e.patientId, start: e.start, minutes: e.minutes, kind: e.kind, afterApptId: e.afterApptId, canceled: false, link: null, linkFailed: null, started: null, ended: null, note: null, bookedEvent: e.id });
        break;
      case "AppointmentCanceled": m.get(e.apptId)!.canceled = true; break;
      case "VisitLinkIssued": { const a = m.get(e.apptId)!; a.link = { token: e.token, expiresAt: e.expiresAt, event: e.id }; a.linkFailed = null; break; }
      case "VisitLinkFailed": { const a = m.get(e.apptId)!; if (a.link?.token === e.token) a.linkFailed = { reason: e.reason, event: e.id }; break; }
      case "VisitStarted": m.get(e.apptId)!.started = e.at; break;
      case "VisitEnded": m.get(e.apptId)!.ended = e.at; break;
      case "NoteSigned": m.get(e.apptId)!.note = e; break;
    }
  }
  return m;
}

export interface LoopView {
  appt: Appointment;
  patient: PatientInfo;
  status: "closed" | "open" | "in-progress" | "upcoming" | "canceled";
  steps: Step[];
  rx: RxView[];
}

const fmtDate = (iso: string) => ct(iso).toISOString().slice(0, 10);

export function careLoops(events: ClinicEvent[], now: string, formulary: FormularyDrug[], pharmacies: Pharmacy[], day: string): LoopView[] {
  const pts = patients(events);
  const appts = appointments(events);
  const rx = rxViews(events, now);
  const out: LoopView[] = [];
  const nowMs = Date.parse(now);
  for (const a of appts.values()) {
    if (fmtDate(a.start) !== day || a.canceled) continue;
    const p = pts.get(a.patientId)!;
    const steps: Step[] = [];
    steps.push({ key: "booked", state: "done", text: `Booked for ${hhmm(a.start)}`, proof: a.bookedEvent });

    // link
    const startMs = Date.parse(a.start);
    if (a.started) steps.push({ key: "link", state: "done", text: "Patient joined by link", proof: a.link?.event });
    else if (!a.link) steps.push({ key: "link", state: "open", text: "No visit link issued", fallback: "Text the patient a meeting link by hand", fix: { action: "reissueLink", label: "Send visit link" } });
    else if (a.linkFailed) steps.push({ key: "link", state: "open", text: `Link failed: ${a.linkFailed.reason}`, fallback: "Text the patient a meeting link by hand", fix: { action: "reissueLink", label: "Send a new link" }, proof: a.linkFailed.event });
    else if (Date.parse(a.link.expiresAt) < Math.max(startMs + a.minutes * 60000, nowMs > startMs ? nowMs : 0))
      steps.push({ key: "link", state: "open", text: `Link expires ${dateLabel(a.link.expiresAt)} ${hhmm(a.link.expiresAt)}, before the visit ends`, fallback: "Text the patient a meeting link by hand", fix: { action: "reissueLink", label: "Send a new link" }, proof: a.link.event });
    else steps.push({ key: "link", state: nowMs >= startMs ? "open" : "done", text: nowMs >= startMs ? "Patient has not joined" : "Link valid through the visit", proof: a.link.event });
    if (steps[1].text === "Patient has not joined" && nowMs < startMs + 10 * 60000) steps[1].state = "pending";

    // visit + note
    if (a.note) steps.push({ key: "visit", state: "done", text: `Note signed by ${a.note.by}`, proof: a.note.id });
    else if (a.ended) steps.push({ key: "visit", state: "open", text: "Visit ended, note not signed", fallback: "Note finished later from memory", fix: { action: "openVisit", label: "Open the visit" } });
    else if (a.started) steps.push({ key: "visit", state: "pending", text: "Visit in progress" });
    else steps.push({ key: "visit", state: "pending", text: nowMs > startMs ? "Not started" : "Upcoming" });

    // meds
    const meds = activeMedList(events.filter((e) => e.at <= now), a.patientId, formulary, now);
    const dups = meds.filter((m) => m.flags.some((f) => f.startsWith("Duplicate")));
    if (dups.length) {
      steps.push({ key: "meds", state: a.ended ? "open" : "pending", text: `${dups[0].ingredient} is on the list ${dups.length} times`, fallback: "Reconcile by phone with the outside prescriber", fix: { action: "openVisit", label: "Reconcile the list" }, proof: dups[0].recordedEvent });
    } else steps.push({ key: "meds", state: a.ended ? "done" : "pending", text: `${meds.length} active, no duplicates`, proof: a.ended && a.note ? a.note.id : undefined });

    // rx
    const mine = rx.filter((r) => r.apptId === a.apptId && r.state !== "canceled");
    const renew = a.note?.renew ?? [];
    const missing = renew.filter((medId) => !mine.some((r) => r.medId === medId && r.state !== "cancel-sent" && r.state !== "filled-after-cancel"));
    const live = mine.filter((r) => r.state !== "cancel-sent" && r.state !== "filled-after-cancel");
    const bad = mine.filter((r) => r.needsAction);
    const waiting = mine.filter((r) => r.state === "awaiting" || (r.state === "cancel-sent" && !r.needsAction));
    if (!a.note) steps.push({ key: "rx", state: "pending", text: "No renewals yet" });
    else if (missing.length && !p.pharmacyNpi) {
      const r = p.pharmacyText ? resolvePharmacy(p.pharmacyText, pharmacies) : null;
      steps.push({ key: "rx", state: "open", text: p.pharmacyText ? `Renewal held: "${p.pharmacyText}" matches ${r!.candidates.length} pharmacies` : "Renewal held: no pharmacy on file", fallback: "Call the patient to ask which store", fix: { action: "pickPharmacy", label: "Pick the pharmacy" }, proof: p.pharmacyTextEvent ?? undefined });
    } else if (missing.length) steps.push({ key: "rx", state: "open", text: `${missing.length} renewal in the note was never ordered`, fallback: "Patient calls in when the bottle runs out", fix: { action: "openVisit", label: "Order it" } });
    else if (bad.length) {
      const r = bad[0];
      const cancelProblem = r.state === "filled-after-cancel" || r.state === "cancel-sent";
      const fix = cancelProblem ? undefined : r.state === "rejected" ? { action: "reroute" as const, label: "Send to another pharmacy", ref: r.rxId } : r.state === "no-receipt" ? { action: "resend" as const, label: "Resend and watch for receipt", ref: r.rxId } : { action: "openVisit" as const, label: "Sign and send", ref: r.rxId };
      const fallback = cancelProblem ? "Call the old pharmacy and have them reverse or hold the fill, so the patient is not filled twice" : r.state === "rejected" ? "Call the patient, then the new pharmacy" : "Call the pharmacy to ask if it arrived";
      steps.push({ key: "rx", state: "open", text: `${r.drugName}: ${r.label.toLowerCase()}${r.detail ? ` (${r.detail})` : ""}`, fallback, fix, proof: r.proof ?? undefined });
    } else if (waiting.length) steps.push({ key: "rx", state: "pending", text: waiting.some((r) => r.state === "cancel-sent") ? "Waiting for the old pharmacy to confirm the cancel" : `${waiting.length} waiting for pharmacy receipt`, proof: waiting[0].proof ?? undefined });
    else {
      const confirmed = live.filter((r) => r.state === "at-pharmacy" || r.state === "dispensed");
      steps.push({ key: "rx", state: "done", text: renew.length ? `${confirmed.length} confirmed by pharmacy receipt` : "No renewals this visit", proof: confirmed[0]?.proof ?? undefined });
    }

    // follow-up
    if (!a.note) steps.push({ key: "followup", state: "pending", text: "Set at sign-off" });
    else {
      const w = a.note.followUpWeeks;
      const lo = Date.parse(a.start) + (w * 7 - 7) * 864e5;
      const hi = Date.parse(a.start) + (w * 7 + 14) * 864e5;
      const fu = [...appts.values()].find((b) => b.afterApptId === a.apptId && !b.canceled);
      if (fu && Date.parse(fu.start) >= lo && Date.parse(fu.start) <= hi) steps.push({ key: "followup", state: "done", text: `Booked ${dateLabel(fu.start)} (${w} week plan)`, proof: fu.bookedEvent });
      else if (fu) steps.push({ key: "followup", state: "open", text: `Booked ${dateLabel(fu.start)}, outside the ${w} week plan`, fallback: "Reschedule by phone", fix: { action: "bookFollowUp", label: "Move it into the window" }, proof: fu.bookedEvent });
      else steps.push({ key: "followup", state: "open", text: `Note says ${w} weeks; nothing booked`, fallback: "Schedule by phone", fix: { action: "bookFollowUp", label: `Book in ${w} weeks` } });
    }

    let status: LoopView["status"];
    if (a.canceled) status = "canceled";
    else if (steps.some((s) => s.state === "open")) status = "open";
    else if (steps.every((s) => s.state === "done")) status = "closed";
    else if (!a.started && nowMs < startMs) status = "upcoming";
    else status = "in-progress";
    out.push({ appt: a, patient: p, status, steps, rx: mine });
  }
  return out.sort((x, y) => x.appt.start.localeCompare(y.appt.start));
}
