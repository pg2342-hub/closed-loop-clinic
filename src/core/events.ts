// Every fact in the clinic is an append-only event. Screens are projections of
// these events; nothing on a screen is stored anywhere else.

export type Iso = string; // ISO 8601 timestamp

export type ScoreKind = "PHQ-9" | "PHQ-9 item 9" | "GAD-7" | "Lithium level" | "Weight";

export type EventBody =
  | { type: "PatientRegistered"; patientId: string; name: string; dob: string; state: string; phone: string }
  | { type: "PharmacyNoteTyped"; patientId: string; text: string }
  | { type: "PharmacySelected"; patientId: string; npi: string; by: string }
  | { type: "AppointmentBooked"; apptId: string; patientId: string; start: Iso; minutes: number; kind: "intake" | "follow-up"; afterApptId?: string; by: string }
  | { type: "AppointmentCanceled"; apptId: string; reason: string }
  | { type: "VisitLinkIssued"; apptId: string; token: string; expiresAt: Iso }
  | { type: "VisitLinkFailed"; apptId: string; token: string; reason: string }
  | { type: "VisitStarted"; apptId: string }
  | { type: "VisitEnded"; apptId: string }
  | { type: "NoteSigned"; apptId: string; patientId: string; by: string; text: string; followUpWeeks: number; renew: string[] }
  | { type: "MedicationRecorded"; patientId: string; medId: string; rxcui: string; name: string; sig: string; source: "this-practice" | "outside-prescriber" }
  | { type: "MedicationStopped"; patientId: string; medId: string; reason: string }
  | { type: "Measurement"; patientId: string; kind: ScoreKind; value: number; unit: string }
  | { type: "PatientMessage"; patientId: string; text: string }
  | { type: "RxOrdered"; rxId: string; patientId: string; apptId: string; medId: string; rxcui: string; drugName: string; sig: string; quantity: number; refills: number; pharmacyNpi: string }
  | { type: "RxSigned"; rxId: string; by: string }
  | { type: "RxTransmitted"; rxId: string; messageId: string; pharmacyNpi: string }
  | { type: "PharmacyReceipt"; rxId: string; messageId: string; kind: "Status" | "RxFill" | "Error" | "CancelRxResponse"; code: string; detail: string }
  | { type: "RxCanceled"; rxId: string; reason: string }
  | { type: "TaskOpened"; taskId: string; patientId: string; apptId?: string; kind: string; text: string }
  | { type: "TaskClosed"; taskId: string; resolution: string };

export type EventType = EventBody["type"];

export type ClinicEvent = EventBody & {
  id: string; // e.g. "ev-000123"; stable, used for citations
  seq: number; // global position
  stream: string; // e.g. "patient:p03", "appt:a07", "rx:r12"
  at: Iso;
  actor: string; // who or what caused it
};

export type Draft<T extends EventBody = EventBody> = T & { at: Iso; actor: string };

/** The stream an event belongs to. One aggregate per patient, appointment and prescription. */
export function streamOf(e: EventBody): string {
  switch (e.type) {
    case "AppointmentBooked":
    case "AppointmentCanceled":
    case "VisitLinkIssued":
    case "VisitLinkFailed":
    case "VisitStarted":
    case "VisitEnded":
    case "NoteSigned":
      return `appt:${e.apptId}`;
    case "RxOrdered":
    case "RxSigned":
    case "RxTransmitted":
    case "PharmacyReceipt":
    case "RxCanceled":
      return `rx:${e.rxId}`;
    case "TaskOpened":
      return `task:${e.taskId}`;
    case "TaskClosed":
      return `task:${e.taskId}`;
    default:
      return `patient:${e.patientId}`;
  }
}
