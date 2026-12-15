// Commands: validate against the current events, then return the events to append.
// decide() is pure, so the browser store and the Postgres store run the same rules.

import type { ClinicEvent, Draft, EventBody } from "./events";
import type { AppendOptions } from "./store";
import { appointments, patients } from "./loop";
import { activeMedList, type FormularyDrug } from "./meds";
import type { Pharmacy } from "./pharmacy";
import { rxViews } from "./rx";

export type Command =
  | { kind: "selectPharmacy"; patientId: string; npi: string }
  | { kind: "typePharmacy"; patientId: string; text: string }
  | { kind: "book"; apptId: string; patientId: string; start: string; minutes: number; visit: "intake" | "follow-up"; afterApptId?: string }
  | { kind: "cancel"; apptId: string; reason: string }
  | { kind: "issueLink"; apptId: string; token: string }
  | { kind: "linkFailed"; apptId: string; reason: string }
  | { kind: "startVisit"; apptId: string }
  | { kind: "endVisit"; apptId: string }
  | { kind: "signNote"; apptId: string; text: string; followUpWeeks: number; renew: string[]; safetyAssessed?: boolean }
  | { kind: "stopMed"; patientId: string; medId: string; reason: string }
  | { kind: "orderRx"; rxId: string; apptId: string; medId: string; quantity: number; refills: number }
  | { kind: "signRx"; rxId: string }
  | { kind: "transmitRx"; rxId: string; messageId: string; screenVersion: number }
  | { kind: "cancelRx"; rxId: string; reason: string }
  | { kind: "reroute"; rxId: string; newRxId: string; npi: string; messageId: string }
  | { kind: "receipt"; rxId: string; messageId: string; receipt: "Status" | "RxFill" | "Error" | "CancelRxResponse"; code: string; detail: string };

export interface Ctx {
  now: string;
  actor: string;
  formulary: FormularyDrug[];
  pharmacies: Pharmacy[];
}

export class CommandError extends Error {}

export interface Decision {
  drafts: Draft[];
  opts: AppendOptions;
}

const LINK_GRACE_MIN = 60;
const CLINICIAN = "NP Rivera";

