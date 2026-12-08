import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Database,
  Flame,
  Network,
  Scale,
  ShieldCheck,
  TrendingUp,
  Zap,
} from 'lucide-react';
import type { StateBundle } from '../types';
import { cleanOrgName } from '../lib/routingEngine';
import { MODELLED_COUNTERFACTUAL_RULE, rankCoordinatorsByModelledImpact } from '../lib/modelRule';

interface NetworkAuditViewProps {
  stateData: StateBundle;
  onJumpToCase: (caseId: string) => void;
}

export const NetworkAuditView: React.FC<NetworkAuditViewProps> = ({
  stateData,
  onJumpToCase,
}) => {
  // Default select the #1 highest-impact effort (most child-days saved)
  const rankedCoordinators = useMemo(
    () => rankCoordinatorsByModelledImpact(stateData.coordinator_audit),
    [stateData.coordinator_audit]
  );

  const [selectedHubIds, setSelectedHubIds] = useState<string[]>(() =>
    rankedCoordinators[0] ? [rankedCoordinators[0].provider_id] : []
  );

  // Sync default selection when switching states
  React.useEffect(() => {
    setSelectedHubIds(rankedCoordinators[0] ? [rankedCoordinators[0].provider_id] : []);
  }, [stateData.state_code, rankedCoordinators]);

  const toggleHub = (id: string) => {
    setSelectedHubIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const simTotals = useMemo(() => {
    const chosen = rankedCoordinators.filter((c) => selectedHubIds.includes(c.provider_id));
    // Adding rescued counts across selected hubs assumes each chain passes through exactly one of the four coordinators (true in NY: 11 each).
    const rescued = chosen.reduce((acc, c) => acc + c.counterfactual_rescued_episodes, 0);
    const daysSaved = chosen.reduce((acc, c) => acc + c.counterfactual_child_days_saved, 0);
    const baselineCompliant = stateData.kpis.total_chains - stateData.kpis.breached_45d_chains;
    const newCompliant = Math.min(stateData.kpis.total_chains, baselineCompliant + rescued);
    const newCompliancePct = Math.round((newCompliant / Math.max(1, stateData.kpis.total_chains)) * 1000) / 10;

    return {
      hubsCount: chosen.length,
      rescued,
      daysSaved,
      baselineCompliant,
      newCompliant,
      newCompliancePct,
    };
  }, [rankedCoordinators, selectedHubIds, stateData.kpis]);

  const topEffort = rankedCoordinators[0];

  return (
    <div className="space-y-5">
      {/* Hero Banner: Top Efforts Executive Summary */}
      <section className="rounded-2xl border border-indigo-200 bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 p-5 text-white shadow-md">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/20 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-indigo-200 ring-1 ring-indigo-400/30">
              <Flame className="h-3.5 w-3.5 text-amber-400" />
              Track 2 · Top Systemic Efforts ({stateData.state_name})
            </div>
            <h2 className="mt-2.5 text-xl font-bold tracking-tight">
              Where One Operational Fix Would Cut the Most Modelled Child-Days
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
              Flat provider spreadsheets blame busy downstream evaluation clinics. Traversing multi-hop{' '}
              <span className="font-mono text-indigo-200">case_chain_id</span> paths in BigQuery Property Graph
              exposes low-wait intake desks whose <span className="font-mono text-amber-300">paper_fax</span> handoffs
              trigger 3-to-4-hop statutory breaches.
            </p>
          </div>

          {/* Live Counterfactual Impact KPI Box */}
          <div className="max-w-md rounded-xl border border-white/15 bg-white/10 p-3 backdrop-blur">
            <div className="grid grid-cols-3 gap-2.5">
              <div className="text-center">
                <div className="text-[10px] font-semibold uppercase text-slate-300">Modelled Compliance</div>
                <div className="mt-0.5 font-mono text-lg font-extrabold text-emerald-300">
                  {stateData.kpis.episode_compliance_pct}% → {simTotals.newCompliancePct}%
                </div>
                <div className="text-[10px] text-slate-300">
                  {simTotals.hubsCount} hub{simTotals.hubsCount === 1 ? '' : 's'} selected
                </div>
              </div>
              <div className="border-l border-white/15 pl-2.5 text-center">
                <div className="text-[10px] font-semibold uppercase text-slate-300">Would Rescue</div>
                <div className="mt-0.5 font-mono text-lg font-extrabold text-white">
                  +{simTotals.rescued}
                </div>
                <div className="text-[10px] text-emerald-200">would rescue under this model</div>
              </div>
              <div className="border-l border-white/15 pl-2.5 text-center">
                <div className="text-[10px] font-semibold uppercase text-slate-300">Child-Days Cut</div>
                <div className="mt-0.5 font-mono text-lg font-extrabold text-amber-300">
                  {simTotals.daysSaved}d
                </div>
                <div className="text-[10px] text-slate-300">under this model</div>
              </div>
            </div>
            <p className="mt-2 border-t border-white/15 pt-1.5 text-[10px] leading-snug text-indigo-100">
              {MODELLED_COUNTERFACTUAL_RULE}
            </p>
          </div>
        </div>

        {/* Regional Lead Agency Context Cards */}
        <div className="mt-4 grid grid-cols-1 gap-2.5 md:grid-cols-3">
          {stateData.agencies.map((ag) => (
            <div
              key={ag.agency_id}
              className="rounded-xl border border-white/10 bg-white/5 px-3.5 py-2.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-bold text-amber-300">
                  {ag.agency_id} [Synthetic]
                </span>
                <span className="rounded-full bg-rose-500/20 px-2 py-0.5 font-mono text-[11px] font-bold text-rose-200">
                  {ag.timely_45d_pct}% ≤45d
                </span>
              </div>
              <div className="mt-1 font-semibold text-white">{ag.served_counties}</div>
              <div className="mt-0.5 text-[11px] text-slate-300">
                {ag.annual_referrals_received.toLocaleString()} annual referrals ·{' '}
                {ag.ifsp_delayed_capacity_count.toLocaleString()} delayed by capacity
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Interactive Top Efforts Simulator + Flat SQL vs Graph Reality */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left (7 cols): Interactive Top Efforts Counterfactual Simulator */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <Zap className="h-4 w-4 text-amber-500" />
                <h3 className="text-sm font-bold text-slate-900">
                  Top Efforts Simulator · Upgrade Intake Desks from Paper Fax → E-Portal
                </h3>
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                Toggle one or more intake coordinator hubs to see how many chains each upgrade would rescue under this
                model (applies to routed episodes, including downstream fax links).
              </p>
            </div>

            <button
              type="button"
              onClick={() =>
                setSelectedHubIds(
                  selectedHubIds.length === rankedCoordinators.length
                    ? rankedCoordinators[0]
                      ? [rankedCoordinators[0].provider_id]
                      : []
                    : rankedCoordinators.map((c) => c.provider_id)
                )
              }
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
            >
              {selectedHubIds.length === rankedCoordinators.length ? 'Reset to #1 Effort' : 'Select All Hubs'}
            </button>
          </div>

          <div className="mt-4 space-y-2.5">
            {rankedCoordinators.map((hub, idx) => {
              const checked = selectedHubIds.includes(hub.provider_id);
              const barBefore = Math.min(100, Math.round((hub.mean_episode_wait_d / 65) * 100));
              const barAfter = Math.min(100, Math.round((hub.counterfactual_new_mean_wait_d / 65) * 100));

              return (
                <div
                  key={hub.provider_id}
                  onClick={() => toggleHub(hub.provider_id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') toggleHub(hub.provider_id);
                  }}
                  className={`cursor-pointer rounded-xl border p-3.5 transition ${
                    checked
                      ? 'border-emerald-500 bg-emerald-50/40 ring-2 ring-emerald-500/15'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      <div
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border text-xs font-bold ${
                          checked
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : 'border-slate-300 bg-white text-transparent'
                        }`}
                      >
                        ✓
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                              idx === 0
                                ? 'bg-amber-500 text-white'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            Effort #{idx + 1}
                          </span>
                          <span className="text-xs font-bold text-slate-900">
                            {cleanOrgName(hub.name)}
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-amber-700">
                          {hub.provider_id} · {hub.county_name}, {stateData.state_code} · [Synthetic] · Internal Wait:{' '}
                          <strong className="text-slate-900">{hub.median_internal_wait_days}d</strong> (looks healthy
                          in flat SQL!)
                        </div>
                      </div>
                    </div>

                    <div className="text-right">
                      <div className="font-mono text-xs font-extrabold text-emerald-700">
                        would rescue under this model: +{hub.counterfactual_rescued_episodes} ·{' '}
                        {hub.counterfactual_child_days_saved}d cut
                      </div>
                      <div className="text-[10px] text-slate-500">
                        Observed: {hub.chains_over_45d}/{hub.routed_episodes} breached ({hub.breach_rate_pct}%) ·{' '}
                        {hub.fax_episodes} fax cases
                      </div>
                    </div>
                  </div>

                  {/* Mean Wait Before vs After Bar */}
                  <div className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    <div>
                      <div className="flex justify-between text-[10px] font-semibold text-rose-700">
                        <span>Current Mean Episode Wait</span>
                        <span className="font-mono">{hub.mean_episode_wait_d}d</span>
                      </div>
                      <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-rose-500"
                          style={{ width: `${barBefore}%` }}
                        />
                      </div>
                    </div>
                    <div>
                      <div className="flex justify-between text-[10px] font-semibold text-emerald-700">
                        <span>Modelled Mean Wait</span>
                        <span className="font-mono">
                          {hub.counterfactual_new_mean_wait_d}d{' '}
                          {hub.counterfactual_new_mean_wait_d <= 45 ? '(<=45d)' : '(>45d)'}
                        </span>
                      </div>
                      <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                          style={{ width: `${barAfter}%` }}
                        />
                      </div>
                    </div>
                  </div>
                  <p className="mt-2 text-[10px] text-slate-500">{MODELLED_COUNTERFACTUAL_RULE}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Right (5 cols): Flat SQL Trap vs. Property Graph Reality */}
        <section className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-5">
          <div>
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-rose-600" />
              <h3 className="text-sm font-bold text-slate-900">
                Why Flat SQL Misses the Bottleneck
              </h3>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Sorting providers by <span className="font-mono">active_waitlist_count</span> only flags downstream
              symptoms—not the upstream intake desk creating bounce loops.
            </p>

            {/* Wrong Flat SQL Ranking */}
            <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50/50 p-3">
              <div className="flex items-center justify-between text-[11px] font-bold text-rose-800">
                <span>Flat SQL: ORDER BY active_waitlist_count DESC</span>
                <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px]">Symptom Only</span>
              </div>
              <div className="mt-2 space-y-1.5">
                {stateData.flat_top_waitlist.slice(0, 4).map((row, idx) => (
                  <div
                    key={row.provider_id}
                    className="flex items-center justify-between rounded-lg bg-white/90 px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="truncate font-semibold text-slate-900">
                        #{idx + 1} {cleanOrgName(row.name)}
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        {row.provider_id} · {row.node_role.replace(/_/g, ' ')} · Bilingual:{' '}
                        {row.bilingual_services_listed ? 'Yes' : 'No'}
                      </div>
                    </div>
                    <div className="shrink-0 text-right font-mono">
                      <div className="font-bold text-rose-700">{row.active_waitlist_count} waiting</div>
                      <div className="text-[10px] text-slate-500">{row.median_internal_wait_days}d wait</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Graph Reality Callout */}
            {topEffort && (
              <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
                <div className="flex items-center justify-between text-[11px] font-bold text-emerald-900">
                  <span className="inline-flex items-center gap-1">
                    <Network className="h-3.5 w-3.5 text-emerald-700" />
                    ISO GQL Property Graph Root Cause
                  </span>
                  <span className="rounded bg-emerald-200/80 px-1.5 py-0.5 text-[10px] text-emerald-900">
                    -{`{2,4}`}-&gt; Traversal
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-800">
                  <strong>{cleanOrgName(topEffort.name)}</strong> (<span className="font-mono">{topEffort.provider_id}</span>)
                  has only a <strong>{topEffort.median_internal_wait_days}-day internal wait</strong> (waitlist:{' '}
                  {topEffort.active_waitlist_count}), so it ranks near the bottom of flat SQL—yet{' '}
                  <strong>
                    {topEffort.chains_over_45d} of {topEffort.routed_episodes} ({topEffort.breach_rate_pct}%)
                  </strong>{' '}
                  of toddlers routed through it breach 45 days via <span className="font-mono">paper_fax</span> bounces!
                </p>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onJumpToCase(stateData.spotlight_breach_chain_id)}
            className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2.5 text-xs font-bold text-white transition hover:bg-indigo-700"
          >
            <span>Inspect Spotlight Breach ({stateData.spotlight_breach_chain_id}) in Track 1</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </section>
      </div>

      {/* Bottom Row: Post-Output Equity Audit (Bias Firewall) + NY NSCH Screening Gap */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Post-Output Equity Audit */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Scale className="h-4 w-4 text-indigo-600" />
              <h3 className="text-sm font-bold text-slate-900">Post-Output Equity Audit</h3>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-800">
              <ShieldCheck className="h-3 w-3" />
              Joined Strictly Post-Output (Never Used in Routing)
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Compares <span className="font-mono">child_home_tract_geoid</span> demographics across &gt;45d breached vs.
            ≤45d timely episodes to audit structural disparities without biasing routing rules.
          </p>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-2 pr-2">IFSP Status</th>
                  <th className="px-2 py-2 text-right">Cases</th>
                  <th className="px-2 py-2 text-right">Poverty</th>
                  <th className="px-2 py-2 text-right">No-Car</th>
                  <th className="px-2 py-2 text-right">audit_Black</th>
                  <th className="px-2 py-2 text-right">audit_Hisp</th>
                  <th className="pl-2 py-2 text-right">audit_White</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stateData.equity_audit.map((row) => (
                  <tr key={row.ifsp_status} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-2 font-semibold">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ${
                          row.ifsp_status.includes('Breached')
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {row.ifsp_status}
                      </span>
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono font-bold">{row.episodes}</td>
                    <td className="px-2 py-2.5 text-right font-mono">{row.avg_tract_poverty_pct}%</td>
                    <td className="px-2 py-2.5 text-right font-mono font-semibold text-amber-800">
                      {row.avg_no_vehicle_pct}%
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono text-slate-600">{row.audit_black_pct}%</td>
                    <td className="px-2 py-2.5 text-right font-mono text-slate-600">{row.audit_hispanic_pct}%</td>
                    <td className="pl-2 py-2.5 text-right font-mono text-slate-600">{row.audit_white_pct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-[11px] leading-relaxed text-slate-700">
            <strong>{stateData.state_name} Insight:</strong> Both urban high-zero-vehicle neighborhoods (Bronx up to{' '}
            <strong>86.2%</strong> no-car) and rural North Country / Delaware tracts experience multi-hop delays. Under
            the model, re-routing would bring these chains within 45 days; the zero-vehicle guardrail flags unreachable
            trips.
          </div>
        </section>

        {/* NSCH Statewide Language/Income Gap + Data Traps Caught */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-teal-600" />
              <h3 className="text-sm font-bold text-slate-900">
                {stateData.state_name} Screening Gap (HRSA NSCH · Statewide Only)
              </h3>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-900">
              <AlertTriangle className="h-3 w-3" />
              6 Strata · Never Joined Raw to Tracts
            </span>
          </div>

          <div className="mt-3 space-y-2">
            {stateData.nsch_strata.map((s) => {
              const pct = Math.round(s.standardized_screening_rate_pct * 1000) / 10;
              const isNonEng = s.primary_home_language.includes('Non-English');
              return (
                <div key={s.survey_stratum_id}>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-slate-700">
                      <strong>{s.household_income_fpl_band}</strong> ·{' '}
                      <span className={isNonEng ? 'font-semibold text-indigo-700' : 'text-slate-600'}>
                        {isNonEng ? 'Non-English Home Language' : 'English Home Language'}
                      </span>
                    </span>
                    <span className="font-mono font-bold text-slate-900">{pct}% screened</span>
                  </div>
                  <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full ${isNonEng ? 'bg-indigo-500' : 'bg-teal-500'}`}
                      style={{ width: `${Math.min(100, pct * 2.2)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-3 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5 text-[11px] text-emerald-950">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <span>
              <strong>Data Traps Handled Honestly:</strong> ACS <span className="font-mono">limited_english_rate</span>{' '}
              is <span className="font-mono">0.0</span> across all {stateData.kpis.zero_lep_tracts_count}{' '}
              {stateData.state_code} tracts, so our matching engine relies on NSCH language disparity context +
              provider-level <span className="font-mono">bilingual_services_listed</span> flags instead.
            </span>
          </div>
        </section>
      </div>

      {/* Bottom subtle CTA */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <TrendingUp className="h-4 w-4 text-emerald-600" />
          {MODELLED_COUNTERFACTUAL_RULE}
        </span>
        <span className="font-mono text-[11px] text-amber-700">100% synthetic data · [Synthetic] CareNode Network</span>
      </div>
    </div>
  );
};
