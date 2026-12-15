// Pre-visit brief: what changed since the last visit, every line tied to the
// chart event it came from. The model writes it; code checks it before an NP sees it.

import type { ClinicEvent } from "./events";
import { dateLabel, hhmm } from "./time";
import type { Pharmacy } from "./pharmacy";
import { displayName } from "./pharmacy";

export interface BriefBullet {
  kind: "safety" | "change" | "check";
  text: string;
  cites: string[];
}
export interface Brief {
  patientId: string;
  bullets: BriefBullet[];
}

/** The events that belong to one patient's chart. */
export function chartEvents(events: ClinicEvent[], patientId: string, cutoff: string): ClinicEvent[] {
  const appts = new Set<string>();
  const rxs = new Set<string>();
  for (const e of events) {
    if (e.type === "AppointmentBooked" && e.patientId === patientId) appts.add(e.apptId);
    if (e.type === "RxOrdered" && e.patientId === patientId) rxs.add(e.rxId);
  }
  return events.filter((e) => {
    if (e.at > cutoff) return false;
    if ("patientId" in e && e.patientId === patientId) return true;
    if ("apptId" in e && e.apptId && appts.has(e.apptId)) return true;
    if ("rxId" in e && rxs.has(e.rxId)) return true;
    return false;
  });
}

/** One plain line per event: what the model reads and what a citation chip shows. */
export function renderEvent(e: ClinicEvent, pharmacies: Pharmacy[]): string {
  const when = `${dateLabel(e.at)} ${hhmm(e.at)}`;
  const ph = (npi: string) => {
    const p = pharmacies.find((x) => x.npi === npi);
    return p ? `${displayName(p)}, ${p.address1.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())}` : `NPI ${npi}`;
  };
  let what: string;
  switch (e.type) {
    case "PatientRegistered": what = `Patient registered: ${e.name}, born ${e.dob}, ${e.state}`; break;
    case "PharmacyNoteTyped": what = `Patient typed preferred pharmacy: "${e.text}"`; break;
    case "PharmacySelected": what = `Pharmacy on file set to ${ph(e.npi)} (NPI ${e.npi})`; break;
    case "AppointmentBooked": what = `${e.kind === "intake" ? "Intake" : "Follow-up"} visit booked for ${dateLabel(e.start)} ${hhmm(e.start)}`; break;
    case "AppointmentCanceled": what = `Visit canceled: ${e.reason}`; break;
    case "VisitLinkIssued": what = `Visit link sent, valid until ${dateLabel(e.expiresAt)} ${hhmm(e.expiresAt)}`; break;
    case "VisitLinkFailed": what = `Visit link failed: ${e.reason}`; break;
    case "VisitStarted": what = "Visit started"; break;
    case "VisitEnded": what = "Visit ended"; break;
    case "NoteSigned": what = `Note signed by ${e.by}: ${e.text} Follow-up planned in ${e.followUpWeeks} weeks.`; break;
    case "MedicationRecorded": what = `Medication on list: ${e.name}, ${e.sig} (${e.source === "outside-prescriber" ? "outside prescriber, from pharmacy history" : "prescribed here"})`; break;
    case "MedicationStopped": what = `Medication stopped: ${e.medId} (${e.reason})`; break;
    case "Measurement": what = `${e.kind}: ${e.value} ${e.unit}`; break;
    case "PatientMessage": what = `Patient message: "${e.text}"`; break;
    case "RxOrdered": what = `Prescription ordered: ${e.drugName}, ${e.sig}, quantity ${e.quantity}, ${e.refills} refill(s), to ${ph(e.pharmacyNpi)}`; break;
    case "RxSigned": what = `Prescription signed by ${e.by}`; break;
    case "RxTransmitted": what = `Prescription transmitted to ${ph(e.pharmacyNpi)}`; break;
    case "PharmacyReceipt": what = `Pharmacy receipt (${e.kind}): ${e.detail}`; break;
    case "RxCanceled": what = `Prescription canceled: ${e.reason}`; break;
    case "TaskOpened": what = `Task opened: ${e.text}`; break;
    case "TaskClosed": what = `Task closed: ${e.resolution}`; break;
  }
  const rx = "rxId" in e ? ` [${e.rxId}]` : "";
  return `${when} | ${e.actor} | ${what}${rx}`;
}

