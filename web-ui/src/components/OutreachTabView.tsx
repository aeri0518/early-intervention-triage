import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Car,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Filter,
  Info,
  MapPin,
  PauseCircle,
  Scale,
  Search,
  ShieldCheck,
  Users,
  Video,
} from 'lucide-react';
import type { OutreachTract, ProviderNode, StateBundle } from '../types';

export type OutreachBucketKey = 'ready_mobile' | 'tele_eval_required' | 'hold_bottleneck';

export interface OutreachBucketMeta {
  key: OutreachBucketKey;
  label: string;
  shortLabel: string;
  rule: string;
  actionGuidance: string;
}

export const OUTREACH_DISTANCE_THRESHOLD_KM = 50;

export const OUTREACH_BUCKETS: Record<OutreachBucketKey, OutreachBucketMeta> = {
  ready_mobile: {
    key: 'ready_mobile',
    label: 'Ready for Mobile Screening',
    shortLabel: 'Ready (≤50 km)',
    rule: 'downstream_45d_ready && km ≤ 50',
    actionGuidance: 'Deploy mobile screening; local bilingual Medicaid eval hub ready',
  },
  tele_eval_required: {
    key: 'tele_eval_required',
    label: 'Tele-Eval Required (>50 km)',
    shortLabel: 'Tele-Eval (>50 km)',
    rule: 'km_to_bilingual_medicaid_eval > 50',
    actionGuidance: 'Pair outreach with Tele-Eval / Home-Based EI (hub >50 km away)',
  },
  hold_bottleneck: {
    key: 'hold_bottleneck',
    label: 'Hold — Fix Downstream Bottleneck First',
    shortLabel: 'Hold (Backlog ≤50 km)',
    rule: '!downstream_45d_ready && km ≤ 50',
    actionGuidance: 'Hold mobile blitz until nearby eval hub backlog (>22d wait) is cleared',
  },
};

export function classifyOutreachTract(tract: OutreachTract): OutreachBucketKey {
  if (tract.km_to_bilingual_medicaid_eval > OUTREACH_DISTANCE_THRESHOLD_KM) {
    return 'tele_eval_required';
  }
  if (tract.downstream_45d_ready) {
    return 'ready_mobile';
  }
  return 'hold_bottleneck';
}

interface OutreachTabViewProps {
  stateData: StateBundle;
}

type SortKey = 'priority_score' | 'children_under_5_count' | 'km_to_bilingual_medicaid_eval' | 'no_vehicle_pct';

