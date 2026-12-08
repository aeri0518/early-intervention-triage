"""Read-only data loader and intake profiling helpers for NY Early Intervention Triage.

Strictly read-only: NEVER executes BigQuery DDL/DML so we never collide with the
data colleague's BigQuery workspace.
"""

from __future__ import annotations

from datetime import date, timedelta
import functools
import json
import logging
import os
from typing import Any

import pandas as pd
from google.adk.tools.tool_context import ToolContext

from ..config import (
    BQ_LOCATION,
    COHORT_JSON_PATH,
    DATA_DIR,
    DATASET,
    MAX_LOCAL_KM_NO_VEHICLE,
    MAX_LOCAL_KM_WITH_VEHICLE,
    MAX_TRANSIT_MIN_NO_VEHICLE,
    PART_C_AGE_OUT_MONTHS,
    PROJECT_ID,
    STATE_CODE,
    STATUTORY_IFSP_LIMIT_DAYS,
)

logger = logging.getLogger(__name__)


@functools.lru_cache(maxsize=8)
def load_state_table(table_name: str, prefer_bigquery: bool = True) -> pd.DataFrame:
    """Loads one of the 5 starter tables for NY (read-only BigQuery with Parquet fallback)."""
    allowed = {
        "acs_under5_tract_demographics",
        "nsch_developmental_screening_survey",
        "idea_part_c_agency_performance",
        "pediatric_and_ei_provider_directory",
        "deidentified_part_c_referral_logs",
    }
    if table_name not in allowed:
        raise ValueError(f"Unsupported table_name={table_name!r}")

    use_bq = prefer_bigquery and os.getenv("A4I_OFFLINE_PARQUET", "0") != "1"
    if use_bq:
        try:
            from google.api_core import retry as api_retry
            from google.cloud import bigquery

            client = bigquery.Client(project=PROJECT_ID, location=BQ_LOCATION)
            # Exclude GEOGRAPHY columns in pandas SELECT so WKT/db-dtypes never slows bulk reads;
            # scalar latitude & longitude are already present on tracts, agencies, and providers.
            exclude_clause = ""
            if table_name == "acs_under5_tract_demographics":
                exclude_clause = "EXCEPT (tract_geom)"
            elif table_name == "idea_part_c_agency_performance":
                exclude_clause = "EXCEPT (intake_geom)"
            elif table_name == "pediatric_and_ei_provider_directory":
                exclude_clause = "EXCEPT (provider_geom)"

            sql = (
                f"SELECT * {exclude_clause} "
                f"FROM `{PROJECT_ID}.{DATASET}.{table_name}` "
                f"WHERE state_code = @state_code"
            )
            job_config = bigquery.QueryJobConfig(
                query_parameters=[
                    bigquery.ScalarQueryParameter("state_code", "STRING", STATE_CODE)
                ]
            )
            fast_retry = api_retry.Retry(deadline=6.0)
            df = (
                client.query(sql, job_config=job_config, retry=fast_retry, timeout=6.0)
                .result(timeout=6.0, retry=fast_retry)
                .to_dataframe()
            )
            if not df.empty:
                return _normalize_keys(df, table_name)
        except Exception as exc:  # noqa: BLE001
            logger.warning(
                "Read-only BigQuery fetch for %s fell back to local Parquet (%s: %s)",
                table_name,
                type(exc).__name__,
                exc,
            )

    parquet_path = DATA_DIR / f"{table_name}.parquet"
    df = pd.read_parquet(parquet_path)
    df = df[df["state_code"] == STATE_CODE].copy().reset_index(drop=True)
    for gcol in ("tract_geom", "intake_geom", "provider_geom"):
        if gcol in df.columns:
            df = df.drop(columns=[gcol])
    return _normalize_keys(df, table_name)


def _normalize_keys(df: pd.DataFrame, table_name: str) -> pd.DataFrame:
    df = df.copy()
    if "census_tract_geoid" in df.columns:
        df["census_tract_geoid"] = (
            df["census_tract_geoid"].astype(str).str.strip().str.zfill(11)
        )
    if "child_home_tract_geoid" in df.columns:
        df["child_home_tract_geoid"] = (
            df["child_home_tract_geoid"].astype(str).str.strip().str.zfill(11)
        )
    if "county_fips" in df.columns:
        df["county_fips"] = df["county_fips"].astype(str).str.strip().str.zfill(5)
    return df