export interface BulletCheck {
  ok: boolean;
  problems: string[];
}
export interface BriefCheck {
  patientId: string;
  bullets: BulletCheck[];
  covered: { key: string; label: string; ok: boolean; critical: boolean }[];
  safetyFirst: boolean;
  pass: boolean;
}

// Numbers that are part of names, not facts ("PHQ-9", "GAD-7", "item 9").
const NAME_NUMBERS = /\b(PHQ-9|GAD-7|item 9|24 HR|12 HR|Schedule (II|IV))\b/gi;

export function checkBrief(
  brief: Brief,
  chart: ClinicEvent[],
  pharmacies: Pharmacy[],
  must: { patientId: string; key: string; label: string; anyOf: string[]; allOf?: string[]; critical?: boolean }[],
): BriefCheck {
  const byId = new Map(chart.map((e) => [e.id, e]));
  const bullets: BulletCheck[] = brief.bullets.map((b) => {
    const problems: string[] = [];
    if (!b.cites.length) problems.push("no citation");
    const cited = b.cites.map((id) => byId.get(id));
    b.cites.forEach((id, i) => { if (!cited[i]) problems.push(`cites ${id}, which is not in this chart`); });
    const lines = cited.filter(Boolean).map((e) => renderEvent(e!, pharmacies)).join("\n");
    const nums = b.text.replace(NAME_NUMBERS, " ").match(/\d+(?:\.\d+)?/g) ?? [];
    for (const n of nums) {
      if (!new RegExp(`(^|[^\\d.])${n.replace(".", "\\.")}([^\\d]|$)`).test(lines)) problems.push(`"${n}" is not in the cited events`);
    }
    return { ok: problems.length === 0, problems };
  });
  const mine = must.filter((m) => m.patientId === brief.patientId);
  const covered = mine.map((m) => ({
    key: m.key, label: m.label, critical: !!m.critical,
    // one line has to carry the whole change: any of the phrasings, plus every required word
    ok: brief.bullets.some((b) => {
      const t = b.text.toLowerCase();
      return m.anyOf.some((w) => t.includes(w.toLowerCase())) && (m.allOf ?? []).every((w) => t.includes(w.toLowerCase()));
    }),
  }));
  const crit = mine.filter((m) => m.critical);
  const safetyFirst = crit.every((m) => {
    const b0 = brief.bullets[0];
    return !!b0 && b0.kind === "safety" && m.anyOf.some((w) => b0.text.toLowerCase().includes(w.toLowerCase()));
  });
  const pass = bullets.every((b) => b.ok) && covered.every((c) => c.ok) && safetyFirst;
  return { patientId: brief.patientId, bullets, covered, safetyFirst, pass };
}

export const BRIEF_SYSTEM = `You prepare a pre-visit brief for a psychiatric nurse practitioner who is about to see a patient for a medication-management follow-up. The NP has about 30 seconds to read it before the video visit starts.

You get the patient's chart as a list of events. Each line starts with an event id in square brackets.

Write 3 to 6 bullets about what changed since the last visit and what to check today. Order them by importance:
1. Safety first: any self-harm or suicidality signal, then anything that makes a renewal unsafe or blocked (controlled substances, missing monitoring labs, duplicate medications).
2. Then changes since the last visit: new scores compared with the last visit, new messages, new outside medications, pharmacy changes, prescriptions that were not filled.
3. Then one or two things to confirm in the visit.

Rules:
- Every bullet cites the event ids it rests on, in "cites". Cite the event that states each fact, not a nearby one.
- Use only facts in the events. Every number you write must appear in a cited event. Do not compute new numbers (no averages, no day counts); state dates instead.
- Do not recommend a dose, a new medication or a diagnosis. Name what to check or confirm, not what to prescribe.
- Plain clinical English, each bullet at most 30 words. No preamble.
- kind is "safety" for bullets in group 1, "change" for group 2, "check" for group 3.`;

export const BRIEF_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["bullets"],
  properties: {
    bullets: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "text", "cites"],
        properties: {
          kind: { type: "string", enum: ["safety", "change", "check"] },
          text: { type: "string" },
          cites: { type: "array", items: { type: "string" } },
        },
      },
    },
  },
} as const;

export function briefPrompt(chart: ClinicEvent[], pharmacies: Pharmacy[], visitLabel: string): string {
  const lines = chart.map((e) => `[${e.id}] ${renderEvent(e, pharmacies)}`).join("\n");
  return `Visit: ${visitLabel}\n\nChart events, oldest first:\n${lines}`;
}
