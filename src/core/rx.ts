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
  | "dispensed" // pharmacy sent a fill notice (RxFill)
  | "rejected" // pharmacy returned Error
  | "cancel-sent" // canceled here after it was sent; waiting for the pharmacy's CancelRxResponse
  | "filled-after-cancel" // the pharmacy filled it anyway
  | "canceled"; // never reached a pharmacy, was refused there, or the pharmacy approved the cancel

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
  "cancel-sent": "Cancel sent, pharmacy has not answered",
  "filled-after-cancel": "Filled after it was canceled",
  canceled: "Canceled",
};

export function rxViews(events: ClinicEvent[], now: string): RxView[] {
  const out = new Map<string, RxView>();
  const lastTransmit = new Map<string, ClinicEvent>();
  const canceledAt = new Map<string, string>();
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
        if (v.state === "cancel-sent" || v.state === "filled-after-cancel") {
          // After a cancel, only the pharmacy's answer moves the state: approved, or filled anyway.
          if (e.kind === "CancelRxResponse" || e.kind === "Error") { v.state = "canceled"; v.proof = e.id; v.detail = e.detail; }
          if (e.kind === "RxFill") { v.state = "filled-after-cancel"; v.proof = e.id; v.detail = "Pharmacy filled it after the cancel was sent"; }
          break;
        }
        if (v.state === "canceled") break;
        v.proof = e.id;
        if (e.kind === "Status") v.state = v.state === "dispensed" ? "dispensed" : "at-pharmacy";
        if (e.kind === "RxFill") v.state = "dispensed";
        if (e.kind === "Error") { v.state = "rejected"; v.detail = `${e.code}: ${e.detail}`; }
        break;
      }
      case "RxCanceled":
        // A prescription the pharmacy holds stays live there until the pharmacy approves the cancel.
        v.state = v.transmits > 0 && v.state !== "rejected" ? "cancel-sent" : "canceled";
        v.proof = e.id; v.naiveLabel = "Canceled"; v.detail = e.reason; canceledAt.set(e.rxId, e.at); break;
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
    let overdueCancel = false;
    if (v.state === "cancel-sent") {
      const mins = (Date.parse(now) - Date.parse(canceledAt.get(v.rxId)!)) / 60000;
      overdueCancel = mins >= RECEIPT_WAIT_MIN;
      v.detail = `Cancel sent ${Math.max(0, Math.round(mins))} min ago${overdueCancel ? "; no answer, so the pharmacy may still fill it" : ""}`;
    }
    v.label = LABEL[v.state];
    v.needsAction = v.state === "no-receipt" || v.state === "rejected" || v.state === "signed" || v.state === "draft" || v.state === "filled-after-cancel" || overdueCancel;
  }
  return [...out.values()];
}