export function decide(events: ClinicEvent[], cmd: Command, ctx: Ctx): Decision {
  const d = (b: EventBody): Draft => ({ ...b, at: ctx.now, actor: ctx.actor });
  const pts = patients(events);
  const appts = appointments(events);
  const need = <T>(v: T | undefined | null, msg: string): T => {
    if (v === undefined || v === null) throw new CommandError(msg);
    return v;
  };
  switch (cmd.kind) {
    case "typePharmacy":
      need(pts.get(cmd.patientId), "unknown patient");
      return { drafts: [d({ type: "PharmacyNoteTyped", patientId: cmd.patientId, text: cmd.text })], opts: {} };

    case "selectPharmacy": {
      need(pts.get(cmd.patientId), "unknown patient");
      const ph = need(ctx.pharmacies.find((p) => p.npi === cmd.npi), "NPI is not an active pharmacy in the registry");
      if (ph.status !== "A") throw new CommandError("pharmacy NPI is not active");
      return { drafts: [d({ type: "PharmacySelected", patientId: cmd.patientId, npi: cmd.npi, by: ctx.actor })], opts: {} };
    }

    case "book": {
      need(pts.get(cmd.patientId), "unknown patient");
      if (appts.has(cmd.apptId)) throw new CommandError("appointment id already used");
      const s = Date.parse(cmd.start);
      const e = s + cmd.minutes * 60000;
      for (const a of appts.values()) {
        if (a.canceled) continue;
        const as = Date.parse(a.start);
        const ae = as + a.minutes * 60000;
        if (s < ae && as < e) throw new CommandError(`overlaps ${a.apptId}`);
      }
      if (cmd.afterApptId) need(appts.get(cmd.afterApptId), "follow-up of unknown visit");
      const booked = d({ type: "AppointmentBooked", apptId: cmd.apptId, patientId: cmd.patientId, start: cmd.start, minutes: cmd.minutes, kind: cmd.visit, afterApptId: cmd.afterApptId, by: ctx.actor });
      return { drafts: [booked], opts: { idempotencyKey: `book:${cmd.apptId}` } };
    }

    case "cancel":
      need(appts.get(cmd.apptId), "unknown appointment");
      return { drafts: [d({ type: "AppointmentCanceled", apptId: cmd.apptId, reason: cmd.reason })], opts: {} };

    case "issueLink": {
      const a = need(appts.get(cmd.apptId), "unknown appointment");
      const end = Date.parse(a.start) + (a.minutes + LINK_GRACE_MIN) * 60000;
      const expiresAt = new Date(Math.max(end, Date.parse(ctx.now) + (a.minutes + LINK_GRACE_MIN) * 60000)).toISOString();
      return { drafts: [d({ type: "VisitLinkIssued", apptId: cmd.apptId, token: cmd.token, expiresAt })], opts: { idempotencyKey: `link:${cmd.token}` } };
    }

    case "linkFailed": {
      const a = need(appts.get(cmd.apptId), "unknown appointment");
      const link = need(a.link, "no link to fail");
      return { drafts: [d({ type: "VisitLinkFailed", apptId: cmd.apptId, token: link.token, reason: cmd.reason })], opts: {} };
    }

    case "startVisit": {
      const a = need(appts.get(cmd.apptId), "unknown appointment");
      if (a.started) throw new CommandError("visit already started");
      return { drafts: [d({ type: "VisitStarted", apptId: cmd.apptId })], opts: { expect: { stream: `appt:${cmd.apptId}`, version: streamVersion(events, `appt:${cmd.apptId}`) } } };
    }

    case "endVisit": {
      const a = need(appts.get(cmd.apptId), "unknown appointment");
      if (!a.started || a.ended) throw new CommandError("visit is not in progress");
      return { drafts: [d({ type: "VisitEnded", apptId: cmd.apptId })], opts: {} };
    }

    case "signNote": {
      const a = need(appts.get(cmd.apptId), "unknown appointment");
      if (!a.started) throw new CommandError("cannot sign a note for a visit that never started");
      if (a.note) throw new CommandError("note already signed");
      if (!(cmd.followUpWeeks >= 1 && cmd.followUpWeeks <= 26)) throw new CommandError("follow-up must be 1 to 26 weeks");
      const meds = activeMedList(events, a.patientId, ctx.formulary, ctx.now);
      for (const id of cmd.renew) {
        const m = need(meds.find((x) => x.medId === id), `renewal ${id} is not an active medication`);
        if (m.schedule) throw new CommandError(`${m.ingredient} is Schedule ${m.schedule}; it cannot be renewed on this path`);
        const lab = m.flags.find((f) => /lithium level/i.test(f));
        if (lab) throw new CommandError(`${lab}: draw a level before renewing lithium`);
      }
      const item9 = lastScore(events, a.patientId, "PHQ-9 item 9", ctx.now);
      if (item9 && item9.value > 0 && !cmd.safetyAssessed)
        throw new CommandError(`PHQ-9 item 9 was ${item9.value} on ${item9.at.slice(0, 10)}: document a safety assessment before signing`);
      return { drafts: [d({ type: "NoteSigned", apptId: cmd.apptId, patientId: a.patientId, by: CLINICIAN, text: cmd.text, followUpWeeks: cmd.followUpWeeks, renew: cmd.renew })], opts: {} };
    }

    case "stopMed": {
      const meds = activeMedList(events, cmd.patientId, ctx.formulary, ctx.now);
      need(meds.find((m) => m.medId === cmd.medId), "medication is not active");
      return { drafts: [d({ type: "MedicationStopped", patientId: cmd.patientId, medId: cmd.medId, reason: cmd.reason })], opts: {} };
    }

    case "orderRx": {
      const a = need(appts.get(cmd.apptId), "unknown appointment");
      const p = need(pts.get(a.patientId), "unknown patient");
      if (!p.pharmacyNpi) throw new CommandError(p.pharmacyText ? `pharmacy "${p.pharmacyText}" is not resolved to one NPI` : "no pharmacy on file");
      const meds = activeMedList(events, a.patientId, ctx.formulary, ctx.now);
      const m = need(meds.find((x) => x.medId === cmd.medId), "medication is not active");
      if (m.schedule) throw new CommandError(`${m.ingredient} is Schedule ${m.schedule}; not on this path`);
      const lab = m.flags.find((f) => /lithium level/i.test(f));
      if (lab) throw new CommandError(`${lab}: draw a level before renewing lithium`);
      if (m.flags.some((f) => f.startsWith("Duplicate"))) throw new CommandError(`${m.ingredient} is on the list twice; reconcile first`);
      if (rxViews(events, ctx.now).some((r) => r.apptId === cmd.apptId && r.medId === cmd.medId && r.state !== "canceled"))
        throw new CommandError("this visit already has a prescription for that medication");
      return {
        drafts: [d({ type: "RxOrdered", rxId: cmd.rxId, patientId: a.patientId, apptId: a.apptId, medId: m.medId, rxcui: m.rxcui, drugName: m.name, sig: m.sig, quantity: cmd.quantity, refills: cmd.refills, pharmacyNpi: p.pharmacyNpi })],
        opts: { idempotencyKey: `order:${cmd.rxId}` },
      };
    }

    case "signRx": {
      const r = need(rxViews(events, ctx.now).find((x) => x.rxId === cmd.rxId), "unknown prescription");
      if (r.state !== "draft") throw new CommandError("already signed");
      return { drafts: [d({ type: "RxSigned", rxId: cmd.rxId, by: CLINICIAN })], opts: {} };
    }

    case "transmitRx": {
      const r = need(rxViews(events, ctx.now).find((x) => x.rxId === cmd.rxId), "unknown prescription");
      const at = streamVersion(events, `rx:${cmd.rxId}`);
      if (cmd.screenVersion !== at) throw new CommandError(`stale screen: the prescription is at version ${at}, this click saw version ${cmd.screenVersion}`);
      if (!["signed", "no-receipt"].includes(r.state)) throw new CommandError(`cannot transmit from state ${r.state}`);
      // Two clicks from the same screen carry the same version: the second one is a no-op.
      return {
        drafts: [d({ type: "RxTransmitted", rxId: cmd.rxId, messageId: cmd.messageId, pharmacyNpi: r.pharmacyNpi })],
        opts: { idempotencyKey: `transmit:${cmd.rxId}:v${cmd.screenVersion}`, expect: { stream: `rx:${cmd.rxId}`, version: cmd.screenVersion } },
      };
    }

    case "cancelRx": {
      const r = need(rxViews(events, ctx.now).find((x) => x.rxId === cmd.rxId), "unknown prescription");
      if (r.state === "dispensed") throw new CommandError("already filled; call the pharmacy to reverse it");
      if (r.state === "canceled" || r.state === "cancel-sent") throw new CommandError("already canceled");
      return { drafts: [d({ type: "RxCanceled", rxId: cmd.rxId, reason: cmd.reason })], opts: {} };
    }

    case "reroute": {
      const r = need(rxViews(events, ctx.now).find((x) => x.rxId === cmd.rxId), "unknown prescription");
      if (r.state !== "rejected" && r.state !== "no-receipt") throw new CommandError("only a rejected or unacknowledged prescription is rerouted");
      need(ctx.pharmacies.find((p) => p.npi === cmd.npi), "NPI is not an active pharmacy in the registry");
      if (cmd.npi === r.pharmacyNpi) throw new CommandError("pick a different pharmacy");
      const base = { at: ctx.now, actor: ctx.actor };
      return {
        drafts: [
          { ...base, type: "RxCanceled", rxId: r.rxId, reason: `Rerouted to NPI ${cmd.npi}` },
          { ...base, type: "PharmacySelected", patientId: r.patientId, npi: cmd.npi, by: ctx.actor },
          { ...base, type: "RxOrdered", rxId: cmd.newRxId, patientId: r.patientId, apptId: r.apptId, medId: r.medId, rxcui: rxcuiOf(events, r.rxId), drugName: r.drugName, sig: r.sig, quantity: r.quantity, refills: r.refills, pharmacyNpi: cmd.npi },
          { ...base, type: "RxSigned", rxId: cmd.newRxId, by: CLINICIAN },
          { ...base, type: "RxTransmitted", rxId: cmd.newRxId, messageId: cmd.messageId, pharmacyNpi: cmd.npi },
        ],
        opts: { idempotencyKey: `reroute:${cmd.rxId}` },
      };
    }

    case "receipt": {
      const r = need(rxViews(events, ctx.now).find((x) => x.rxId === cmd.rxId), "unknown prescription");
      if (r.transmits === 0) throw new CommandError("receipt for a prescription that was never sent");
      return { drafts: [d({ type: "PharmacyReceipt", rxId: cmd.rxId, messageId: cmd.messageId, kind: cmd.receipt, code: cmd.code, detail: cmd.detail })], opts: { idempotencyKey: `receipt:${cmd.messageId}:${cmd.receipt}` } };
    }
  }
}

function rxcuiOf(events: ClinicEvent[], rxId: string): string {
  const e = events.find((x) => x.type === "RxOrdered" && x.rxId === rxId);
  return e && e.type === "RxOrdered" ? e.rxcui : "";
}

/** The newest score of one kind for a patient, at or before now. */
export function lastScore(events: ClinicEvent[], patientId: string, kind: string, now: string): { value: number; at: string } | null {
  let out: { value: number; at: string } | null = null;
  for (const e of events) if (e.type === "Measurement" && e.patientId === patientId && e.kind === kind && e.at <= now) out = { value: e.value, at: e.at };
  return out;
}

export function streamVersion(events: ClinicEvent[], stream: string): number {
  let n = 0;
  for (const e of events) if (e.stream === stream) n++;
  return n;
}