def get_data_trap_diagnostics() -> dict[str, Any]:
    """Documents the two mandatory data traps checked during intake validation."""
    acs = load_state_table("acs_under5_tract_demographics")
    nsch = load_state_table("nsch_developmental_screening_survey")

    zero_lep_rows = int((acs["limited_english_rate"] == 0).sum())
    non_eng = nsch[
        nsch["primary_home_language"].str.contains("Non-English", case=False, na=False)
    ]
    eng = nsch[
        nsch["primary_home_language"].str.contains("^English", case=False, na=False)
    ]
    return {
        "acs_limited_english_rate_trap": {
            "total_tracts": int(len(acs)),
            "zero_value_tracts": zero_lep_rows,
            "all_zero_confirmed": zero_lep_rows == len(acs),
            "handling_rule": (
                "ACS limited_english_rate is 0.0 across all 89 NY tracts; excluded from "
                "all priority formulas and ML features. Using child primary_home_language, "
                "provider bilingual_services_listed, and statewide NSCH language strata instead."
            ),
        },
        "nsch_statewide_grain_trap": {
            "rows_in_state": int(len(nsch)),
            "geographic_levels": sorted(nsch["geographic_level"].unique().tolist()),
            "english_primary_screening_pct": (
                round(float(eng["standardized_screening_rate_pct"].mean()), 1)
                if not eng.empty
                else None
            ),
            "non_english_primary_screening_pct": (
                round(float(non_eng["standardized_screening_rate_pct"].mean()), 1)
                if not non_eng.empty
                else None
            ),
            "handling_rule": (
                "NSCH has 6 Statewide strata per state; never joined directly on state_code "
                "to census tracts (prevents 6x fan-out and ecological fallacy)."
            ),
        },
    }


