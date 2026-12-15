"use client";

import { useMemo, useState } from "react";
import { useClinic } from "./useClinic";
import { careLoops, STEPS, type LoopView, type Step } from "../core/loop";
import { activeMedList, matchMedication, supplyFor } from "../core/meds";
import { lastScore } from "../core/commands";
import { ambiguityReport, displayName, resolvePharmacy, storeNumber, type Pharmacy } from "../core/pharmacy";
import { formulary, pharmacies, referenceMeta } from "../core/reference";
import { rxViews, RECEIPT_WAIT_MIN } from "../core/rx";
import { renderEvent } from "../core/brief";
import { DAY } from "../core/seed";
import { addDays, atCT, ct, dateLabel, hhmm } from "../core/time";
import type { ClinicEvent } from "../core/events";
import type { Command } from "../core/commands";
import briefs from "../data/briefs.json";

type BriefRow = { patientId: string; pass?: boolean; bullets?: { kind: string; text: string; cites: string[]; check: { ok: boolean; problems: string[] } }[]; covered?: { key: string; label: string; ok: boolean }[] };

const title = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const phLabel = (npi: string | null) => {
  if (!npi) return "None on file";
  const p = pharmacies.find((x) => x.npi === npi);
  return p ? `${displayName(p)}, ${title(p.address1)}` : `NPI ${npi}`;
};

