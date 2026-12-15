import { seedClinic, DAY, NOW } from "../src/core/seed";
import { careLoops } from "../src/core/loop";
import { formulary, pharmacies } from "../src/core/reference";
import { hhmm } from "../src/core/time";
const { clinic, blocked } = seedClinic();
const loops = careLoops(clinic.events, NOW, formulary, pharmacies, DAY);
console.log(clinic.events.length, "events");
for (const l of loops) {
  console.log(hhmm(l.appt.start), l.patient.name.padEnd(22), l.status.padEnd(12), l.steps.map((s) => `${s.key}:${s.state}`).join(" "));
  for (const s of l.steps.filter((s) => s.state !== "done")) console.log("      ", s.key, "-", s.text);
}
console.log("blocked", blocked);
