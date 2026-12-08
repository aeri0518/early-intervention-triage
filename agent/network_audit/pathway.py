"""45-day pathway tracing, the zero-vehicle travel guardrail and the caregiver action note.

Everything here routes on provider facts (role, channel, wait days, Medicaid, bilingual flag)
and on tract no_vehicle_rate / location. audit_* columns are never read in this module.
"""
from __future__ import annotations

import datetime as dt
import json
import logging
import math
import os
from typing import Any

import pandas as pd

from . import analysis as A
from .config import get_settings
from .data import Backend

log = logging.getLogger(__name__)

EVAL_HUB = "Multidisciplinary_Eval_Hub"
COORD = "Part_C_Intake_Coordinator"
CHANNEL_LABEL = {
    "ehr_electronic_portal": "e-referral",
    "paper_fax": "paper fax",
    "phone_voicemail": "phone voicemail",
}
CHANNEL_LABEL_ES = {
    "ehr_electronic_portal": "referido electrónico",
    "paper_fax": "fax en papel",
    "phone_voicemail": "mensaje de voz",
}


def low_car_rate() -> float:
    """Share of households with no vehicle above which a tract counts as zero-vehicle heavy."""
    return float(os.getenv("AUDIT_LOW_CAR_RATE", "0.15"))


def fast_hub_wait_days() -> int:
    return int(os.getenv("AUDIT_FAST_HUB_WAIT_DAYS", "12"))


# ---------- 1. traced multi-hop paths ----------

def trace_path(b: Backend, chain_id: str) -> dict:
    """One referral episode hop by hop: channel, wait, running total and days left on the 45-day clock."""
    clock = get_settings().clock_days
    hops = A.hop_list(b, chain_id)
    if not hops:
        raise ValueError(f"Unknown chain {chain_id!r}")
    for h in hops:
        h["channel_label"] = CHANNEL_LABEL.get(h["channel"], h["channel"].replace("_", " "))
        h["days_left_on_clock"] = A._r(clock - h["cumulative_days"], 0)
        h["past_clock"] = h["cumulative_days"] > clock
    total = hops[-1]["cumulative_days"]
    breach_hop = next((h["hop"] for h in hops if h["past_clock"]), None)
    c = A.chains(b).set_index("chain_id").loc[chain_id]
    return {
        "chain_id": chain_id, "clock_days": clock, "n_hops": len(hops), "total_days": total,
        "within_clock": total <= clock, "days_over": A._r(max(total - clock, 0), 0),
        "days_under": A._r(max(clock - total, 0), 0), "breached_at_hop": breach_hop,
        "tract": c["tract"], "age_months": int(c["age_months"]), "concern": c["concern"],
        "nodes": [hops[0]["from_id"]] + [h["to_id"] for h in hops],
        "labels": [hops[0]["from_label"]] + [h["to_label"] for h in hops],
        "hops": hops, "text": path_text(hops, clock),
    }


def path_text(hops: list[dict], clock: int) -> str:
    parts = [hops[0]["from_label"]]
    for h in hops:
        parts.append(f"{h['to_label']} ({h.get('channel_label') or h['channel']}, {h['days']:g} d, day {h['cumulative_days']:g})")
    total = hops[-1]["cumulative_days"]
    tail = (f"{total - clock:g} days past day {clock}" if total > clock else f"{clock - total:g} days inside day {clock}")
    return " → ".join(parts) + f": {total:g} days, {tail}."


def _coordinator_or_default(b: Backend, coordinator_id: str | None) -> str:
    causes = A.classify_bottlenecks(b)["causes"]
    if coordinator_id:
        node = A.resolve_node_id(b, coordinator_id)
        role = b.providers().set_index("provider_id").loc[node, "node_role"]
        if role == COORD:
            return node
    return causes[0] if causes else A.chains(b).iloc[0]["coordinator"]


def _compliant(b: Backend) -> pd.DataFrame:
    """On-time logged chains with no fax hop and no bounce that pass through an eval hub."""
    c = A.chains(b)
    roles = b.providers().set_index("provider_id")["node_role"]
    return c[~c["late"] & (c["fax_hops"] == 0) & (c["bounce_hops"] == 0)
             & c["nodes"].apply(lambda ns: any(roles.get(n) == EVAL_HUB for n in ns))]


