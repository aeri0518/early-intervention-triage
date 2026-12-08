import React, { useState } from 'react';
import {
  Activity,
  Bot,
  CheckCircle2,
  MapPin,
  Network,
  ShieldAlert,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import type { StateBundle, StateMeta } from '../types';
import { UI_LANG_OPTIONS, getUiCopy, type UiLang } from '../lib/i18n';

interface TopNavProps {
  statesMeta: Record<string, StateMeta>;
  selectedState: string;
  onSelectState: (code: string) => void;
  activeTrack: 'track1' | 'track2';
  onSelectTrack: (track: 'track1' | 'track2') => void;
  stateData: StateBundle;
  decidedCount: number;
  adkConnected: boolean;
  mapsMcpLive: boolean;
  onOpenAgent: () => void;
  lang?: UiLang;
  onChangeLang?: (lang: UiLang) => void;
  agentSidebarOpen?: boolean;
}

export const TopNav: React.FC<TopNavProps> = ({
  statesMeta,
  selectedState,
  onSelectState,
  activeTrack,
  onSelectTrack,
  stateData,
  decidedCount,
  adkConnected,
  mapsMcpLive,
  onOpenAgent,
  lang = 'en',
  onChangeLang,
  agentSidebarOpen = false,
}) => {
  const [showProvenance, setShowProvenance] = useState(false);
  const copy = getUiCopy(lang);

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-[1640px] flex-wrap items-center justify-between gap-2.5 px-4 py-2">
        {/* Brand + State Switcher */}
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-teal-600 text-white shadow-sm">
            <Activity className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold tracking-tight text-slate-900">
                First Milestones
              </h1>
              <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                IDEA Part C Coordinator Workbench
              </span>
            </div>
            <p className="text-[11px] leading-tight text-slate-500">
              45-Day Statutory Triage ·{' '}
              <span className="hidden 2xl:inline">Multi-Hop Referral Graph · </span>
              {stateData.state_name} (FIPS{' '}
              <span className="font-mono font-semibold text-slate-700">{stateData.state_fips}</span>)
            </p>
          </div>

          <div className="ml-1 hidden h-6 w-px bg-slate-200 md:block" />

          <select
            aria-label="Select state"
            value={selectedState}
            onChange={(e) => onSelectState(e.target.value)}
            className="max-w-[205px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 shadow-sm transition hover:border-indigo-300 focus:border-indigo-500 focus:outline-none"
          >
            {Object.entries(statesMeta).map(([code, meta]) => (
              <option key={code} value={code}>
                {code} — {meta.name} (FIPS {meta.fips})
              </option>
            ))}
          </select>
        </div>

        {/* Center Track Tabs */}
        <nav className="flex items-center rounded-xl border border-slate-200 bg-slate-100/80 p-0.5">
          <button
            type="button"
            onClick={() => onSelectTrack('track1')}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
              activeTrack === 'track1'
                ? 'bg-white text-indigo-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            <span>{copy.track1Tab}</span>
            <span className="ml-0.5 rounded-full bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] text-indigo-700">
              {stateData.kpis.total_chains}
            </span>
          </button>
          <button
            type="button"
            onClick={() => onSelectTrack('track2')}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
              activeTrack === 'track2'
                ? 'bg-white text-indigo-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Network className="h-3.5 w-3.5" />
            <span>{copy.track2Tab}</span>
            <span className="ml-0.5 rounded-full bg-rose-50 px-1.5 py-0.5 font-mono text-[10px] text-rose-700">
              {stateData.kpis.breached_45d_chains} &gt;45d
            </span>
          </button>
        </nav>

        {/* Right Guardrails, Language Pill & Agent Trigger */}
        <div className="flex items-center gap-2">
          <div className="hidden items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-800 xl:flex">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            <span>
              <span className="hidden 2xl:inline">Decided: </span>
              <strong className="font-mono">
                {decidedCount}/{stateData.kpis.total_chains}
              </strong>
            </span>
          </div>

          <div
            role="group"
            aria-label="Interface language"
            title={copy.translationCaveat ?? 'Interface language'}
            className="flex items-center rounded-lg border border-slate-200 bg-slate-100/90 p-0.5 text-[11px] font-semibold"
          >
            {UI_LANG_OPTIONS.map((opt) => {
              const active = lang === opt.code;
              const interactive = Boolean(onChangeLang);
              return (
                <button
                  key={opt.code}
                  type="button"
                  disabled={!interactive}
                  onClick={() => onChangeLang?.(opt.code)}
                  title={opt.label}
                  aria-pressed={active}
                  className={`rounded-md px-1.5 py-0.5 transition ${
                    active
                      ? 'bg-white text-indigo-700 shadow-sm'
                      : interactive
                        ? 'text-slate-600 hover:text-slate-900'
                        : 'cursor-default text-slate-400'
                  }`}
                >
                  {opt.short}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setShowProvenance((v) => !v)}
            aria-expanded={showProvenance}
            className="flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 transition hover:bg-amber-100"
            title="Click to inspect data provenance, routing inputs, Maps MCP status, and caught data traps"
          >
            <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
            <span>100% [Synthetic] Providers</span>
          </button>

          <button
            type="button"
            onClick={onOpenAgent}
            aria-expanded={agentSidebarOpen}
            title={copy.agentSidebarTitle}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition ${
              agentSidebarOpen
                ? 'bg-indigo-700 ring-2 ring-indigo-300'
                : 'bg-slate-900 hover:bg-indigo-700'
            }`}
          >
            <Bot className="h-3.5 w-3.5 text-indigo-300" />
            <span>
              {agentSidebarOpen
                ? copy.agentCollapse
                : lang === 'en'
                  ? 'ADK + Maps MCP'
                  : copy.agentExpand}
            </span>
            <span
              className={`h-2 w-2 rounded-full ${
                adkConnected || mapsMcpLive ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Expandable Provenance, Routing Inputs & Maps MCP Popover */}
      {showProvenance && (
        <div className="border-t border-amber-200 bg-amber-50/95 px-4 py-2.5 text-xs text-amber-950 shadow-sm">
          <div className="mx-auto flex max-w-[1640px] items-start justify-between gap-3">
            <div className="flex-1 space-y-2">
              <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                <div className="rounded-lg border border-amber-200 bg-white/85 p-2.5">
                  <div className="font-semibold text-amber-900">1. 100% [Synthetic] Clinical Network</div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-700">
                    All <span className="font-mono">SYN-PROV-*</span>, <span className="font-mono">SYN-PARTC-*</span>, and
                    referral logs are fictional so fabricated waitlists or 45-day violations never touch real clinicians.
                    ACS under-5 tract counts are real public US Census data.
                  </p>
                </div>
                <div className="rounded-lg border border-amber-200 bg-white/85 p-2.5">
                  <div className="font-semibold text-amber-900">2. Both Official Data Traps Caught</div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-700">
                    ① ACS <span className="font-mono">limited_english_rate = 0.0</span> across all{' '}
                    <strong>{stateData.kpis.zero_lep_tracts_count}</strong> tracts (excluded from scoring; using NSCH
                    language strata + provider <span className="font-mono">bilingual_services_listed</span>). ② NSCH is{' '}
                    <strong>Statewide-only</strong> (6 strata; never joined raw to tracts).
                  </p>
                </div>
                <div className="rounded-lg border border-amber-200 bg-white/85 p-2.5">
                  <div className="font-semibold text-amber-900">3. Bias Firewall &amp; Maps Grounding Lite Honesty</div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-700">
                    Priority &amp; routing strictly use Wait Days, Age, Medicaid, Bilingual, &amp; Distance —{' '}
                    <span className="font-mono">audit_*</span> demographic shares are joined{' '}
                    <strong>strictly post-output</strong>. Maps Grounding Lite / Maps Experience agent tools (
                    <span className="font-mono">compute_routes</span>) supplies <strong>DRIVE</strong> and{' '}
                    <strong>WALK</strong> only; transit is a local <span className="font-mono">Estimate (not from Maps MCP)</span>.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200/80 bg-white/85 px-3 py-1.5 text-[11px] text-slate-600">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                    <Sparkles className="h-3 w-3 text-indigo-500" />
                    Routing Inputs: <strong>45d Clock + Age (36m Cliff) + Medicaid + Bilingual + Distance</strong>
                  </span>
                  <span className="text-slate-300">|</span>
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3 w-3 text-teal-600" />
                    Maps Grounding Lite MCP (<span className="font-mono">mapstools.googleapis.com/mcp</span> · DRIVE/WALK only):{' '}
                    <strong className={mapsMcpLive ? 'text-emerald-700' : 'text-slate-700'}>
                      {mapsMcpLive ? 'Maps MCP Verified (DRIVE/WALK)' : 'Local Estimate Active'}
                    </strong>
                  </span>
                </div>
                <span className="text-slate-500">
                  Zero <span className="font-mono">audit_*</span> fields used in routing · Post-output Equity Audit in Track 2
                  {copy.translationCaveat ? ` · ${copy.translationCaveat}` : ''}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowProvenance(false)}
              className="rounded-md p-1 text-amber-800 hover:bg-amber-200/60"
              aria-label="Close provenance notice"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </header>
  );
};