export default function ClinicApp() {
  const c = useClinic();
  const loops = useMemo(() => careLoops(c.events, c.now, formulary, pharmacies, DAY), [c.events, c.now]);
  const [sel, setSel] = useState("p05");
  const [view, setView] = useState<"provider" | "patient">("provider");
  const loop = loops.find((l) => l.patient.patientId === sel) ?? loops[0];

  const finished = loops.filter((l) => l.appt.ended);
  const closed = finished.filter((l) => l.status === "closed").length;
  const open = loops.filter((l) => l.status === "open").length;
  const rx = useMemo(() => rxViews(c.events, c.now).filter((r) => loops.some((l) => l.appt.apptId === r.apptId)), [c.events, c.now, loops]);
  const naiveWrong = rx.filter((r) => r.naiveLabel === "Sent" && (r.state === "no-receipt" || r.state === "rejected"));
  const inWait = rx.filter((r) => r.state === "awaiting");

  return (
    <main>
      <div className="head">
        <h1>Closed-loop clinic</h1>
        <p className="lead">A nurse practitioner&apos;s clinic day where every visit is tracked from booking to a follow-up on the calendar. A prescription counts as sent only when the pharmacy says it arrived, and every open step comes with the in-app fix that closes it.</p>
      </div>

      <section className="card work" aria-labelledby="day-h">
        <div className="whead">
          <div>
            <h2 id="day-h">Tuesday, Dec 15: {finished.length} visits finished, {closed} loops closed</h2>
            <p>{open} open, each with its fix. Select a visit, then use the buttons to close it. Advance the clock to let pharmacies answer.</p>
          </div>
          <div className="clock" aria-label="Clinic clock">
            <b>{hhmm(c.now)}</b>
            <button className="btn sm" onClick={() => c.advance(5)}>+5 min</button>
            <button className="btn sm" onClick={() => c.advance(30)}>+30 min</button>
            {c.edited && <button className="btn sm" onClick={c.reset}>Reset the day</button>}
          </div>
        </div>
        <div className="panes">
          <div className="board">
            <div className="tally">
              <div><b>{closed}</b><span>closed</span></div>
              <div><b>{open}</b><span>open</span></div>
              <div><b>{loops.filter((l) => l.status === "in-progress").length}</b><span>in progress</span></div>
              <div><b>{loops.filter((l) => l.status === "upcoming").length}</b><span>upcoming</span></div>
            </div>
            <div className="grid-head" aria-hidden="true">
              <span>Time</span><span>Patient</span>
              {STEPS.map((s) => <span key={s.key} className="rot">{s.label}</span>)}
            </div>
            {loops.map((l) => (
              <button key={l.appt.apptId} className="vrowb" aria-pressed={l.patient.patientId === loop.patient.patientId} onClick={() => { setSel(l.patient.patientId); c.setToast(null); }}>
                <span className="n">{hhmm(l.appt.start)}</span>
                <span className="who"><b>{l.patient.name}</b><span>{statusWord(l)}</span></span>
                {l.steps.map((s) => <i key={s.key} className={`sq ${s.state}`} title={`${STEPS.find((x) => x.key === s.key)!.label}: ${s.text}`} aria-label={`${s.key} ${s.state}`} />)}
              </button>
            ))}
            <div className="legend"><span><i className="sq done" />Proven by an event</span><span><i className="sq open" />Open: needs a fix</span><span><i className="sq pending" />Not due yet</span></div>
          </div>
          <div className="visit">
            <VisitPanel c={c} loop={loop} view={view} setView={setView} />
          </div>
        </div>
      </section>

      <div className="layout">
        <div className="content">
          <h2 id="sent">What &quot;sent&quot; means here</h2>
          <p className="point">Most status screens call a prescription <b>sent</b> once the clinic transmits it. Here the status comes only from the pharmacy&apos;s receipt. Right now, {naiveWrong.length} of today&apos;s {rx.length} prescriptions would read &quot;Sent&quot; on a transmit-based screen while the pharmacy has refused them or gone {RECEIPT_WAIT_MIN} minutes without confirming{inWait.length ? <>, and {inWait.length} more {inWait.length === 1 ? "is" : "are"} still inside that normal wait</> : null}.</p>
          <div className="scroll"><table className="t"><thead><tr><th>Patient</th><th>Drug</th><th>Pharmacy</th><th>Transmit-based screen</th><th>From receipts</th></tr></thead><tbody>
            {rx.map((r) => (
              <tr key={r.rxId}><td>{loops.find((l) => l.appt.apptId === r.apptId)!.patient.name}</td><td>{r.drugName}</td><td className="small">{phLabel(r.pharmacyNpi)}</td><td>{r.naiveLabel}</td><td><b>{r.label}</b>{r.proof && <span className="tag" style={{ marginLeft: 6 }}>{r.proof}</span>}</td></tr>
            ))}
          </tbody></table></div>

          <h2 id="pharmacies">Pharmacy names are ambiguous</h2>
          <PharmacyFindings />

          <h2 id="meds">Medication text is ambiguous too</h2>
          <MedFindings />

          <h2 id="briefs">Pre-visit briefs, checked line by line</h2>
          <BriefFindings />

          <h2 id="log">The event log</h2>
          <p className="point">Every screen above is a projection of one append-only log of {c.events.length} events. Each send carries the prescription version its screen saw, so a second click on the same screen is refused as stale, which is how the 2:00 PM double-click was stopped ({c.blocked.length} blocked). Retries that reach the store twice at once carry the same idempotency key, and only one lands.</p>
          <div className="log" role="log">
            {c.events.slice(-30).reverse().map((e) => <div key={e.id}><span>{e.id}</span><span>{renderEvent(e, pharmacies)}</span></div>)}
          </div>
        </div>
        <aside className="side" aria-label="About this build">
          <nav aria-label="On this page"><a href="#day-h">The clinic day</a><a href="#sent">What sent means</a><a href="#pharmacies">Pharmacy names</a><a href="#meds">Medication text</a><a href="#briefs">Pre-visit briefs</a><a href="#log">The event log</a></nav>
          <div><h3>Data</h3><p>Patients, notes, scores and messages are synthetic and invented. Pharmacies are real records from the {referenceMeta.pharmacies.source} (pulled {referenceMeta.pharmacies.fetched}). Drugs are real {referenceMeta.medications.source} entries. Pharmacy replies are simulated on the clock. Briefs are written by Claude and checked in code.</p></div>
          <div><h3>Run it yourself</h3><p>Node 22. The demo runs in your browser. The same event store runs on Postgres, and its tests cover a double send arriving at once.</p><pre>npm ci{"\n"}npm test{"\n"}npm run dev</pre></div>
          <div><a className="pill" href="https://github.com/pg2342-hub/closed-loop-clinic">Code on GitHub</a></div>
        </aside>
      </div>
    </main>
  );
}

