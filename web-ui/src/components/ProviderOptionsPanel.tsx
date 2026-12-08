import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Award,
  Bus,
  Calendar,
  Car,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Footprints,
  Globe,
  Info,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Video,
} from 'lucide-react';
import type {
  CandidatePathwayOption,
  CoordinatorDecision,
  MatchingResult,
  ReferralChain,
  TransportMode,
} from '../types';
import { cleanOrgName, generateCaregiverNote, isRealBridgeAssumption } from '../lib/routingEngine';

interface ProviderOptionsPanelProps {
  chain: ReferralChain;
  stateName: string;
  matching: MatchingResult;
  selectedOptionId: string | null;
  onSelectOption: (optionId: string) => void;
  onInspectOption: (option: CandidatePathwayOption) => void;
  existingDecision?: CoordinatorDecision;
  onApproveOption: (option: CandidatePathwayOption) => void;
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

function TransportIcon({ mode }: { mode: TransportMode }) {
  switch (mode) {
    case 'public_transit':
      return <Bus className="h-3.5 w-3.5 shrink-0" />;
    case 'walk':
      return <Footprints className="h-3.5 w-3.5 shrink-0" />;
    case 'tele_home_ei':
      return <Video className="h-3.5 w-3.5 shrink-0" />;
    default:
      return <Car className="h-3.5 w-3.5 shrink-0" />;
  }
}

export const ProviderOptionsPanel: React.FC<ProviderOptionsPanelProps> = ({
  chain,
  stateName,
  matching,
  selectedOptionId,
  onSelectOption,
  onInspectOption,
  existingDecision,
  onApproveOption,
}) => {
  const [noteLang, setNoteLang] = useState<'en' | 'es'>('en');
  const [copied, setCopied] = useState(false);

  const selectedOption =
    matching.options.find((o) => o.id === selectedOptionId) ?? matching.options[0] ?? null;

  const caregiver = selectedOption ? generateCaregiverNote(chain, selectedOption, stateName) : null;
  const qf = matching.quickestFix;

  const handleCopyNote = async () => {
    if (!caregiver) return;
    try {
      await navigator.clipboard.writeText(noteLang === 'en' ? caregiver.en : caregiver.es);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable
    }
  };

  const handleDownloadBrief = () => {
    if (!caregiver) return;
    const blob = new Blob([caregiver.markdownBrief], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `45-Day-Pathway-Brief-${chain.case_chain_id}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {/* AGENT RECOMMENDED SOLUTION & QUICKEST FIX BANNER (Even When No Perfect Method Exists!) */}
      <section
        className={`rounded-2xl border p-4 shadow-sm ${
          qf.status === 'perfect_match'
            ? 'border-emerald-200 bg-gradient-to-r from-emerald-50 via-white to-teal-50/60'
            : 'border-amber-300 bg-gradient-to-r from-amber-50 via-white to-indigo-50/50'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${
                  qf.status === 'perfect_match'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-amber-600 text-white'
                }`}
              >
                <Sparkles className="h-3 w-3" />
                {qf.status === 'perfect_match'
                  ? 'Agent Recommendation · Clean Match'
                  : 'Agent Quickest Fix (No Perfect Method)'}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-0.5 font-mono text-[11px] font-bold text-slate-800 shadow-sm ring-1 ring-slate-200">
                {qf.isAssumedTargetDays ? (
                  <>
                    <span>target ~{qf.quickestAccessDays} days (assumption)</span>
                    <AssumptionBadge />
                  </>
                ) : (
                  <span>
                    Access in {qf.quickestAccessDays}d · Cuts {qf.delayCutDays}d modelled delay
                  </span>
                )}
              </span>
              {qf.hasAssumptions && !qf.isAssumedTargetDays && <AssumptionBadge />}
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-bold text-indigo-800">
                <TransportIcon mode={qf.recommendedTransportMode} />
                {qf.recommendedTransportLabel}
              </span>
            </div>

            <h3 className="mt-2 text-sm font-extrabold text-slate-900">{qf.headline}</h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-700">
              {qf.agentSolutionSummary}{' '}
              {hasAssumptionText(qf.agentSolutionSummary) && <AssumptionBadge />}
            </p>
            <p className="mt-1 text-[11px] font-semibold text-slate-800">
              {qf.isAssumedTargetDays
                ? `45-day check: target ~${qf.quickestAccessDays} days (assumption) — coordinator must confirm timeline with the lead agency.`
                : (qf.exceeds45ByDays ?? 0) > 0
                  ? `45-day check: Exceeds 45 days by ${qf.exceeds45ByDays}.`
                  : `45-day check: Within 45 days (${45 - qf.quickestAccessDays} days under the 45-day mandate; does not exceed 45 days).`}
            </p>

            {qf.status !== 'perfect_match' && (
              <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-amber-900">
                <span>
                  <strong>Imperfection flagged:</strong> {qf.whatIsImperfect}
                </span>
                {hasAssumptionText(qf.whatIsImperfect) && <AssumptionBadge />}
              </p>
            )}
          </div>

          {qf.targetOption && (
            <button
              type="button"
              onClick={() => onInspectOption(qf.targetOption!)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-indigo-700"
            >
              <span>Click In: Timeline, Delay &amp; Solution</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </section>

      {/* Matched Provider Options Comparison Deck */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Stethoscope className="h-4 w-4 text-indigo-600" />
              <h3 className="text-sm font-bold text-slate-900">
                Matched Providers — &ldquo;Here Are the Doctors You&rsquo;re Looking For &amp; Why&rdquo;
              </h3>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Compare candidate options across <strong>Accessible Timeline</strong>,{' '}
              <strong>Travel Estimate / DRIVE-WALK</strong>, <strong>Medicaid</strong>, and <strong>Language</strong> —
              click into any option for full delay forensics.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
            {matching.excludedStats.nonBilingualExcluded > 0 && (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-600">
                Filtered out {matching.excludedStats.nonBilingualExcluded} non-bilingual nodes
              </span>
            )}
            {matching.excludedStats.nonMedicaidExcluded > 0 && (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-600">
                Filtered out {matching.excludedStats.nonMedicaidExcluded} non-Medicaid nodes
              </span>
            )}
            {matching.excludedStats.over45dExcluded > 0 && (
              <span className="rounded-full bg-rose-50 px-2 py-0.5 font-medium text-rose-700">
                Rejected {matching.excludedStats.over45dExcluded} eval-hub/therapy-vendor pairs &gt;45d
              </span>
            )}
            {(matching.excludedStats.teleOffHiddenExcluded ?? 0) > 0 && (
              <span className="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800">
                Hid {matching.excludedStats.teleOffHiddenExcluded} eval-hub/therapy-vendor pairs needing long car travel (Tele-Eval off)
              </span>
            )}
          </div>
        </div>

        {/* Option Cards Grid */}
        {matching.options.length === 0 ? (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-900">
            <strong>No automated route found under current filters.</strong> Follow the Agent Escalation Quickest Fix above.
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-3 xl:grid-cols-3">
            {matching.options.slice(0, 3).map((opt) => {
              const isSelected = selectedOption?.id === opt.id;
              const isApproved = existingDecision?.optionId === opt.id;

              return (
                <div
                  key={opt.id}
                  onClick={() => onSelectOption(opt.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') onSelectOption(opt.id);
                  }}
                  className={`flex cursor-pointer flex-col justify-between rounded-xl border p-3.5 transition ${
                    isSelected
                      ? 'border-indigo-500 bg-indigo-50/30 ring-2 ring-indigo-500/20'
                      : 'border-slate-200 bg-white hover:border-indigo-300'
                  }`}
                >
                  <div>
                    {/* Top Badge & Score */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                            opt.isFallbackBridge
                              ? 'bg-amber-600 text-white'
                              : opt.rank === 1
                                ? 'bg-emerald-600 text-white'
                                : 'bg-slate-900 text-white'
                          }`}
                        >
                          {opt.rank === 1 && <Award className="h-3 w-3" />}
                          {opt.badge}
                        </span>
                        {isRealBridgeAssumption(opt.bridgeTag) && <AssumptionBadge />}
                      </div>
                      <span className="font-mono text-xs font-bold text-indigo-700">
                        Fit {opt.matchScore}/100
                      </span>
                    </div>
                    {opt.bridgeTag && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] font-semibold text-amber-900">
                        <span>{opt.bridgeTag}</span>
                        {isRealBridgeAssumption(opt.bridgeTag) && <AssumptionBadge />}
                      </div>
                    )}

                    {/* Matched Doctor / Provider Trio */}
                    <div className="mt-2.5 space-y-1.5">
                      <div className="rounded-lg bg-slate-50 p-2">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-teal-700">
                          Evaluation Hub (Day {opt.timeline[2].dayOffset} · {opt.timeline[2].calendarDate})
                        </div>
                        <div className="text-xs font-bold text-slate-900">
                          {cleanOrgName(opt.evalHub.name)}
                        </div>
                        <div className="font-mono text-[10px] text-amber-700">
                          {opt.evalHub.provider_id} · {opt.evalHub.city}, NY · [Synthetic]
                        </div>
                      </div>

                      <div className="rounded-lg bg-slate-50 p-2">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-700">
                          Therapy Vendor (Day {opt.timeline[3].dayOffset} · {opt.timeline[3].calendarDate})
                        </div>
                        <div className="text-xs font-bold text-slate-900">
                          {cleanOrgName(opt.therapyVendor.name)}
                        </div>
                        <div className="font-mono text-[10px] text-amber-700">
                          {opt.therapyVendor.provider_id} · {opt.therapyVendor.city}, NY · [Synthetic]
                        </div>
                      </div>
                    </div>

                    {/* Accessible Timeline + Hop Status (Observed vs Assumed) + Totals */}
                    <div className="mt-2.5 rounded-lg border border-slate-200 bg-slate-50/80 px-2.5 py-2 text-[10px]">
                      <div className="flex items-center justify-between font-bold text-slate-800">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="h-3 w-3 text-indigo-600" />
                          Access Timeline &amp; Hops
                        </span>
                        <span className="font-mono text-emerald-700">
                          -{opt.delayBreakdown.netDaysSaved}d modelled
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-600">
                        <span>Intake D{opt.steps[0].cumulativeDays}</span>
                        <span>→</span>
                        <span>Eval D{opt.steps[1].cumulativeDays}</span>
                        <span>→</span>
                        <span className="font-bold text-emerald-700">IFSP D{opt.totalExpectedDays}</span>
                      </div>

                      <div className="mt-2 space-y-1 border-t border-slate-200/80 pt-1.5">
                        {opt.steps.map((s) => {
                          const isAssumed = s.edgeStatus === 'assumed';
                          const kmText =
                            s.hop === 1
                              ? `Clinic ${opt.clinicKm} km · Coord ${opt.coordKm} km`
                              : s.hop === 2
                                ? `Eval Hub ${opt.evalHubKm} km`
                                : `Vendor ${opt.vendorKm} km`;
                          return (
                            <div
                              key={s.hop}
                              className={`rounded px-1.5 py-1 ${
                                isAssumed
                                  ? 'border border-dashed border-amber-400 bg-amber-50/60 text-amber-950'
                                  : 'border border-emerald-200 bg-white text-slate-700'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1 font-mono text-[9.5px]">
                                <span className="font-bold">
                                  {isAssumed ? '┄ ' : ''}Hop {s.hop}: +{s.waitDays}d · e-portal ({s.edgeStatus})
                                </span>
                                <span className="text-slate-600">{kmText}</span>
                              </div>
                              {s.farForZeroVehicle && (
                                <div className="mt-0.5 inline-flex items-center gap-1 rounded bg-rose-100 px-1.5 py-0.5 font-sans text-[9px] font-bold text-rose-800">
                                  <AlertTriangle className="h-2.5 w-2.5 shrink-0 text-rose-600" />
                                  <span>far for a zero-vehicle family</span>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      <div className="mt-1.5 space-y-0.5 border-t border-slate-200/80 pt-1.5 text-[10px] text-slate-700">
                        <div className="font-semibold text-slate-900">
                          Total with the assumption: <span className="font-mono">{opt.totalExpectedDays} days</span>
                        </div>
                        <div className="font-medium text-slate-700">
                          Total without the assumption:{' '}
                          <span className="font-mono font-semibold">
                            {opt.totalWithoutAssumptionDays !== null
                              ? `${opt.totalWithoutAssumptionDays} days`
                              : 'not computable from the edge data'}
                          </span>
                        </div>
                        {opt.hasAssumedHop && (
                          <div className="text-[9px] text-slate-500">
                            ┄ assumed = counterfactual e-portal upgrade (not in observed edge data).
                          </div>
                        )}
                      </div>
                    </div>

                    {/* The 4 Verification Pillars: Clock, Best Transport Mode, Medicaid, Language */}
                    <div className="mt-2 grid grid-cols-2 gap-1.5 text-[11px]">
                      <div
                        className={`flex items-center gap-1 rounded-lg border px-2 py-1 font-semibold ${
                          opt.totalExpectedDays <= 45
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : 'border-rose-200 bg-rose-50 text-rose-800'
                        }`}
                      >
                        <Clock className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          {opt.totalExpectedDays}d (
                          {opt.headroomUnder45d >= 0
                            ? `${opt.headroomUnder45d}d left`
                            : `Exceeds 45 days by ${Math.abs(opt.headroomUnder45d)}`}
                          )
                        </span>
                      </div>
                      <div
                        className={`flex items-center gap-1 rounded-lg border px-2 py-1 font-semibold ${
                          opt.evalTravel.recommendedMode === 'public_transit' ||
                          opt.evalTravel.recommendedMode === 'walk'
                            ? 'border-teal-200 bg-teal-50 text-teal-900'
                            : opt.zeroVehicleGuardrail
                              ? 'border-amber-200 bg-amber-50 text-amber-900'
                              : 'border-slate-200 bg-slate-50 text-slate-800'
                        }`}
                        title={
                          opt.evalTravel.recommendedMode === 'public_transit'
                            ? `Estimate (not from Maps MCP) · ${opt.evalTravel.whyNotDriving}`
                            : opt.evalTravel.whyNotDriving
                        }
                      >
                        <TransportIcon mode={opt.evalTravel.recommendedMode} />
                        <span className="truncate">
                          {opt.evalTravel.recommendedMode === 'public_transit'
                            ? `Transit ~${opt.evalTravel.transitMinutes}m (Est.)`
                            : opt.evalTravel.recommendedMode === 'walk'
                              ? `Walk ${opt.evalTravel.walkMinutes}m`
                              : opt.evalTravel.recommendedMode === 'tele_home_ei'
                                ? 'Tele / Home EI'
                                : `Drive ~${opt.evalTravel.driveMinutes}m`}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 font-medium text-slate-700">
                        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                        <span>{opt.medicaidVerified ? 'Medicaid OK' : 'Check Ins.'}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 font-medium text-slate-700">
                        <Globe className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                        <span>
                          {opt.bilingualVerified
                            ? 'Bilingual OK'
                            : opt.delayBreakdown.bridgeDelayDays > 0
                              ? 'Interpreter (+2d)'
                              : 'English'}
                        </span>
                        {!opt.bilingualVerified && opt.delayBreakdown.bridgeDelayDays > 0 && <AssumptionBadge />}
                      </div>
                    </div>

                    {/* Why Recommended bullets */}
                    <div className="mt-2.5 space-y-1 border-t border-slate-100 pt-2">
                      <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        <Info className="h-3 w-3" />
                        Why this option
                      </div>
                      <ul className="space-y-1 text-[11px] leading-snug text-slate-700">
                        {opt.whyRecommended.slice(0, 3).map((reason, idx) => (
                          <li key={idx} className="flex items-start gap-1.5">
                            <Check className="mt-0.5 h-3 w-3 shrink-0 text-emerald-600" />
                            <span>
                              {reason}{' '}
                              {hasAssumptionText(reason) && <AssumptionBadge />}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {/* Click-In Detail + Coordinator Decision Buttons */}
                  <div className="mt-3 space-y-1.5 pt-2">
                    {opt.zeroVehicleGuardrail && (
                      <div className="flex items-center gap-1 rounded-md bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-900">
                        <AlertTriangle className="h-3 w-3 shrink-0 text-amber-600" />
                        <span>
                          {opt.teleAssessmentRecommended
                            ? `Driving impractical (${opt.evalHubKm} km) → Tele-Eval / Home EI`
                            : `Long trip: family transport needed (${opt.evalHubKm} km)`}
                        </span>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectOption(opt.id);
                        onInspectOption(opt);
                      }}
                      className="flex w-full items-center justify-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-1.5 text-[11px] font-bold text-indigo-800 transition hover:bg-indigo-100"
                    >
                      <span>Click In: Timeline, Transit &amp; Delay Details</span>
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectOption(opt.id);
                        onApproveOption(opt);
                      }}
                      className={`flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition ${
                        isApproved
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : isSelected
                            ? 'bg-slate-900 text-white hover:bg-indigo-700'
                            : 'border border-slate-300 bg-white text-slate-800 hover:border-indigo-400 hover:text-indigo-700'
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>
                        {isApproved
                          ? 'Approved by Coordinator'
                          : 'Decide & Approve This Pathway'}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bilingual Caregiver Action Note + Export Brief */}
      {selectedOption && caregiver && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-bold text-slate-900">
                Plain-Language Caregiver Action Note (Ready to Send After Approval)
              </h4>
              <p className="text-[11px] text-slate-500">
                Auto-drafted for <strong>{chain.case_chain_id}</strong> using {selectedOption.badge} (
                {selectedOption.totalExpectedDays}d pathway · {selectedOption.evalTravel.recommendedModeLabel})
              </p>
            </div>

            <div className="flex items-center gap-1.5">
              <div className="flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setNoteLang('en')}
                  className={`rounded-md px-2.5 py-1 ${
                    noteLang === 'en' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  English
                </button>
                <button
                  type="button"
                  onClick={() => setNoteLang('es')}
                  className={`rounded-md px-2.5 py-1 ${
                    noteLang === 'es' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Español
                </button>
              </div>

              <button
                type="button"
                onClick={handleCopyNote}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? 'Copied' : 'Copy Note'}</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadBrief}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-indigo-700"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export Brief (.md)</span>
              </button>
            </div>
          </div>

          <div className="mt-3 whitespace-pre-line rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-800">
            {noteLang === 'en' ? caregiver.en : caregiver.es}
          </div>
          {hasAssumptionText(caregiver.en) && (
            <div className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-600">
              <AssumptionBadge />
              <span>Medicaid non-emergency transportation availability is not in the dataset; confirm with the state program.</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
