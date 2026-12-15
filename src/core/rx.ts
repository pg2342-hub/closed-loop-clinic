// Prescription status, derived only from what the pharmacy sent back.
// "Sent" is never shown on the strength of our own transmit.

import type { ClinicEvent } from "./events";

export const RECEIPT_WAIT_MIN = 30;

export type RxState =
  | "draft" // ordered, not signed
  | "signed" // signed, not transmitted
  | "awaiting" // transmitted, no receipt yet, still inside the wait window
  | "no-receipt" // transmitted, no receipt past the wait window
  | "at-pharmacy" // pharmacy acknowledged (Status)
  | "dispensed" // pharmacy confirmed fill (Verify)
  | "rejected" // pharmacy returned Error
  | "canceled";

export interface RxView {
  rxId: string;
  patientId: string;
  apptId: string;
  medId: string;
  drugName: string;
  sig: string;
  quantity: number;
  refills: number;
  pharmacyNpi: string;
  state: RxState;
  /** The event that proves the state (a pharmacy receipt where there is one). */
  proof: string | null;
  label: string;
  detail: string;
  /** What a status that trusts our own transmit would show. */
  naiveLabel: string;
  transmits: number;
  orderedEvent: string;
  needsAction: boolean;
}

const LABEL: Record<RxState, string> = {
  draft: "Not signed",
  signed: "Signed, not sent",
  awaiting: "Waiting for pharmacy",
  "no-receipt": "No pharmacy receipt",
  "at-pharmacy": "At pharmacy",
  dispensed: "Filled",
  rejected: "Rejected by pharmacy",
  canceled: "Canceled",
};

export function rxViews(events: ClinicEvent[], now: string): RxView[] {
  const out = new Map<string, RxView>();
  const lastTransmit = new Map<string, ClinicEvent>();
  for (const e of events) {
    if (e.type === "RxOrdered") {
      out.set(e.rxId, {
        rxId: e.rxId, patientId: e.patientId, apptId: e.apptId, medId: e.medId, drugName: e.drugName, sig: e.sig,
        quantity: e.quantity, refills: e.refills, pharmacyNpi: e.pharmacyNpi, state: "draft", proof: e.id,
        label: "", detail: "", naiveLabel: "Draft", transmits: 0, orderedEvent: e.id, needsAction: false,
      });
      continue;
    }
    if (!("rxId" in e)) continue;
    const v = out.get(e.rxId);
    if (!v) continue;
    switch (e.type) {
      case "RxSigned":
        v.state = "signed"; v.proof = e.id; v.naiveLabel = "Signed"; break;
      case "RxTransmitted":
        v.transmits += 1; v.pharmacyNpi = e.pharmacyNpi; lastTransmit.set(e.rxId, e);
        v.state = "awaiting"; v.proof = e.id; v.naiveLabel = "Sent"; v.detail = ""; break;
      case "PharmacyReceipt": {
        const t = lastTransmit.get(e.rxId);
        if (!t || ("messageId" in t && t.messageId !== e.messageId)) break; // receipt for an older message
        v.proof = e.id;
        if (e.kind === "Status") v.state = v.state === "dispensed" ? "dispensed" : "at-pharmacy";
        if (e.kind === "Verify") v.state = "dispensed";
        if (e.kind === "Error") { v.state = "rejected"; v.detail = `${e.code}: ${e.detail}`; }
        break;
      }
      case "RxCanceled":
        v.state = "canceled"; v.proof = e.id; v.naiveLabel = "Canceled"; v.detail = e.reason; break;
    }
  }
  for (const v of out.values()) {
    if (v.state === "awaiting") {
      const t = lastTransmit.get(v.rxId)!;
      const mins = (Date.parse(now) - Date.parse(t.at)) / 60000;
      if (mins >= RECEIPT_WAIT_MIN) {
        v.state = "no-receipt";
        v.detail = `Transmitted ${Math.round(mins)} min ago; the pharmacy has not acknowledged it.`;
      } else {
        v.detail = `Transmitted ${Math.max(0, Math.round(mins))} min ago.`;
      }
    }
    v.label = LABEL[v.state];
    v.needsAction = v.state === "no-receipt" || v.state === "rejected" || v.state === "signed" || v.state === "draft";
  }
  return [...out.values()];
}
