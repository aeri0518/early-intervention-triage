"""Google Maps Routes / MCP travel distance & Alert #2 local cutoff evaluation."""

from __future__ import annotations

import logging
import math
from typing import Any

import httpx
from google.adk.tools.tool_context import ToolContext

from ..config import (
    GOOGLE_MAPS_API_KEY,
    MAX_LOCAL_KM_NO_VEHICLE,
    MAX_LOCAL_KM_WITH_VEHICLE,
    MAX_TRANSIT_MIN_NO_VEHICLE,
)
from .data_loader import load_state_table

logger = logging.getLogger(__name__)


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in kilometers (matches BigQuery ST_DISTANCE spherical earth)."""
    r_earth = 6371.0088
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = (
        math.sin(dphi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2.0) ** 2
    )
    return 2.0 * r_earth * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def estimate_travel_metrics(
    home_lat: float,
    home_lon: float,
    prov_lat: float,
    prov_lon: float,
    has_household_vehicle: bool,
    county_name: str = "",
) -> dict[str, Any]:
    """Fast deterministic travel estimate calibrated to urban Bronx transit vs. upstate NY roads."""
    straight_km = haversine_km(home_lat, home_lon, prov_lat, prov_lon)
    # Road network tortuosity factor (~1.27x straight-line geodesic distance)
    road_km = round(straight_km * 1.27, 2)
    is_urban_bronx = "bronx" in county_name.lower() and straight_km < 25.0

    # Driving duration
    drive_speed_kmh = 26.0 if is_urban_bronx else 58.0
    drive_minutes = round((road_km / drive_speed_kmh) * 60.0 + 4.0, 1)

    # Public transit duration (MTA bus/subway in Bronx vs. sparse inter-county bus upstate)
    if straight_km <= 20.0 and is_urban_bronx:
        transit_minutes = round((road_km / 14.5) * 60.0 + 10.0, 1)
    elif straight_km <= 35.0:
        transit_minutes = round((road_km / 18.0) * 60.0 + 18.0, 1)
    else:
        # Inter-county rural bus transfers
        transit_minutes = round((road_km / 32.0) * 60.0 + 45.0, 1)

    if has_household_vehicle:
        locally_feasible = road_km <= MAX_LOCAL_KM_WITH_VEHICLE
        cutoff_reason = (
            None
            if locally_feasible
            else f"Road distance {road_km} km exceeds {MAX_LOCAL_KM_WITH_VEHICLE} km household-vehicle local limit"
        )
    else:
        locally_feasible = (
            road_km <= MAX_LOCAL_KM_NO_VEHICLE
            and transit_minutes <= MAX_TRANSIT_MIN_NO_VEHICLE
        )
        if not locally_feasible:
            reasons = []
            if road_km > MAX_LOCAL_KM_NO_VEHICLE:
                reasons.append(
                    f"distance {road_km} km exceeds {MAX_LOCAL_KM_NO_VEHICLE} km zero-vehicle limit"
                )
            if transit_minutes > MAX_TRANSIT_MIN_NO_VEHICLE:
                reasons.append(
                    f"estimated transit {transit_minutes} min exceeds {MAX_TRANSIT_MIN_NO_VEHICLE} min zero-vehicle limit"
                )
            cutoff_reason = "Zero-vehicle household barrier: " + " & ".join(reasons)
        else:
            cutoff_reason = None

    return {
        "geodesic_km": round(straight_km, 2),
        "estimated_road_km": road_km,
        "estimated_drive_minutes": drive_minutes,
        "estimated_transit_minutes": transit_minutes,
        "locally_feasible": locally_feasible,
        "travel_barrier_reason": cutoff_reason,
    }


def query_live_google_maps_route(
    origin_lat: float,
    origin_lon: float,
    dest_lat: float,
    dest_lon: float,
    travel_mode: str = "TRANSIT",
) -> dict[str, Any] | None:
    """Queries Google Maps Platform Routes API v2 using GOOGLE_MAPS_API_KEY when available."""
    if not GOOGLE_MAPS_API_KEY:
        return None
    mode = travel_mode.upper()
    if mode not in {"DRIVE", "TRANSIT", "WALK"}:
        mode = "DRIVE"
    url = "https://routes.googleapis.com/directions/v2:computeRoutes"
    headers = {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": GOOGLE_MAPS_API_KEY,
        "X-Goog-FieldMask": "routes.distanceMeters,routes.duration",
    }
    body = {
        "origin": {
            "location": {"latLng": {"latitude": origin_lat, "longitude": origin_lon}}
        },
        "destination": {
            "location": {"latLng": {"latitude": dest_lat, "longitude": dest_lon}}
        },
        "travelMode": mode,
    }
    try:
        with httpx.Client(timeout=6.0) as client:
            resp = client.post(url, headers=headers, json=body)
            if resp.status_code == 200:
                data = resp.json()
                routes = data.get("routes") or []
                if routes:
                    r0 = routes[0]
                    dist_km = round(float(r0.get("distanceMeters", 0)) / 1000.0, 2)
                    dur_raw = str(r0.get("duration", "0s")).rstrip("s")
                    dur_min = round(float(dur_raw) / 60.0, 1)
                    return {
                        "source": "google_maps_routes_api_v2",
                        "travel_mode": mode,
                        "road_km": dist_km,
                        "duration_minutes": dur_min,
                    }
    except Exception as exc:  # noqa: BLE001
        logger.debug("Live Google Maps Routes call skipped (%s)", exc)
    return None


def evaluate_child_travel_to_providers(
    child_home_tract_geoid: str = "36005005100",
    has_household_vehicle: bool = False,
    requires_bilingual_spanish: bool = True,
    medicaid_enrolled: bool = True,
    tool_context: ToolContext | None = None,
) -> dict[str, Any]:
    """ADK FunctionTool: Computes travel feasibility & live Maps check from home tract to NY hubs."""
    acs = load_state_table("acs_under5_tract_demographics")
    prov = load_state_table("pediatric_and_ei_provider_directory")

    tract_str = str(child_home_tract_geoid).strip().zfill(11)
    t_match = acs[acs["census_tract_geoid"] == tract_str]
    if t_match.empty:
        t_match = acs.head(1)
    t = t_match.iloc[0]
    home_lat, home_lon = float(t["latitude"]), float(t["longitude"])
    county = str(t["county_name"])

    eval_hubs = []
    therapy_vendors = []

    for _, p in prov.iterrows():
        role = str(p["node_role"])
        if role not in {"Multidisciplinary_Eval_Hub", "EI_Therapy_Vendor"}:
            continue
        metrics = estimate_travel_metrics(
            home_lat,
            home_lon,
            float(p["latitude"]),
            float(p["longitude"]),
            has_household_vehicle=has_household_vehicle,
            county_name=county,
        )
        eligible = (
            bool(p["part_c_vendor_enrolled"])
            and (not medicaid_enrolled or bool(p["accepts_medicaid"]))
            and (not requires_bilingual_spanish or bool(p["bilingual_services_listed"]))
        )
        entry = {
            "provider_id": str(p["provider_id"]),
            "synthetic_organization_name": str(p["synthetic_organization_name"]),
            "node_role": role,
            "provider_county": str(p["county_name"]),
            "accepts_medicaid": bool(p["accepts_medicaid"]),
            "bilingual_services_listed": bool(p["bilingual_services_listed"]),
            "part_c_vendor_enrolled": bool(p["part_c_vendor_enrolled"]),
            "capability_eligible": eligible,
            "active_waitlist_count": int(p["active_waitlist_count"]),
            "monthly_slot_capacity": int(p["monthly_slot_capacity"]),
            **metrics,
        }
        if role == "Multidisciplinary_Eval_Hub":
            eval_hubs.append(entry)
        else:
            therapy_vendors.append(entry)

    eval_hubs.sort(key=lambda x: x["estimated_road_km"])
    therapy_vendors.sort(key=lambda x: x["estimated_road_km"])

    # Enrich closest eligible Eval Hub with live Google Maps Routes API v2 if key configured
    live_maps_check = None
    eligible_hubs = [h for h in eval_hubs if h["capability_eligible"]]
    if eligible_hubs:
        nearest = eligible_hubs[0]
        p_row = prov[prov["provider_id"] == nearest["provider_id"]].iloc[0]
        mode = "DRIVE" if has_household_vehicle else "TRANSIT"
        live_maps_check = query_live_google_maps_route(
            home_lat, home_lon, float(p_row["latitude"]), float(p_row["longitude"]), mode
        )

    summary = {
        "child_home_tract_geoid": str(t["census_tract_geoid"]),
        "home_county": county,
        "has_household_vehicle": has_household_vehicle,
        "applied_cutoff_rule": (
            f"<= {MAX_LOCAL_KM_WITH_VEHICLE} km driving"
            if has_household_vehicle
            else f"<= {MAX_LOCAL_KM_NO_VEHICLE} km AND <= {MAX_TRANSIT_MIN_NO_VEHICLE} min public transit"
        ),
        "local_eligible_eval_hubs_count": sum(
            1 for h in eval_hubs if h["capability_eligible"] and h["locally_feasible"]
        ),
        "local_eligible_therapy_vendors_count": sum(
            1 for v in therapy_vendors if v["capability_eligible"] and v["locally_feasible"]
        ),
        "live_google_maps_route_check": live_maps_check,
        "nearest_eval_hubs": eval_hubs[:6],
        "nearest_therapy_vendors": therapy_vendors[:6],
    }
    if tool_context is not None:
        tool_context.state["geo_travel_summary"] = summary
    return summary