function statusWord(l: LoopView) {
  if (l.status === "closed") return "Closed";
  if (l.status === "open") return `Open: ${l.steps.find((s) => s.state === "open")!.text}`;
  if (l.status === "in-progress") return l.appt.ended ? "Waiting on pharmacy" : "In visit";
  return "Upcoming";
}

type C = ReturnType<typeof useClinic>;

function VisitPanel({ c, loop, view, setView }: { c: C; loop: LoopView; view: "provider" | "patient"; setView: (v: "provider" | "patient") => void }) {
  const p = loop.patient;
  return (
    <>
      <div className="vtop">
        <div>
          <h3>{p.name}</h3>
          <p>{hhmm(loop.appt.start)} follow-up, 30 min · born {p.dob} · {c.scenario[p.patientId]}</p>
        </div>
        <span className={`status ${loop.status}`}>{loop.status.replace("-", " ")}</span>
      </div>
      <div className="seg" role="radiogroup" aria-label="Screen" style={{ marginTop: 14 }}>
        <button role="radio" aria-checked={view === "provider"} onClick={() => setView("provider")}>NP screen</button>
        <button role="radio" aria-checked={view === "patient"} onClick={() => setView("patient")}>Patient portal</button>
      </div>
      {view === "provider" ? <ProviderView c={c} loop={loop} /> : <PatientView c={c} loop={loop} />}
      {c.toast && <div className={`toast ${c.toast.err ? "err" : ""}`} role="status">{c.toast.err ? "Refused: " : ""}{c.toast.text}</div>}
    </>
  );
}