def _route_from(b: Backend, good: pd.DataFrame, nodes: tuple) -> dict:
    roles = b.providers().set_index("provider_id")["node_role"]
    uses = good[good["nodes"].apply(tuple) == nodes].sort_values("total_days")
    trace = trace_path(b, uses.iloc[0]["chain_id"])
    hub = next(n for n in nodes if roles.get(n) == EVAL_HUB)
    return {
        "summary": f"Route to copy: {trace['text']} Seen in {len(uses)} on-time chain(s).",
        "coordinator_id": nodes[1], "eval_hub_id": hub, "eval_hub_label": A.node_label(b, hub),
        "observed_chain_ids": list(uses["chain_id"]), "observed_days": [A._r(d, 0) for d in uses["total_days"]],
        "trace": trace,
    }


def compliant_routes(b: Backend) -> list[dict]:
    """Every distinct <=45-day route seen in the logs, fastest first."""
    good = _compliant(b)
    keys = good.assign(k=good["nodes"].apply(tuple)).groupby("k")["total_days"].min().sort_values()
    return [_route_from(b, good, k) for k in keys.index]


def recommended_route(b: Backend, coordinator_id: str | None = None) -> dict:
    """The <=45-day route to copy: the most used on-time e-referral path through an eval hub at this coordinator."""
    coord = _coordinator_or_default(b, coordinator_id)
    good = _compliant(b)
    mine = good[good["coordinator"] == coord]
    if len(mine):
        good = mine
    if not len(good):
        raise ValueError("No on-time route through an evaluation hub in the logs")
    key = good["nodes"].apply(tuple)
    counts = key.value_counts()
    best = min(counts.index, key=lambda k: (-counts[k], good[key == k]["total_days"].min()))
    return _route_from(b, good, best)


def breached_example(b: Backend, coordinator_id: str | None = None) -> dict | None:
    """The longest late episode through the coordinator, traced hop by hop."""
    coord = _coordinator_or_default(b, coordinator_id)
    c = A.chains(b)
    late = c[(c["coordinator"] == coord) & c["late"]].sort_values(["total_days", "chain_id"], ascending=[False, True])
    return trace_path(b, late.iloc[0]["chain_id"]) if len(late) else None


def traced_paths(b: Backend, coordinator_id: str | None = None, chain_id: str | None = None) -> dict:
    """The breached path (chain_id, or the longest late chain through the coordinator) and the route to copy."""
    route = recommended_route(b, coordinator_id)
    breach = trace_path(b, chain_id) if chain_id else breached_example(b, route["coordinator_id"])
    label = A.node_label(b, route["coordinator_id"])
    summary = (f"Breached path through {label}: {breach['text']} " if breach else "") + route["summary"]
    return {"summary": summary, "coordinator_id": route["coordinator_id"], "breached": breach, "compliant": route}


# ---------- 2. zero-vehicle travel guardrail ----------

def _travel_km(b: Backend, tract_ids: list[str], hub_ids: list[str]) -> tuple[dict[tuple[str, str], float], str]:
    """km between tract centroids and providers. BigQuery: ST_DISTANCE(tract_geom, provider_geom). Local: haversine."""
    fn = getattr(b, "travel_km", None)
    if fn is not None:
        try:
            df = fn()
            if df is not None and len(df):
                return ({(str(r.census_tract_geoid).zfill(11), r.provider_id): float(r.km) for r in df.itertuples()},
                        "ST_DISTANCE on tract_geom and provider_geom (BigQuery)")
        except Exception as e:  # keep the guardrail working if the geography query fails
            log.warning("ST_DISTANCE query failed, using haversine: %s", e)
    t = b.tracts().set_index("census_tract_geoid")
    p = b.providers().set_index("provider_id")
    out = {}
    for tr in tract_ids:
        if tr not in t.index:
            continue
        for hub in hub_ids:
            out[(tr, hub)] = A._km(t.loc[tr, "latitude"], t.loc[tr, "longitude"], p.loc[hub, "latitude"], p.loc[hub, "longitude"])
    return out, "haversine on tract and provider coordinates (local)"


def qualified_hubs(b: Backend) -> pd.DataFrame:
    """Eval hubs that accept Medicaid, list bilingual services and have a short own wait."""
    p = b.providers()
    return p[(p["node_role"] == EVAL_HUB) & p["accepts_medicaid"] & p["bilingual_services_listed"]
             & (p["median_internal_wait_days"] <= fast_hub_wait_days())]


