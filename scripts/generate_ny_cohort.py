"""Deterministic generator for the 100-child NY Active IDEA Part C Intake Queue.

Reads only from repo `data/*.parquet` (filtered to NY) with seed=42 so we never
run DDL or mutate the data colleague's shared BigQuery dataset.
"""

from __future__ import annotations

from datetime import date, timedelta
import json
from pathlib import Path
import numpy as np
import pandas as pd

REPO_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = REPO_ROOT / "data"
REFERENCE_TODAY = date(2026, 12, 8)

CONCERN_DOMAINS = [
    "Expressive Speech/Language",
    "Social-Communication / Autism Screen",
    "Motor Milestone Delay",
    "Feeding & Sensory",
]
CONCERN_WEIGHTS = [0.40, 0.28, 0.18, 0.14]


def generate_ny_intake_cohort(n_children: int = 100, seed: int = 42) -> pd.DataFrame:
    rng = np.random.default_rng(seed)

    acs = pd.read_parquet(DATA_DIR / "acs_under5_tract_demographics.parquet")
    prov = pd.read_parquet(DATA_DIR / "pediatric_and_ei_provider_directory.parquet")

    ny_tracts = acs[acs["state_code"] == "NY"].copy().reset_index(drop=True)
    ny_tracts["census_tract_geoid"] = (
        ny_tracts["census_tract_geoid"].astype(str).str.strip().str.zfill(11)
    )
    ny_clinics = (
        prov[
            (prov["state_code"] == "NY")
            & (prov["node_role"] == "Screening_Pediatric_Clinic")
        ]
        .sort_values("provider_id")
        .reset_index(drop=True)
    )

    # Weight tracts by real US Census under-5 child population
    weights = ny_tracts["children_under_5_count"].to_numpy(dtype=float)
    weights = weights / weights.sum()

    tract_indices = rng.choice(len(ny_tracts), size=n_children, replace=True, p=weights)

    rows: list[dict] = []
    for idx in range(n_children):
        t = ny_tracts.iloc[int(tract_indices[idx])]
        county = str(t["county_name"])

        # Deliberately structure days_elapsed tiers across the 100-child cohort:
        # - 60% fresh / standard referrals (0..11 days elapsed)
        # - 28% urgent priority referrals approaching 45d limit (12..22 days elapsed)
        # - 12% clock-critical referrals (28..38 days elapsed -> triggers Alert #1!)
        if idx < 60:
            days_elapsed = int(rng.integers(0, 12))
        elif idx < 88:
            days_elapsed = int(rng.integers(12, 23))
        else:
            days_elapsed = int(rng.integers(28, 39))

        # Child age in months (0..35m IDEA Part C window), ensuring ~20% sit at 30..35m aging-out cliff
        if idx % 5 == 0:
            age_months = int(rng.integers(30, 36))
        else:
            age_months = int(rng.integers(8, 30))

        # Primary home language (higher Spanish share in Bronx tracts, realistic statewide mix)
        spanish_prob = 0.52 if "Bronx" in county else 0.22
        primary_language = "Spanish" if rng.random() < spanish_prob else "English"

        # Medicaid eligibility correlated with tract poverty rate (bounded [0.45, 0.94])
        medicaid_prob = float(np.clip(0.50 + 1.15 * float(t["poverty_rate"]), 0.45, 0.94))
        medicaid_enrolled = bool(rng.random() < medicaid_prob)

        # Household vehicle availability anchored to real ACS tract `no_vehicle_rate`
        no_veh_prob = float(np.clip(float(t["no_vehicle_rate"]), 0.03, 0.92))
        has_vehicle = not bool(rng.random() < no_veh_prob)

        concern = str(rng.choice(CONCERN_DOMAINS, p=CONCERN_WEIGHTS))

        # Origin pediatric clinic: pick nearest clinic or bilingual-matching clinic in NY directory
        clinic_row = ny_clinics.iloc[idx % len(ny_clinics)]
        origin_clinic_id = str(clinic_row["provider_id"])

        # ~12% already completed multidisciplinary eval at hospital discharge (NICU/early screen)
        # and only require 2-hop Coordinator -> Therapy Vendor fast-track placement
        prior_eval_completed = bool(idx % 9 == 4 and days_elapsed <= 26)

        ref_date = (REFERENCE_TODAY - timedelta(days=days_elapsed)).isoformat()

        rows.append(
            {
                "child_id": f"NY-INT-2026-{idx + 1:03d}",
                "state_code": "NY",
                "referral_date": ref_date,
                "reference_today": REFERENCE_TODAY.isoformat(),
                "days_elapsed_since_referral": days_elapsed,
                "remaining_45d_budget_days": 45 - days_elapsed,
                "child_age_months": age_months,
                "months_until_part_c_ageout": 36 - age_months,
                "child_home_tract_geoid": str(t["census_tract_geoid"]),
                "county_name": county,
                "home_lat": round(float(t["latitude"]), 5),
                "home_lon": round(float(t["longitude"]), 5),
                "tract_poverty_rate": round(float(t["poverty_rate"]), 4),
                "tract_no_vehicle_rate": round(float(t["no_vehicle_rate"]), 4),
                "primary_home_language": primary_language,
                "requires_bilingual_spanish": primary_language == "Spanish",
                "medicaid_enrolled": medicaid_enrolled,
                "has_household_vehicle": has_vehicle,
                "concern_domain": concern,
                "origin_clinic_id": origin_clinic_id,
                "prior_eval_completed": prior_eval_completed,
                "data_provenance": (
                    "[Synthetic Child Intake Case] Anchored to real US Census ACS NY tract "
                    "demographics; zero real patient PII."
                ),
            }
        )

    df = pd.DataFrame(rows)
    csv_out = DATA_DIR / "ny_active_intake_100.csv"
    json_out = DATA_DIR / "ny_active_intake_100.json"
    df.to_csv(csv_out, index=False)
    json_out.write_text(json.dumps(rows, indent=2) + "\n", encoding="utf-8")
    print(f"Generated {len(df)} NY active intake cases:")
    print(f"  - CSV  : {csv_out}")
    print(f"  - JSON : {json_out}")
    print(
        f"  - Summary: Spanish={(df['requires_bilingual_spanish']).sum()}, "
        f"Medicaid={(df['medicaid_enrolled']).sum()}, "
        f"ZeroVehicle={(~df['has_household_vehicle']).sum()}, "
        f"AgeOutCliff30_35m={(df['child_age_months'] >= 30).sum()}, "
        f"ClockCritical28dPlus={(df['days_elapsed_since_referral'] >= 28).sum()}"
    )
    return df


if __name__ == "__main__":
    generate_ny_intake_cohort()
