"""Data access. BigQueryBackend runs the GQL traversals; LocalBackend reads parquet for offline dev."""
from __future__ import annotations

import functools
from typing import Protocol

import pandas as pd

from . import queries
from .config import Settings, get_settings

HOP_COLUMNS = [
    "referral_event_id", "case_chain_id", "hop_sequence", "state_code", "child_home_tract_geoid",
    "child_age_months", "concern_domain", "source_provider_id", "target_provider_id",
    "receiving_agency_id", "handoff_reason", "transmission_channel", "handoff_wait_days",
    "dropoff_rate_pct", "referral_date",
]


class Backend(Protocol):
    name: str
    def hops(self) -> pd.DataFrame: ...
    def bounce_attribution(self) -> pd.DataFrame | None: ...
    def providers(self) -> pd.DataFrame: ...
    def tracts(self) -> pd.DataFrame: ...
    def agencies(self) -> pd.DataFrame: ...
    def nsch(self) -> pd.DataFrame: ...


def _normalise_hops(df: pd.DataFrame) -> pd.DataFrame:
    df = df[HOP_COLUMNS].copy()
    df["hop_sequence"] = df["hop_sequence"].astype(int)
    df["handoff_wait_days"] = df["handoff_wait_days"].astype(float)
    df["child_age_months"] = df["child_age_months"].astype(int)
    df["child_home_tract_geoid"] = df["child_home_tract_geoid"].astype(str).str.zfill(11)
    df["referral_date"] = pd.to_datetime(df["referral_date"])
    return df.sort_values(["case_chain_id", "hop_sequence"]).reset_index(drop=True)


class BigQueryBackend:
    """Runs Q1 and Q2 as ISO GQL on BigQuery Graph. Needs the a4i-graph Enterprise reservation."""

    name = "bigquery"

    def __init__(self, settings: Settings):
        from google.cloud import bigquery  # imported lazily so local mode needs no GCP libs

        self.s = settings
        self.client = bigquery.Client(project=settings.project or None)
        self.fmt = dict(project=self.client.project, dataset=settings.dataset, graph=settings.graph,
                        state=settings.state)

    def _q(self, sql: str) -> pd.DataFrame:
        return self.client.query(sql.format(**self.fmt)).to_dataframe()

    @functools.cache
    def hops(self) -> pd.DataFrame:
        episodes = self._q(queries.Q1_CHAIN_EPISODES)
        rows = [hop for hop_list in episodes["hop_list"] for hop in hop_list]
        return _normalise_hops(pd.DataFrame(rows))

    @functools.cache
    def bounce_attribution(self) -> pd.DataFrame:
        return self._q(queries.Q2_BOUNCE_ATTRIBUTION)

    @functools.cache
    def providers(self) -> pd.DataFrame:
        return self._q(queries.PROVIDERS)

    @functools.cache
    def tracts(self) -> pd.DataFrame:
        df = self._q(queries.TRACTS)
        df["census_tract_geoid"] = df["census_tract_geoid"].astype(str).str.zfill(11)
        return df

    @functools.cache
    def agencies(self) -> pd.DataFrame:
        return self._q(queries.AGENCIES)

    @functools.cache
    def nsch(self) -> pd.DataFrame:
        return self._q(queries.NSCH)

    @functools.cache
    def travel_km(self) -> pd.DataFrame:
        """ST_DISTANCE from every referred child's tract to every eval hub (pathway.py falls back to haversine)."""
        return self._q(queries.TRAVEL_KM)


class LocalBackend:
    """Reads the starter parquet files. For offline development and tests only: no graph traversal."""

    name = "local"

    def __init__(self, settings: Settings):
        self.s = settings

    def _read(self, stem: str) -> pd.DataFrame:
        df = pd.read_parquet(self.s.data_dir / f"{stem}.parquet")
        df = df[[c for c in df.columns if not c.endswith("_geom")]]
        return df[df["state_code"] == self.s.state].reset_index(drop=True)

    @functools.cache
    def hops(self) -> pd.DataFrame:
        return _normalise_hops(self._read("deidentified_part_c_referral_logs"))

    def bounce_attribution(self) -> None:
        return None  # analysis computes the same attribution from hops()

    @functools.cache
    def providers(self) -> pd.DataFrame:
        return self._read("pediatric_and_ei_provider_directory")

    @functools.cache
    def tracts(self) -> pd.DataFrame:
        df = self._read("acs_under5_tract_demographics")
        df["census_tract_geoid"] = df["census_tract_geoid"].astype(str).str.zfill(11)
        return df

    @functools.cache
    def agencies(self) -> pd.DataFrame:
        return self._read("idea_part_c_agency_performance")

    @functools.cache
    def nsch(self) -> pd.DataFrame:
        return self._read("nsch_developmental_screening_survey")


@functools.cache
def get_backend() -> Backend:
    s = get_settings()
    return LocalBackend(s) if s.backend == "local" else BigQueryBackend(s)