def travel_check(b: Backend, tract: str, hub_id: str, km_cache: dict | None = None, method: str | None = None) -> dict:
    s = get_settings()
    tract = str(tract).zfill(11)
    hub_id = A.resolve_node_id(b, hub_id)
    t = b.tracts().set_index("census_tract_geoid")
    if tract not in t.index:
        raise ValueError(f"Unknown tract {tract}")
    alts = qualified_hubs(b)
    if km_cache is None:
        km_cache, method = _travel_km(b, [tract], sorted(set(alts["provider_id"]) | {hub_id}))
    km = km_cache.get((tract, hub_id))
    nv = float(t.loc[tract, "no_vehicle_rate"])
    far, low_car = (km or 0) > s.far_trip_km, nv >= low_car_rate()
    level = "high" if far and low_car else "watch" if far else "ok"
    nearer = sorted(({"hub_id": h, "label": A.node_label(b, h), "km": A._r(km_cache[(tract, h)], 0)}
                     for h in alts["provider_id"] if (tract, h) in km_cache and h != hub_id
                     and km_cache[(tract, h)] <= s.far_trip_km), key=lambda x: x["km"])
    if level == "high":
        action = ("Offer tele-assessment or a mobile/home evaluation visit; if an in-person visit is needed, "
                  "book Medicaid transport before the evaluation date.")
    elif level == "watch":
        action = "Long trip: confirm the family can get there; offer tele-assessment or Medicaid transport."
    else:
        action = "Trip is within range; no travel action needed."
    if level != "ok" and nearer:
        action += f" A closer qualified hub is {nearer[0]['label']} ({nearer[0]['km']:g} km); check its capacity."
    return {
        "tract": tract, "county": t.loc[tract, "county_name"], "hub_id": hub_id, "hub_label": A.node_label(b, hub_id),
        "km": A._r(km, 0) if km is not None else None, "miles": A._r(km * 0.621371, 0) if km is not None else None,
        "no_vehicle_rate": A._r(100 * nv, 1), "far": far, "low_car_tract": low_car, "flag": level,
        "action": action, "nearer_qualified_hubs": nearer, "distance_method": method,
        "thresholds": {"far_trip_km": s.far_trip_km, "low_car_rate_pct": A._r(100 * low_car_rate(), 0)},
    }


def travel_guardrail(b: Backend, coordinator_id: str | None = None, hub_id: str | None = None,
                     tract: str | None = None) -> dict:
    """Checks the trip from each affected child's tract to the recommended eval hub.

    Default scope: the late children of the coordinator whose fix is recommended, who would be
    routed to that coordinator's on-time eval hub. Pass tract to check one child.
    """
    route = recommended_route(b, coordinator_id)
    hub = A.resolve_node_id(b, hub_id) if hub_id else route["eval_hub_id"]
    c = A.chains(b)
    if tract:
        children = pd.DataFrame([{"chain_id": None, "tract": str(tract).zfill(11)}])
    else:
        children = c[(c["coordinator"] == route["coordinator_id"]) & c["late"]][["chain_id", "tract"]]
    tracts = sorted(set(children["tract"]))
    km_cache, method = _travel_km(b, tracts, sorted(set(qualified_hubs(b)["provider_id"]) | {hub}))
    rows = []
    for r in children.itertuples():
        try:
            chk = travel_check(b, r.tract, hub, km_cache, method)
        except ValueError:
            continue
        rows.append({"chain_id": r.chain_id, **chk})
    s = get_settings()
    high = [x for x in rows if x["flag"] == "high"]
    far = [x for x in rows if x["far"]]
    kms = [x["km"] for x in rows if x["km"] is not None]
    return {
        "summary": (f"{len(far)} of {len(rows)} children would travel over {s.far_trip_km:g} km to "
                    f"{A.node_label(b, hub)}; {len(high)} of them live in tracts where at least "
                    f"{100 * low_car_rate():.0f}% of households have no vehicle. "
                    + ("Offer tele-assessment or mobile evaluation for those children." if high else
                       "No zero-vehicle long trips flagged.")),
        "coordinator_id": route["coordinator_id"], "hub_id": hub, "hub_label": A.node_label(b, hub),
        "children": len(rows), "avg_km": A._r(sum(kms) / len(kms), 0) if kms else None,
        "over_far_km": len(far), "flagged_high": len(high), "distance_method": method,
        "rule": "Uses no_vehicle_rate and distance only; audit_* columns are never read.",
        "recommendation": "Tele-assessment or a mobile evaluation visit, plus Medicaid transport, for flagged children.",
        "checks": rows,
    }


# ---------- 3. caregiver action note ----------

EN_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
EN_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
             "October", "November", "December"]
