import React, { useEffect, useState } from 'react';
import {
  AlertOctagon,
  ArrowRight,
  CheckCircle2,
  Clock,
  FileWarning,
  Play,
  RotateCcw,
  Zap,
} from 'lucide-react';
import type { CandidatePathwayOption, ReferralChain } from '../types';
import { cleanOrgName } from '../lib/routingEngine';
import { MODELLED_COUNTERFACTUAL_RULE } from '../lib/modelRule';

interface PathwayGraphAnimatorProps {
  chain: ReferralChain;
  selectedOption: CandidatePathwayOption | null;
  onInspectDetails?: () => void;
}

export const PathwayGraphAnimator: React.FC<PathwayGraphAnimatorProps> = ({
  chain,
  selectedOption,
  onInspectDetails,
}) => {
  const [mode, setMode] = useState<'breached' | 'optimized'>(() =>
    chain.breached_45d ? 'breached' : 'optimized'
  );
  const [isAnimating, setIsAnimating] = useState(false);

  // Open breached cases on the red breached view so Animate Fix delivers the red-to-green beat
  useEffect(() => {
    setMode(chain.breached_45d ? 'breached' : 'optimized');
    setIsAnimating(false);
  }, [chain.case_chain_id, chain.breached_45d]);

  const handleAnimateCollapse = () => {
    setIsAnimating(true);
    setMode('breached');
    window.setTimeout(() => {
      setMode('optimized');
      setIsAnimating(false);
    }, 1500);
  };

  const sameChainModelledDays = chain.hops
    .filter((h) => !h.handoff_reason.startsWith('Re-Referral Bounce'))
    .reduce(
      (sum, h) =>
        sum +
        (h.transmission_channel === 'paper_fax'
          ? Math.max(6, Math.round(h.handoff_wait_days * 0.62))
          : h.handoff_wait_days),
      0
    );

  const activeDays =
    mode === 'breached' || !selectedOption ? chain.total_wait_days : selectedOption.totalExpectedDays;
  const isBreach = activeDays > 45;
  const meterPct = Math.min(100, Math.round((activeDays / 85) * 100));
  const limitMarkerPct = Math.round((45 / 85) * 100); // ~53%

  // Build nodes for the visual graph strip
  const breachNodes =
    chain.hops.length > 0
      ? [
          {
            id: chain.hops[0].source_id,
            role: 'Screening Clinic',
            name: cleanOrgName(chain.hops[0].source_name),
            cumDays: 0,
            channel: null as string | null,
            edgeStatus: null as 'observed' | 'assumed' | null,
            kmLabel: null as string | null,
            farForZeroVehicle: false,
            hopWait: 0,
            reason: 'Initial Referral',
            isBounce: false,
          },
          ...chain.hops.map((h) => ({
            id: h.target_id,
            role: h.target_role.replace(/_/g, ' '),
            name: cleanOrgName(h.target_name),
            cumDays: h.cumulative_wait_days,
            channel: h.transmission_channel,
            edgeStatus: null as 'observed' | 'assumed' | null,
            kmLabel: null as string | null,
            farForZeroVehicle: false,
            hopWait: h.handoff_wait_days,
            reason: h.handoff_reason,
            isBounce: h.handoff_reason.startsWith('Re-Referral Bounce'),
          })),
        ]
      : [];

  const optNodes = selectedOption
    ? [
        {
          id: selectedOption.clinic.provider_id,
          role: 'Screening Clinic',
          name: cleanOrgName(selectedOption.clinic.name),
          cumDays: 0,
          channel: null as string | null,
          edgeStatus: null as 'observed' | 'assumed' | null,
          kmLabel: `Clinic ${selectedOption.clinicKm} km`,
          farForZeroVehicle: selectedOption.clinicKm > 50,
          hopWait: 0,
          reason: 'Origin Clinic',
          isBounce: false,
        },
        ...selectedOption.steps.map((s) => ({
          id: s.to.provider_id,
          role: s.to.node_role.replace(/_/g, ' '),
          name: cleanOrgName(s.to.name),
          cumDays: s.cumulativeDays,
          channel: s.channel,
          edgeStatus: s.edgeStatus,
          kmLabel:
            s.hop === 1
              ? `Clinic ${selectedOption.clinicKm} km · Coord ${selectedOption.coordKm} km`
              : s.hop === 2
                ? `Eval Hub ${selectedOption.evalHubKm} km`
                : `Vendor ${selectedOption.vendorKm} km`,
          farForZeroVehicle: s.farForZeroVehicle,
          hopWait: s.waitDays,
          reason: s.action,
          isBounce: false,
        })),
      ]
    : [];

  const nodes = mode === 'breached' || !selectedOption ? breachNodes : optNodes;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      {/* Header & Collapse Animation Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-bold text-slate-900">
              Multi-Hop Referral Graph &amp; 45-Day Statutory Clock
            </h3>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                isBreach ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'
              }`}
            >
              {mode === 'breached' || !selectedOption
                ? isBreach
                  ? `BREACH · ${activeDays}d (+${activeDays - 45}d over)`
                  : `OBSERVED · COMPLIANT · ${activeDays}d`
                : isBreach
                  ? `MODELLED · BREACH · ${activeDays}d (+${activeDays - 45}d over)`
                  : `MODELLED · COMPLIANT · ${activeDays}d`}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {mode === 'breached' || !selectedOption
              ? `Observed ${chain.total_hops}-hop chain (${chain.fax_hops} paper-fax leg${chain.fax_hops === 1 ? '' : 's'}${chain.had_bounce ? ' + re-referral bounce' : ''})`
              : `new recommended route, modelled from node medians (minimum 4/8/5 days per hop, e-portal assumed on every hop)${selectedOption.delayBreakdown.bridgeDelayDays > 0 ? ' + assumption buffer' : ''}`}
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setMode('breached')}
              className={`rounded-md px-2.5 py-1 transition ${
                mode === 'breached' ? 'bg-rose-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Observed ({chain.total_wait_days}d)
            </button>
            <button
              type="button"
              disabled={!selectedOption}
              onClick={() => setMode('optimized')}
              className={`rounded-md px-2.5 py-1 transition ${
                mode === 'optimized'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 disabled:opacity-40'
              }`}
            >
              New Route (modelled, {selectedOption ? `${selectedOption.totalExpectedDays}d` : '—'})
            </button>
          </div>

          {selectedOption && (
            <button
              type="button"
              onClick={handleAnimateCollapse}
              disabled={isAnimating}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
            >
              {isAnimating ? <RotateCcw className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
              <span>{isAnimating ? 'Collapsing...' : 'Animate Fix'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Animated 45-Day Statutory Clock Meter */}
      <div className="mt-3 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2">
        <div className="flex items-center justify-between text-[11px] font-semibold">
          <span className="inline-flex items-center gap-1 text-slate-700">
            <Clock className="h-3.5 w-3.5 text-slate-500" />
            Cumulative Days to Initial IFSP
          </span>
          <span className={isBreach ? 'font-mono font-bold text-rose-700' : 'font-mono font-bold text-emerald-700'}>
            Day {activeDays} of 45-Day IDEA Part C Ceiling
          </span>
        </div>
        <div className="relative mt-1.5 h-3 w-full overflow-hidden rounded-full bg-slate-200">
          {/* 45-day Federal Ceiling Line */}
          <div
            className="absolute bottom-0 top-0 z-10 w-0.5 bg-slate-900"
            style={{ left: `${limitMarkerPct}%` }}
          />
          <div
            className={`h-full rounded-full transition-all duration-700 ease-out ${
              isBreach
                ? 'bg-gradient-to-r from-amber-500 to-rose-600'
                : 'bg-gradient-to-r from-teal-500 to-emerald-500'
            }`}
            style={{ width: `${meterPct}%` }}
          />
        </div>
        <div className="relative mt-1 flex justify-between text-[10px] text-slate-500">
          <span>Day 0 (Referral)</span>
          <span className="font-bold text-slate-800">45d Federal Limit</span>
          <span>Day 85+</span>
        </div>
        <div className="mt-2 space-y-1 border-t border-slate-200/80 pt-1.5 text-[10px] text-slate-600">
          <div>
            <span className="font-mono font-semibold text-slate-800">
              {chain.total_wait_days}d observed -&gt; {sameChainModelledDays}d same chain under the modelled rule (
              {chain.case_chain_id})
            </span>{' '}
            — <span className="text-slate-500">{MODELLED_COUNTERFACTUAL_RULE}</span>
          </div>
          {selectedOption && (
            <>
              <div>
                <span className="font-mono font-semibold text-emerald-800">
                  {selectedOption.totalExpectedDays}d
                </span>{' '}
                = new recommended route, modelled from node medians (minimum 4/8/5 days per hop, e-portal assumed on
                every hop){selectedOption.delayBreakdown.bridgeDelayDays > 0 ? ' + assumption buffer' : ''}.{' '}
                <span className="font-semibold text-slate-700">
                  {selectedOption.totalExpectedDays}d is not produced by this rule.
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 font-semibold text-slate-800">
                <span>
                  Total with the assumption:{' '}
                  <span className="font-mono text-emerald-800">{selectedOption.totalExpectedDays} days</span>
                </span>
                <span>
                  Total without the assumption:{' '}
                  <span className="font-mono text-indigo-800">
                    {selectedOption.totalWithoutAssumptionDays !== null
                      ? `${selectedOption.totalWithoutAssumptionDays} days`
                      : 'not computable from the edge data'}
                  </span>
                </span>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Animated Multi-Hop Node Chain */}
      <div className="mt-3 overflow-x-auto pb-1">
        <div className="flex min-w-[640px] items-stretch gap-1">
          {nodes.map((n, idx) => {
            const isFax = n.channel === 'paper_fax';
            return (
              <React.Fragment key={`${mode}-${n.id}-${idx}`}>
                {/* Animated Edge Connector */}
                {idx > 0 && (
                  <div className="flex w-24 shrink-0 flex-col items-center justify-center">
                    <span
                      className={`mb-1 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                        isFax
                          ? 'bg-rose-100 text-rose-800'
                          : mode === 'breached'
                            ? 'bg-amber-100 text-amber-800'
                            : n.edgeStatus === 'assumed'
                              ? 'border border-dashed border-amber-500 bg-amber-100 text-amber-950'
                              : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      +{n.hopWait}d
                    </span>
                    <svg width="72" height="16" viewBox="0 0 72 16" className="overflow-visible">
                      <line
                        x1="2"
                        y1="8"
                        x2="62"
                        y2="8"
                        stroke={
                          mode === 'breached'
                            ? isFax
                              ? '#e11d48'
                              : '#d97706'
                            : n.edgeStatus === 'assumed'
                              ? '#d97706'
                              : '#059669'
                        }
                        strokeWidth="2.5"
                        strokeDasharray={
                          mode === 'breached'
                            ? undefined
                            : n.edgeStatus === 'assumed'
                              ? '6 5'
                              : undefined
                        }
                        className={
                          mode === 'breached'
                            ? 'edge-flow-rose'
                            : n.edgeStatus === 'assumed'
                              ? 'edge-flow-emerald'
                              : ''
                        }
                      />
                      <polygon
                        points="60,3 70,8 60,13"
                        fill={
                          mode === 'breached'
                            ? isFax
                              ? '#e11d48'
                              : '#d97706'
                            : n.edgeStatus === 'assumed'
                              ? '#d97706'
                              : '#059669'
                        }
                      />
                    </svg>
                    <span className="mt-1 inline-flex items-center gap-0.5 text-center text-[9px] font-semibold tracking-tight text-slate-600">
                      {isFax ? (
                        <>
                          <FileWarning className="h-2.5 w-2.5 text-rose-600" />
                          <span className="uppercase text-rose-700">Paper Fax</span>
                        </>
                      ) : mode === 'optimized' ? (
                        <>
                          <Zap
                            className={`h-2.5 w-2.5 ${
                              n.edgeStatus === 'assumed' ? 'text-amber-600' : 'text-emerald-600'
                            }`}
                          />
                          <span className={n.edgeStatus === 'assumed' ? 'text-amber-900' : 'text-emerald-700'}>
                            e-portal ({n.edgeStatus ?? 'observed'})
                          </span>
                        </>
                      ) : (
                        <span>{n.channel?.replace(/_/g, ' ')}</span>
                      )}
                    </span>
                  </div>
                )}

                {/* CareNode Card (clickable to open full delay & timeline detail) */}
                <button
                  type="button"
                  onClick={() => onInspectDetails?.()}
                  title="Click to inspect full accessible timeline, delay breakdown, and provider details"
                  className={`flex flex-1 flex-col justify-between rounded-xl border p-2.5 text-left transition-all duration-300 hover:border-indigo-400 hover:shadow-sm ${
                    n.isBounce
                      ? 'border-rose-300 bg-rose-50/70'
                      : mode === 'optimized' && n.edgeStatus === 'assumed'
                        ? 'border-dashed border-amber-400 bg-amber-50/40'
                        : mode === 'optimized' && idx > 0
                          ? 'border-emerald-200 bg-emerald-50/40'
                          : 'border-slate-200 bg-slate-50/60'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                        {idx === 0 ? 'Origin' : `Hop ${idx}`}
                      </span>
                      {n.cumDays > 0 && (
                        <span
                          className={`font-mono text-[10px] font-bold ${
                            n.cumDays > 45 ? 'text-rose-700' : 'text-emerald-700'
                          }`}
                        >
                          Day {n.cumDays}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 line-clamp-2 text-[11px] font-bold leading-snug text-slate-900">
                      {n.name}
                    </div>
                    <div className="mt-0.5 font-mono text-[9px] text-amber-700">
                      {n.id} · [Synthetic]
                    </div>
                    {n.kmLabel && (
                      <div className="mt-1 font-mono text-[9.5px] text-slate-600">{n.kmLabel}</div>
                    )}
                    {n.farForZeroVehicle && (
                      <div className="mt-1 inline-flex rounded bg-rose-100 px-1.5 py-0.5 text-[9px] font-bold text-rose-800">
                        far for a zero-vehicle family
                      </div>
                    )}
                  </div>

                  <div className="mt-2 flex items-center justify-between border-t border-slate-200/70 pt-1.5 text-[10px]">
                    <span className="truncate font-medium text-slate-600">{n.role}</span>
                    {n.isBounce ? (
                      <AlertOctagon className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                    ) : mode === 'optimized' && idx === nodes.length - 1 ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    ) : (
                      <ArrowRight className="h-3 w-3 shrink-0 text-slate-400" />
                    )}
                  </div>
                </button>
              </React.Fragment>
            );
          })}
        </div>
      </div>
    </div>
  );
};
