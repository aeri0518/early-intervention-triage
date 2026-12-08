// Direction 1 "Triage workspace": one queue, one child, one decision.
// Every number comes from /ui_data_bundle.json, computeCasePriority and matchProviderPathways.
import React, { useEffect, useMemo, useState } from 'react';
import type {
  AgentBriefJson,
  CandidatePathwayOption,
  MatchingPreferences,
  ReferralChain,
  UiDataBundle,
} from '../types';
import { computeCasePriority, matchProviderPathways, cleanOrgName } from '../lib/routingEngine';
import { UI_LANG_OPTIONS, type UiLang } from '../lib/i18n';
import { TRIAGE_TEXT } from './triageText';
import { CaseMap } from '../components/CaseMap';
import AgentStage from '../stage/AgentStage';
import { AgentSidebar } from '../components/AgentSidebar';

type Filter = 'all' | 'p1' | 'breached' | 'nocar';


const clockTone = (d: number) =>
  d > 45 ? 'text-red-700' : d >= 35 ? 'text-amber-700' : 'text-emerald-700';

const gm = (o: [number, number], d: [number, number], mode: string, via?: [number, number]) => {
  const m = mode === 'walk' ? 'walking' : mode === 'public_transit' ? 'transit' : 'driving';
  return `https://www.google.com/maps/dir/?api=1&origin=${o[0]},${o[1]}&destination=${d[0]},${d[1]}${via ? `&waypoints=${via[0]},${via[1]}` : ''}&travelmode=${m}`;
};

