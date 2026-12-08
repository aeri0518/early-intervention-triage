import React from 'react';
import {
  AlertTriangle,
  Car,
  CheckCircle2,
  Clock,
  Globe,
  ShieldCheck,
  Video,
} from 'lucide-react';
import type {
  CandidatePathwayOption,
  CasePriorityAssessment,
  CoordinatorDecision,
  MatchingPreferences,
  ReferralChain,
  WeightPreset,
} from '../types';
import { getUiCopy, type UiLang } from '../lib/i18n';

interface CleanCaseSummaryBarProps {
  lang: UiLang;
  chain: ReferralChain;
  priority: CasePriorityAssessment;
  selectedOption: CandidatePathwayOption | null;
  decision?: CoordinatorDecision;
  prefs: MatchingPreferences;
  onChangePrefs: (updater: (prev: MatchingPreferences) => MatchingPreferences) => void;
}

/**
 * R13 v2 Compact Executive Case Header:
 * - Shows 4 scannable metric tiles + `100% synthetic data` chip + compact inline matching toggles.
 * - Enforces Lead's single-alert priority order:
 *   (1) 36-Month Aging-Out Cliff > (2) Zero-Vehicle / Long-Distance Guardrail > (3) >45d Breach.
 */
export const CleanCaseSummaryBar: React.FC<CleanCaseSummaryBarProps> = ({
  lang,
  chain,
  priority,
  selectedOption,
  decision,
  prefs,
  onChangePrefs,
}) => {
  const copy = getUiCopy(lang);

  // Strict single-alert priority: 36m cliff > zero-vehicle > >45d breach
  let primaryAlert: { tone: 'rose' | 'amber'; text: string } | null = null;
  if (chain.age_out_risk) {
    primaryAlert = {
      tone: 'rose',
      text: `36-Month Part C Cliff: ${chain.months_until_36m_cliff}m remaining (${chain.child_age_months}m old)`,
    };
  } else if (selectedOption?.zeroVehicleGuardrail) {
    primaryAlert = {
      tone: 'amber',
      text: `Zero-Vehicle / Distance Alert: ${chain.tract_no_vehicle_pct}% no-car tract · ${selectedOption.maxFamilyTravelKm} km`,
    };
  } else if (chain.breached_45d) {
    primaryAlert = {
      tone: 'rose',
      text: `45-Day Breach: ${chain.total_wait_days}d observed (+${chain.days_over_45}d over ceiling)`,
    };
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
      {/* Row 1: Identity + Single Priority Alert */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
              priority.tier === 'P1 Critical'
                ? 'bg-rose-600 text-white'
                : priority.tier === 'P2 Urgent'
                  ? 'bg-amber-500 text-white'
                  : 'bg-sky-100 text-sky-800'
            }`}
          >
            {priority.tier} · P:{priority.score}
          </span>
          <h2 className="font-mono text-sm font-extrabold text-slate-900">
            {chain.case_chain_id}
          </h2>
          <span className="text-xs font-medium text-slate-600">
            {chain.child_age_months}m · {chain.county_name} · {chain.concern_domain}
          </span>
          <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-900">
            {copy.syntheticChip}
          </span>
          {decision && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
              <CheckCircle2 className="h-3 w-3" />
              {copy.approved} ({decision.expectedDays}d modelled)
            </span>
          )}
        </div>

        {primaryAlert && (
          <div
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
              primaryAlert.tone === 'rose'
                ? 'border-rose-300 bg-rose-50 text-rose-900'
                : 'border-amber-300 bg-amber-50 text-amber-950'
            }`}
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>{primaryAlert.text}</span>
          </div>
        )}
      </div>

      {/* Row 2: 4 Clean At-a-Glance Metric Tiles */}
      <div className="mt-2.5 grid grid-cols-2 gap-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            {copy.clockKpi}
          </div>
          <div className="mt-0.5 flex items-baseline gap-1.5 font-mono text-xs font-extrabold">
            <span className={chain.breached_45d ? 'text-rose-700' : 'text-slate-900'}>
              {chain.total_wait_days}d obs
            </span>
            <span className="text-slate-400">→</span>
            <span className="text-emerald-700">
              {selectedOption ? `${selectedOption.totalExpectedDays}d modelled` : '—'}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            {copy.accessKpi}
          </div>
          <div className="mt-0.5 truncate text-xs font-bold text-slate-900">
            {selectedOption ? selectedOption.evalTravel.recommendedModeLabel : 'No route selected'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            {copy.eligibilityKpi}
          </div>
          <div className="mt-0.5 flex items-center gap-2 text-xs font-semibold text-slate-800">
            <span>{selectedOption?.medicaidVerified ? 'Medicaid listed' : 'Confirm Medicaid'}</span>
            <span className="text-slate-300">·</span>
            <span>{selectedOption?.bilingualVerified ? 'Bilingual listed' : 'English / Bridge'}</span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            {copy.priorityKpi}
          </div>
          <div className="mt-0.5 flex items-center gap-2 font-mono text-xs font-bold text-slate-900">
            <span>No-car: {chain.tract_no_vehicle_pct}%</span>
            <span className="text-slate-300">·</span>
            <span>Poverty: {chain.tract_poverty_pct}%</span>
          </div>
        </div>
      </div>

      {/* Row 3: Compact Inline Coordinator Filters */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onChangePrefs((p) => ({ ...p, requireMedicaid: !p.requireMedicaid }))}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-semibold transition ${
              prefs.requireMedicaid
                ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                : 'border-slate-200 bg-white text-slate-600'
            }`}
          >
            <ShieldCheck className="h-3 w-3" />
            {copy.medicaidFilter}: {prefs.requireMedicaid ? 'ON' : 'OFF'}
          </button>

          <button
            type="button"
            onClick={() => onChangePrefs((p) => ({ ...p, requireBilingual: !p.requireBilingual }))}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-semibold transition ${
              prefs.requireBilingual
                ? 'border-indigo-300 bg-indigo-50 text-indigo-900'
                : 'border-slate-200 bg-white text-slate-600'
            }`}
          >
            <Globe className="h-3 w-3" />
            {copy.bilingualFilter}: {prefs.requireBilingual ? 'ON' : 'OFF'}
          </button>

          <button
            type="button"
            onClick={() => onChangePrefs((p) => ({ ...p, teleAssessmentOk: !p.teleAssessmentOk }))}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-semibold transition ${
              prefs.teleAssessmentOk
                ? 'border-teal-300 bg-teal-50 text-teal-900'
                : 'border-slate-200 bg-white text-slate-600'
            }`}
          >
            <Video className="h-3 w-3" />
            {copy.teleEvalFilter}: {prefs.teleAssessmentOk ? 'YES' : 'NO'}
          </button>
        </div>

        <div className="flex items-center gap-1">
          <Clock className="h-3 w-3 text-slate-400" />
          <div className="flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[10px] font-semibold">
            {(
              [
                ['balanced', 'Balanced'],
                ['fastest', 'Fastest'],
                ['closest', 'Closest'],
              ] as [WeightPreset, string][]
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => onChangePrefs((p) => ({ ...p, weightPreset: val }))}
                className={`rounded-md px-2 py-0.5 transition ${
                  prefs.weightPreset === val
                    ? 'bg-white text-indigo-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <Car className="ml-1 hidden h-3 w-3 text-slate-400 sm:block" />
        </div>
      </div>

      {copy.translationCaveat && (
        <div className="mt-2 text-[10px] font-medium text-slate-500">{copy.translationCaveat}</div>
      )}
    </section>
  );
};
