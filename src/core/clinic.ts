import type { ClinicEvent, Draft } from "./events";
import { decide, type Command, type Ctx } from "./commands";
import { MemoryStore } from "./store";
import { rxViews } from "./rx";
import type { FormularyDrug } from "./meds";
import type { Pharmacy } from "./pharmacy";

/** How a simulated pharmacy answers e-prescriptions. Real pharmacies answer through the e-Rx network. */
export interface PharmacyProfile {
  /** minutes until the Status receipt */
  ackMinutes: number;
  /** no receipts at all for messages sent before this time (an outage) */
  silentUntil?: string;
  /** ingredients this store returns an Error for */
  rejects?: { ingredient: string; code: string; detail: string }[];
  /** minutes from Status to RxFill (filled); omitted = not filled today */
  fillMinutes?: number;
}

export class Clinic {
  readonly store: MemoryStore;
  now: string;
  profiles = new Map<string, PharmacyProfile>();

  constructor(
    public formulary: FormularyDrug[],
    public pharmacies: Pharmacy[],
    now: string,
    events: ClinicEvent[] = [],
  ) {
    this.store = new MemoryStore(events);
    this.now = now;
  }

  get events(): ClinicEvent[] {
    return this.store.allSync();
  }

  ctx(actor: string): Ctx {
    return { now: this.now, actor, formulary: this.formulary, pharmacies: this.pharmacies };
  }

  run(cmd: Command, actor = "NP Rivera") {
    const { drafts, opts } = decide(this.events, cmd, this.ctx(actor));
    return this.store.appendSync(drafts, opts);
  }

  /** Append history that predates the platform (imported chart), no command rules. */
  import(drafts: Draft[]) {
    return this.store.appendSync(drafts);
  }

  /** Move the clock and let simulated pharmacies answer anything due. */
  advance(toIso: string) {
    if (toIso < this.now) throw new Error("time only moves forward");
    // walk minute by minute so receipts land at their true time, in order
    let t = Date.parse(this.now);
    const end = Date.parse(toIso);
    while (t <= end) {
      this.now = new Date(t).toISOString();
      this.respond();
      t += 60000;
    }
    this.now = toIso;
  }

  private respond() {
    const events = this.events;
    const views = rxViews(events, this.now);
    for (const e of events) {
      if (e.type !== "RxTransmitted") continue;
      const prof = this.profiles.get(e.pharmacyNpi) ?? { ackMinutes: 4 };
      const v = views.find((r) => r.rxId === e.rxId);
      if (!v || v.state === "canceled") continue;
      const receipts = events.filter((x) => x.type === "PharmacyReceipt" && x.messageId === e.messageId);
      const sentMs = Date.parse(e.at);
      const nowMs = Date.parse(this.now);
      if (v.state === "cancel-sent") {
        // The pharmacy answers a cancel request once it is reachable again.
        const cancel = events.find((x) => x.type === "RxCanceled" && x.rxId === e.rxId)!;
        const reachable = !prof.silentUntil || this.now >= prof.silentUntil;
        if (reachable && nowMs >= Math.max(Date.parse(cancel.at), prof.silentUntil ? Date.parse(prof.silentUntil) : 0) + prof.ackMinutes * 60000)
          this.run({ kind: "receipt", rxId: e.rxId, messageId: e.messageId, receipt: "CancelRxResponse", code: "000", detail: "Cancel approved, not filled" }, `pharmacy ${e.pharmacyNpi}`);
        continue;
      }
      if (v.state === "filled-after-cancel") continue;
      if (prof.silentUntil && e.at < prof.silentUntil) continue;
      const ing = this.formulary.find((f) => f.clinical_drugs.some((c) => c.name === v.drugName))?.ingredient;
      const rej = prof.rejects?.find((r) => r.ingredient === ing);
      if (receipts.length === 0 && nowMs >= sentMs + prof.ackMinutes * 60000) {
        this.run(
          rej
            ? { kind: "receipt", rxId: e.rxId, messageId: e.messageId, receipt: "Error", code: rej.code, detail: rej.detail }
            : { kind: "receipt", rxId: e.rxId, messageId: e.messageId, receipt: "Status", code: "000", detail: "Received by pharmacy" },
          `pharmacy ${e.pharmacyNpi}`,
        );
      } else if (!rej && prof.fillMinutes !== undefined && receipts.length === 1 && receipts[0].type === "PharmacyReceipt" && receipts[0].kind === "Status" && nowMs >= Date.parse(receipts[0].at) + prof.fillMinutes * 60000) {
        this.run({ kind: "receipt", rxId: e.rxId, messageId: e.messageId, receipt: "RxFill", code: "000", detail: "Filled" }, `pharmacy ${e.pharmacyNpi}`);
      }
    }
  }
}