export default function TriageHome() {
  const [bundle, setBundle] = useState<UiDataBundle | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [rowId, setRowId] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<MatchingPreferences>({
    requireMedicaid: true,
    requireBilingual: true,
    teleAssessmentOk: true,
    weightPreset: 'balanced',
  });
  const [decided, setDecided] = useState<Record<string, string>>({});
  const [deferred, setDeferred] = useState<Record<string, boolean>>({});
  const [lang, setLang] = useState<UiLang>('en');
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [agentsEverOpened, setAgentsEverOpened] = useState(false);
  const [agentTab, setAgentTab] = useState<'maps' | 'audit'>((import.meta.env.VITE_ADK_API_URL as string | undefined) ? 'maps' : 'audit');
  const [adkUrl, setAdkUrl] = useState<string>((import.meta.env.VITE_ADK_API_URL as string | undefined) || '');
  const [appName, setAppName] = useState<string>('agent');
  const [mapsOverrides, setMapsOverrides] = useState<
    Record<string, { providerId?: string; distanceKm?: number; driveMinutes?: number; walkMinutes?: number }>
  >({});
  const x = TRIAGE_TEXT[lang];

  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-Hans' : lang;
  }, [lang]);
  useEffect(() => {
    if (!agentsOpen) return;
    const f = (e: KeyboardEvent) => e.key === 'Escape' && setAgentsOpen(false);
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, [agentsOpen]);
  const openAgents = (tab?: 'maps' | 'audit') => {
    if (tab) setAgentTab(tab);
    setAgentsEverOpened(true);
    setAgentsOpen(true);
  };

  useEffect(() => {
    fetch('/ui_data_bundle.json')
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then(setBundle)
      .catch((e) => setErr(e instanceof Error ? e.message : 'Could not load data'));
  }, []);

  const state = bundle?.states['NY'] ?? null;

  const items = useMemo(() => {
    if (!state) return [];
    return state.chains
      .map((chain) => ({ chain, priority: computeCasePriority(chain) }))
      .sort((a, b) => b.priority.score - a.priority.score || b.chain.total_wait_days - a.chain.total_wait_days);
  }, [state]);

  useEffect(() => {
    if (items.length && !items.some((i) => i.chain.case_chain_id === selectedId)) {
      setSelectedId(items[0].chain.case_chain_id);
    }
  }, [items, selectedId]);

  const active = items.find((i) => i.chain.case_chain_id === selectedId) ?? null;

  const matching = useMemo(
    () =>
      active && state
        ? matchProviderPathways(active.chain, state, prefs, mapsOverrides[active.chain.case_chain_id])
        : null,
    [active, state, prefs, mapsOverrides],
  );

  // One row per evaluator (options can share an evaluation hub), best three.
  const rows: CandidatePathwayOption[] = useMemo(() => {
    const seen = new Set<string>();
    const out: CandidatePathwayOption[] = [];
    for (const o of matching?.options ?? []) {
      if (seen.has(o.evalHub.provider_id)) continue;
      seen.add(o.evalHub.provider_id);
      out.push(o);
      if (out.length === 3) break;
    }
    return out;
  }, [matching]);

  useEffect(() => {
    setRowId(rows[0]?.id ?? null);
  }, [rows]);

  const chosen = rows.find((o) => o.id === rowId) ?? rows[0] ?? null;

  const applyAgentBrief = (brief: AgentBriefJson) => {
    if (brief.diagnosed_breach_chain_id) {
      setSelectedId(brief.diagnosed_breach_chain_id);
      const r = brief.recommended_route;
      const hasDrive = typeof r?.maps_mcp_eval_drive_min === 'number';
      const hasWalk = typeof r?.maps_mcp_eval_walk_min === 'number';
      const hasDist = typeof r?.maps_mcp_eval_distance_km === 'number';
      if (hasDrive || hasWalk || hasDist) {
        setMapsOverrides((prev) => ({
          ...prev,
          [brief.diagnosed_breach_chain_id!]: {
            providerId: r?.provider_sequence?.[2] || chosen?.evalHub.provider_id,
            distanceKm: hasDist ? r?.maps_mcp_eval_distance_km : undefined,
            driveMinutes: hasDrive ? r?.maps_mcp_eval_drive_min : undefined,
            walkMinutes: hasWalk ? r?.maps_mcp_eval_walk_min : undefined,
          },
        }));
      }
    }
  };

  if (err) return <div className="p-8 text-sm text-red-800">Could not load the data bundle: {err}</div>;
  if (!bundle || !state || !active) return <div className="p-8 text-sm text-slate-600">Loading…</div>;

  const chain: ReferralChain = active.chain;
  const total = items.length;
  const breached = items.filter((i) => i.chain.breached_45d).length;
  const cliff = items.filter((i) => i.chain.months_until_36m_cliff <= 6).length;
  const decidedN = Object.keys(decided).length;

  const filtered = items.filter((i) => {
    if (filter === 'p1' && i.priority.tier !== 'P1 Critical') return false;
    if (filter === 'breached' && !i.chain.breached_45d) return false;
    if (filter === 'nocar' && i.chain.tract_no_vehicle_pct < 25) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return `${i.chain.case_chain_id} ${i.chain.county_name} ${i.chain.concern_domain} ${i.chain.child_home_tract_geoid}`
      .toLowerCase()
      .includes(q);
  });

  const counts = {
    all: total,
    p1: items.filter((i) => i.priority.tier === 'P1 Critical').length,
    breached,
    nocar: items.filter((i) => i.chain.tract_no_vehicle_pct >= 25).length,
  };

  const days = chain.total_wait_days;
  const over = days - 45;
  const barMax = Math.max(days, 45);
  const monthsLeft = chain.months_until_36m_cliff;
  const age = Math.min(36, chain.child_age_months);
  const tier = active.priority.tier;
  const tierShort = tier === 'On Track' ? 'On track' : tier.split(' ')[0];
  const tierClass =
    tier === 'P1 Critical' ? 'bg-red-500 text-white' : tier === 'P2 Urgent' ? 'bg-amber-500 text-white' : tier === 'P3 Watch' ? 'bg-sky-100 text-sky-800' : 'bg-emerald-100 text-emerald-800';
  const fmtMin = (m: number) => (m >= 120 ? `${Math.floor(m / 60)} ${x.hours} ${Math.round(m % 60)} m` : `${Math.round(m)} min`);

  const path: { label: string; day: number; via?: string; bounce?: boolean; now?: boolean }[] = [
    { label: x.roles[chain.hops[0]?.source_role] ?? '', day: 0 },
  ];
  chain.hops.forEach((h, i) => {
    path.push({
      label: x.roles[h.target_role] ?? h.target_role,
      day: h.cumulative_wait_days,
      via: x.channels[h.transmission_channel] ?? h.transmission_channel,
      bounce: h.handoff_reason.startsWith('Re-Referral Bounce'),
      now: i === chain.hops.length - 1,
    });
  });

  const decision = decided[chain.case_chain_id];

  const assign = () => {
    if (!chosen) return;
    setDecided((p) => ({ ...p, [chain.case_chain_id]: cleanOrgName(chosen.evalHub.name) }));
  };

  const chip = (on: boolean) =>
    `rounded-md border px-2.5 py-1 text-xs font-semibold ${
      on ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
    }`;

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3">
        <div className="flex items-baseline gap-3">
          <span className="text-lg font-bold">First Milestones</span>
          <span className="text-xs text-slate-500">{x.subtitle}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
          <span className="rounded-md bg-red-50 px-2.5 py-1 text-red-800">{x.breached(breached)}</span>
          <span className="rounded-md bg-amber-50 px-2.5 py-1 text-amber-800">{x.aging(cliff)}</span>
          <span className="rounded-md bg-slate-100 px-2.5 py-1 font-mono text-slate-700">{x.decided(decidedN, total)}</span>
          <span className="rounded-md border border-amber-400 px-2.5 py-1 text-amber-800">{x.synthetic}</span>
          <div role="group" aria-label="Interface language" className="ml-1 flex overflow-hidden rounded-md border border-slate-300">
            {UI_LANG_OPTIONS.map((o) => (
              <button
                key={o.code}
                onClick={() => setLang(o.code)}
                aria-pressed={lang === o.code}
                title={o.label}
                className={`px-2.5 py-1 ${lang === o.code ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 hover:bg-slate-50'}`}
              >
                {o.short}
              </button>
            ))}
          </div>
          <button onClick={() => openAgents()} className="rounded-md bg-teal-700 px-3 py-1 text-white hover:bg-teal-800">
            {x.agents}
          </button>
          <a href="#/full" className="text-slate-500 underline">{x.fullView}</a>
        </div>
        {x.caveat && <p className="w-full text-right text-[11px] text-slate-500">{x.caveat}</p>}
      </header>

      <div className="mx-auto grid max-w-[1500px] grid-cols-1 gap-0 lg:grid-cols-[380px_1fr]">
        {/* QUEUE */}
        <aside className="border-r border-slate-200 bg-white lg:min-h-[calc(100vh-57px)]">
          <div className="space-y-3 p-4">
            <div className="flex items-baseline justify-between">
              <h2 className="text-base font-bold">{x.queue}</h2>
              <span className="text-xs text-slate-500">{x.sortedBy}</span>
            </div>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={x.searchPh}
              aria-label="Search cases"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="flex flex-wrap gap-1.5">
              {([['all', x.fAll], ['p1', 'P1'], ['breached', '>45d'], ['nocar', x.fNoCar]] as [Filter, string][]).map(
                ([k, l]) => (
                  <button key={k} onClick={() => setFilter(k)} className={chip(filter === k)}>
                    {l} · {counts[k]}
                  </button>
                ),
              )}
            </div>
          </div>
          <div className="grid grid-cols-[48px_1fr_56px_48px] px-4 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            <span>{x.colScore}</span><span>{x.colCase}</span><span>{x.colAge}</span><span className="text-right">{x.colClock}</span>
          </div>
          <ul className="max-h-[calc(100vh-250px)] overflow-y-auto border-t border-slate-100">
            {filtered.map((i) => {
              const c = i.chain;
              const sel = c.case_chain_id === chain.case_chain_id;
              return (
                <li key={c.case_chain_id}>
                  <button
                    onClick={() => setSelectedId(c.case_chain_id)}
                    aria-current={sel}
                    className={`grid w-full grid-cols-[48px_1fr_56px_48px] items-center border-b border-slate-100 px-4 py-2.5 text-left ${
                      sel ? 'border-l-4 border-l-teal-700 bg-teal-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <span className="font-mono text-sm font-bold">{i.priority.score}</span>
                    <span className="min-w-0 overflow-hidden pr-2">
                      <span className="block truncate font-mono text-xs font-bold">
                        {decided[c.case_chain_id] ? '✓ ' : ''}{c.case_chain_id}
                      </span>
                      <span className="block truncate text-xs text-slate-600">
                        {c.county_name.replace(' County', '')} · {c.concern_domain.split('/')[0].trim()}
                      </span>
                    </span>
                    <span className="text-xs">
                      {c.child_age_months}m
                      {c.months_until_36m_cliff <= 6 && (
                        <span className="block text-[10px] text-amber-700">{x.toCliff(c.months_until_36m_cliff)}</span>
                      )}
                    </span>
                    <span className={`text-right font-mono text-xs font-bold ${clockTone(c.total_wait_days)}`}>
                      D{c.total_wait_days}
                    </span>
                  </button>
                </li>
              );
            })}
            {filtered.length === 0 && <li className="p-4 text-sm text-slate-500">No cases match.</li>}
          </ul>
        </aside>

        {/* CASE */}
        <main className="space-y-4 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-3">
                <span className={`rounded px-2 py-0.5 text-xs font-bold ${tierClass}`}>
                  {tierShort} · {active.priority.score}
                </span>
                <h1 className="font-mono text-2xl font-extrabold">{chain.case_chain_id}</h1>
              </div>
              <p className="mt-1 text-sm text-slate-700">
                {x.childLine(chain.child_age_months, chain.county_name, chain.concern_domain)}
              </p>
              <p className="font-mono text-xs text-slate-500">
                {x.tractLine(chain.child_home_tract_geoid, chain.tract_poverty_pct, chain.tract_no_vehicle_pct)}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setDeferred((p) => ({ ...p, [chain.case_chain_id]: !p[chain.case_chain_id] }))}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold"
              >
                {deferred[chain.case_chain_id] ? x.deferred : x.defer}
              </button>
              <button
                onClick={assign}
                disabled={!chosen || Boolean(decision)}
                className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
              >
                {decision ? x.assigned : x.assign}
              </button>
            </div>
          </div>

          {decision && (
            <p role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
              {x.banner(decision)}
            </p>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <section className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <span>{x.clock}</span>
                <span className={over > 0 ? 'text-red-700' : 'text-emerald-700'}>
                  {over > 0 ? x.over(over) : x.left(-over)}
                </span>
              </div>
              <div className={`mt-2 font-mono text-4xl font-extrabold ${clockTone(days)}`}>{x.day(days)}</div>
              <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                <div className="bg-amber-400" style={{ width: `${(Math.min(days, 45) / barMax) * 100}%` }} />
                {over > 0 && <div className="bg-red-400" style={{ width: `${(over / barMax) * 100}%` }} />}
              </div>
              <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-500">
                <span>{x.referral}</span><span>{x.limit45}</span><span>{x.today}</span>
              </div>
            </section>
            <section className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <span>{x.cliff}</span>
                <span className="text-amber-700">{x.monthsLeft(monthsLeft)}</span>
              </div>
              <div className="mt-2 font-mono text-4xl font-extrabold">{x.ofMonths(chain.child_age_months)}</div>
              <div className="mt-3 flex gap-0.5" aria-hidden>
                {Array.from({ length: 36 }, (_, k) => (
                  <span key={k} className={`h-3 flex-1 rounded-sm ${k < age ? 'bg-slate-200' : 'bg-amber-400'}`} />
                ))}
              </div>
              <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-500">
                <span>{x.birth}</span><span>{x.partCEnds}</span>
              </div>
            </section>
          </div>

          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              <span>{x.path}</span>
              <span className="text-amber-700">{x.hops(chain.total_hops, chain.fax_hops)}</span>
            </div>
            <ol className="mt-3 flex flex-wrap items-center gap-y-2">
              {path.map((p, k) => (
                <li key={k} className="flex items-center">
                  {k > 0 && (
                    <span className="px-2 font-mono text-[11px] text-amber-700">
                      {p.bounce ? x.bounced : p.via} →
                    </span>
                  )}
                  <span
                    className={`rounded-lg border px-3 py-1.5 ${
                      p.bounce || p.now ? 'border-red-300 bg-red-50' : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <span className="block text-sm font-semibold">{p.label}</span>
                    <span className="block font-mono text-[11px] text-slate-500">
                      {x.dayN(p.day)}{p.now ? ` · ${x.now}` : ''}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {x.evaluators}
              </span>
              <div className="flex gap-1.5 text-xs font-semibold">
                <button aria-pressed={prefs.requireMedicaid} onClick={() => setPrefs((p) => ({ ...p, requireMedicaid: !p.requireMedicaid }))} className={chip(prefs.requireMedicaid)}>{x.medicaid}</button>
                <button aria-pressed={prefs.requireBilingual} onClick={() => setPrefs((p) => ({ ...p, requireBilingual: !p.requireBilingual }))} className={chip(prefs.requireBilingual)}>{x.spanish}</button>
                <button aria-pressed={prefs.teleAssessmentOk} onClick={() => setPrefs((p) => ({ ...p, teleAssessmentOk: !p.teleAssessmentOk }))} className={chip(prefs.teleAssessmentOk)}>{x.tele}</button>
              </div>
            </div>
            <table className="w-full border-t border-slate-100 text-left text-sm">
              <thead className="text-[10px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-2">#</th>
                  <th className="py-2">{x.hProvider}</th>
                  <th className="py-2 pr-4">{x.hDrive}</th>
                  <th className="py-2 pr-4">{x.hBus}</th>
                  <th className="py-2 pr-4">{x.hWait}</th>
                  <th className="py-2 pr-4">{x.hTotal}</th>
                  <th className="px-4 py-2 text-right">{x.hFit}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((o, k) => {
                  const sel = chosen?.id === o.id;
                  const t = o.evalTravel;
                  return (
                    <tr
                      key={o.id}
                      onClick={() => setRowId(o.id)}
                      className={`cursor-pointer border-t border-slate-100 ${sel ? 'bg-teal-50' : 'hover:bg-slate-50'}`}
                    >
                      <td className="px-4 py-3 text-slate-500">{k + 1}</td>
                      <td className="py-3">
                        <button className="text-left" aria-pressed={sel} onClick={() => setRowId(o.id)}>
                          <span className="block font-semibold">{o.evalHub.name}</span>
                          <span className="block text-xs text-slate-500">
                            {[o.bilingualVerified ? x.tagBilingual : null, o.medicaidVerified ? x.tagMedicaid : null, o.teleAssessmentRecommended ? x.tagTele : null]
                              .filter(Boolean)
                              .join(' · ') || o.evalHub.specialty}
                          </span>
                        </button>
                      </td>
                      <td className={`py-3 pr-4 font-mono ${t.driveMinutes > 90 ? 'text-amber-700' : ''}`}>{fmtMin(t.driveMinutes)}{t.driveSource === 'google_maps_mcp' && <span className="ml-1 rounded bg-indigo-50 px-1 text-[10px] font-semibold text-indigo-700">Google Maps</span>}
                        <a href={gm([chain.tract_lat, chain.tract_lon], [o.evalHub.latitude, o.evalHub.longitude], t.recommendedMode)} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="mt-0.5 block whitespace-nowrap font-sans text-[10px] font-semibold text-indigo-700 underline">{x.mapsLink}</a></td>
                      <td className="py-3 pr-4 font-mono">{t.transitAvailable && t.transitMinutes ? fmtMin(t.transitMinutes) : '—'}</td>
                      <td className="py-3 pr-4 font-mono">{o.evalHub.median_internal_wait_days} d</td>
                      <td className={`py-3 pr-4 font-mono ${o.totalExpectedDays <= 45 ? 'text-emerald-700' : 'text-amber-700'}`}>
                        {o.totalExpectedDays} d
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-emerald-700">{Math.round(o.matchScore)}</td>
                    </tr>
                  );
                })}
                {rows.length === 0 && (
                  <tr><td colSpan={7} className="px-4 py-4 text-sm text-slate-500">{x.noneMatch}</td></tr>
                )}
              </tbody>
            </table>
            <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500">{x.foot}</p>
          </section>

          <section className="relative isolate z-0 overflow-hidden rounded-xl border border-slate-200 bg-white">
            <h2 className="sr-only">{x.mapTitle}</h2>
            <CaseMap chain={chain} selectedOption={chosen} allProviders={state.providers} onAskMapsMcp={adkUrl.trim() ? () => openAgents('maps') : undefined} />
            {chosen && (
              <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 px-4 py-2 text-xs">
                <a
                  href={gm([chain.tract_lat, chain.tract_lon], [chosen.therapyVendor.latitude, chosen.therapyVendor.longitude], chosen.evalTravel.recommendedMode, [chosen.evalHub.latitude, chosen.evalHub.longitude])}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-md bg-indigo-600 px-3 py-1.5 font-semibold text-white hover:bg-indigo-700"
                >
                  {x.mapsFull}
                </a>
                <span className="text-slate-500">{x.mapsNote}</span>
              </div>
            )}
          </section>
        </main>
      </div>

      {/* Side tab: always visible, opens the agents panel */}
      {!agentsOpen && (
        <button
          onClick={() => openAgents()}
          aria-label={x.agentsTitle}
          className="fixed right-0 top-1/2 z-[1500] -translate-y-1/2 rounded-l-lg bg-teal-700 px-2 py-4 text-xs font-bold tracking-wide text-white shadow-lg hover:bg-teal-800"
          style={{ writingMode: 'vertical-rl' }}
        >
          {x.agents}
        </button>
      )}
      {agentsEverOpened && (
        <div className={agentsOpen ? 'fixed inset-0 z-[2000] flex justify-end' : 'hidden'} role="dialog" aria-modal="true" aria-label={x.agentsTitle}>
          <button className="absolute inset-0 bg-slate-900/40" aria-label={x.close} onClick={() => setAgentsOpen(false)} tabIndex={-1} />
          <div className="relative h-full w-[min(1180px,96vw)] overflow-y-auto bg-slate-50 p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-bold">{x.agentsTitle}</h2>
              <button onClick={() => setAgentsOpen(false)} className="rounded-md border border-slate-300 bg-white px-3 py-1 text-sm font-semibold">
                {x.close}
              </button>
            </div>
            <div role="tablist" className="mb-3 flex gap-2">
              {([['maps', x.tabMaps], ['audit', x.tabAudit]] as ['maps' | 'audit', string][]).filter(([k]) => k === 'audit' || adkUrl.trim()).map(([k, l]) => (
                <button
                  key={k}
                  role="tab"
                  aria-selected={agentTab === k}
                  onClick={() => setAgentTab(k)}
                  className={`rounded-md px-3 py-1.5 text-sm font-semibold ${agentTab === k ? 'bg-slate-900 text-white' : 'border border-slate-300 bg-white text-slate-700'}`}
                >
                  {l}
                </button>
              ))}
            </div>
            <div className={agentTab === 'maps' && adkUrl.trim() ? 'mx-auto max-w-[420px]' : 'hidden'}>
              <AgentSidebar
                isOpen
                onToggle={() => setAgentsOpen(false)}
                lang={lang}
                stateData={state}
                selectedChain={chain}
                selectedOption={chosen}
                adkUrl={adkUrl}
                appName={appName}
                onSaveConfig={(u, a) => { setAdkUrl(u); setAppName(a); }}
                onApplyAgentBrief={applyAgentBrief}
              />
            </div>
            <div className={agentTab === 'audit' ? '' : 'hidden'}>
              <AgentStage />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