def normalize_single_child_case(
    child_age_months: int = 22,
    child_home_tract_geoid: str = "36005005100",
    primary_home_language: str = "Spanish",
    medicaid_enrolled: bool = True,
    has_household_vehicle: bool = False,
    concern_domain: str = "Expressive Speech/Language",
    days_elapsed_since_referral: int = 6,
    origin_clinic_id: str | None = None,
    prior_eval_completed: bool = False,
    child_id: str = "NY-CASE-LIVE-001",
    referral_date: str | None = None,
) -> dict[str, Any]:
    """Enriches a single child referral with NY Census tract context (excluding audit_*!)."""
    acs = load_state_table("acs_under5_tract_demographics")
    prov = load_state_table("pediatric_and_ei_provider_directory")

    tract_str = str(child_home_tract_geoid).strip().zfill(11)
    matched = acs[acs["census_tract_geoid"] == tract_str]
    if matched.empty:
        # Fallback to highest under-5 Bronx tract if user gave a shorthand/partial tract
        matched = acs.sort_values("children_under_5_count", ascending=False).head(1)
        tract_note = (
            f"Requested tract '{child_home_tract_geoid}' not in 89 NY starter tracts; "
            f"anchored to NY tract {matched.iloc[0]['census_tract_geoid']} ({matched.iloc[0]['county_name']})."
        )
    else:
        tract_note = f"Matched real US Census NY tract {tract_str}."

    t = matched.iloc[0]
    clinics = prov[prov["node_role"] == "Screening_Pediatric_Clinic"].copy()
    if origin_clinic_id and origin_clinic_id in set(clinics["provider_id"]):
        chosen_clinic = origin_clinic_id
    else:
        # Pick nearest clinic (preferring bilingual clinic if Spanish-speaking)
        requires_es = primary_home_language.strip().lower() != "english"
        cand_clinics = clinics[clinics["bilingual_services_listed"]] if requires_es else clinics
        if cand_clinics.empty:
            cand_clinics = clinics
        dists = (cand_clinics["latitude"] - float(t["latitude"])) ** 2 + (
            cand_clinics["longitude"] - float(t["longitude"])
        ) ** 2
        chosen_clinic = str(cand_clinics.loc[dists.idxmin(), "provider_id"])

    ref_today = date(2026, 12, 8)
    days_elapsed = max(0, int(days_elapsed_since_referral))
    ref_dt = referral_date or (ref_today - timedelta(days=days_elapsed)).isoformat()

    return {
        "child_id": child_id,
        "state_code": STATE_CODE,
        "referral_date": ref_dt,
        "reference_today": ref_today.isoformat(),
        "days_elapsed_since_referral": days_elapsed,
        "remaining_45d_budget_days": STATUTORY_IFSP_LIMIT_DAYS - days_elapsed,
        "child_age_months": int(np_clip_int(child_age_months, 0, 35)),
        "months_until_part_c_ageout": PART_C_AGE_OUT_MONTHS - int(np_clip_int(child_age_months, 0, 35)),
        "child_home_tract_geoid": str(t["census_tract_geoid"]),
        "county_name": str(t["county_name"]),
        "home_lat": round(float(t["latitude"]), 5),
        "home_lon": round(float(t["longitude"]), 5),
        "tract_poverty_rate": round(float(t["poverty_rate"]), 4),
        "tract_no_vehicle_rate": round(float(t["no_vehicle_rate"]), 4),
        "primary_home_language": primary_home_language,
        "requires_bilingual_spanish": primary_home_language.strip().lower() != "english",
        "medicaid_enrolled": bool(medicaid_enrolled),
        "has_household_vehicle": bool(has_household_vehicle),
        "concern_domain": concern_domain,
        "origin_clinic_id": chosen_clinic,
        "prior_eval_completed": bool(prior_eval_completed),
        "tract_resolution_note": tract_note,
        "local_travel_cutoff_km": (
            MAX_LOCAL_KM_WITH_VEHICLE if has_household_vehicle else MAX_LOCAL_KM_NO_VEHICLE
        ),
        "max_transit_minutes_cutoff": (
            None if has_household_vehicle else MAX_TRANSIT_MIN_NO_VEHICLE
        ),
        "data_provenance": (
            "[Synthetic Child Case + Real ACS Census Tract] Providers/referrals are 100% [Synthetic]."
        ),
    }


def np_clip_int(val: int, low: int, high: int) -> int:
    return max(low, min(high, int(val)))


def profile_single_child_intake(
    child_age_months: int = 22,
    child_home_tract_geoid: str = "36005005100",
    primary_home_language: str = "Spanish",
    medicaid_enrolled: bool = True,
    has_household_vehicle: bool = False,
    concern_domain: str = "Expressive Speech/Language",
    days_elapsed_since_referral: int = 6,
    origin_clinic_id: str = "",
    prior_eval_completed: bool = False,
    tool_context: ToolContext | None = None,
) -> dict[str, Any]:
    """ADK FunctionTool: Profiles a single toddler referral and stores intake_context in session state."""
    case = normalize_single_child_case(
        child_age_months=child_age_months,
        child_home_tract_geoid=child_home_tract_geoid,
        primary_home_language=primary_home_language,
        medicaid_enrolled=medicaid_enrolled,
        has_household_vehicle=has_household_vehicle,
        concern_domain=concern_domain,
        days_elapsed_since_referral=days_elapsed_since_referral,
        origin_clinic_id=origin_clinic_id or None,
        prior_eval_completed=prior_eval_completed,
    )
    agencies = load_state_table("idea_part_c_agency_performance")
    agency_summary = []
    for _, row in agencies.iterrows():
        evals = max(1, int(row["evaluations_completed_count"]))
        timely_pct = round(float(row["initial_ifsp_within_45_days_count"]) / evals * 100.0, 1)
        agency_summary.append(
            {
                "agency_id": str(row["agency_id"]),
                "synthetic_agency_name": str(row["synthetic_agency_name"]),
                "served_counties": str(row["served_counties"]),
                "timely_45d_ifsp_pct": timely_pct,
                "capacity_delays": int(row["ifsp_delayed_capacity_count"]),
                "family_delays": int(row["ifsp_delayed_family_count"]),
            }
        )

    payload = {
        "mode": "single",
        "cohort_size": 1,
        "cases": [case],
        "data_trap_diagnostics": get_data_trap_diagnostics(),
        "regional_part_c_agencies": agency_summary,
    }
    if tool_context is not None:
        tool_context.state["intake_context_data"] = payload
    return payload


