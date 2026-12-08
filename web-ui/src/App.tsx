import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Car,
  CheckCircle2,
  Globe,
  ShieldCheck,
  SlidersHorizontal,
  Video,
} from 'lucide-react';
import type {
  AgentBriefJson,
  CandidatePathwayOption,
  CoordinatorDecision,
  MatchingPreferences,
  UiDataBundle,
  WeightPreset,
} from './types';
import { computeCasePriority, matchProviderPathways } from './lib/routingEngine';
import { TopNav } from './components/TopNav';
import { CaseloadQueue } from './components/CaseloadQueue';
import { CaseMap } from './components/CaseMap';
import { PathwayGraphAnimator } from './components/PathwayGraphAnimator';
import { ProviderOptionsPanel } from './components/ProviderOptionsPanel';
import { PathwayDetailModal } from './components/PathwayDetailModal';
import { NetworkAuditView } from './components/NetworkAuditView';
import { AgentDrawer } from './components/AgentDrawer';
import LiveApiPanel from './triage/Track1';
import AgentStage from './stage/AgentStage';

export default function App() {
  const [bundle, setBundle] = useState<UiDataBundle | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Default to NY per team decision!
  const [selectedState, setSelectedState] = useState<string>('NY');
  const [activeTrack, setActiveTrack] = useState<'track1' | 'track2'>('track1');
  const [selectedCaseId, setSelectedCaseId] = useState<string>('');
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);

  // Coordinator matching controls (Medicaid, Language, Tele-Assessment, Priority Weight)
  const [prefs, setPrefs] = useState<MatchingPreferences>({
    requireMedicaid: true,
    requireBilingual: true,
    teleAssessmentOk: true,
    weightPreset: 'balanced',
  });

  // Coordinator Human-in-the-Loop decisions per case
  const [decisions, setDecisions] = useState<Record<string, CoordinatorDecision>>({});

  // Click-in Detail Modal for full timeline, delay forensics & multi-modal transit comparison
  const [detailOption, setDetailOption] = useState<CandidatePathwayOption | null>(null);

  // ADK Agent + Google Maps MCP state
  const [agentOpen, setAgentOpen] = useState(false);
  const [adkUrl, setAdkUrl] = useState<string>(
    (import.meta.env.VITE_ADK_API_URL as string | undefined) || ''
  );
  const [appName, setAppName] = useState<string>('agent');
  const [mapsOverrides, setMapsOverrides] = useState<
    Record<
      string,
      { providerId?: string; distanceKm?: number; driveMinutes?: number; walkMinutes?: number }
    >
  >({});

  useEffect(() => {
    fetch('/ui_data_bundle.json')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data: UiDataBundle) => {
        setBundle(data);
      })
      .catch((err) => {
        setLoadError(err instanceof Error ? err.message : 'Failed to load data bundle');
      });
  }, []);

  const stateData = bundle?.states[selectedState] ?? null;

  // Compute operational/clinical priority for EVERY child in the selected state
  const prioritizedCaseload = useMemo(() => {
    if (!stateData) return [];
    return stateData.chains
      .map((chain) => ({
        chain,
        priority: computeCasePriority(chain),
      }))
      .sort(
        (a, b) =>
          b.priority.score - a.priority.score ||
          b.chain.total_wait_days - a.chain.total_wait_days
      );
  }, [stateData]);

  // Select top priority case by default when state changes
  useEffect(() => {
    if (prioritizedCaseload.length === 0) return;
    const stillValid = prioritizedCaseload.some((i) => i.chain.case_chain_id === selectedCaseId);
    if (!stillValid) {
      setSelectedCaseId(prioritizedCaseload[0].chain.case_chain_id);
    }
  }, [prioritizedCaseload, selectedCaseId]);

  const activeCaseItem = useMemo(() => {
    return (
      prioritizedCaseload.find((i) => i.chain.case_chain_id === selectedCaseId) ??
      prioritizedCaseload[0] ??
      null
    );
  }, [prioritizedCaseload, selectedCaseId]);

  // Dynamically match top <=45d doctor pathways for the active child
  const matching = useMemo(() => {
    if (!activeCaseItem || !stateData) {
      return {
        options: [],
        quickestFix: {
          status: 'fallback_bridge_fix' as const,
          headline: 'Loading pathways...',
          whatIsImperfect: '',
          agentSolutionSummary: '',
          quickestAccessDays: 0,
          delayCutDays: 0,
          recommendedTransportMode: 'tele_home_ei' as const,
          recommendedTransportLabel: 'Tele-Assessment',
          actionSteps: [],
          targetOption: null,
        },
        excludedStats: {
          nonMedicaidExcluded: 0,
          nonBilingualExcluded: 0,
          notPartCEnrolledExcluded: 0,
          over45dExcluded: 0,
        },
      };
    }
    return matchProviderPathways(
      activeCaseItem.chain,
      stateData,
      prefs,
      mapsOverrides[activeCaseItem.chain.case_chain_id]
    );
  }, [activeCaseItem, stateData, prefs, mapsOverrides]);

  // Keep selectedOptionId in sync with available options
  useEffect(() => {
    if (matching.options.length === 0) {
      setSelectedOptionId(null);
      return;
    }
    const existing = matching.options.find((o) => o.id === selectedOptionId);
    if (!existing) {
      setSelectedOptionId(matching.options[0].id);
    }
  }, [matching.options, selectedOptionId]);

  const selectedOption =
    matching.options.find((o) => o.id === selectedOptionId) ?? matching.options[0] ?? null;

  const handleApproveOption = (option: CandidatePathwayOption) => {
    if (!activeCaseItem) return;
    const caseId = activeCaseItem.chain.case_chain_id;
    setDecisions((prev) => ({
      ...prev,
      [caseId]: {
        caseChainId: caseId,
        optionId: option.id,
        optionSummary: `${option.badge} · ${option.totalExpectedDays}d`,
        expectedDays: option.totalExpectedDays,
        evalHubName: option.evalHub.name,
        therapyVendorName: option.therapyVendor.name,
        teleAssessmentFlagged: option.teleAssessmentRecommended,
        recommendedAccessMode: option.evalTravel.recommendedModeLabel,
        decidedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        note: option.tradeoffNote,
      },
    }));
  };

  const handleApplyAgentBrief = (brief: AgentBriefJson) => {
    if (brief.state_code && bundle?.states[brief.state_code] && brief.state_code !== selectedState) {
      setSelectedState(brief.state_code);
    }
    if (brief.diagnosed_breach_chain_id) {
      setSelectedCaseId(brief.diagnosed_breach_chain_id);
      const hasDrive = typeof brief.recommended_route?.maps_mcp_eval_drive_min === 'number';
      const hasWalk = typeof brief.recommended_route?.maps_mcp_eval_walk_min === 'number';
      const hasDist = typeof brief.recommended_route?.maps_mcp_eval_distance_km === 'number';
      if (hasDrive || hasWalk || hasDist) {
        const evalProvId = brief.recommended_route?.provider_sequence?.[2] || selectedOption?.evalHub.provider_id;
        setMapsOverrides((prev) => ({
          ...prev,
          [brief.diagnosed_breach_chain_id!]: {
            providerId: evalProvId,
            distanceKm: hasDist ? brief.recommended_route?.maps_mcp_eval_distance_km : undefined,
            driveMinutes: hasDrive ? brief.recommended_route?.maps_mcp_eval_drive_min : undefined,
            walkMinutes: hasWalk ? brief.recommended_route?.maps_mcp_eval_walk_min : undefined,
          },
        }));
      }
    }
  };

  if (loadError) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <div className="max-w-md rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-900">
          <div className="font-bold">Could not load Challenge 04 data bundle</div>
          <p className="mt-1 text-xs">{loadError}</p>
        </div>
      </div>
    );
  }

  if (!bundle || !stateData || !activeCaseItem) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-4 text-sm font-semibold text-slate-700 shadow-sm">
          <span className="h-3 w-3 animate-ping rounded-full bg-indigo-600" />
          Loading New York IDEA Part C Referral Graph...
        </div>
      </div>
    );
  }

  const stateDecidedCount = stateData.chains.filter((c) => Boolean(decisions[c.case_chain_id])).length;
  const activeDecision = decisions[activeCaseItem.chain.case_chain_id];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <TopNav
        statesMeta={bundle.states_meta}
        selectedState={selectedState}
        onSelectState={(code) => {
          setSelectedState(code);
          setSelectedCaseId('');
        }}
        activeTrack={activeTrack}
        onSelectTrack={setActiveTrack}
        stateData={stateData}
        decidedCount={stateDecidedCount}
        adkConnected={Boolean(adkUrl.trim())}
        mapsMcpLive={Boolean(mapsOverrides[activeCaseItem.chain.case_chain_id])}
        onOpenAgent={() => setAgentOpen(true)}
      />

      <main className="mx-auto max-w-[1640px] px-4 py-4">
        {activeTrack === 'track1' ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* LEFT RAIL: Prioritized Caseload Queue (all 44 children) */}
            <div className="lg:col-span-4 xl:col-span-3">
              <CaseloadQueue
                items={prioritizedCaseload}
                selectedCaseId={activeCaseItem.chain.case_chain_id}
                onSelectCase={setSelectedCaseId}
                decisions={decisions}
              />
            </div>

            {/* RIGHT WORKSPACE: Selected Child Decision Studio */}
            <div className="space-y-4 lg:col-span-8 xl:col-span-9">
              {/* Child Header & Live Coordinator Constraint Toggles */}
              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-bold uppercase ${
                          activeCaseItem.priority.tier === 'P1 Critical'
                            ? 'bg-rose-600 text-white'
                            : activeCaseItem.priority.tier === 'P2 Urgent'
                              ? 'bg-amber-500 text-white'
                              : 'bg-sky-100 text-sky-800'
                        }`}
                      >
                        {activeCaseItem.priority.tier} · Score {activeCaseItem.priority.score}/100
                      </span>
                      <h2 className="font-mono text-base font-extrabold text-slate-900">
                        {activeCaseItem.chain.case_chain_id}
                      </h2>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                        {activeCaseItem.chain.child_age_months} months old · {activeCaseItem.chain.county_name}
                      </span>
                      {activeDecision && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Approved ({activeDecision.expectedDays}d) at {activeDecision.decidedAt}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      <strong>Concern:</strong> {activeCaseItem.chain.concern_domain} ·{' '}
                      <strong>Home Tract:</strong>{' '}
                      <span className="font-mono">{activeCaseItem.chain.child_home_tract_geoid}</span> ·{' '}
                      <strong>Tract Poverty:</strong> {activeCaseItem.chain.tract_poverty_pct}% ·{' '}
                      <strong>Zero-Vehicle:</strong>{' '}
                      <span className="font-semibold text-amber-800">
                        {activeCaseItem.chain.tract_no_vehicle_pct}%
                      </span>
                    </p>
                  </div>

                  {/* Aging-out cliff alert if >=30m */}
                  {activeCaseItem.chain.age_out_risk && (
                    <div className="flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-900">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
                      <span>
                        36-Month Part C Aging-Out Cliff: Only {activeCaseItem.chain.months_until_36m_cliff} months left!
                      </span>
                    </div>
                  )}
                </div>

                {/* Coordinator Constraint Bar: Solve Medicaid, Language, Distance/Telehealth */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      Match Filters:
                    </span>

                    <button
                      type="button"
                      onClick={() => setPrefs((p) => ({ ...p, requireMedicaid: !p.requireMedicaid }))}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                        prefs.requireMedicaid
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Medicaid Required: {prefs.requireMedicaid ? 'ON' : 'OFF'}
                    </button>

                    <button
                      type="button"
                      onClick={() => setPrefs((p) => ({ ...p, requireBilingual: !p.requireBilingual }))}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                        prefs.requireBilingual
                          ? 'border-indigo-300 bg-indigo-50 text-indigo-900'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      <Globe className="h-3.5 w-3.5" />
                      Bilingual Required: {prefs.requireBilingual ? 'ON' : 'OFF'}
                    </button>

                    <button
                      type="button"
                      onClick={() => setPrefs((p) => ({ ...p, teleAssessmentOk: !p.teleAssessmentOk }))}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                        prefs.teleAssessmentOk
                          ? 'border-teal-300 bg-teal-50 text-teal-900'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      <Video className="h-3.5 w-3.5" />
                      Tele-Eval / Home EI OK: {prefs.teleAssessmentOk ? 'YES' : 'NO'}
                    </button>
                  </div>

                  {/* Weighting Strategy Selector */}
                  <div className="flex items-center gap-1.5 text-xs">
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500">
                      <Car className="h-3.5 w-3.5" />
                      Optimize For:
                    </span>
                    <div className="flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-semibold">
                      {(
                        [
                          ['balanced', 'Balanced'],
                          ['fastest', 'Fastest ≤45d'],
                          ['closest', 'Closest Distance'],
                        ] as [WeightPreset, string][]
                      ).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setPrefs((p) => ({ ...p, weightPreset: val }))}
                          className={`rounded-md px-2 py-1 transition ${
                            prefs.weightPreset === val
                              ? 'bg-white text-indigo-700 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </section>

              {/* HERO VISUALS: Interactive Case Map + Animated Multi-Hop Graph */}
              <CaseMap
                chain={activeCaseItem.chain}
                selectedOption={selectedOption}
                allProviders={stateData.providers}
                onAskMapsMcp={() => setAgentOpen(true)}
              />

              <PathwayGraphAnimator
                chain={activeCaseItem.chain}
                selectedOption={selectedOption}
                onInspectDetails={() => {
                  if (selectedOption) setDetailOption(selectedOption);
                }}
              />

              {/* DECISION DECK: Quickest Fix + Top 3 Matched Doctor Options + Caregiver Action Note */}
              <ProviderOptionsPanel
                chain={activeCaseItem.chain}
                stateName={stateData.state_name}
                matching={matching}
                selectedOptionId={selectedOption?.id ?? null}
                onSelectOption={setSelectedOptionId}
                onInspectOption={(opt) => setDetailOption(opt)}
                existingDecision={activeDecision}
                onApproveOption={handleApproveOption}
              />

              <LiveApiPanel chain={activeCaseItem.chain} medicaid={prefs.requireMedicaid} spanish={prefs.requireBilingual} />
            </div>
          </div>
        ) : (
          <div className="space-y-4">
          <AgentStage />
          <NetworkAuditView
            stateData={stateData}
            onJumpToCase={(caseId) => {
              setSelectedCaseId(caseId);
              setActiveTrack('track1');
            }}
          />
          </div>
        )}
      </main>

      <PathwayDetailModal
        isOpen={Boolean(detailOption)}
        onClose={() => setDetailOption(null)}
        chain={activeCaseItem.chain}
        option={detailOption}
        quickestFix={matching.quickestFix}
        existingDecision={activeDecision}
        onApproveOption={handleApproveOption}
        onOpenAgent={() => setAgentOpen(true)}
      />

      <AgentDrawer
        isOpen={agentOpen}
        onClose={() => setAgentOpen(false)}
        stateData={stateData}
        selectedChain={activeCaseItem.chain}
        selectedOption={selectedOption}
        adkUrl={adkUrl}
        appName={appName}
        onSaveConfig={(url, app) => {
          setAdkUrl(url);
          setAppName(app);
        }}
        onApplyAgentBrief={handleApplyAgentBrief}
      />
    </div>
  );
}
