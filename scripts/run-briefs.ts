// Generate the pre-visit briefs with Claude (Message Batches, 50% price), then
// check every bullet in code.
//
//   npx tsx scripts/run-briefs.ts generate <label>   # one batch: 14 patients, needs ANTHROPIC_API_KEY
//   npx tsx scripts/run-briefs.ts check              # re-check every saved run, write data/briefs/summary.json
//
// Runs live in data/briefs/<label>.json. The demo shows the first final run.

import Anthropic from "@anthropic-ai/sdk";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { seedClinic, DAY, ROSTER } from "../src/core/seed";
import { BRIEF_SCHEMA, BRIEF_SYSTEM, briefPrompt, chartEvents, checkBrief, type Brief } from "../src/core/brief";
import { pharmacies } from "../src/core/reference";
import { atCT, hhmm } from "../src/core/time";

const MODEL = "claude-opus-5-5";
const PRICE = { in: 4, out: 20 }; // $ per million tokens, standard; batches bill half
const DIR = join(process.cwd(), "data", "briefs");
export const CUTOFF = atCT(DAY, "07:30"); // briefs are prepared before clinic opens

function inputs() {
  const { clinic, must } = seedClinic();
  return ROSTER.map((r) => {
    const chart = chartEvents(clinic.events, r.id, CUTOFF);
    const visit = `${r.name}, ${DAY} ${hhmm(atCT(DAY, r.slot))}, medication-management follow-up`;
    return { patientId: r.id, chart, prompt: briefPrompt(chart, pharmacies, visit), must };
  });
}

async function generate(label: string) {
  const client = new Anthropic();
  const ins = inputs();
  const batch = await client.messages.batches.create({
    requests: ins.map((x) => ({
      custom_id: x.patientId,
      params: {
        model: MODEL,
        max_tokens: 16000,
        system: BRIEF_SYSTEM,
        thinking: { type: "adaptive" },
        output_config: { effort: "high", format: { type: "json_schema", schema: BRIEF_SCHEMA } },
        messages: [{ role: "user", content: x.prompt }],
      },
    })) as Anthropic.Messages.BatchCreateParams["requests"],
  });
  console.log("batch", batch.id);
  let b = batch;
  while (b.processing_status !== "ended") {
    await new Promise((r) => setTimeout(r, 20000));
    b = await client.messages.batches.retrieve(batch.id);
    console.log(b.processing_status, JSON.stringify(b.request_counts));
  }
  const out: Record<string, unknown> = {};
  let tin = 0, tout = 0;
  for await (const res of await client.messages.batches.results(batch.id)) {
    if (res.result.type !== "succeeded") { out[res.custom_id] = { error: res.result.type }; continue; }
    const msg = res.result.message;
    tin += msg.usage.input_tokens; tout += msg.usage.output_tokens;
    const text = msg.content.filter((c) => c.type === "text").map((c) => (c as { text: string }).text).join("");
    let parsed: { bullets: Brief["bullets"] } | null = null;
    try { parsed = JSON.parse(text); } catch { /* recorded below */ }
    out[res.custom_id] = { stop_reason: msg.stop_reason, usage: msg.usage, bullets: parsed?.bullets ?? null, raw: parsed ? undefined : text };
  }
  const cost = ((tin * PRICE.in + tout * PRICE.out) / 1e6) * 0.5;
  mkdirSync(DIR, { recursive: true });
  writeFileSync(join(DIR, `${label}.json`), JSON.stringify({ label, model: MODEL, batch: batch.id, created: new Date().toISOString(), cutoff: CUTOFF, tokens: { input: tin, output: tout }, cost_usd: Number(cost.toFixed(4)), briefs: out }, null, 1));
  console.log(`${label}: ${tin} in, ${tout} out, $${cost.toFixed(3)}`);
}

function check() {
  const ins = inputs();
  mkdirSync(DIR, { recursive: true });
  const runs = readdirSync(DIR).filter((f) => /^run-.*\.json$/.test(f)).sort();
  const summary: Record<string, unknown>[] = [];
  for (const f of runs) {
    const run = JSON.parse(readFileSync(join(DIR, f), "utf8"));
    const per = ins.map((x) => {
      const b = run.briefs[x.patientId];
      if (!b?.bullets) return { patientId: x.patientId, pass: false, problems: ["no output"] };
      const c = checkBrief({ patientId: x.patientId, bullets: b.bullets }, x.chart, pharmacies, x.must);
      return { ...c, bullets: b.bullets.map((bb: Brief["bullets"][number], i: number) => ({ ...bb, check: c.bullets[i] })) };
    });
    const bullets = per.flatMap((p) => ("bullets" in p ? (p.bullets as { check: { ok: boolean } }[]) : []));
    const musts = per.flatMap((p) => ("covered" in p ? (p.covered as { ok: boolean }[]) : []));
    summary.push({
      run: run.label, cost_usd: run.cost_usd, tokens: run.tokens,
      patients_pass: per.filter((p) => p.pass).length, patients: per.length,
      bullets: bullets.length, bullets_supported: bullets.filter((b) => b.check.ok).length,
      must_total: musts.length, must_covered: musts.filter((m) => m.ok).length,
      safety_first: per.filter((p) => "safetyFirst" in p && p.safetyFirst).length,
      per,
    });
  }
  writeFileSync(join(DIR, "summary.json"), JSON.stringify({ cutoff: CUTOFF, runs: summary }, null, 1));
  // The demo ships the first final run (or the newest run before finals exist), with its checks.
  const ship = summary.find((s) => s.run === "run-final-1") ?? summary[summary.length - 1];
  if (ship) {
    const finals = summary.filter((s) => String(s.run).startsWith("run-final"));
    const totals = (k: string) => finals.reduce((a, s) => a + Number(s[k]), 0);
    writeFileSync(join(process.cwd(), "src", "data", "briefs.json"), JSON.stringify({
      run: ship.run, cutoff: CUTOFF, model: MODEL, per: ship.per,
      finals: finals.length ? { runs: finals.length, patients: totals("patients"), patients_pass: totals("patients_pass"), bullets: totals("bullets"), bullets_supported: totals("bullets_supported"), must_total: totals("must_total"), must_covered: totals("must_covered"), cost_usd: Number(finals.reduce((a, s) => a + Number(s.cost_usd), 0).toFixed(3)) } : null,
    }, null, 1));
  }
  for (const s of summary) {
    const { per, ...rest } = s;
    console.log(JSON.stringify(rest));
    for (const p of per as { patientId: string; pass: boolean; bullets?: { text: string; check: { ok: boolean; problems: string[] } }[]; covered?: { key: string; ok: boolean }[] }[]) {
      if (p.pass) continue;
      console.log("  FAIL", p.patientId, JSON.stringify(p.covered?.filter((c) => !c.ok)), JSON.stringify(p.bullets?.filter((b) => !b.check.ok).map((b) => [b.text, b.check.problems])));
    }
  }
}

const [cmd, label] = process.argv.slice(2);
if (cmd === "generate") generate(label ?? `run-${Date.now()}`).catch((e) => { console.error(e); process.exit(1); });
else if (cmd === "check") check();
else if (cmd === "prompt") { const x = inputs().find((i) => i.patientId === (label ?? "p03"))!; console.log(BRIEF_SYSTEM, "\n---\n", x.prompt); }
else console.log("usage: run-briefs.ts generate <label> | check | prompt <patientId>");