ES_DAYS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]
ES_MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre",
             "octubre", "noviembre", "diciembre"]


def date_en(d: dt.date) -> str:
    return f"{EN_DAYS[d.weekday()]}, {EN_MONTHS[d.month - 1]} {d.day}, {d.year}"


def date_es(d: dt.date) -> str:
    return f"{ES_DAYS[d.weekday()]} {d.day} de {ES_MONTHS[d.month - 1]} de {d.year}"


def _step_text(role: str, org: str, channel: str) -> tuple[str, str, str, str]:
    """(title_en, what_en, title_es, what_es) for the step that ends at a node with this role."""
    ch_en, ch_es = CHANNEL_LABEL.get(channel, channel), CHANNEL_LABEL_ES.get(channel, channel)
    if role == COORD:
        return ("Intake call", f"Your clinic sends the referral by {ch_en} to {org}, the Early Intervention intake "
                               "coordinator. They should call you to set up the evaluation.",
                "Llamada de admisión", f"Su clínica envía el referido por {ch_es} a {org}, la coordinación de "
                                        "Intervención Temprana. Deben llamarle para programar la evaluación.")
    if role == EVAL_HUB:
        return ("Evaluation", f"Your child is evaluated by {org}. The coordinator sends your file by {ch_en}.",
                "Evaluación", f"{org} evalúa a su hijo o hija. La coordinación envía su expediente por {ch_es}.")
    if role == "EI_Therapy_Vendor":
        return ("IFSP meeting and services", f"You meet to write your child's plan (IFSP) and services are "
                                              f"assigned to {org}.",
                "Reunión del IFSP y servicios", f"Se reúnen para escribir el plan de su hijo o hija (IFSP) y se "
                                                 f"asignan los servicios a {org}.")
    return ("Next step", f"Your child's file goes to {org}.", "Siguiente paso", f"El expediente pasa a {org}.")


def _default_child(b: Backend, coordinator_id: str) -> str | None:
    """A late child of this coordinator, the one in the tract with the most zero-vehicle households."""
    c = A.chains(b)
    late = c[(c["coordinator"] == coordinator_id) & c["late"]]
    if not len(late):
        return None
    nv = b.tracts().set_index("census_tract_geoid")["no_vehicle_rate"]
    late = late.assign(nv=late["tract"].map(nv).fillna(0)).sort_values(["nv", "chain_id"], ascending=[False, True])
    return late.iloc[0]["chain_id"]