interface ClassifiedTract {
  tract: OutreachTract;
  bucket: OutreachBucketKey;
  evalCounty: string;
  evalWaitDays: number | null;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

export const OutreachTabView: React.FC<OutreachTabViewProps> = ({ stateData }) => {
  const [bucketFilter, setBucketFilter] = useState<'all' | OutreachBucketKey>('all');
  const [countyFilter, setCountyFilter] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [sortBy, setSortBy] = useState<SortKey>('priority_score');
  const [showAllRows, setShowAllRows] = useState<boolean>(false);
  const [showTractAuditRows, setShowTractAuditRows] = useState<boolean>(false);

  // Reset filters when state changes
  React.useEffect(() => {
    setBucketFilter('all');
    setCountyFilter('all');
    setSearchTerm('');
    setShowAllRows(false);
    setShowTractAuditRows(false);
  }, [stateData.state_code]);

  const providerById = useMemo(() => {
    const map = new Map<string, ProviderNode>();
    for (const p of stateData.providers) {
      map.set(p.provider_id, p);
    }
    return map;
  }, [stateData.providers]);

  const classifiedTracts = useMemo<ClassifiedTract[]>(() => {
    return stateData.outreach_tracts.map((tract) => {
      const provider = tract.nearest_bilingual_eval_id
        ? providerById.get(tract.nearest_bilingual_eval_id)
        : undefined;
      return {
        tract,
        bucket: classifyOutreachTract(tract),
        // Never use provider.name or provider.city (synthetic city mismatch); county_name only.
        evalCounty: provider?.county_name ?? tract.county_name,
        evalWaitDays: provider ? provider.median_internal_wait_days : null,
      };
    });
  }, [stateData.outreach_tracts, providerById]);

  const counties = useMemo(() => {
    return Array.from(new Set(stateData.outreach_tracts.map((t) => t.county_name))).sort();
  }, [stateData.outreach_tracts]);

  const bucketSummaries = useMemo(() => {
    const keys: OutreachBucketKey[] = ['ready_mobile', 'tele_eval_required', 'hold_bottleneck'];
    return keys.map((key) => {
      const items = classifiedTracts.filter((c) => c.bucket === key);
      const count = items.length;
      const under5 = items.reduce((acc, c) => acc + c.tract.children_under_5_count, 0);
      const bucketCounties = Array.from(new Set(items.map((c) => c.tract.county_name))).sort();
      const kms = items.map((c) => c.tract.km_to_bilingual_medicaid_eval);
      const minKm = kms.length > 0 ? Math.min(...kms) : 0;
      const maxKm = kms.length > 0 ? Math.max(...kms) : 0;
      const rawFlaggedReadyCount = items.filter((c) => c.tract.downstream_45d_ready).length;

      // Post-output audit aggregates (computed strictly for bottom audit panel; never used in sorting/routing)
      const avgPoverty = count > 0 ? round1(items.reduce((a, c) => a + c.tract.poverty_pct, 0) / count) : 0;
      const avgNoVehicle = count > 0 ? round1(items.reduce((a, c) => a + c.tract.no_vehicle_pct, 0) / count) : 0;
      const avgBlack = count > 0 ? round1(items.reduce((a, c) => a + c.tract.post_audit_black_pct, 0) / count) : 0;
      const avgHispanic =
        count > 0 ? round1(items.reduce((a, c) => a + c.tract.post_audit_hispanic_pct, 0) / count) : 0;
      const avgWhite = count > 0 ? round1(items.reduce((a, c) => a + c.tract.post_audit_white_pct, 0) / count) : 0;

      return {
        meta: OUTREACH_BUCKETS[key],
        count,
        under5,
        counties: bucketCounties,
        minKm: round1(minKm),
        maxKm: round1(maxKm),
        rawFlaggedReadyCount,
        avgPoverty,
        avgNoVehicle,
        avgBlack,
        avgHispanic,
        avgWhite,
      };
    });
  }, [classifiedTracts]);

  const teleSummary = bucketSummaries.find((b) => b.meta.key === 'tele_eval_required');
  const holdSummary = bucketSummaries.find((b) => b.meta.key === 'hold_bottleneck');
  const readySummary = bucketSummaries.find((b) => b.meta.key === 'ready_mobile');

  const filteredTracts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const rows = classifiedTracts.filter((item) => {
      if (bucketFilter !== 'all' && item.bucket !== bucketFilter) return false;
      if (countyFilter !== 'all' && item.tract.county_name !== countyFilter) return false;
      if (q) {
        const matchGeoid = item.tract.census_tract_geoid.toLowerCase().includes(q);
        const matchCounty = item.tract.county_name.toLowerCase().includes(q);
        const matchHub = (item.tract.nearest_bilingual_eval_id ?? '').toLowerCase().includes(q);
        if (!matchGeoid && !matchCounty && !matchHub) return false;
      }
      return true;
    });

    return [...rows].sort((a, b) => {
      if (sortBy === 'km_to_bilingual_medicaid_eval') {
        return b.tract.km_to_bilingual_medicaid_eval - a.tract.km_to_bilingual_medicaid_eval;
      }
      if (sortBy === 'children_under_5_count') {
        return b.tract.children_under_5_count - a.tract.children_under_5_count;
      }
      if (sortBy === 'no_vehicle_pct') {
        return b.tract.no_vehicle_pct - a.tract.no_vehicle_pct;
      }
      return (
        b.tract.priority_score - a.tract.priority_score ||
        b.tract.children_under_5_count - a.tract.children_under_5_count
      );
    });
  }, [classifiedTracts, bucketFilter, countyFilter, searchTerm, sortBy]);

  const visibleTracts = showAllRows ? filteredTracts : filteredTracts.slice(0, 20);

  const totalTracts = stateData.outreach_tracts.length;
  const zeroLepCount = stateData.outreach_tracts.filter((t) => t.limited_english_rate_raw === 0).length;
  const lepChipText =
    totalTracts > 0 && zeroLepCount === totalTracts
      ? `limited_english_rate = 0.0 in all ${totalTracts} tracts: not used`
      : `limited_english_rate = 0.0 in ${zeroLepCount} of ${totalTracts} tracts: not used`;

  const nschGap = useMemo(() => {
    const nonEng = stateData.nsch_strata.filter((s) => s.primary_home_language.includes('Non-English'));
    const eng = stateData.nsch_strata.filter((s) => !s.primary_home_language.includes('Non-English'));
    const lowestNonEng = nonEng.length
      ? Math.min(...nonEng.map((s) => s.standardized_screening_rate_pct))
      : null;
    const highestEng = eng.length
      ? Math.max(...eng.map((s) => s.standardized_screening_rate_pct))
      : null;
    return {
      lowestNonEngPct: lowestNonEng !== null ? round1(lowestNonEng * 100) : null,
      highestEngPct: highestEng !== null ? round1(highestEng * 100) : null,
    };
  }, [stateData.nsch_strata]);

  const bucketBadgeStyle = (bucket: OutreachBucketKey) => {
    if (bucket === 'ready_mobile') {
      return 'border-emerald-200 bg-emerald-50 text-emerald-800';
    }
    if (bucket === 'tele_eval_required') {
      return 'border-indigo-200 bg-indigo-50 text-indigo-800';
    }
    return 'border-rose-200 bg-rose-50 text-rose-800';
  };

  return (
    <div className="space-y-5">
      {/* Hero Banner: Track 3 Community Screening Outreach */}
      <section className="rounded-2xl border border-teal-200 bg-gradient-to-br from-slate-900 via-slate-900 to-teal-950 p-5 text-white shadow-md">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-500/20 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-teal-200 ring-1 ring-teal-400/30">
                <MapPin className="h-3.5 w-3.5 text-teal-300" />
                Track 3 · Community Screening Outreach ({stateData.state_name})
              </span>
              <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 font-mono text-[10px] font-bold text-amber-200 ring-1 ring-amber-400/30">
                100% synthetic data · [Synthetic] CareNode Network
              </span>
              <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-semibold text-slate-200">
                Read-Only Triage View
              </span>
            </div>

            <h2 className="mt-2.5 text-xl font-bold tracking-tight">
              Match Mobile Screening Blitzes to Real Downstream Capacity &amp; Distance
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
              Screening toddlers without verifying downstream 45-day capacity or family travel distance creates stranded
              referrals. Each of {stateData.state_name}&rsquo;s{' '}
              <span className="font-mono font-semibold text-white">{totalTracts}</span> ACS tracts (
              <span className="font-mono font-semibold text-white">
                {stateData.kpis.children_under_5.toLocaleString()}
              </span>{' '}
              children under 5) is classified into three operational readiness buckets before dispatching mobile units.
            </p>
          </div>

          {/* Modelled Priority Score Transparency Box */}
          <div className="max-w-sm rounded-xl border border-white/15 bg-white/10 p-3 text-xs backdrop-blur">
            <div className="flex items-center gap-1.5 font-bold text-amber-200">
              <Info className="h-3.5 w-3.5 shrink-0" />
              <span>Priority Score: Assumption / Modelled</span>
            </div>
            <p className="mt-1 text-[11px] leading-snug text-slate-200">
              <span className="font-semibold text-white">
                Assumption / Modelled (no audit_* or limited_english_rate):
              </span>{' '}
              45% tract poverty rate + 30% zero-vehicle rate (capped) + 25% under-5 child volume. Operational need
              index only — never uses racial demographics or zero-filled LEP.
            </p>
          </div>
        </div>

        {/* Data Rigor Fix Callout (fixes compile_ui_data.py:357 distance-blind downstream_45d_ready flag) */}
        <div className="mt-4 flex flex-wrap items-start gap-2.5 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-100">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
          <div>
            <strong className="text-white">Distance-Guardrail Correction Applied:</strong> The precompiled{' '}
            <span className="font-mono text-amber-200">downstream_45d_ready</span> flag only checks whether the nearest
            bilingual Medicaid hub has ≤22d internal wait, ignoring distance.{' '}
            {teleSummary && teleSummary.count > 0 ? (
              <>
                In {stateData.state_code},{' '}
                <strong className="text-white">
                  {teleSummary.rawFlaggedReadyCount} of {teleSummary.count}
                </strong>{' '}
                tracts over {OUTREACH_DISTANCE_THRESHOLD_KM} km ({teleSummary.minKm}–{teleSummary.maxKm} km away across{' '}
                {teleSummary.counties.join(', ')}) were marked ready despite prohibitive travel — reclassified below as{' '}
                <strong className="text-white">Tele-Eval Required (&gt;50 km)</strong>.
              </>
            ) : (
              <>All tracts within this state are evaluated against both wait readiness and the 50 km distance guardrail.</>
            )}
          </div>
        </div>
      </section>

      {/* 3 Honest Readiness Bucket Summary Cards (Interactive Filter) */}
      <section className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
        {bucketSummaries.map((b) => {
          const isActive = bucketFilter === b.meta.key;
          const isReady = b.meta.key === 'ready_mobile';
          const isTele = b.meta.key === 'tele_eval_required';

          const accentRing = isReady
            ? isActive
              ? 'border-emerald-500 bg-emerald-50/70 ring-2 ring-emerald-500/20'
              : 'border-emerald-200 bg-white hover:border-emerald-400'
            : isTele
              ? isActive
                ? 'border-indigo-500 bg-indigo-50/70 ring-2 ring-indigo-500/20'
                : 'border-indigo-200 bg-white hover:border-indigo-400'
              : isActive
                ? 'border-rose-500 bg-rose-50/70 ring-2 ring-rose-500/20'
                : 'border-rose-200 bg-white hover:border-rose-400';

          const iconEl = isReady ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          ) : isTele ? (
            <Video className="h-4 w-4 text-indigo-600" />
          ) : (
            <PauseCircle className="h-4 w-4 text-rose-600" />
          );

          const countColor = isReady ? 'text-emerald-700' : isTele ? 'text-indigo-700' : 'text-rose-700';

          return (
            <button
              key={b.meta.key}
              type="button"
              onClick={() => setBucketFilter(isActive ? 'all' : b.meta.key)}
              className={`flex flex-col justify-between rounded-2xl border p-4 text-left shadow-sm transition ${accentRing}`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                    {iconEl}
                    <span>{b.meta.label}</span>
                  </div>
                  <span className={`font-mono text-xl font-extrabold ${countColor}`}>{b.count}</span>
                </div>
                <div className="mt-1 font-mono text-[10px] text-slate-500">{b.meta.rule}</div>
                <p className="mt-2 text-[11px] leading-snug text-slate-700">{b.meta.actionGuidance}</p>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5 border-t border-slate-100 pt-2.5 text-[11px]">
                <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                  <Users className="h-3.5 w-3.5 text-slate-400" />
                  {b.under5.toLocaleString()} children &lt;5
                </span>
                <span className="font-mono text-[10px] text-slate-600">
                  {b.count > 0 ? `${b.minKm}–${b.maxKm} km` : '0 tracts'}
                </span>
              </div>
              {b.counties.length > 0 && (
                <div className="mt-1 truncate text-[10px] text-slate-500" title={b.counties.join(', ')}>
                  Counties: {b.counties.join(', ')}
                </div>
              )}
            </button>
          );
        })}
      </section>

      {/* Main Content Grid: Operational Tract Table (8 cols) + NSCH Statewide 6-Strata Context (4 cols) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left (8 cols): Operational Outreach Priority Table (ZERO post_audit_* columns, ZERO city names) */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-8">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Operational Outreach Tracts ({filteredTracts.length} of {totalTracts})
                </h3>
                <span
                  title="45% poverty + 30% zero-vehicle (capped) + 25% under-5 count. Excludes all audit_* and limited_english_rate."
                  className="inline-flex items-center rounded border border-slate-300 bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700 cursor-help"
                >
                  45/30/25 Priority Score: Assumption / Modelled (no audit_* or limited_english_rate)
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Hubs are shown by <span className="font-mono">nearest_bilingual_eval_id</span> +{' '}
                <span className="font-mono">county_name</span> + <span className="font-mono">[Synthetic]</span> only
                (no synthetic city names next to km). Post-output demographic audit columns are isolated below.
              </p>
            </div>

            {bucketFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setBucketFilter('all')}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
              >
                Show All 3 Buckets
              </button>
            )}
          </div>

          {/* Filter & Sort Controls */}
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
            <div className="relative min-w-[190px] flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search tract GEOID, county, or hub ID..."
                aria-label="Search outreach tracts"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <Filter className="h-3.5 w-3.5 text-slate-400" />
              <select
                aria-label="Filter by county"
                value={countyFilter}
                onChange={(e) => setCountyFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-teal-500 focus:outline-none"
              >
                <option value="all">All Counties ({counties.length})</option>
                {counties.map((county) => (
                  <option key={county} value={county}>
                    {county}
                  </option>
                ))}
              </select>
            </div>

            <select
              aria-label="Sort outreach tracts"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-teal-500 focus:outline-none"
            >
              <option value="priority_score">Sort: Priority Score (Modelled)</option>
              <option value="children_under_5_count">Sort: Children &lt;5</option>
              <option value="no_vehicle_pct">Sort: Zero-Vehicle %</option>
              <option value="km_to_bilingual_medicaid_eval">Sort: Distance (km)</option>
            </select>
          </div>

          {/* Operational Table */}
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-2 pr-2">Tract GEOID / County</th>
                  <th className="px-2 py-2">Readiness Bucket</th>
                  <th
                    className="px-2 py-2 text-right"
                    title="Assumption / Modelled (45% poverty, 30% zero-vehicle, 25% under-5; no audit_* or limited_english_rate)"
                  >
                    Score (Modelled)
                  </th>
                  <th className="px-2 py-2 text-right">Kids &lt;5</th>
                  <th className="px-2 py-2 text-right">Poverty / No-Car</th>
                  <th className="pl-2 py-2">Nearest Bilingual Medicaid Hub (ID + County)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleTracts.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-xs text-slate-500">
                      No tracts match the selected bucket, county, or search filter.
                    </td>
                  </tr>
                ) : (
                  visibleTracts.map(({ tract, bucket, evalCounty, evalWaitDays }) => (
                    <tr key={tract.census_tract_geoid} className="hover:bg-slate-50/80">
                      <td className="py-2.5 pr-2">
                        <div className="font-mono text-[11px] font-bold text-slate-900">
                          {tract.census_tract_geoid}
                        </div>
                        <div className="text-[11px] text-slate-600">{tract.county_name}</div>
                      </td>

                      <td className="px-2 py-2.5">
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${bucketBadgeStyle(
                            bucket
                          )}`}
                        >
                          {OUTREACH_BUCKETS[bucket].label}
                        </span>
                        {bucket === 'tele_eval_required' && !tract.downstream_45d_ready && (
                          <div className="mt-0.5 text-[10px] font-medium text-rose-700">
                            Also eval wait &gt;22d
                          </div>
                        )}
                      </td>

                      <td className="px-2 py-2.5 text-right">
                        <div className="font-mono text-xs font-extrabold text-slate-900">
                          {tract.priority_score.toFixed(1)}
                        </div>
                        <div className="text-[9px] font-medium text-slate-500">Assumption</div>
                      </td>

                      <td className="px-2 py-2.5 text-right font-mono font-semibold text-slate-800">
                        {tract.children_under_5_count.toLocaleString()}
                      </td>

                      <td className="px-2 py-2.5 text-right font-mono text-[11px]">
                        <div className="text-slate-800">{tract.poverty_pct.toFixed(1)}% pov</div>
                        <div className="inline-flex items-center gap-0.5 font-semibold text-amber-800">
                          <Car className="h-3 w-3" />
                          {tract.no_vehicle_pct.toFixed(1)}%
                        </div>
                      </td>

                      <td className="pl-2 py-2.5">
                        <div className="font-mono text-[11px] font-semibold text-slate-900">
                          {tract.nearest_bilingual_eval_id ? (
                            <>
                              {tract.nearest_bilingual_eval_id} · {evalCounty}{' '}
                              <span className="text-amber-700">[Synthetic]</span>
                            </>
                          ) : (
                            <span className="text-rose-700">None enrolled</span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[10px] text-slate-600">
                          <span
                            className={
                              tract.km_to_bilingual_medicaid_eval > OUTREACH_DISTANCE_THRESHOLD_KM
                                ? 'font-bold text-indigo-700'
                                : 'text-slate-700'
                            }
                          >
                            {tract.km_to_bilingual_medicaid_eval.toFixed(1)} km (straight-line est.)
                          </span>
                          {evalWaitDays !== null && (
                            <span
                              className={`inline-flex items-center gap-0.5 ${
                                evalWaitDays > 22 ? 'font-bold text-rose-700' : 'text-emerald-700'
                              }`}
                            >
                              <Clock className="h-2.5 w-2.5" />
                              hub wait {evalWaitDays}d
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {filteredTracts.length > 20 && (
            <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs">
              <span className="text-slate-500">
                Showing {visibleTracts.length} of {filteredTracts.length} matching tracts
              </span>
              <button
                type="button"
                onClick={() => setShowAllRows((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 font-semibold text-slate-700 hover:bg-slate-100"
              >
                {showAllRows ? (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" />
                    Show Top 20 Only
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" />
                    Show All {filteredTracts.length} Tracts
                  </>
                )}
              </button>
            </div>
          )}
        </section>

        {/* Right (4 cols): NSCH Statewide 6-Strata Screening Gap & Data Trap Guardrails */}
        <section className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-4">
          <div>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <BarChart3 className="h-4 w-4 text-teal-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  HRSA NSCH Screening Gap ({stateData.state_code})
                </h3>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                <AlertTriangle className="h-3 w-3" />
                Statewide · {stateData.nsch_strata.length} Strata
              </span>
            </div>

            <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 text-[11px] leading-snug text-amber-950">
              <strong>Statewide-Only Disclaimer:</strong> NSCH NPM-6 developmental screening strata (2023–2024
              Combined) exist at the <strong>statewide grain only</strong> (6 income × home-language strata). Never
              joined raw onto census tracts or used as tract-level routing weights.
            </div>

            {nschGap.lowestNonEngPct !== null && nschGap.highestEngPct !== null && (
              <div className="mt-2.5 rounded-xl border border-indigo-100 bg-indigo-50/60 px-3 py-2 text-[11px] text-indigo-950">
                Statewide screening drops from{' '}
                <strong className="font-mono">{nschGap.highestEngPct}%</strong> (highest-income English stratum) to{' '}
                <strong className="font-mono">{nschGap.lowestNonEngPct}%</strong> (lowest-income Non-English stratum) —
                a{' '}
                <strong className="font-mono">
                  {round1(nschGap.highestEngPct - nschGap.lowestNonEngPct)} pp
                </strong>{' '}
                screening gap motivating bilingual outreach.
              </div>
            )}

            <div className="mt-3 space-y-2.5">
              {stateData.nsch_strata.map((s) => {
                const screenPct = round1(s.standardized_screening_rate_pct * 100);
                const moePct = round1(s.margin_of_error_pct * 100);
                const followupPct = round1(s.followup_requested_pct * 100);
                const isNonEng = s.primary_home_language.includes('Non-English');

                return (
                  <div key={s.survey_stratum_id} className="rounded-lg border border-slate-100 bg-slate-50/60 p-2">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-medium text-slate-800">
                        <strong>{s.household_income_fpl_band}</strong> ·{' '}
                        <span className={isNonEng ? 'font-semibold text-indigo-700' : 'text-slate-600'}>
                          {isNonEng ? 'Non-English Home' : 'English Home'}
                        </span>
                      </span>
                      <span className="font-mono font-bold text-slate-900">
                        {screenPct}% <span className="font-normal text-slate-500">±{moePct}%</span>
                      </span>
                    </div>
                    <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-200/70">
                      <div
                        className={`h-full rounded-full ${isNonEng ? 'bg-indigo-500' : 'bg-teal-500'}`}
                        style={{ width: `${Math.min(100, screenPct * 2.2)}%` }}
                      />
                    </div>
                    <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-500">
                      <span>n={s.sampled_children_9_35m} (ages 9–35m)</span>
                      <span>Follow-up req: {followupPct}%</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Data-Trap Guardrail Chips */}
          <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Data-Trap Guardrails
            </div>
            <div className="flex flex-wrap gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-mono text-[10px] font-bold text-emerald-900">
                <ShieldCheck className="h-3 w-3 shrink-0 text-emerald-600" />
                {lepChipText}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 font-mono text-[10px] font-bold text-amber-900">
                NSCH statewide grain: not joined to tracts
              </span>
            </div>
            {readySummary && holdSummary && (
              <p className="text-[11px] leading-snug text-slate-600">
                Operational readout: <strong>{readySummary.count}</strong> tracts are ready for immediate mobile
                screening (≤50 km), while <strong>{holdSummary.count}</strong> local tracts sit behind a backlogged hub
                and should be held until downstream wait drops ≤22d.
              </p>
            )}
          </div>
        </section>
      </div>

      {/* STRICT VISUAL FIREWALL — POST-OUTPUT AUDIT SECTION BELOW */}
      <div className="flex items-center gap-3 py-1">
        <div className="h-px flex-1 border-t border-dashed border-slate-300" />
        <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-slate-100 px-3 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-700">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
          Bias Firewall · Post-Output Audit Boundary
        </span>
        <div className="h-px flex-1 border-t border-dashed border-slate-300" />
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-indigo-600" />
            <h3 className="text-sm font-bold text-slate-900">Post-output audit: not used in routing</h3>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-800">
              <ShieldCheck className="h-3 w-3" />
              Joined Strictly Post-Output (Zero Weight in Priority Score or Buckets)
            </span>
            <span className="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
              {lepChipText}
            </span>
          </div>
        </div>

        <p className="mt-1 text-xs text-slate-500">
          The columns below (<span className="font-mono">post_audit_black_pct</span>,{' '}
          <span className="font-mono">post_audit_hispanic_pct</span>,{' '}
          <span className="font-mono">post_audit_white_pct</span>) are displayed strictly after operational bucket
          assignment so teams can audit whether holding backlogged tracts or requiring Tele-Eval disproportionately
          affects specific communities — without feeding race or ethnicity into scoring.
        </p>

        {/* Bucket-Level Post-Output Audit Summary Table */}
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-2 pr-2">Operational Bucket (Assigned Above)</th>
                <th className="px-2 py-2 text-right">Tracts</th>
                <th className="px-2 py-2 text-right">Kids &lt;5</th>
                <th className="px-2 py-2 text-right">Avg Poverty</th>
                <th className="px-2 py-2 text-right">Avg No-Car</th>
                <th className="px-2 py-2 text-right">post_audit_Black</th>
                <th className="px-2 py-2 text-right">post_audit_Hispanic</th>
                <th className="pl-2 py-2 text-right">post_audit_White</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {bucketSummaries.map((b) => (
                <tr key={b.meta.key} className="hover:bg-slate-50">
                  <td className="py-2.5 pr-2">
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${bucketBadgeStyle(
                        b.meta.key
                      )}`}
                    >
                      {b.meta.label}
                    </span>
                  </td>
                  <td className="px-2 py-2.5 text-right font-mono font-bold text-slate-900">{b.count}</td>
                  <td className="px-2 py-2.5 text-right font-mono text-slate-800">
                    {b.under5.toLocaleString()}
                  </td>
                  <td className="px-2 py-2.5 text-right font-mono text-slate-700">{b.avgPoverty}%</td>
                  <td className="px-2 py-2.5 text-right font-mono font-semibold text-amber-800">
                    {b.avgNoVehicle}%
                  </td>
                  <td className="px-2 py-2.5 text-right font-mono text-slate-600">{b.avgBlack}%</td>
                  <td className="px-2 py-2.5 text-right font-mono text-slate-600">{b.avgHispanic}%</td>
                  <td className="pl-2 py-2.5 text-right font-mono text-slate-600">{b.avgWhite}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Expandable Tract-Level Post-Output Audit Table (Strictly Inside Audit Section) */}
        <div className="mt-3 border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={() => setShowTractAuditRows((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            {showTractAuditRows ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
            <span>
              {showTractAuditRows
                ? 'Hide Tract-Level Post-Output Audit Columns'
                : `Inspect Tract-Level Post-Output Audit Columns (${filteredTracts.length} filtered tracts)`}
            </span>
          </button>

          {showTractAuditRows && (
            <div className="mt-3 max-h-72 overflow-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50">
                  <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="px-3 py-2">Tract GEOID</th>
                    <th className="px-2 py-2">County</th>
                    <th className="px-2 py-2">Bucket</th>
                    <th className="px-2 py-2 text-right">post_audit_Black</th>
                    <th className="px-2 py-2 text-right">post_audit_Hispanic</th>
                    <th className="px-3 py-2 text-right">post_audit_White</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {filteredTracts.map(({ tract, bucket }) => (
                    <tr key={tract.census_tract_geoid} className="hover:bg-slate-50">
                      <td className="px-3 py-1.5 font-mono text-[11px] font-semibold text-slate-800">
                        {tract.census_tract_geoid}
                      </td>
                      <td className="px-2 py-1.5 text-[11px] text-slate-600">{tract.county_name}</td>
                      <td className="px-2 py-1.5">
                        <span
                          className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${bucketBadgeStyle(
                            bucket
                          )}`}
                        >
                          {OUTREACH_BUCKETS[bucket].shortLabel}
                        </span>
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono text-[11px] text-slate-600">
                        {tract.post_audit_black_pct.toFixed(1)}%
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono text-[11px] text-slate-600">
                        {tract.post_audit_hispanic_pct.toFixed(1)}%
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-[11px] text-slate-600">
                        {tract.post_audit_white_pct.toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
