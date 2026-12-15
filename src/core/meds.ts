// Medications: free text -> RxNorm clinical drug, and the scannable list an NP
// reads during a live visit.

import type { ClinicEvent } from "./events";

export interface ClinicalDrug {
  rxcui: string;
  name: string;
}
export interface FormularyDrug {
  ingredient: string;
  ingredient_rxcui: string | null;
  dea_schedule: string | null;
  clinical_drugs: ClinicalDrug[];
}

export interface MedMatch {
  status: "unique" | "ambiguous" | "none";
  ingredient: FormularyDrug | null;
  candidates: ClinicalDrug[];
}

const ORAL_HINTS: [RegExp, RegExp][] = [
  [/\b(tab|tablet|tabs)\b/i, /Oral Tablet$/],
  [/\b(cap|capsule|caps)\b/i, /Oral Capsule$/],
  [/\b(solution|liquid|oral sol)\b/i, /Oral Solution$/],
  [/\b(odt|disintegrating)\b/i, /Disintegrating Oral Tablet$/],
];

/** "sertraline 50" -> the clinical drugs that text could mean. Never picks for the clinician. */
export function matchMedication(text: string, formulary: FormularyDrug[]): MedMatch {
  const t = text.toLowerCase();
  const ingredient =
    formulary
      .filter((d) => t.includes(d.ingredient.split(" ")[0]))
      .sort((a, b) => b.ingredient.length - a.ingredient.length)[0] ?? null;
  if (!ingredient) return { status: "none", ingredient: null, candidates: [] };
  const strength = t.match(/(\d+(?:\.\d+)?)\s*(mg)?/);
  const er = /\b(er|xr|xl|sr|extended|24 ?hr)\b/i.test(t);
  let c = ingredient.clinical_drugs.filter((d) => !/Injection|Syringe|Cartridge|Topical|Pen|Ointment/i.test(d.name));
  // combination products only when the text names the second ingredient
  c = c.filter((d) => !d.name.includes(" / ") || d.name.toLowerCase().split(" / ").every((part) => t.includes(part.split(" ")[0])));
  if (strength) c = c.filter((d) => new RegExp(`(^|\\s)${strength[1]} MG(\\s|/)`).test(d.name));
  const isER = (n: string) => /Extended Release|24 HR|12 HR/.test(n);
  c = c.filter((d) => (er ? isER(d.name) : !isER(d.name)));
  if (/\bxl\b|24 ?hr/i.test(t)) c = c.filter((d) => /24 HR/.test(d.name));
  if (/\bsr\b|12 ?hr/i.test(t)) c = c.filter((d) => /12 HR/.test(d.name));
  for (const brandish of ["Smoking Cessation", "Sensor"])
    if (!t.includes(brandish.toLowerCase())) c = c.filter((d) => !d.name.startsWith(brandish));
  if (!/sprinkle/i.test(t)) c = c.filter((d) => !/^Sprinkle/.test(d.name));
  for (const [hint, form] of ORAL_HINTS) if (hint.test(t)) c = c.filter((d) => form.test(d.name));
  if (/\bpmdd\b/i.test(t) === false) c = c.filter((d) => !/^PMDD/.test(d.name));
  const status = c.length === 1 ? "unique" : c.length === 0 ? "none" : "ambiguous";
  return { status, ingredient, candidates: c };
}

export interface MedLine {
  medId: string;
  rxcui: string;
  name: string;
  ingredient: string;
  sig: string;
  source: "this-practice" | "outside-prescriber";
  since: string;
  recordedEvent: string;
  schedule: string | null;
  flags: string[];
}

/** A supply that lasts until the follow-up: 30 days per fill, enough refills to reach the next visit. */
export function supplyFor(sig: string, followUpWeeks: number): { quantity: number; refills: number } {
  const s = sig.toLowerCase();
  const perDay = /three times|\btid\b/.test(s) ? 3 : /twice|\bbid\b/.test(s) ? 2 : 1;
  return { quantity: perDay * 30, refills: Math.max(0, Math.ceil((followUpWeeks * 7) / 30) - 1) };
}

/** Active medications for one patient, with the flags a clinician must see before renewing. */
export function activeMedList(events: ClinicEvent[], patientId: string, formulary: FormularyDrug[], now: string): MedLine[] {
  const lines = new Map<string, MedLine>();
  const lastLithium = events
    .filter((e) => e.type === "Measurement" && e.patientId === patientId && e.kind === "Lithium level")
    .map((e) => e.at)
    .sort()
    .pop();
  for (const e of events) {
    if (e.type === "MedicationRecorded" && e.patientId === patientId) {
      const ing = formulary.find((d) => d.clinical_drugs.some((c) => c.rxcui === e.rxcui)) ?? null;
      lines.set(e.medId, {
        medId: e.medId,
        rxcui: e.rxcui,
        name: e.name,
        ingredient: ing?.ingredient ?? e.name.split(" ")[0].toLowerCase(),
        sig: e.sig,
        source: e.source,
        since: e.at,
        recordedEvent: e.id,
        schedule: ing?.dea_schedule ?? null,
        flags: [],
      });
    }
    if (e.type === "MedicationStopped" && e.patientId === patientId) lines.delete(e.medId);
  }
  const list = [...lines.values()];
  for (const m of list) {
    const same = list.filter((o) => o.ingredient === m.ingredient);
    if (same.length > 1) m.flags.push(`Duplicate: ${same.length} active ${m.ingredient} entries`);
    if (m.schedule) m.flags.push(`Controlled (Schedule ${m.schedule}): not renewable on this path`);
    if (m.ingredient === "lithium carbonate") {
      const days = lastLithium ? (Date.parse(now) - Date.parse(lastLithium)) / 864e5 : Infinity;
      if (days > 180) m.flags.push(lastLithium ? `Lithium level ${Math.round(days)} days old` : "No lithium level on file");
    }
    if (m.source === "outside-prescriber") m.flags.push("Outside prescriber");
  }
  return list.sort((a, b) => a.ingredient.localeCompare(b.ingredient));
}
