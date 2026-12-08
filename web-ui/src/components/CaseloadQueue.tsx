import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Car,
  CheckCircle2,
  Clock,
  Filter,
  Search,
  Sparkles,
} from 'lucide-react';
import type { CasePriorityAssessment, CoordinatorDecision, ReferralChain } from '../types';
import { getUiCopy, type UiLang } from '../lib/i18n';

export interface EnrichedCaseItem {
  chain: ReferralChain;
  priority: CasePriorityAssessment;
}

interface CaseloadQueueProps {
  items: EnrichedCaseItem[];
  selectedCaseId: string;
  onSelectCase: (caseId: string) => void;
  decisions: Record<string, CoordinatorDecision>;
  lang?: UiLang;
}

type QueueFilter = 'all' | 'p1' | 'breached' | 'ageout' | 'novehicle' | 'decided';

export const CaseloadQueue: React.FC<CaseloadQueueProps> = ({
  items,
  selectedCaseId,
  onSelectCase,
  decisions,
  lang = 'en',
}) => {
  const copy = getUiCopy(lang);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<QueueFilter>('all');
  const [countyFilter, setCountyFilter] = useState<string>('ALL');

  const counties = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      const c = item.chain.county_name || 'Unknown';
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [items]);

  const counts = useMemo(() => {
    return {
      all: items.length,
      p1: items.filter((i) => i.priority.tier === 'P1 Critical').length,
      breached: items.filter((i) => i.chain.breached_45d).length,
      ageout: items.filter((i) => i.chain.age_out_risk).length,
      novehicle: items.filter((i) => i.chain.tract_no_vehicle_pct >= 25).length,
      decided: items.filter((i) => Boolean(decisions[i.chain.case_chain_id])).length,
    };
  }, [items, decisions]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter(({ chain, priority }) => {
      if (countyFilter !== 'ALL' && chain.county_name !== countyFilter) return false;
      if (filter === 'p1' && priority.tier !== 'P1 Critical') return false;
      if (filter === 'breached' && !chain.breached_45d) return false;
      if (filter === 'ageout' && !chain.age_out_risk) return false;
      if (filter === 'novehicle' && chain.tract_no_vehicle_pct < 25) return false;
      if (filter === 'decided' && !decisions[chain.case_chain_id]) return false;

      if (!q) return true;
      return (
        chain.case_chain_id.toLowerCase().includes(q) ||
        chain.county_name.toLowerCase().includes(q) ||
        chain.concern_domain.toLowerCase().includes(q) ||
        chain.child_home_tract_geoid.toLowerCase().includes(q)
      );
    });
  }, [items, search, filter, countyFilter, decisions]);

  const tierBadgeStyle = (tier: CasePriorityAssessment['tier']) => {
    switch (tier) {
      case 'P1 Critical':
        return 'bg-rose-600 text-white';
      case 'P2 Urgent':
        return 'bg-amber-500 text-white';
      case 'P3 Watch':
        return 'bg-sky-100 text-sky-800 border border-sky-200';
      default:
        return 'bg-emerald-100 text-emerald-800 border border-emerald-200';
    }
  };

  return (
    <aside className="flex h-[560px] flex-col rounded-2xl border border-slate-200 bg-white shadow-sm lg:sticky lg:top-[72px] lg:h-[calc(100vh-88px)]">
      {/* Queue Header */}
      <div className="border-b border-slate-200 p-3.5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">{copy.caseloadTitle}</h2>
            <p className="text-[11px] text-slate-500">
              Auto-ranked by 36m cliff, 45d clock, bounce &amp; no-car risk
            </p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
            <Sparkles className="h-3 w-3" />
            {filtered.length} shown
          </span>
        </div>

        {/* Search */}
        <div className="relative mt-2.5">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search case ID, county, concern, tract..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-400 focus:bg-white focus:outline-none"
          />
        </div>

        {/* County Filter Pills */}
        <div className="mt-2 flex flex-wrap items-center gap-1">
          <Filter className="mr-0.5 h-3 w-3 text-slate-400" />
          <button
            type="button"
            onClick={() => setCountyFilter('ALL')}
            className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
              countyFilter === 'ALL'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            All Counties
          </button>
          {counties.map(([county, count]) => (
            <button
              key={county}
              type="button"
              onClick={() => setCountyFilter(county)}
              className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                countyFilter === county
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {county.replace(' County', '')} ({count})
            </button>
          ))}
        </div>

        {/* Urgency Filter Chips */}
        <div className="mt-2 flex flex-wrap gap-1">
          {(
            [
              ['all', `All (${counts.all})`],
              ['p1', `P1 Critical (${counts.p1})`],
              ['breached', `>45d (${counts.breached})`],
              ['ageout', `Age ≥30m (${counts.ageout})`],
              ['novehicle', `No-Car ≥25% (${counts.novehicle})`],
              ['decided', lang === 'en' ? `Decided (${counts.decided})` : `${copy.approved} (${counts.decided})`],
            ] as [QueueFilter, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold transition ${
                filter === key
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'border border-slate-200 bg-white text-slate-600 hover:border-indigo-300 hover:text-indigo-700'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable Case Cards */}
      <div className="thin-scroll flex-1 space-y-2 overflow-y-auto p-2.5">
        {filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
            No children match these filters.
          </div>
        ) : (
          filtered.map(({ chain, priority }) => {
            const isSelected = chain.case_chain_id === selectedCaseId;
            const decision = decisions[chain.case_chain_id];
            const clockPct = Math.min(100, Math.round((chain.total_wait_days / 75) * 100));

            return (
              <button
                key={chain.case_chain_id}
                type="button"
                onClick={() => onSelectCase(chain.case_chain_id)}
                className={`w-full rounded-xl border p-3 text-left transition ${
                  isSelected
                    ? 'border-indigo-500 bg-indigo-50/50 ring-2 ring-indigo-500/20'
                    : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70'
                }`}
              >
                {/* Row 1: Priority + Case ID + Score */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${tierBadgeStyle(
                        priority.tier
                      )}`}
                    >
                      {priority.tier}
                    </span>
                    <span className="font-mono text-xs font-bold text-slate-900">
                      {chain.case_chain_id}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    {decision && (
                      <span
                        className="inline-flex items-center gap-0.5 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800"
                        title={`${copy.approved}: ${decision.expectedDays}d`}
                      >
                        <CheckCircle2 className="h-3 w-3" />
                        {decision.expectedDays}d
                      </span>
                    )}
                    <span className="font-mono text-[11px] font-bold text-slate-500">
                      P:{priority.score}
                    </span>
                  </div>
                </div>

                {/* Row 2: Clinical & Geography summary */}
                <div className="mt-1.5 flex items-center justify-between text-xs">
                  <span className="truncate font-semibold text-slate-800">
                    {chain.child_age_months}m toddler · {chain.county_name.replace(' County', '')}
                  </span>
                  {chain.age_out_risk && (
                    <span className="ml-1 inline-flex shrink-0 items-center gap-0.5 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800">
                      <AlertTriangle className="h-2.5 w-2.5" />
                      {chain.months_until_36m_cliff}m to 36m
                    </span>
                  )}
                </div>
                <p className="mt-0.5 truncate text-[11px] text-slate-600">{chain.concern_domain}</p>

                {/* Row 3: 45-Day Statutory Clock Bar */}
                <div className="mt-2">
                  <div className="flex items-center justify-between text-[10px] font-semibold">
                    <span
                      className={`inline-flex items-center gap-1 ${
                        chain.breached_45d ? 'text-rose-700' : 'text-emerald-700'
                      }`}
                    >
                      <Clock className="h-3 w-3" />
                      {priority.statutoryLabel}
                    </span>
                    <span className="text-slate-500">
                      {chain.total_hops} hops{chain.fax_hops > 0 ? ` · ${chain.fax_hops} fax` : ''}
                    </span>
                  </div>
                  <div className="relative mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                    {/* 45-day ceiling marker at 60% (45/75) */}
                    <div
                      className="absolute bottom-0 top-0 z-10 w-0.5 bg-slate-900/50"
                      style={{ left: '60%' }}
                      title="45-day IDEA Part C limit"
                    />
                    <div
                      className={`h-full rounded-full transition-all ${
                        chain.breached_45d
                          ? 'bg-rose-500'
                          : chain.total_wait_days >= 35
                            ? 'bg-amber-500'
                            : 'bg-emerald-500'
                      }`}
                      style={{ width: `${clockPct}%` }}
                    />
                  </div>
                </div>

                {/* Row 4: Priority Reason Pills */}
                <div className="mt-2 flex flex-wrap gap-1">
                  {priority.reasons.map((r) => (
                    <span
                      key={r}
                      className="inline-flex items-center gap-0.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700"
                    >
                      {r.includes('vehicle') && <Car className="h-2.5 w-2.5 text-amber-600" />}
                      {r}
                    </span>
                  ))}
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
};