def fetch_latest_referral_queue(
    limit: int = 100,
    filter_county: str = "",
    only_spanish: bool = False,
    child_id: str = "",
) -> tuple[list[dict[str, Any]], str, str]:
    """Automatically pulls the latest `run_date` partition from BigQuery `active_child_referrals_queue`.

    Returns: `(cases, latest_run_date_iso, source_label)`
    """
    use_bq = os.getenv("A4I_OFFLINE_PARQUET", "0") != "1"
    if use_bq:
        try:
            from google.api_core import retry as api_retry
            from google.cloud import bigquery

            client = bigquery.Client(project=PROJECT_ID, location=BQ_LOCATION)
            sql = f"""
            WITH latest_part AS (
              SELECT MAX(run_date) AS latest_run_date
              FROM `{PROJECT_ID}.{DATASET}.active_child_referrals_queue`
              WHERE state_code = @state_code
            )
            SELECT q.*
            FROM `{PROJECT_ID}.{DATASET}.active_child_referrals_queue` AS q
            INNER JOIN latest_part AS lp
              ON q.run_date = lp.latest_run_date
            WHERE q.state_code = @state_code
              AND (@child_id = '' OR UPPER(q.child_id) = UPPER(@child_id))
            ORDER BY q.days_elapsed_since_referral DESC, q.child_age_months DESC, q.child_id ASC
            """
            cfg = bigquery.QueryJobConfig(
                query_parameters=[
                    bigquery.ScalarQueryParameter("state_code", "STRING", STATE_CODE),
                    bigquery.ScalarQueryParameter("child_id", "STRING", child_id.strip()),
                ]
            )
            fast_retry = api_retry.Retry(deadline=10.0)
            df = (
                client.query(sql, job_config=cfg, retry=fast_retry, timeout=10.0)
                .result(timeout=10.0, retry=fast_retry)
                .to_dataframe()
            )
            if not df.empty:
                latest_run_date = str(df["run_date"].iloc[0])
                records: list[dict[str, Any]] = []
                for _, r in df.iterrows():
                    records.append(
                        {
                            "run_date": str(r["run_date"]),
                            "child_id": str(r["child_id"]),
                            "state_code": str(r["state_code"]),
                            "referral_date": str(r["referral_date"]),
                            "reference_today": str(r["run_date"]),
                            "days_elapsed_since_referral": int(r["days_elapsed_since_referral"]),
                            "remaining_45d_budget_days": int(r["remaining_45d_budget_days"]),
                            "child_age_months": int(r["child_age_months"]),
                            "months_until_part_c_ageout": int(r["months_until_part_c_ageout"]),
                            "child_home_tract_geoid": str(r["child_home_tract_geoid"]).zfill(11),
                            "county_name": str(r["county_name"]),
                            "home_lat": float(r["home_lat"]),
                            "home_lon": float(r["home_lon"]),
                            "tract_poverty_rate": float(r["tract_poverty_rate"]),
                            "tract_no_vehicle_rate": float(r["tract_no_vehicle_rate"]),
                            "primary_home_language": str(r["primary_home_language"]),
                            "requires_bilingual_spanish": bool(r["requires_bilingual_spanish"]),
                            "medicaid_enrolled": bool(r["medicaid_enrolled"]),
                            "has_household_vehicle": bool(r["has_household_vehicle"]),
                            "concern_domain": str(r["concern_domain"]),
                            "origin_clinic_id": str(r["origin_clinic_id"]),
                            "prior_eval_completed": bool(r["prior_eval_completed"]),
                            "data_provenance": str(r["data_provenance"]),
                        }
                    )
                if filter_county.strip():
                    fc = filter_county.strip().lower()
                    records = [c for c in records if fc in c["county_name"].lower()]
                if only_spanish:
                    records = [c for c in records if c["requires_bilingual_spanish"]]
                if not child_id.strip():
                    records = records[: max(1, min(int(limit), len(records)))]
                return records, latest_run_date, "bigquery_partitioned_active_child_referrals_queue"
        except Exception as exc:  # noqa: BLE001
            logger.warning("BigQuery active_child_referrals_queue lookup fell back to local JSON: %s", exc)

    raw = json.loads(COHORT_JSON_PATH.read_text(encoding="utf-8"))
    cases = list(raw)
    if child_id.strip():
        cid_u = child_id.strip().upper()
        cases = [c for c in cases if str(c["child_id"]).upper() == cid_u]
    if filter_county.strip():
        fc = filter_county.strip().lower()
        cases = [c for c in cases if fc in c["county_name"].lower()]
    if only_spanish:
        cases = [c for c in cases if c["requires_bilingual_spanish"]]
    if not child_id.strip():
        cases = cases[: max(1, min(int(limit), len(cases)))]
    latest_dt = str(cases[0].get("reference_today", "2026-12-08")) if cases else "2026-12-08"
    return cases, latest_dt, "local_json_fallback"


