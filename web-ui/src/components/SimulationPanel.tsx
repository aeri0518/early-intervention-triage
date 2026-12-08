import React, { useMemo, useState } from 'react';
import { Activity, BarChart3, CheckCircle2, Info, Sparkles } from 'lucide-react';
import type { CandidatePathwayOption, ReferralChain } from '../types';
import { runPairedSimulation } from '../lib/simulate';

interface SimulationPanelProps {
  /** Prioritized caseload chains so user can pick any case; defaults to case 2 (index 1) if no caseId forced. */
  chains: ReferralChain[];
  /** Optional active case ID; defaults to index 1 ("case 2") per R7 spec when omitted. */
  defaultCaseId?: string;
  /** Optional recommended option for fallback when a case has no observed chain hops. */
  recommendedOption?: CandidatePathwayOption | null;
}

export const SimulationPanel: React.FC<SimulationPanelProps> = ({
  chains,
  defaultCaseId,
  recommendedOption,
}) => {
  // R7 default: case 2 (index 1 in the queue), selectable by coordinator
  const fallbackCase2Id = chains[1]?.case_chain_id ?? chains[0]?.case_chain_id ?? '';
  const [selectedSimCaseId, setSelectedSimCaseId] = useState<string>(
    defaultCaseId || fallbackCase2Id
  );

  // Sync only when parent changes defaultCaseId or state switches (never override user's own dropdown choice!)
  React.useEffect(() => {
    if (defaultCaseId && chains.some((c) => c.case_chain_id === defaultCaseId)) {
      setSelectedSimCaseId(defaultCaseId);
    } else {
      setSelectedSimCaseId((prev) =>
        chains.some((c) => c.case_chain_id === prev)
          ? prev
          : (chains[1]?.case_chain_id ?? chains[0]?.case_chain_id ?? '')
      );
    }
  }, [defaultCaseId, chains]);

  const activeChain = useMemo(
    () =>
      chains.find((c) => c.case_chain_id === selectedSimCaseId) ??
      chains[1] ??
      chains[0] ??
      null,
    [chains, selectedSimCaseId]
  );

  const sim = useMemo(() => {
    if (!activeChain) return null;
    return runPairedSimulation(
      activeChain,
      chains,
      100,
      2026,
      recommendedOption?.steps
    );
  }, [activeChain, chains, recommendedOption]);

  if (!activeChain || !sim) return null;

  const maxBinCount = Math.max(
    1,
    ...sim.bins.map((b) => Math.max(b.todayCount, b.fixedCount))
  );

  // Locate 45-day line position across bins
  const firstStart = sim.bins[0]?.startDay ?? 0;
  const lastEnd = (sim.bins[sim.bins.length - 1]?.endDay ?? 80) + 1;
  const day45Pct = Math.max(
    0,
    Math.min(100, ((45 - firstStart) / Math.max(1, lastEnd - firstStart)) * 100)
  );

  const bottlenecksSolved = sim.fixed.runsOver45 < sim.today.runsOver45;

  return (
    <section className="rounded-2xl border border-indigo-200 bg-white p-4 shadow-sm">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <BarChart3 className="h-4 w-4 text-indigo-600" />
            <h3 className="text-sm font-bold text-slate-900">
              Simulation (SIMULATED, not observed)
            </h3>
            <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-indigo-800">
              simulated
            </span>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
              Seed 2026 · 100 runs · {sim.elapsedMs} ms
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Monte Carlo comparison of{' '}
            <span className="font-mono font-semibold text-slate-700">{activeChain.case_chain_id}</span>{' '}
            today vs. under the modelled rule (Modelled: paper_fax handoffs cut to 62% (minimum 6 days), re-referral bounces removed. Not observed.).
          </p>
        </div>

        {/* Case Selector (defaults to Case 2 = index 1) */}
        <div className="flex items-center gap-1.5">
          <label
            htmlFor="sim-case-select"
            className="text-[11px] font-semibold text-slate-600"
          >
            Simulate Case:
          </label>
          <select
            id="sim-case-select"
            value={activeChain.case_chain_id}
            onChange={(e) => setSelectedSimCaseId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs font-semibold text-slate-800 focus:border-indigo-500 focus:outline-none"
          >
            {chains.map((c, idx) => (
              <option key={c.case_chain_id} value={c.case_chain_id}>
                #{idx + 1} {c.case_chain_id} ({c.county_name.replace(' County', '')} · {c.total_wait_days}d ·{' '}
                {c.total_hops}h)
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Required 3 Summary Lines */}
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="rounded-xl border border-rose-200 bg-rose-50/60 px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-rose-700">
            Today (Simulated)
          </div>
          <div className="mt-0.5 text-xs font-extrabold text-rose-950">
            Runs over 45 days today:{' '}
            <span className="font-mono text-sm">{sim.today.runsOver45} of 100</span>
          </div>
          <div className="text-[10px] text-rose-800">
            P10–P90: {sim.today.p10Days}d – {sim.today.p90Days}d
          </div>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
            Modelled Fix (Simulated)
          </div>
          <div className="mt-0.5 text-xs font-extrabold text-emerald-950">
            with the modelled fix:{' '}
            <span className="font-mono text-sm">{sim.fixed.runsOver45} of 100</span>
          </div>
          <div className="text-[10px] text-emerald-800">
            P10–P90: {sim.fixed.p10Days}d – {sim.fixed.p90Days}d
          </div>
        </div>

        <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-700">
            Median Shift
          </div>
          <div className="mt-0.5 text-xs font-extrabold text-slate-900">
            Median total days:{' '}
            <span className="font-mono text-sm">
              {sim.today.medianDays} today, {sim.fixed.medianDays} with the fix
            </span>
          </div>
          <div className="text-[10px] text-indigo-800">
            Observed chain baseline: {activeChain.total_wait_days}d (unchanged)
          </div>
        </div>
      </div>

      {/* Overlay Histogram with 45-Day Statutory Line */}
      <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-3 font-semibold">
            <span className="inline-flex items-center gap-1.5 text-rose-700">
              <span className="h-2.5 w-2.5 rounded-sm bg-rose-500/80" />
              Today (observed channels)
            </span>
            <span className="inline-flex items-center gap-1.5 text-emerald-700">
              <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500/85" />
              With modelled fix
            </span>
            <span className="inline-flex items-center gap-1.5 text-slate-800">
              <span className="h-3 w-0.5 bg-slate-900" />
              45-day IDEA Part C limit
            </span>
          </div>
          <span className="font-mono text-[10px] text-slate-500">
            Bin width: 5 days · 100 runs each
          </span>
        </div>

        <div className="relative h-40 w-full pt-3">
          {/* 45-Day Statutory Vertical Line */}
          <div
            className="pointer-events-none absolute bottom-5 top-0 z-10 w-0.5 bg-slate-900"
            style={{ left: `${day45Pct}%` }}
          >
            <span className="absolute -left-5 -top-3 whitespace-nowrap rounded bg-slate-900 px-1 py-0.5 font-mono text-[9px] font-bold text-white">
              45d
            </span>
          </div>

          {/* Paired Bars */}
          <div className="flex h-full items-end gap-1 pb-5">
            {sim.bins.map((bin) => {
              const todayH = Math.round((bin.todayCount / maxBinCount) * 100);
              const fixedH = Math.round((bin.fixedCount / maxBinCount) * 100);
              return (
                <div
                  key={bin.startDay}
                  className="group relative flex h-full flex-1 flex-col items-center justify-end"
                  title={`${bin.label}: Today=${bin.todayCount}/100, Modelled Fix=${bin.fixedCount}/100`}
                >
                  <div className="flex h-full w-full items-end justify-center gap-0.5">
                    <div
                      className="w-1/2 rounded-t bg-rose-500/80 transition-all duration-300"
                      style={{ height: `${todayH}%`, minHeight: bin.todayCount > 0 ? '3px' : '0px' }}
                    />
                    <div
                      className="w-1/2 rounded-t bg-emerald-500/85 transition-all duration-300"
                      style={{ height: `${fixedH}%`, minHeight: bin.fixedCount > 0 ? '3px' : '0px' }}
                    />
                  </div>
                  <span className="mt-1 truncate font-mono text-[9px] text-slate-500">
                    {bin.startDay}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Extra Coordinator Options Unlocked Once Bottleneck Is Solved (Simulated) */}
      {bottlenecksSolved && (
        <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-900">
            <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
            <span>
              Extra Options Unlocked Once Fax/Bounce Bottleneck Is Solved (simulated ·{' '}
              {Math.max(0, Math.round(45 - sim.fixed.medianDays))}d median headroom)
            </span>
          </div>
          <div className="mt-1.5 grid grid-cols-1 gap-2 text-[11px] text-slate-700 sm:grid-cols-3">
            <div className="flex items-start gap-1.5 rounded-lg bg-white/90 p-2">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
              <span>
                <strong>Prioritize Closer Hub:</strong> Extra headroom allows selecting a closer/transit-accessible
                hub instead of only the fastest slot.
              </span>
            </div>
            <div className="flex items-start gap-1.5 rounded-lg bg-white/90 p-2">
              <Activity className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-600" />
              <span>
                <strong>Home-Based / Tele-Eval Scheduling:</strong> Buffer absorbs caregiver scheduling needs without
                risking a 45-day statutory breach.
              </span>
            </div>
            <div className="flex items-start gap-1.5 rounded-lg bg-white/90 p-2">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-600" />
              <span>
                <strong>Bilingual Continuity:</strong> Removing bounce loops under the model helps keep the child on a
                bilingual-listed eval-to-therapy track.
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Required R7 Caveat Footer */}
      <div className="mt-3 flex items-start gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
        <span>
          Each draw reuses observed handoff waits for the same channel; small samples mean wide uncertainty. Seed 2026,
          100 runs.{' '}
          <span className="font-mono text-[10px] text-slate-500">
            (Channel pool sizes:{' '}
            {Object.entries(sim.today.channelSampleSizes)
              .map(([k, v]) => `${k}=${v}`)
              .join(', ')}
            )
          </span>
        </span>
      </div>
    </section>
  );
};
