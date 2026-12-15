# Closed-loop clinic

[![CI](https://github.com/pg2342-hub/closed-loop-clinic/actions/workflows/ci.yml/badge.svg)](https://github.com/pg2342-hub/closed-loop-clinic/actions/workflows/ci.yml)

**Demo page:** https://pranavgudise.dev/closed-loop-clinic/ (runs entirely in your browser; your clicks are saved locally and Reset clears them)

A nurse practitioner's clinic day where every visit is tracked from booking to a follow-up on the calendar. Each visit is a loop of six steps: booked, visit link, visit and signed note, medication list, prescription at the pharmacy, follow-up booked. A step counts as done only when an event proves it, and every open step comes with the in-app fix that closes it.

Three rules carry most of the weight:

- **A prescription is "at the pharmacy" only when the pharmacy says so.** Status is built from pharmacy receipts (Status, Verify, Error), never from the clinic's own transmit. On the seeded day, 3 of 11 prescriptions would read "Sent" on a transmit-based screen while the pharmacy has not confirmed them or has refused them.
- **The pharmacy picker never guesses.** Patients name a pharmacy as "chain on street". In the NPI registry's 327 active Austin pharmacies, 20 of those phrases match more than one store (42 stores). A prescription to an unresolved pharmacy is held until someone picks the one store, by store number or address.
- **Medication text resolves to one RxNorm product or asks.** "bupropion 150 er" is two products (12 HR and 24 HR); "lithium 300" is three. The med list also flags duplicates, outside prescribers, controlled drugs, and an overdue lithium level.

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
| `scripts/fetch_reference.py` | Pulls pharmacies from the CMS NPPES NPI Registry and drugs from NLM RxNav |

## Data

Patients, notes, scores and messages are synthetic. Pharmacies are real records from the NPPES NPI Registry API (pharmacy taxonomies, Austin TX, pulled 2026-12-15). Drugs are real RxNorm clinical drugs (TTY=SCD) from RxNav. Pharmacy replies are simulated on the clinic clock (an outage, a rejection, a slow acknowledgment, fills).

## Run it

```
npm ci
npm test                 # 22 core tests; 3 more run against Postgres when TEST_DATABASE_URL is set
npm run dev              # http://localhost:3000
npm run build:demo       # static export into docs/
npx tsx scripts/run-briefs.ts check   # re-check the saved brief runs
```

Node 22. Brief generation needs `ANTHROPIC_API_KEY` and runs in the "Generate pre-visit briefs" workflow.