def get_child_from_latest_queue_tool(
    child_id: str,
    tool_context: ToolContext | None = None,
) -> dict[str, Any]:
    """ADK FunctionTool: Fetches a specific child's latest `run_date` record from BigQuery queue."""
    cases, latest_run_date, source = fetch_latest_referral_queue(child_id=child_id)
    if not cases:
        return {
            "found": False,
            "child_id": child_id,
            "latest_run_date": latest_run_date,
            "error": f"No active referral found for child_id='{child_id}' in latest partition ({latest_run_date}).",
        }
    case = cases[0]
    payload = {
        "found": True,
        "mode": "single",
        "latest_run_date": latest_run_date,
        "data_source": source,
        "cohort_size": 1,
        "cases": [case],
        "data_trap_diagnostics": get_data_trap_diagnostics(),
    }
    if tool_context is not None:
        tool_context.state["intake_context_data"] = payload
    return payload


def load_ny_intake_cohort_tool(
    limit: int = 100,
    filter_county: str = "",
    only_spanish: bool = False,
    tool_context: ToolContext | None = None,
) -> dict[str, Any]:
    """ADK FunctionTool: Loads today's latest `run_date` partition from `active_child_referrals_queue`."""
    cases, latest_run_date, source = fetch_latest_referral_queue(
        limit=limit,
        filter_county=filter_county,
        only_spanish=only_spanish,
    )

    payload = {
        "mode": "cohort",
        "latest_run_date": latest_run_date,
        "data_source": source,
        "cohort_size": len(cases),
        "summary": {
            "total_children": len(cases),
            "spanish_bilingual_needed": sum(1 for c in cases if c["requires_bilingual_spanish"]),
            "medicaid_enrolled": sum(1 for c in cases if c["medicaid_enrolled"]),
            "zero_vehicle_households": sum(1 for c in cases if not c["has_household_vehicle"]),
            "aging_out_30_to_35m": sum(1 for c in cases if c["child_age_months"] >= 30),
            "clock_urgent_14_to_27d": sum(
                1 for c in cases if 14 <= c["days_elapsed_since_referral"] < 28
            ),
            "clock_critical_28d_plus": sum(
                1 for c in cases if c["days_elapsed_since_referral"] >= 28
            ),
            "counties_represented": sorted({c["county_name"] for c in cases}),
        },
        "data_trap_diagnostics": get_data_trap_diagnostics(),
        "sample_top_10_urgent_children": [
            {
                "child_id": c["child_id"],
                "county_name": c["county_name"],
                "child_age_months": c["child_age_months"],
                "days_elapsed_since_referral": c["days_elapsed_since_referral"],
                "remaining_45d_budget_days": c["remaining_45d_budget_days"],
                "primary_home_language": c["primary_home_language"],
                "medicaid_enrolled": c["medicaid_enrolled"],
                "has_household_vehicle": c["has_household_vehicle"],
                "concern_domain": c["concern_domain"],
            }
            for c in cases[:10]
        ],
    }
    if tool_context is not None:
        tool_context.state["intake_context_data"] = {
            **payload,
            "cases": cases,
        }
    return payload
