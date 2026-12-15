"""Pull the public reference data the app runs on.

- Pharmacies: CMS NPPES NPI Registry API (active pharmacy NPIs in one city).
- Medications: NLM RxNorm (RxNav REST) for each drug on the formulary list,
  with every clinical drug (strength + dose form) and its RxCUI.

Writes data/reference/pharmacies.json and data/reference/medications.json.
Run in CI (GitHub Actions) or anywhere with internet:  python scripts/fetch_reference.py
"""
import json
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "data" / "reference"
UA = {"User-Agent": "closed-loop-clinic reference fetch"}

CITY, STATE = "AUSTIN", "TX"
PHARMACY_TAXONOMIES = [
    "Pharmacy Community/Retail Pharmacy",
    "Pharmacy Clinic Pharmacy",
    "Pharmacy Mail Order Pharmacy",
    "Pharmacy",
]

# Noncontrolled psychiatric maintenance drugs, plus controlled ones the
# renewal path must refuse (schedule from 21 CFR 1308, noted by hand below).
FORMULARY = [
    "sertraline", "escitalopram", "fluoxetine", "citalopram", "paroxetine",
    "venlafaxine", "desvenlafaxine", "duloxetine", "bupropion", "mirtazapine",
    "trazodone", "buspirone", "hydroxyzine", "lamotrigine", "aripiprazole",
    "quetiapine", "lithium carbonate", "prazosin", "propranolol", "vilazodone",
    # controlled (must never auto-renew)
    "alprazolam", "clonazepam", "lorazepam", "methylphenidate",
    "amphetamine", "lisdexamfetamine", "zolpidem",
]
DEA_SCHEDULE = {  # 21 CFR 1308.12 (II) and 1308.14 (IV)
    "alprazolam": "IV", "clonazepam": "IV", "lorazepam": "IV", "zolpidem": "IV",
    "methylphenidate": "II", "amphetamine": "II", "lisdexamfetamine": "II",
}


def get(url: str) -> dict:
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except Exception as e:  # noqa: BLE001
            if attempt == 4:
                raise
            print(f"retry {url}: {e}", file=sys.stderr)
            time.sleep(2 * (attempt + 1))
    raise RuntimeError("unreachable")


def fetch_pharmacies() -> list[dict]:
    seen: dict[str, dict] = {}
    for tax in PHARMACY_TAXONOMIES:
        skip = 0
        while skip <= 1000:
            q = urllib.parse.urlencode({
                "version": "2.1", "enumeration_type": "NPI-2",
                "taxonomy_description": tax, "city": CITY, "state": STATE,
                "limit": 200, "skip": skip,
            })
            data = get(f"https://npiregistry.cms.hhs.gov/api/?{q}")
            results = data.get("results") or []
            for r in results:
                npi = str(r["number"])
                if npi in seen:
                    continue
                basic = r.get("basic", {})
                loc = next((a for a in r.get("addresses", []) if a.get("address_purpose") == "LOCATION"), None)
                if not loc:
                    continue
                taxes = r.get("taxonomies", [])
                primary = next((t for t in taxes if t.get("primary")), taxes[0] if taxes else {})
                seen[npi] = {
                    "npi": npi,
                    "name": basic.get("organization_name", ""),
                    "dba": next((o.get("organization_name") for o in r.get("other_names", []) if o.get("organization_name")), None),
                    "address1": loc.get("address_1", ""),
                    "address2": loc.get("address_2", ""),
                    "city": loc.get("city", ""),
                    "state": loc.get("state", ""),
                    "zip": (loc.get("postal_code") or "")[:5],
                    "phone": loc.get("telephone_number", ""),
                    "taxonomy": primary.get("desc", ""),
                    "status": basic.get("status", ""),
                    "last_updated": basic.get("last_updated", ""),
                }
            if len(results) < 200:
                break
            skip += 200
            time.sleep(0.3)
    rows = sorted(seen.values(), key=lambda p: (p["name"], p["address1"]))
    return rows


def fetch_medications() -> list[dict]:
    out = []
    for name in FORMULARY:
        ing = get(f"https://rxnav.nlm.nih.gov/REST/rxcui.json?{urllib.parse.urlencode({'name': name, 'search': 2})}")
        ids = (ing.get("idGroup") or {}).get("rxnormId") or []
        drugs = get(f"https://rxnav.nlm.nih.gov/REST/drugs.json?{urllib.parse.urlencode({'name': name})}")
        products = []
        for grp in (drugs.get("drugGroup") or {}).get("conceptGroup") or []:
            if grp.get("tty") != "SCD":
                continue
            for c in grp.get("conceptProperties") or []:
                products.append({"rxcui": c["rxcui"], "name": c["name"]})
        out.append({
            "ingredient": name,
            "ingredient_rxcui": ids[0] if ids else None,
            "dea_schedule": DEA_SCHEDULE.get(name),
            "clinical_drugs": sorted(products, key=lambda p: p["name"]),
        })
        time.sleep(0.2)
    return out


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    meds = fetch_medications()
    pharm = fetch_pharmacies()
    stamp = time.strftime("%Y-%m-%d")
    (OUT / "medications.json").write_text(json.dumps({
        "source": "NLM RxNorm via RxNav REST (rxnav.nlm.nih.gov), clinical drugs (TTY=SCD)",
        "fetched": stamp, "drugs": meds}, indent=1))
    (OUT / "pharmacies.json").write_text(json.dumps({
        "source": f"CMS NPPES NPI Registry API, pharmacy taxonomies, {CITY.title()} {STATE}",
        "fetched": stamp, "pharmacies": pharm}, indent=1))
    print(f"{len(meds)} drugs, {sum(len(m['clinical_drugs']) for m in meds)} clinical drugs, {len(pharm)} pharmacies")


if __name__ == "__main__":
    main()
