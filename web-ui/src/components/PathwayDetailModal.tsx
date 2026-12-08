import React from 'react';
import {
  AlertTriangle,
  Bot,
  Bus,
  Calendar,
  Car,
  CheckCircle2,
  Clock,
  FileWarning,
  Footprints,
  Globe,
  MapPin,
  ShieldCheck,
  Sparkles,
  Video,
  X,
  Zap,
} from 'lucide-react';
import type {
  CandidatePathwayOption,
  CoordinatorDecision,
  QuickestFixRecommendation,
  ReferralChain,
} from '../types';
import { cleanOrgName, isRealBridgeAssumption, TRANSPORT_ASSUMPTIONS } from '../lib/routingEngine';

interface PathwayDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  chain: ReferralChain;
  option: CandidatePathwayOption | null;
  quickestFix: QuickestFixRecommendation;
  existingDecision?: CoordinatorDecision;
  onApproveOption: (option: CandidatePathwayOption) => void;
  onOpenAgent: () => void;
}

const ASSUMPTION_TITLE = 'Not in the dataset; coordinator must confirm with the lead agency.';

function AssumptionBadge() {
  return (
    <span
      title={ASSUMPTION_TITLE}
      className="inline-flex items-center rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-slate-600 cursor-help"
    >
      Assumption
    </span>
  );
}

function hasAssumptionText(text: string): boolean {
  return /Interpreter Bridge|Supervisor Expedite Override|Single-Case Agreement|target ~30 days|Medicaid non-emergency transportation|\(assumption\)/i.test(
    text
  );
}