def caregiver_facts(b: Backend, chain_id: str | None = None, coordinator_id: str | None = None,
                    referral_date: dt.date | str | None = None) -> dict:
    """Facts for the note: the compliant route, the child's tract and a target date for every step.

    chain_id picks the child (tract, age, concern); by default a late child of the recommended
    coordinator from its most zero-vehicle tract, i.e. a child the fix would reroute. If the trip to the
    route's eval hub is long and the tract has few cars, a logged <=45-day route with a near hub is used.
    """
    clock = get_settings().clock_days
    c = A.chains(b).set_index("chain_id")
    if chain_id:
        if chain_id not in c.index:
            raise ValueError(f"Unknown chain {chain_id!r}")
        coordinator_id = coordinator_id or c.loc[chain_id, "coordinator"]
    route = recommended_route(b, coordinator_id)
    child_chain = chain_id or _default_child(b, route["coordinator_id"]) or route["trace"]["chain_id"]
    child = c.loc[child_chain]
    start = (dt.date.fromisoformat(referral_date) if isinstance(referral_date, str)
             else referral_date or dt.datetime.now(dt.timezone.utc).date())
    p = b.providers().set_index("provider_id")
    travel = travel_check(b, child["tract"], route["eval_hub_id"])
    route_choice = (f"Route through {A.node_label(b, route['coordinator_id'])}, the coordinator whose fix the audit "
                    "recommends.")
    fix_route = None
    if travel["flag"] == "high":  # zero-vehicle tract and a long trip: prefer a logged <=45-day route with a near hub
        for alt in compliant_routes(b):
            chk = travel_check(b, child["tract"], alt["eval_hub_id"])
            if chk["flag"] == "ok":
                route_choice = (f"Rerouted for travel: {travel['hub_label']} is {travel['km']:g} km away and "
                                f"{travel['no_vehicle_rate']:g}% of households in this tract have no vehicle, so the "
                                f"note uses the logged {alt['trace']['total_days']:g}-day route through "
                                f"{alt['eval_hub_label']} ({chk['km']:g} km).")
                fix_route = route
                route, travel = alt, {**chk, "original": travel}
                break
    steps = []
    for h in route["trace"]["hops"]:
        node = p.loc[h["to_id"]]
        org = str(node["synthetic_organization_name"])
        title_en, what_en, title_es, what_es = _step_text(node["node_role"], org, h["channel"])
        due = start + dt.timedelta(days=int(h["cumulative_days"]))
        steps.append({
            "step": h["hop"], "provider_id": h["to_id"], "provider_label": h["to_label"], "organization": org,
            "role": node["node_role"], "channel": h["channel"], "wait_days": h["days"], "day": h["cumulative_days"],
            "target_date": due.isoformat(), "date_en": date_en(due), "date_es": date_es(due),
            "title_en": title_en, "what_en": what_en, "title_es": title_es, "what_es": what_es,
            "bilingual_services_listed": bool(node["bilingual_services_listed"]),
            "accepts_medicaid": bool(node["accepts_medicaid"]),
        })
    deadline = start + dt.timedelta(days=clock)
    hub = p.loc[route["eval_hub_id"]]
    return {
        "chain_id": child_chain, "child_age_months": int(child["age_months"]), "concern": child["concern"],
        "tract": child["tract"], "county": travel["county"],
        "referral_date": start.isoformat(), "referral_date_en": date_en(start), "referral_date_es": date_es(start),
        "deadline": deadline.isoformat(), "deadline_en": date_en(deadline), "deadline_es": date_es(deadline),
        "clock_days": clock, "route_days": route["trace"]["total_days"], "route_text": route["trace"]["text"],
        "coordinator_id": route["coordinator_id"], "eval_hub_id": route["eval_hub_id"],
        "route_choice": route_choice, "route": [s["provider_label"] for s in steps],
        "route_trace": route["trace"], "fix_route": fix_route,
        "eval_hub_bilingual": bool(hub["bilingual_services_listed"]),
        "steps": steps, "travel": travel,
        "provenance": "Provider names are synthetic (SYN-PROV-*); this note is a demo, not a real referral.",
    }


def template_note(f: dict) -> dict:
    """Deterministic English and Spanish note. Used offline and whenever the LLM note fails checks."""
    tr = f["travel"]
    en = [f"Your child's next steps (referral on {f['referral_date_en']})",
          f"Early Intervention must finish the evaluation and the first family plan (IFSP) within {f['clock_days']} "
          f"days, by {f['deadline_en']}. This route usually takes {f['route_days']:g} days.", ""]
    es = [f"Próximos pasos para su hijo o hija (referido el {f['referral_date_es']})",
          f"Intervención Temprana debe terminar la evaluación y el primer plan familiar (IFSP) en {f['clock_days']} "
          f"días, a más tardar el {f['deadline_es']}. Esta ruta suele tomar {f['route_days']:g} días.", ""]
    for s in f["steps"]:
        en.append(f"Step {s['step']}. {s['title_en']}, by {s['date_en']}: {s['what_en']}")
        es.append(f"Paso {s['step']}. {s['title_es']}, a más tardar el {s['date_es']}: {s['what_es']}")
    en.append("")
    es.append("")
    if f["eval_hub_bilingual"]:
        en.append("The evaluation site lists Spanish-language services. You can ask for the evaluation in Spanish.")
        es.append("El sitio de evaluación ofrece servicios en español. Puede pedir la evaluación en español.")
    else:
        en.append("You have the right to an evaluation in your home language. Ask for a free interpreter.")
        es.append("Usted tiene derecho a una evaluación en su idioma. Pida un intérprete gratis.")
    if tr["flag"] != "ok":
        en.append(f"The evaluation site is about {tr['miles']:g} miles away. If the trip is hard, ask for a video "
                  "evaluation (tele-assessment) or a home visit. Medicaid can also pay for a ride; ask the coordinator "
                  "to book it.")
        es.append(f"El sitio de evaluación queda a unas {tr['miles']:g} millas. Si el viaje es difícil, pida una "
                  "evaluación por video o una visita a su casa. Medicaid también puede pagar el transporte; pida a la "
                  "coordinación que lo reserve.")
    en.append("If a date passes and nobody has called you, call the coordinator and say your child was referred on "
              f"{f['referral_date_en']} and the {f['clock_days']}-day deadline is {f['deadline_en']}.")
    es.append("Si pasa una fecha y nadie le ha llamado, llame a la coordinación y diga que su hijo o hija fue referido "
              f"el {f['referral_date_es']} y que la fecha límite de {f['clock_days']} días es el {f['deadline_es']}.")
    return {"english": "\n".join(en), "spanish": "\n".join(es)}


