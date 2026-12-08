"""Idempotent daily partition loader for `a4i_early_intervention.active_child_referrals_queue`.

Loads the 100-child NY active referral queue into the `run_date`-partitioned BigQuery table
using partition decorator `$YYYYMMDD` with `WRITE_TRUNCATE` so each day's snapshot lands
cleanly without duplicating rows or overwriting prior days' partitions.
"""

from __future__ import annotations

import argparse
from datetime import date
import json
from pathlib import Path

import pandas as pd
from google.cloud import bigquery

from agent.today_referral.config import BQ_LOCATION, COHORT_JSON_PATH, DATASET, PROJECT_ID

QUEUE_TABLE = f"{PROJECT_ID}.{DATASET}.active_child_referrals_queue"


def ingest_daily_partition(run_date_str: str | None = None) -> int:
    run_dt = date.fromisoformat(run_date_str) if run_date_str else date(2026, 12, 8)
    partition_suffix = run_dt.strftime("%Y%m%d")

    raw = json.loads(Path(COHORT_JSON_PATH).read_text(encoding="utf-8"))
    rows = []
    for r in raw:
        rows.append(
            {
                "run_date": run_dt,
                "child_id": str(r["child_id"]),
                "state_code": str(r["state_code"]),
                "referral_date": date.fromisoformat(str(r["referral_date"])),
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

    df = pd.DataFrame(rows)
    client = bigquery.Client(project=PROJECT_ID, location=BQ_LOCATION)
    target_partition = f"{QUEUE_TABLE}${partition_suffix}"

    job_config = bigquery.LoadJobConfig(
        write_disposition=bigquery.WriteDisposition.WRITE_TRUNCATE,
        schema=[
            bigquery.SchemaField("run_date", "DATE", mode="REQUIRED"),
            bigquery.SchemaField("child_id", "STRING", mode="REQUIRED"),
            bigquery.SchemaField("state_code", "STRING", mode="REQUIRED"),
            bigquery.SchemaField("referral_date", "DATE", mode="REQUIRED"),
            bigquery.SchemaField("days_elapsed_since_referral", "INT64", mode="REQUIRED"),
            bigquery.SchemaField("remaining_45d_budget_days", "INT64", mode="REQUIRED"),
            bigquery.SchemaField("child_age_months", "INT64", mode="REQUIRED"),
            bigquery.SchemaField("months_until_part_c_ageout", "INT64", mode="REQUIRED"),
            bigquery.SchemaField("child_home_tract_geoid", "STRING", mode="REQUIRED"),
            bigquery.SchemaField("county_name", "STRING", mode="REQUIRED"),
            bigquery.SchemaField("home_lat", "FLOAT64", mode="REQUIRED"),
            bigquery.SchemaField("home_lon", "FLOAT64", mode="REQUIRED"),
            bigquery.SchemaField("tract_poverty_rate", "FLOAT64", mode="REQUIRED"),
            bigquery.SchemaField("tract_no_vehicle_rate", "FLOAT64", mode="REQUIRED"),
            bigquery.SchemaField("primary_home_language", "STRING", mode="REQUIRED"),
            bigquery.SchemaField("requires_bilingual_spanish", "BOOL", mode="REQUIRED"),
            bigquery.SchemaField("medicaid_enrolled", "BOOL", mode="REQUIRED"),
            bigquery.SchemaField("has_household_vehicle", "BOOL", mode="REQUIRED"),
            bigquery.SchemaField("concern_domain", "STRING", mode="REQUIRED"),
            bigquery.SchemaField("origin_clinic_id", "STRING", mode="REQUIRED"),
            bigquery.SchemaField("prior_eval_completed", "BOOL", mode="REQUIRED"),
            bigquery.SchemaField("data_provenance", "STRING", mode="REQUIRED"),
        ],
    )
    job = client.load_table_from_dataframe(df, target_partition, job_config=job_config)
    job.result()

    verify_sql = f"""
    SELECT run_date, COUNT(*) AS rows_in_partition
    FROM `{QUEUE_TABLE}`
    WHERE run_date = DATE '{run_dt.isoformat()}'
    GROUP BY run_date
    """
    res = list(client.query(verify_sql).result())
    loaded = int(res[0].rows_in_partition) if res else 0
    print(f"Ingested {loaded} rows into {target_partition}")
    return loaded


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Ingest daily NY child referral queue partition")
    parser.add_argument("--run-date", default="2026-12-08", help="Partition date YYYY-MM-DD")
    args = parser.parse_args()
    ingest_daily_partition(args.run_date)