export const PathwayDetailModal: React.FC<PathwayDetailModalProps> = ({
  isOpen,
  onClose,
  chain,
  option,
  quickestFix,
  existingDecision,
  onApproveOption,
  onOpenAgent,
}) => {
  if (!isOpen || !option) return null;

  const isApproved = existingDecision?.optionId === option.id;
  const evalT = option.evalTravel;
  const delay = option.delayBreakdown;

  const transportCards = [
    {
      key: 'public_transit',
      title: 'Public Transit',
      icon: Bus,
      sourceBadge: 'Estimate',
      sourceIsLive: false,
      available: evalT.transitAvailable,
      duration: evalT.transitAvailable && evalT.transitMinutes !== null ? `~${evalT.transitMinutes} min` : 'Not direct',
      subtitle: `${evalT.transitModeLabel} · Estimate (not from Maps MCP)`,
      note: evalT.transitAvailable
        ? 'Estimate: assumed average speeds, not a timetable lookup'
        : 'Estimate (not from Maps MCP): beyond 18 km rural / 28 km urban threshold — use Tele-Assessment or Home EI',
      recommended: evalT.recommendedMode === 'public_transit',
    },
    {
      key: 'walk',
      title: 'Walking',
      icon: Footprints,
      sourceBadge: evalT.walkSource === 'google_maps_mcp' ? 'Maps MCP' : 'Estimate',
      sourceIsLive: evalT.walkSource === 'google_maps_mcp',
      available: evalT.walkMinutes !== null,
      duration: evalT.walkMinutes !== null ? `${evalT.walkMinutes} min` : '>10 km',
      subtitle: `${evalT.distanceKm} km · ${
        evalT.walkSource === 'google_maps_mcp'
          ? 'Maps MCP Verified'
          : 'Estimate: straight-line distance x factor, assumed speeds'
      }`,
      note: evalT.walkMinutes !== null ? 'Car-free neighborhood access' : 'Too far to walk with a toddler',
      recommended: evalT.recommendedMode === 'walk',
    },
    {
      key: 'drive',
      title: 'Driving (Maps MCP: DRIVE/WALK)',
      icon: Car,
      sourceBadge: evalT.driveSource === 'google_maps_mcp' ? 'Maps MCP' : 'Estimate',
      sourceIsLive: evalT.driveSource === 'google_maps_mcp',
      available: true,
      duration: `~${evalT.driveMinutes} min`,
      subtitle: `${evalT.distanceKm} km · ${
        evalT.driveSource === 'google_maps_mcp'
          ? 'Maps MCP Verified'
          : 'Estimate: straight-line distance x factor, assumed speeds'
      }`,
      note:
        chain.tract_no_vehicle_pct >= 25
          ? `Caution: ${chain.tract_no_vehicle_pct}% of tract has NO household vehicle`
          : 'Requires personal vehicle & parking',
      recommended: evalT.recommendedMode === 'drive',
    },
    {
      key: 'tele_home_ei',
      title: 'Tele-Eval / Home EI',
      icon: Video,
      sourceBadge: 'Policy Option',
      sourceIsLive: false,
      available: !evalT.whyNotDriving.startsWith('Tele-Eval is turned off'),
      duration: evalT.whyNotDriving.startsWith('Tele-Eval is turned off') ? 'Filtered off' : '0 min travel',
      subtitle: evalT.whyNotDriving.startsWith('Tele-Eval is turned off')
        ? 'Tele-Eval / Home EI toggle is OFF'
        : 'Clinician visits home or video eval',
      note: 'Removes the trip if the family accepts a Tele/Home evaluation',
      recommended: evalT.recommendedMode === 'tele_home_ei',
    },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 backdrop-blur-[1px] sm:p-5">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3.5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                {option.badge}
              </span>
              <span className="font-mono text-sm font-extrabold text-slate-900">
                {chain.case_chain_id}
              </span>
              <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                Fit {option.matchScore}/100 · Day {option.totalExpectedDays} Access
              </span>
              {option.isFallbackBridge && option.bridgeTag && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                  <span>{option.bridgeTag}</span>
                  {isRealBridgeAssumption(option.bridgeTag) && <AssumptionBadge />}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Full Accessible Timeline, Delay Forensics, Multi-Modal Transit Comparison &amp; Agent Solution ·{' '}
              <span className="font-semibold text-amber-800">100% [Synthetic] Provider Network</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
            aria-label="Close detail view"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="thin-scroll flex-1 space-y-5 overflow-y-auto p-5">
          {/* 1. Agent Recommended Solution & Quickest Fix */}
          <section
            className={`rounded-xl border p-4 ${
              quickestFix.status === 'perfect_match'
                ? 'border-emerald-200 bg-emerald-50/50'
                : 'border-amber-300 bg-amber-50/60'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles
                  className={`h-4 w-4 ${
                    quickestFix.status === 'perfect_match' ? 'text-emerald-600' : 'text-amber-600'
                  }`}
                />
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                  Agent Recommended Solution &amp; Quickest Fix
                </h4>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAgent();
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700"
              >
                <Bot className="h-3.5 w-3.5 text-indigo-300" />
                Ask ADK Agent Live
              </button>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm font-bold text-slate-900">
              <span>{quickestFix.headline}</span>
              {quickestFix.hasAssumptions && <AssumptionBadge />}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-700">
              {quickestFix.agentSolutionSummary}{' '}
              {hasAssumptionText(quickestFix.agentSolutionSummary) && <AssumptionBadge />}
            </p>
            <p className="mt-1 text-[11px] font-semibold text-slate-800">
              {quickestFix.isAssumedTargetDays
                ? `45-day check: target ~${quickestFix.quickestAccessDays} days (assumption) — coordinator must confirm timeline with the lead agency.`
                : (quickestFix.exceeds45ByDays ?? 0) > 0
                  ? `45-day check: Exceeds 45 days by ${quickestFix.exceeds45ByDays}.`
                  : `45-day check: Within 45 days (${45 - quickestFix.quickestAccessDays} days under the 45-day mandate; does not exceed 45 days).`}
            </p>

            {quickestFix.status !== 'perfect_match' && (
              <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-white/80 px-3 py-2 text-[11px] text-amber-950">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span>
                  <strong>Why not a &ldquo;perfect&rdquo; match:</strong> {quickestFix.whatIsImperfect}{' '}
                  {hasAssumptionText(quickestFix.whatIsImperfect) && <AssumptionBadge />}
                </span>
              </div>
            )}

            <ol className="mt-3 space-y-1.5 text-xs text-slate-800">
              {quickestFix.actionSteps.map((step, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-[10px] font-bold text-white">
                    {idx + 1}
                  </span>
                  <span>
                    {step} {hasAssumptionText(step) && <AssumptionBadge />}
                  </span>
                </li>
              ))}
            </ol>
          </section>

          {/* 2. Accessible Calendar Timeline (Day 0 -> Access Date vs Day 45 Ceiling) */}
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-indigo-600" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                  Accessible Care Timeline (Dates Child Can Actually Access Care)
                </h4>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                  option.totalExpectedDays <= 45
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-rose-100 text-rose-800'
                }`}
              >
                {option.totalExpectedDays <= 45
                  ? `Clears 45d Ceiling by ${option.headroomUnder45d} days`
                  : `Exceeds 45 days by ${Math.abs(option.headroomUnder45d)}`}
              </span>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-4">
              {option.timeline.map((m) => {
                const isAssumed = m.edgeStatus === 'assumed';
                return (
                  <div
                    key={m.stepNumber}
                    className={`relative rounded-xl p-3 ${
                      isAssumed
                        ? 'border-2 border-dashed border-amber-400 bg-amber-50/40'
                        : m.status === 'ifsp_start'
                          ? 'border border-emerald-300 bg-emerald-50/50'
                          : m.status === 'eval_access'
                            ? 'border border-teal-200 bg-teal-50/40'
                            : 'border border-slate-200 bg-slate-50/60'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[11px] font-extrabold text-indigo-700">
                        Day {m.dayOffset}
                      </span>
                      <span className="text-[10px] font-semibold text-slate-500">{m.calendarDate}</span>
                    </div>
                    <div className="mt-1 text-xs font-bold text-slate-900">{m.label}</div>
                    <div className="mt-0.5 text-[11px] font-medium text-slate-700">{m.providerName}</div>
                    <div className="font-mono text-[9px] text-amber-700">{m.providerId} [Synthetic]</div>

                    {m.edgeStatus && (
                      <div className="mt-1.5">
                        <span
                          className={`inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${
                            isAssumed
                              ? 'border border-dashed border-amber-500 bg-amber-100/80 text-amber-950'
                              : 'border border-emerald-300 bg-emerald-100/80 text-emerald-900'
                          }`}
                        >
                          {isAssumed ? '┄ ehr_electronic_portal (assumed)' : 'ehr_electronic_portal (observed)'}
                        </span>
                      </div>
                    )}

                    {m.distanceLabel && (
                      <div className="mt-1 flex flex-wrap items-center gap-1 font-mono text-[10px] text-slate-700">
                        <span>{m.distanceLabel}</span>
                        {m.farForZeroVehicle && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-rose-100 px-1.5 py-0.5 font-sans text-[9px] font-bold text-rose-800">
                            far for a zero-vehicle family
                          </span>
                        )}
                      </div>
                    )}

                    <p className="mt-1.5 text-[10px] leading-snug text-slate-600">
                      {m.detail} {hasAssumptionText(m.detail) && <AssumptionBadge />}
                    </p>
                    {m.waitAddedDays > 0 && (
                      <div className="mt-2 inline-flex items-center gap-1 rounded bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-700 shadow-sm">
                        <Zap className="h-2.5 w-2.5" />+{m.waitAddedDays}d wait
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-900">
                  Total with the assumption:{' '}
                  <span className="font-mono text-emerald-800">{option.totalExpectedDays} days</span>
                </span>
                <span className="font-bold text-slate-900">
                  Total without the assumption:{' '}
                  <span className="font-mono text-indigo-800">
                    {option.totalWithoutAssumptionDays !== null
                      ? `${option.totalWithoutAssumptionDays} days`
                      : 'not computable from the edge data'}
                  </span>
                </span>
              </div>
              <p className="mt-1 text-[10px] text-slate-500">
                ┄ assumed = this channel is not in the edge data; it is the counterfactual upgrade. Total without the
                assumption sums observed mean e-portal waits per observed pair and incoming target e-portal means for
                assumed pairs.
              </p>
            </div>
          </section>

          {/* 3. Multi-Modal Access Comparison (Public Transit vs Walk vs Drive vs Tele-Eval) */}
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bus className="h-4 w-4 text-teal-600" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                  Transportation Access · Why Driving May Not Be Best
                </h4>
              </div>
              <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-bold text-teal-800">
                Agent Pick: {evalT.recommendedModeLabel}
              </span>
            </div>

            <p className="mt-1.5 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">
              <strong>Reasoning:</strong> {evalT.whyNotDriving}{' '}
              {hasAssumptionText(evalT.whyNotDriving) && <AssumptionBadge />}
            </p>

            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {transportCards.map((card) => {
                const Icon = card.icon;
                return (
                  <div
                    key={card.key}
                    className={`rounded-xl border p-3 ${
                      card.recommended
                        ? 'border-emerald-500 bg-emerald-50/50 ring-2 ring-emerald-500/15'
                        : card.available
                          ? 'border-slate-200 bg-white'
                          : 'border-slate-200 bg-slate-50/70 opacity-75'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900">
                        <Icon className="h-3.5 w-3.5 text-indigo-600" />
                        {card.title}
                      </span>
                      <div className="flex items-center gap-1">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${
                            card.sourceIsLive
                              ? 'bg-indigo-600 text-white'
                              : 'border border-slate-200 bg-slate-100 text-slate-600'
                          }`}
                        >
                          {card.sourceBadge}
                        </span>
                        {card.recommended && (
                          <span className="rounded bg-emerald-600 px-1.5 py-0.5 text-[9px] font-bold uppercase text-white">
                            Best
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="mt-1.5 font-mono text-base font-extrabold text-slate-900">
                      {card.duration}
                    </div>
                    <div className="text-[10px] font-semibold text-slate-600">{card.subtitle}</div>
                    <p className="mt-1.5 text-[10px] leading-snug text-slate-500">{card.note}</p>
                  </div>
                );
              })}
            </div>

            <p className="mt-2.5 text-[11px] leading-relaxed text-slate-500">
              {TRANSPORT_ASSUMPTIONS.footnote}{' '}
              <span className="text-slate-400">
                ({TRANSPORT_ASSUMPTIONS.summary}; Maps Grounding Lite MCP supplies DRIVE and WALK only — public transit
                is always a local estimate.)
              </span>
            </p>
          </section>

          {/* 4. Delay Time Forensics (Historical Delay vs New Pathway Wait) */}
          <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-rose-200 bg-rose-50/40 p-4">
              <div className="flex items-center justify-between">
                <h4 className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-rose-900">
                  <FileWarning className="h-4 w-4 text-rose-600" />
                  Historical Delay Breakdown ({delay.currentTotalDays}d)
                </h4>
                {delay.currentOverdueDays > 0 && (
                  <span className="rounded bg-rose-600 px-2 py-0.5 font-mono text-[10px] font-bold text-white">
                    +{delay.currentOverdueDays}d OVER 45d
                  </span>
                )}
              </div>

              <div className="mt-3 space-y-2">
                {delay.currentHopDelays.map((h) => (
                  <div
                    key={h.hop}
                    className="rounded-lg border border-rose-200/80 bg-white px-3 py-2 text-[11px]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900">
                        Hop {h.hop}: {h.providerName}
                      </span>
                      <span className="font-mono font-extrabold text-rose-700">
                        +{h.waitDays}d (Day {h.cumulativeDays})
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-slate-600">
                      <span
                        className={`rounded px-1.5 py-0.5 font-semibold ${
                          h.isFax ? 'bg-rose-100 text-rose-800' : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {h.channel}
                      </span>
                      <span>Drop-off risk: {h.dropoffPct}%</span>
                      {h.isBounce && (
                        <span className="font-bold text-rose-700">Bounce Loop</span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-500">{h.reason}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4">
              <div className="flex items-center justify-between">
                <h4 className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-900">
                  <Clock className="h-4 w-4 text-emerald-600" />
                  New Pathway Delay Profile ({delay.matchedTotalDays}d modelled)
                </h4>
                <span className="rounded bg-emerald-600 px-2 py-0.5 font-mono text-[10px] font-bold text-white">
                  -{delay.netDaysSaved}d MODELLED
                </span>
              </div>

              <div className="mt-3 space-y-2 text-xs">
                {[
                  {
                    step: option.steps[0],
                    title: 'Hop 1 · Electronic Intake Queue',
                    days: delay.intakeQueueDays,
                    kmText: `Clinic ${option.clinicKm} km · Coord ${option.coordKm} km`,
                  },
                  {
                    step: option.steps[1],
                    title: 'Hop 2 · Evaluation Hub Internal Wait',
                    days: delay.evalQueueDays,
                    kmText: `Eval Hub ${option.evalHubKm} km`,
                  },
                  {
                    step: option.steps[2],
                    title: 'Hop 3 · Therapy Vendor Start Wait',
                    days: delay.therapyQueueDays,
                    kmText: `Vendor ${option.vendorKm} km`,
                  },
                ].map(({ step, title, days, kmText }) => {
                  const isAssumed = step.edgeStatus === 'assumed';
                  return (
                    <React.Fragment key={step.hop}>
                      <div
                        className={`rounded-lg px-3 py-2 ${
                          isAssumed
                            ? 'border border-dashed border-amber-400 bg-amber-50/70'
                            : 'border border-emerald-200/80 bg-white'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-slate-800">{title}</span>
                          <span className="font-mono font-bold text-slate-900">{days}d</span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[10px]">
                          <span
                            className={`font-mono font-bold ${
                              isAssumed ? 'text-amber-900' : 'text-emerald-800'
                            }`}
                          >
                            {isAssumed ? '┄ ehr_electronic_portal (assumed)' : 'ehr_electronic_portal (observed)'}
                          </span>
                          <span className="font-mono text-slate-600">{kmText}</span>
                        </div>
                        {step.farForZeroVehicle && (
                          <div className="mt-1 inline-flex items-center gap-1 rounded bg-rose-100 px-1.5 py-0.5 text-[9.5px] font-bold text-rose-800">
                            far for a zero-vehicle family
                          </div>
                        )}
                      </div>
                      {step.hop === 2 && delay.bridgeDelayDays > 0 && (
                        <div className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                          <span className="inline-flex items-center gap-1.5 font-medium text-amber-900">
                            <span>Bridge Buffer ({option.bridgeTag})</span>
                            <AssumptionBadge />
                          </span>
                          <span className="font-mono font-bold text-amber-900">+{delay.bridgeDelayDays}d</span>
                        </div>
                      )}
                    </React.Fragment>
                  );
                })}
                <div className="space-y-1 rounded-lg border border-emerald-200 bg-emerald-100/70 px-3 py-2 text-emerald-950">
                  <div className="flex items-center justify-between font-bold">
                    <span>Total with the assumption: {option.totalExpectedDays} days</span>
                    <span className="font-mono">{delay.matchedTotalDays}d / 45d limit</span>
                  </div>
                  <div className="text-[11px] font-semibold text-slate-800">
                    Total without the assumption:{' '}
                    <span className="font-mono">
                      {option.totalWithoutAssumptionDays !== null
                        ? `${option.totalWithoutAssumptionDays} days`
                        : 'not computable from the edge data'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* 5. Provider Directory Details ([Synthetic]) */}
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h4 className="mb-3 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-900">
              <MapPin className="h-4 w-4 text-indigo-600" />
              Matched Provider Details (100% [Synthetic])
            </h4>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
              {[
                { label: 'Origin · Screening Clinic', node: option.clinic, km: option.clinicKm },
                { label: 'Step 1 · Intake Coordinator', node: option.coordinator, km: option.coordKm },
                { label: 'Step 2 · Evaluation Hub', node: option.evalHub, km: option.evalHubKm },
                { label: 'Step 3 · Therapy Vendor', node: option.therapyVendor, km: option.vendorKm },
              ].map(({ label, node, km }) => (
                <div key={node.provider_id} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
                  <div className="text-[10px] font-bold uppercase text-indigo-700">{label}</div>
                  <div className="mt-1 font-bold text-slate-900">{cleanOrgName(node.name)}</div>
                  <div className="font-mono text-[10px] text-amber-700">{node.provider_id} · [Synthetic]</div>
                  <div className="mt-1 flex flex-wrap items-center gap-1 font-mono text-[10px] text-slate-700">
                    <span>{km} km from home</span>
                    {km > 50 && (
                      <span className="rounded bg-rose-100 px-1.5 py-0.5 font-sans text-[9px] font-bold text-rose-800">
                        far for a zero-vehicle family
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-600">{node.address}</p>
                  <div className="mt-2 grid grid-cols-2 gap-1 text-[10px]">
                    <span className="rounded bg-white px-1.5 py-0.5 text-slate-700">
                      Wait: <strong>{node.median_internal_wait_days}d</strong>
                    </span>
                    <span className="rounded bg-white px-1.5 py-0.5 text-slate-700">
                      Waitlist: <strong>{node.active_waitlist_count}</strong>
                    </span>
                    <span className="inline-flex items-center gap-0.5 rounded bg-white px-1.5 py-0.5 text-slate-700">
                      <ShieldCheck className="h-3 w-3 text-emerald-600" />
                      {node.accepts_medicaid ? 'Medicaid' : 'No Medicaid'}
                    </span>
                    <span className="inline-flex items-center gap-0.5 rounded bg-white px-1.5 py-0.5 text-slate-700">
                      <Globe className="h-3 w-3 text-indigo-600" />
                      {node.bilingual_services_listed ? 'Bilingual' : 'English'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Sticky Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <span className="text-[11px] text-slate-500">
            Coordinator retains final clinical &amp; family placement decision · Zero <span className="font-mono">audit_*</span> inputs used
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => {
                onApproveOption(option);
                onClose();
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white shadow-sm transition ${
                isApproved ? 'bg-emerald-600' : 'bg-slate-900 hover:bg-indigo-700'
              }`}
            >
              <CheckCircle2 className="h-4 w-4" />
              {isApproved ? 'Approved by Coordinator' : `Approve ${option.badge} (${option.totalExpectedDays}d)`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