def check_note(note: Any, f: dict) -> list[str]:
    """Problems with an LLM-written note. The LLM may reword, but every date must survive unchanged."""
    if not isinstance(note, dict) or not note.get("english") or not note.get("spanish"):
        return ["note must have non-empty english and spanish text"]
    problems = []
    for s in f["steps"]:
        if s["date_en"] not in note["english"]:
            problems.append(f"english is missing step {s['step']} date {s['date_en']}")
        if s["date_es"] not in note["spanish"]:
            problems.append(f"spanish is missing step {s['step']} date {s['date_es']}")
    if f["deadline_en"] not in note["english"]:
        problems.append("english is missing the 45-day deadline")
    if f["deadline_es"] not in note["spanish"]:
        problems.append("spanish is missing the 45-day deadline")
    return problems


def facts_for_prompt(f: dict) -> str:
    keep = {k: f[k] for k in ("child_age_months", "concern", "county", "referral_date_en", "referral_date_es",
                              "deadline_en", "deadline_es", "clock_days", "route_days", "eval_hub_bilingual")}
    keep["steps"] = [{k: s[k] for k in ("step", "organization", "title_en", "title_es", "what_en", "what_es",
                                        "date_en", "date_es")} for s in f["steps"]]
    keep["travel"] = {k: f["travel"][k] for k in ("miles", "flag", "action")}
    return json.dumps(keep, ensure_ascii=False)


CAREGIVER_INSTRUCTION = (
    "You write a caregiver action note for a family whose toddler was referred to Early Intervention (IDEA Part C). "
    "Write it twice: plain English and plain Spanish (not a word-for-word translation), each under 200 words, at a "
    "6th-grade reading level, warm and direct. List every step in order with its date written EXACTLY as given "
    "(date_en in English, date_es in Spanish), and state the 45-day deadline date exactly as given. If travel flag "
    "is high or watch, tell the family they can ask for a video evaluation or a home visit and for a Medicaid ride. "
    "If eval_hub_bilingual is false, tell them they can ask for a free interpreter. Do not add providers, dates, "
    "phone numbers or promises that are not in the facts. Facts: ")


def gemini_note(f: dict) -> dict:
    """Calls Gemini directly (used by the REST endpoint). Raises on any failure; callers fall back."""
    from google import genai
    from google.genai import types

    client = genai.Client()
    resp = client.models.generate_content(
        model=get_settings().model, contents=CAREGIVER_INSTRUCTION + facts_for_prompt(f),
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema={"type": "OBJECT", "properties": {"english": {"type": "STRING"}, "spanish": {"type": "STRING"}},
                             "required": ["english", "spanish"]}),
    )
    return json.loads(resp.text)


def caregiver_note(b: Backend, chain_id: str | None = None, coordinator_id: str | None = None,
                   referral_date: dt.date | str | None = None, use_llm: bool | None = None) -> dict:
    """Facts plus the note. use_llm defaults to AUDIT_LLM_MODE == 'gemini'; any LLM failure falls back to the template."""
    f = caregiver_facts(b, chain_id, coordinator_id, referral_date)
    if use_llm is None:
        use_llm = get_settings().llm_mode == "gemini"
    return finalise_note(f, _try_llm(f) if use_llm else None, tried_llm=use_llm)


def _try_llm(f: dict) -> Any:
    try:
        return gemini_note(f)
    except Exception as e:
        log.warning("Gemini caregiver note failed: %s", e)
        return {"error": str(e)[:300]}


def finalise_note(f: dict, llm_note: Any, tried_llm: bool) -> dict:
    problems = check_note(llm_note, f) if tried_llm else []
    if tried_llm and not problems:
        note, source = {"english": llm_note["english"], "spanish": llm_note["spanish"]}, "gemini"
    else:
        note, source = template_note(f), ("template_fallback" if tried_llm else "template")
    if isinstance(llm_note, dict) and llm_note.get("error"):
        problems = [f"llm error: {llm_note['error']}"]
    return {
        "summary": (f"Caregiver note ({source}) for {f['chain_id']}: {len(f['steps'])} steps, last on "
                    f"{f['steps'][-1]['target_date']}, deadline {f['deadline']}; travel flag {f['travel']['flag']}."),
        "source": source, "checks_failed": problems, "note": note, "facts": f,
    }