function ProviderView({ c, loop }: { c: C; loop: LoopView }) {
  const p = loop.patient;
  const meds = activeMedList(c.events, p.patientId, formulary, c.now);
  const [picker, setPicker] = useState<null | { mode: "pick" | "reroute"; rxId?: string }>(null);
  const brief = (briefs.per as BriefRow[]).find((b) => b.patientId === p.patientId);
  const n = c.events.length;

  const doFix = (s: Step) => {
    const a = loop.appt;
    switch (s.fix!.action) {
      case "reissueLink": return c.run([{ kind: "issueLink", apptId: a.apptId, token: `${a.apptId}-ui${n}` }], "front desk", "New link sent to the patient, valid through the visit.");
      case "pickPharmacy": return setPicker({ mode: "pick" });
      case "reroute": return setPicker({ mode: "reroute", rxId: s.fix!.ref });
      case "resend": return c.run([{ kind: "transmitRx", rxId: s.fix!.ref!, messageId: `msg-ui${n}`, screenVersion: c.clinic.store.version(`rx:${s.fix!.ref}`) }], "NP Rivera", "Resent. Advance the clock to see the pharmacy's receipt.");
      case "bookFollowUp": return c.run([bookCmd(c, loop)], "NP Rivera", "Follow-up booked.");
      case "openVisit": {
        const r = loop.rx.find((x) => x.state === "draft" || x.state === "signed");
        if (r) return c.run([...(r.state === "draft" ? [{ kind: "signRx", rxId: r.rxId } as Command] : []), { kind: "transmitRx", rxId: r.rxId, messageId: `msg-ui${n}`, screenVersion: c.clinic.store.version(`rx:${r.rxId}`) + (r.state === "draft" ? 1 : 0) }]);
        if (s.key === "rx" && missingRenewals.length && p.pharmacyNpi) return c.run(sendRenewals(), "NP Rivera", "Renewals sent. Advance the clock for receipts.");
        document.getElementById("medlist")?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  };

  const missingRenewals = (loop.appt.note?.renew ?? []).filter((m) => !loop.rx.some((r) => r.medId === m && r.state !== "cancel-sent" && r.state !== "filled-after-cancel"));
  const sendRenewals = (npiChosen?: string): Command[] => {
    const cmds: Command[] = [];
    if (npiChosen) cmds.push({ kind: "selectPharmacy", patientId: p.patientId, npi: npiChosen });
    const weeks = loop.appt.note?.followUpWeeks ?? 8;
    missingRenewals.forEach((medId, i) => {
      const rxId = `rx-ui${n}-${i}`;
      const m = meds.find((x) => x.medId === medId);
      const { quantity, refills } = supplyFor(m?.sig ?? "", weeks);
      cmds.push({ kind: "orderRx", rxId, apptId: loop.appt.apptId, medId, quantity, refills }, { kind: "signRx", rxId }, { kind: "transmitRx", rxId, messageId: `msg-${rxId}`, screenVersion: 2 });
    });
    return cmds;
  };

  return (
    <>
      <div className="sec">
        <h4>Before the visit: what changed</h4>
        {brief?.bullets ? (
          <ul className="brief">
            {brief.bullets.map((b, i) => <BriefLine key={i} b={b} events={c.events} />)}
          </ul>
        ) : <p className="muted small">No brief generated yet.</p>}
      </div>

      <div className="sec">
        <h4>Care loop</h4>
        <ol className="steps">
          {loop.steps.map((s) => (
            <li key={s.key}>
              <i className={`sq ${s.state}`} />
              <span className="lab">{STEPS.find((x) => x.key === s.key)!.label}</span>
              <div>
                <div>{s.text}{s.proof && <span className="tag" style={{ marginLeft: 6 }}>{s.proof}</span>}</div>
                {s.state === "open" && s.fallback && <div className="fb">Without a fix here: {s.fallback.toLowerCase()}.</div>}
                {s.state === "open" && s.fix && <div className="act"><button className="btn sm primary" onClick={() => doFix(s)}>{s.fix.label}</button></div>}
              </div>
            </li>
          ))}
        </ol>
        <VisitControls c={c} loop={loop} sendRenewals={sendRenewals} />
        {picker && (
          <PharmacyPicker
            initial={picker.mode === "pick" ? p.pharmacyText ?? "" : ""}
            exclude={picker.mode === "reroute" ? loop.rx.find((r) => r.rxId === picker.rxId)?.pharmacyNpi : undefined}
            title={picker.mode === "pick" ? `The patient typed "${p.pharmacyText}". Pick the one store.` : "Pick another pharmacy for this prescription."}
            onPick={(npi) => {
              setPicker(null);
              if (picker.mode === "pick") c.run(sendRenewals(npi), "NP Rivera", "Pharmacy set by NPI and the renewal sent. Advance the clock for the receipt.");
              else c.run([{ kind: "reroute", rxId: picker.rxId!, newRxId: `rx-ui${n}`, npi, messageId: `msg-ui${n}` }], "NP Rivera", "Sent to the new pharmacy, with a cancel request to the old one. The loop closes when both answer.");
            }}
            onClose={() => setPicker(null)}
          />
        )}
      </div>

      <div className="sec" id="medlist">
        <h4>Active medications</h4>
        <div className="scroll"><table className="t"><tbody>
          {meds.map((m) => (
            <tr key={m.medId}>
              <td><span className="medname">{m.name}</span><div className="small muted">{m.sig}</div>
                {m.flags.map((f) => <span key={f} className={`flag ${/Duplicate|Controlled|Lithium|No lithium/.test(f) ? "hard" : ""}`}>{f}</span>)}</td>
              <td className="small muted" style={{ whiteSpace: "nowrap" }}>RxCUI {m.rxcui}</td>
              <td>{m.flags.some((f) => f.startsWith("Duplicate")) && m.source === "outside-prescriber" && (
                <button className="btn sm" onClick={() => c.run([{ kind: "stopMed", patientId: p.patientId, medId: m.medId, reason: "Patient confirms taking only the dose prescribed here; outside entry is an old prescription" }], "NP Rivera", "Outside entry stopped after confirming with the patient. Let the outside prescriber know.")}>Stop this entry</button>
              )}</td>
            </tr>
          ))}
        </tbody></table></div>
      </div>

      <div className="sec">
        <h4>Prescriptions from this visit</h4>
        {loop.rx.length === 0 ? <p className="muted small">None yet.</p> : (
          <div className="scroll"><table className="t"><thead><tr><th>Drug</th><th>Pharmacy</th><th>Status (from receipts)</th></tr></thead><tbody>
            {loop.rx.map((r) => <tr key={r.rxId}><td>{r.drugName}<div className="small muted">{r.sig}</div></td><td className="small">{phLabel(r.pharmacyNpi)}<div className="muted">NPI {r.pharmacyNpi}</div></td><td><b>{r.label}</b><div className="small muted">{r.detail}</div>{r.proof && <span className="tag">{r.proof}</span>}</td></tr>)}
          </tbody></table></div>
        )}
        <p className="small muted">Pharmacy on file: {p.pharmacyNpi ? phLabel(p.pharmacyNpi) : p.pharmacyText ? `unresolved, patient typed "${p.pharmacyText}"` : "none"}</p>
      </div>
    </>
  );
}

function bookCmd(c: C, loop: LoopView): Command {
  const w = loop.appt.note?.followUpWeeks ?? 8;
  const base = addDays(loop.appt.start, w * 7);
  // first free 30-minute slot on that day at or after the same time
  for (let k = 0; k < 16; k++) {
    const start = new Date(Date.parse(base) + k * 30 * 60000).toISOString();
    const clash = c.events.some((e) => e.type === "AppointmentBooked" && Math.abs(Date.parse(e.start) - Date.parse(start)) < 30 * 60000 && !c.events.some((x) => x.type === "AppointmentCanceled" && x.apptId === e.apptId));
    if (!clash) return { kind: "book", apptId: `${loop.appt.apptId}-f${c.events.length}`, patientId: loop.patient.patientId, start, minutes: 30, visit: "follow-up", afterApptId: loop.appt.apptId };
  }
  return { kind: "book", apptId: `${loop.appt.apptId}-f${c.events.length}`, patientId: loop.patient.patientId, start: base, minutes: 30, visit: "follow-up", afterApptId: loop.appt.apptId };
}

function VisitControls({ c, loop, sendRenewals }: { c: C; loop: LoopView; sendRenewals: (npi?: string) => Command[] }) {
  const a = loop.appt;
  const p = loop.patient;
  const [weeks, setWeeks] = useState(8);
  const meds = activeMedList(c.events, p.patientId, formulary, c.now);
  const why = (m: (typeof meds)[number]) =>
    m.schedule ? "controlled, not on this path" : m.flags.some((f) => f.startsWith("Duplicate")) ? "on the list twice; reconcile first" : m.flags.find((f) => /lithium level/i.test(f)) ?? null;
  const [pick, setPick] = useState<Record<string, boolean>>({});
  const [safety, setSafety] = useState(false);
  const item9 = lastScore(c.events, p.patientId, "PHQ-9 item 9", c.now);
  const needsSafety = !!item9 && item9.value > 0;
  const nowMs = Date.parse(c.now);
  if (a.note) {
    const missing = (a.note.renew ?? []).filter((m) => !loop.rx.some((r) => r.medId === m && r.state !== "cancel-sent" && r.state !== "filled-after-cancel"));
    if (missing.length && p.pharmacyNpi) return <div className="act" style={{ marginTop: 10 }}><button className="btn sm" onClick={() => c.run(sendRenewals(), "NP Rivera", "Renewals sent. Advance the clock for receipts.")}>Send {missing.length} renewal{missing.length > 1 ? "s" : ""}</button></div>;
    return null;
  }
  if (!a.started) {
    const early = nowMs < Date.parse(a.start) - 10 * 60000;
    return <div className="act" style={{ marginTop: 10 }}><button className="btn sm" disabled={early} title={early ? "Opens 10 minutes before the visit; advance the clock" : ""} onClick={() => c.run([{ kind: "startVisit", apptId: a.apptId }], "patient", "Patient joined.")}>Patient joins</button>{early && <span className="small muted">Opens 10 minutes before the visit.</span>}</div>;
  }
  const renew = meds.filter((m) => !why(m) && pick[m.medId]).map((m) => m.medId);
  return (
    <div className="signoff">
      <h5>Sign-off</h5>
      <p className="small muted">Pick what to renew. Each renewal is sized to last until the follow-up.</p>
      <ul className="renew">
        {meds.map((m) => {
          const block = why(m);
          return (
            <li key={m.medId}>
              <label className={block ? "muted" : ""}>
                <input type="checkbox" disabled={!!block} checked={!block && !!pick[m.medId]} onChange={(e) => setPick({ ...pick, [m.medId]: e.target.checked })} /> {m.name}
                {block && <span className="small"> ({block})</span>}
              </label>
            </li>
          );
        })}
      </ul>
      {needsSafety && (
        <label className="small safety">
          <input type="checkbox" checked={safety} onChange={(e) => setSafety(e.target.checked)} /> PHQ-9 item 9 was {item9!.value} on {dateLabel(item9!.at)}. I assessed suicide risk in this visit and documented the safety plan.
        </label>
      )}
      <div className="act" style={{ alignItems: "center" }}>
        <label className="small">Follow up in <select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>{[2, 4, 6, 8, 12].map((w) => <option key={w} value={w}>{w} weeks</option>)}</select></label>
        <button className="btn sm primary" disabled={needsSafety && !safety} title={needsSafety && !safety ? "Document the safety assessment first" : ""} onClick={() => {
          const cmds: Command[] = [];
          if (!a.ended) cmds.push({ kind: "endVisit", apptId: a.apptId });
          const text = `Follow-up visit.${needsSafety ? " Suicide risk assessed and safety plan reviewed." : ""} ${renew.length ? "Renewing selected medications." : "No renewals today."} Return in ${weeks} weeks.`;
          cmds.push({ kind: "signNote", apptId: a.apptId, text, followUpWeeks: weeks, renew, safetyAssessed: needsSafety ? safety : undefined });
          c.run(cmds, "NP Rivera", `Note signed with ${renew.length} renewal${renew.length === 1 ? "" : "s"}.${renew.length ? " Send them, then book the follow-up." : " Book the follow-up."}`);
        }}>End visit and sign note</button>
      </div>
    </div>
  );
}

function BriefLine({ b, events }: { b: NonNullable<BriefRow["bullets"]>[number]; events: ClinicEvent[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const ev = openId ? events.find((e) => e.id === openId) : null;
  return (
    <li className={b.kind}>
      <span className="k">{b.kind}</span>{b.text}
      <span className={`chk ${b.check.ok ? "" : "bad"}`}>{b.check.ok ? "checked against chart" : `check failed: ${b.check.problems.join("; ")}`}</span>
      <div>{b.cites.map((id) => <button key={id} className="cite" aria-expanded={openId === id} onClick={() => setOpenId(openId === id ? null : id)}>{id}</button>)}</div>
      {ev && <div className="citeline">{renderEvent(ev, pharmacies)}</div>}
    </li>
  );
}

function PatientView({ c, loop }: { c: C; loop: LoopView }) {
  const p = loop.patient;
  const rx = rxViews(c.events, c.now).filter((r) => r.patientId === p.patientId && r.state !== "canceled").slice(-4);
  const next = c.events.filter((e): e is Extract<ClinicEvent, { type: "AppointmentBooked" }> => e.type === "AppointmentBooked" && e.patientId === p.patientId && Date.parse(e.start) + 30 * 60000 > Date.parse(c.now) && !c.events.some((x) => x.type === "AppointmentCanceled" && x.apptId === e.apptId)).sort((x, y) => x.start.localeCompare(y.start))[0];
  const linkStep = loop.steps.find((s) => s.key === "link")!;
  const plain: Record<string, string> = { "at-pharmacy": "At your pharmacy, being prepared", dispensed: "Ready or picked up", awaiting: "Sent, waiting for the pharmacy to confirm", "no-receipt": "Not confirmed by the pharmacy yet; your care team is on it", rejected: "The pharmacy could not fill it; your care team is moving it", draft: "Being prepared", signed: "Being prepared" };
  return (
    <div className="portal" style={{ marginTop: 16 }}>
      <div className="small muted">Patient portal, as {p.name.split(" ")[0]} sees it</div>
      <h5>Next visit</h5>
      {next ? <div>{dateLabel(next.start)} at {hhmm(next.start)} CT {next.apptId === loop.appt.apptId && (linkStep.state === "open" ? <div className="small">Your join link needs to be re-sent. The clinic has been told.</div> : <div className="small muted">Join link is ready.</div>)}</div> : <div className="muted">Nothing booked.</div>}
      <h5>Prescriptions</h5>
      {rx.length ? rx.map((r) => <div className="rxl" key={r.rxId}><span>{r.drugName.replace(/ Oral (Tablet|Capsule)/, "")}</span><span className="small" style={{ textAlign: "right" }}>{plain[r.state]}</span></div>) : <div className="muted">None.</div>}
      <h5>Pharmacy</h5>
      <div className="small">{p.pharmacyNpi ? phLabel(p.pharmacyNpi) : p.pharmacyText ? `You typed "${p.pharmacyText}". Your care team will confirm the exact store.` : "None on file"}</div>
      <PharmacyPicker compact initial="" title="Change pharmacy: type a name, street or store number" onPick={(npi) => c.run([{ kind: "selectPharmacy", patientId: p.patientId, npi }], "patient", "Pharmacy updated by exact NPI.")} />
    </div>
  );
}

function PharmacyPicker({ initial, title, onPick, onClose, exclude, compact }: { initial: string; title: string; onPick: (npi: string) => void; onClose?: () => void; exclude?: string; compact?: boolean }) {
  const [q, setQ] = useState(initial);
  const r = q.trim() ? resolvePharmacy(q, pharmacies) : null;
  const cands = (r?.candidates ?? []).filter((x) => x.npi !== exclude).slice(0, 8);
  return (
    <div className="picker">
      <div className="small" style={{ marginBottom: 6 }}>{title}</div>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. Walgreens Lamar, CVS 78704, HEB #183" aria-label="Pharmacy search" />
      {r && <div className="small muted" style={{ marginTop: 6 }}>{r.status === "unique" ? "One match." : r.status === "ambiguous" ? `${r.candidates.length} matches. The app will not guess; pick one.` : "No active pharmacy matches every word."}</div>}
      <div className="cands">
        {cands.map((p) => <Cand key={p.npi} p={p} onPick={onPick} />)}
      </div>
      {!compact && onClose && <div className="act" style={{ marginTop: 8 }}><button className="btn sm" onClick={onClose}>Cancel</button></div>}
    </div>
  );
}

function Cand({ p, onPick }: { p: Pharmacy; onPick: (npi: string) => void }) {
  const num = storeNumber(p);
  return (
    <div className="cand">
      <div><b>{displayName(p)}</b>{num && <span className="tag" style={{ marginLeft: 6 }}>store #{num}</span>}<div className="muted">{title(p.address1)}, {p.zip} · {p.phone} · NPI {p.npi}</div></div>
      <button className="btn sm" onClick={() => onPick(p.npi)}>Use this one</button>
    </div>
  );
}

function PharmacyFindings() {
  const rep = useMemo(() => ambiguityReport(pharmacies), []);
  const top = rep.rows.filter((r) => r.matches > 1);
  return (
    <>
      <p className="point">Patients name a pharmacy the way they think of it: a chain and a street. In the registry&apos;s {rep.pharmacies} active Austin pharmacies that fill for patients (long-term care, infusion and mail order left out), {rep.chainStores} are chain stores. Of the {rep.phrases} &quot;chain on street&quot; phrases those stores produce, <b>{rep.ambiguousPhrases} match more than one pharmacy NPI</b>, covering {rep.chainStoresBehindAmbiguousPhrase} of the {rep.chainStores} chain stores. The picker never guesses between them; a store number or zip code settles it.</p>
      <div className="scroll"><table className="t"><thead><tr><th>A patient types</th><th>Active pharmacy NPIs it matches</th></tr></thead><tbody>
        {top.slice(0, 10).map((r) => <tr key={r.phrase}><td>{r.phrase}</td><td className="n">{r.matches} <span className="muted">({r.npis.join(", ")})</span></td></tr>)}
      </tbody></table></div>
      {top.length > 10 && <p className="small muted">{top.length - 10} more phrases match more than one store.</p>}
    </>
  );
}

const MED_EXAMPLES = ["sertraline 50", "bupropion 150 er", "bupropion XL 150", "lithium 300", "lithium 300 capsule", "hydroxyzine 25", "aripiprazole 5", "fluoxetine 20"];
function MedFindings() {
  const [q, setQ] = useState("bupropion 150 er");
  const m = matchMedication(q, formulary);
  return (
    <>
      <p className="point">The same problem shows up in medication text. &quot;Bupropion 150 ER&quot; is two different RxNorm products (12-hour and 24-hour tablets), and &quot;lithium 300&quot; is two (capsule and tablet). The med list stores the exact RxNorm product, and free text that matches more than one is sent back for a choice.</p>
      <div className="picker">
        <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Medication text" />
        <div className="act" style={{ marginTop: 8 }}>{MED_EXAMPLES.map((x) => <button key={x} className="btn sm" onClick={() => setQ(x)}>{x}</button>)}</div>
        <div className="small" style={{ marginTop: 8 }}><b>{m.status === "unique" ? "One product" : m.status === "ambiguous" ? `${m.candidates.length} products: pick one` : "No match on the formulary"}</b>{m.ingredient?.dea_schedule && <span className="flag hard" style={{ marginLeft: 8 }}>Schedule {m.ingredient.dea_schedule}</span>}</div>
        <ul className="small">{m.candidates.slice(0, 8).map((d) => <li key={d.rxcui}>{d.name} <span className="muted">RxCUI {d.rxcui}</span></li>)}</ul>
      </div>
    </>
  );
}

function BriefFindings() {
  const f = briefs.finals as null | { runs: number; patients: number; patients_pass: number; bullets: number; bullets_supported: number; must_total: number; must_covered: number; cost_usd: number };
  if (!f) return <p className="point muted">Brief runs are not in yet.</p>;
  return (
    <>
      <p className="point">Before clinic opens, Claude writes a brief for each patient from the chart events, citing an event id for every line. Code then checks each line: every cited event must exist in that patient&apos;s chart, every number must appear in a cited event, and the planted changes (a rising PHQ-9, an unfilled renewal, a self-harm answer) must be there, with the self-harm answer first.</p>
      <div className="two">
        <div className="stat"><b>{f.bullets_supported} of {f.bullets}</b><span>lines backed by their cited events, over {f.runs} full runs of {f.patients / f.runs} patients</span></div>
        <div className="stat"><b>{f.must_covered} of {f.must_total}</b><span>planted changes surfaced; {f.patients_pass} of {f.patients} briefs passed every check; ${f.cost_usd.toFixed(2)} for all {f.runs} runs</span></div>
      </div>
      <p className="point">The {f.bullets - f.bullets_supported} lines that failed were true to the chart but cited the wrong events, mostly &ldquo;nothing new since the last visit&rdquo; lines that named that visit&apos;s date without citing it, or a store number that sat on the prescription rather than on the cited receipt. The NP screen shows the brief from the first run, with any failed check printed on its line, as it does for Andre Dupont.</p>
    </>
  );
}
