// Turning what a patient types ("the Walgreens on Lamar") into exactly one
// pharmacy NPI, or refusing to guess.

export interface Pharmacy {
  npi: string;
  name: string;
  dba: string | null;
  address1: string;
  address2: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
  taxonomy: string;
  status: string;
  last_updated: string;
}

const BRANDS: [string, RegExp][] = [
  ["CVS", /\bCVS\b/],
  ["Walgreens", /\bWALGREEN/],
  ["H-E-B", /\bH-?E-?B\b/],
  ["Randalls", /\bRANDALL/],
  ["Walmart", /\bWAL-?MART\b/],
  ["Costco", /\bCOSTCO\b/],
  ["Sam's Club", /\bSAM'?S\b/],
  ["Target", /\bTARGET\b/],
  ["Amazon Pharmacy", /\bAMAZON\b/],
];

const QUERY_BRANDS: [string, RegExp][] = [
  ["CVS", /\bcvs\b/i],
  ["Walgreens", /\bwalgreens?\b/i],
  ["H-E-B", /\bh-?e-?b\b/i],
  ["Randalls", /\brandalls?\b/i],
  ["Walmart", /\bwal-?mart\b/i],
  ["Costco", /\bcostco\b/i],
  ["Sam's Club", /\bsam'?s\b/i],
  ["Target", /\btarget\b/i],
  ["Amazon Pharmacy", /\bamazon\b/i],
];

export function brandOf(p: Pharmacy): string | null {
  const s = `${p.name} ${p.dba ?? ""}`.toUpperCase();
  for (const [b, re] of BRANDS) if (re.test(s)) return b;
  return null;
}

export function storeNumber(p: Pharmacy): string | null {
  const m = `${p.dba ?? ""} ${p.name}`.match(/#\s*0*(\d+)/);
  return m ? m[1] : null;
}

export function displayName(p: Pharmacy): string {
  const raw = p.dba || p.name;
  return raw
    .toLowerCase()
    .replace(/\b([a-z])/g, (c) => c.toUpperCase())
    .replace(/\bCvs\b/, "CVS")
    .replace(/\bHeb\b|\bH-E-B\b/i, "H-E-B")
    .replace(/\bLlc\b/, "LLC");
}

const SUFFIX = /\b(BLVD|BOULEVARD|RD|ROAD|ST|STREET|AVE|AVENUE|DR|DRIVE|LN|LANE|PKWY|PARKWAY|HWY|HIGHWAY|FWY|FRONTAGE|TRL|TRAIL|CIR|PL|WAY|LOOP|PIKE|EXPY|BLDG|STE|SUITE|UNIT)\b/g;
const DIRS = /\b(N|S|E|W|NORTH|SOUTH|EAST|WEST|NE|NW|SE|SW)\b/g;

/** "11300 N LAMAR BLVD" -> "LAMAR". Numbers, directions and suffixes removed. */
export function streetName(address1: string): string {
  return address1
    .toUpperCase()
    .replace(/\b(UNIT|STE|SUITE|BLDG|BUILDING|SPC|APT)\b.*$/, " ") // unit and suite go, they are not the street
    .replace(/[#.,]/g, " ")
    .replace(/^\s*\d+[A-Z]?\b/, " ") // the house number; route numbers like "FM 620" stay
    .replace(SUFFIX, " ")
    .replace(DIRS, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface Resolution {
  status: "unique" | "ambiguous" | "none";
  candidates: Pharmacy[];
  brand: string | null;
  tokens: string[];
}

const STOP = new Set(["the", "on", "at", "in", "by", "near", "pharmacy", "drug", "store", "my", "one", "off", "of", "and", "austin", "tx", "street", "st", "blvd", "rd", "road", "ave", "avenue", "dr", "drive"]);

/** Every word the patient typed (beyond the brand) must match the pharmacy; never pick the "closest" one. */
export function resolvePharmacy(query: string, pharmacies: Pharmacy[]): Resolution {
  let q = query.trim();
  let brand: string | null = null;
  for (const [b, re] of QUERY_BRANDS) {
    if (re.test(q)) {
      brand = b;
      q = q.replace(re, " ");
      break;
    }
  }
  const tokens = q
    .toLowerCase()
    .replace(/[^a-z0-9# ]/g, " ")
    .split(/\s+/)
    .filter((t) => t && !STOP.has(t));
  const candidates = pharmacies.filter((p) => {
    if (brand && brandOf(p) !== brand) return false;
    const hay = `${p.name} ${p.dba ?? ""} ${p.address1} ${p.zip}`.toLowerCase();
    const num = storeNumber(p);
    return tokens.every((t) => {
      if (t.startsWith("#")) return num === t.slice(1).replace(/^0+/, "");
      if (/^\d{5}$/.test(t)) return p.zip === t;
      return new RegExp(`\\b${t.replace(/[^a-z0-9]/g, "")}`).test(hay);
    });
  });
  if (!brand && tokens.length === 0) return { status: "none", candidates: [], brand, tokens };
  const status = candidates.length === 1 ? "unique" : candidates.length === 0 ? "none" : "ambiguous";
  return { status, candidates, brand, tokens };
}

export interface AmbiguityRow {
  phrase: string;
  matches: number;
  npis: string[];
}

/**
 * For every chain pharmacy, the phrase a patient would naturally type
 * ("<brand> on <street>"), and how many active pharmacy NPIs that phrase matches.
 */
export function ambiguityReport(pharmacies: Pharmacy[]) {
  const phrases = new Map<string, Set<string>>();
  for (const p of pharmacies) {
    const b = brandOf(p);
    const street = streetName(p.address1);
    if (!b || !street) continue;
    const phrase = `${b} on ${street.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\b(Fm|Rm|Us|Ih)\b/g, (m) => m.toUpperCase())}`;
    if (!phrases.has(phrase)) phrases.set(phrase, new Set());
  }
  const rows: AmbiguityRow[] = [];
  for (const phrase of phrases.keys()) {
    const r = resolvePharmacy(phrase, pharmacies);
    rows.push({ phrase, matches: r.candidates.length, npis: r.candidates.map((c) => c.npi) });
  }
  rows.sort((a, b) => b.matches - a.matches || a.phrase.localeCompare(b.phrase));
  const chainStores = pharmacies.filter((p) => brandOf(p) && streetName(p.address1));
  const storesBehindAmbiguous = new Set(rows.filter((r) => r.matches > 1).flatMap((r) => r.npis));
  return {
    pharmacies: pharmacies.length,
    chainStores: chainStores.length,
    phrases: rows.length,
    ambiguousPhrases: rows.filter((r) => r.matches > 1).length,
    chainStoresBehindAmbiguousPhrase: chainStores.filter((p) => storesBehindAmbiguous.has(p.npi)).length,
    brandOnly: Object.fromEntries(
      [...new Set(chainStores.map((p) => brandOf(p)!))].map((b) => [b, chainStores.filter((p) => brandOf(p) === b).length]),
    ) as Record<string, number>,
    rows,
  };
}
