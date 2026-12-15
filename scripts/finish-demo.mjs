// After `next build` with DEMO_EXPORT=1: move the static export into docs/, which GitHub Pages
// serves at pranavgudise.dev/closed-loop-clinic/. The portfolio header and footer come from
// src/app/layout.tsx (React renders them, so the page hydrates without a mismatch).
import { cpSync, rmSync, writeFileSync } from "node:fs";

rmSync("docs", { recursive: true, force: true });
cpSync("out", "docs", { recursive: true });
writeFileSync("docs/.nojekyll", "");
console.log("docs/ ready");
