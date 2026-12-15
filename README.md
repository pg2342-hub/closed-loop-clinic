# Closed-loop clinic

[![CI](https://github.com/pg2342-hub/closed-loop-clinic/actions/workflows/ci.yml/badge.svg)](https://github.com/pg2342-hub/closed-loop-clinic/actions/workflows/ci.yml)

**Demo page:** https://pranavgudise.dev/closed-loop-clinic/ (runs entirely in your browser; your clicks are saved locally and Reset clears them)

A nurse practitioner's clinic day where every visit is tracked from booking to a follow-up on the calendar. Each visit is a loop of six steps: booked, visit link, visit and signed note, medication list, prescription at the pharmacy, follow-up booked. A step counts as done only when an event proves it, and every open step comes with the in-app fix that closes it.

Three rules carry most of the weight:

- **A prescription is "at the pharmacy" only when the pharmacy says so.** Status is built from pharmacy messages (Status, RxFill, Error, CancelRxResponse), never from the clinic's own transmit. On the seeded day, 2 of 11 prescriptions would read "Sent" on a transmit-based screen while the pharmacy has refused them or gone 30 minutes without confirming. A canceled prescription stays open until the old pharmacy approves the cancel, and a fill that arrives after a cancel opens the loop instead of closing it.
- **The pharmacy picker never guesses.** Patients name a pharmacy as "chain on street". Among the 255 active Austin pharmacies in the NPI registry that fill for patients (long-term care, infusion and mail order left out), 18 of those phrases match more than one pharmacy NPI (38 stores). A prescription to an unresolved pharmacy is held until someone picks the one store, by store number or address.
- **Medication text resolves to one RxNorm product or asks.** "bupropion 150 er" is two products (12 HR and 24 HR); "lithium 300" is two (capsule and tablet). The med list also flags duplicates, outside prescribers, controlled drugs, and an overdue lithium level, which blocks a lithium renewal until a level is drawn. A note cannot be signed after a self-harm answer on PHQ-9 item 9 until the NP documents a safety assessment.

A pre-visit brief from Claude sits on top: what changed since the last visit, where every line cites the chart events it came from, and code checks that each number in a line appears in a cited event.

## What is in here

| Path | What it does |
| --- | --- |
| `src/core/events.ts`, `store.ts` | The event types and the append-only store: per-stream versions, idempotency keys, optimistic concurrency |
| `src/core/pgstore.ts` | The same store on Postgres; `(stream, stream_version)` is unique |
| `src/core/commands.ts` | Every write is a command that is checked against the record before it becomes events |
| `src/core/loop.ts`, `rx.ts`, `meds.ts`, `pharmacy.ts` | Projections: care loops, receipt-based Rx status, the med list, pharmacy resolution |
| `src/core/seed.ts` | The synthetic 14-visit clinic day (Tue Dec 15, 2026), with the problems a real day has planted in it |
| `src/core/brief.ts`, `scripts/run-briefs.ts` | Brief prompt, schema and the line-by-line checker; runs go through the Message Batches API |
| `src/app/` | The Next.js workspace: board, NP screen, patient portal, pharmacy picker |
| `scripts/fetch_reference.py` | Pulls pharmacies from the CMS NPPES NPI Registry and drugs from NLM RxNav (the app keeps Austin, TX retail-facing pharmacies) |

## Data

Patients, notes, scores and messages are synthetic. Pharmacies are real records from the NPPES NPI Registry API (pulled 2026-12-15; 255 Austin, TX pharmacies that fill for patients). Drugs are real RxNorm clinical drugs (TTY=SCD) from RxNav. Pharmacy replies are simulated on the clinic clock (an outage, a rejection, a slow acknowledgment, fills).

## Run it

```
npm ci
npm test                 # 28 core tests; 3 more run against Postgres when TEST_DATABASE_URL is set
npm run dev              # http://localhost:3000
npm run build:demo       # static export into docs/
npx tsx scripts/run-briefs.ts check   # re-check the saved brief runs
```

Node 22. Brief generation needs `ANTHROPIC_API_KEY` and runs in the "Generate pre-visit briefs" workflow.
