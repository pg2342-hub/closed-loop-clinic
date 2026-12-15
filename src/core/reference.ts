import medData from "../../data/reference/medications.json";
import pharmData from "../../data/reference/pharmacies.json";
import type { FormularyDrug } from "./meds";
import type { Pharmacy } from "./pharmacy";

export const formulary = medData.drugs as FormularyDrug[];
export const pharmacies = pharmData.pharmacies as Pharmacy[];
export const referenceMeta = {
  medications: { source: medData.source, fetched: medData.fetched },
  pharmacies: { source: pharmData.source, fetched: pharmData.fetched },
};

export function drug(name: string) {
  for (const d of formulary) for (const c of d.clinical_drugs) if (c.name === name) return { ...c, ingredient: d.ingredient, schedule: d.dea_schedule };
  throw new Error(`not in RxNorm extract: ${name}`);
}
export function pharmacy(npi: string): Pharmacy {
  const p = pharmacies.find((x) => x.npi === npi);
  if (!p) throw new Error(`not in NPPES extract: ${npi}`);
  return p;
}
