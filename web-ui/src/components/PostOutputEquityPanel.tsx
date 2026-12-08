import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Scale, ShieldCheck } from 'lucide-react';
import type { StateBundle } from '../types';

interface PostOutputEquityPanelProps {
  stateData: StateBundle;
  defaultExpanded?: boolean;
}

/**
 * R9 Post-Output Equity Audit panel + data-trap chips for Track 1 case view.
 * Must render strictly BELOW the matched route and caregiver note (never above routing).
 */
export const PostOutputEquityPanel: React.FC<PostOutputEquityPanelProps> = ({
  stateData,
  defaultExpanded = true,
}) => {
  const [expanded, setExpanded] = useState(defaultExpanded);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-1.5 text-left"
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
          )}
          <Scale className="h-4 w-4 text-indigo-600" />
          <h3 className="text-xs font-bold text-slate-900">
            Post-output audit: not used in routing
          </h3>
        </button>
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-800">
          <ShieldCheck className="h-3 w-3" />
          Joined strictly after route selection
        </span>
      </div>

      {/* Required R9 Data-Trap Chips */}
      <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] font-semibold">
        <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-amber-900">
          limited_english_rate = 0.0 in all {stateData.kpis.zero_lep_tracts_count} tracts: not used
        </span>
        <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-indigo-900">
          NSCH statewide grain: not joined to tracts
        </span>
        <span className="rounded-full border border-teal-200 bg-teal-50 px-2.5 py-0.5 text-teal-900">
          hops correlated by case_chain_id
        </span>
      </div>

      {/* State Equity Audit Table (2 rows for NY) */}
      {expanded && (
        <div className="mt-2.5 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-1.5 pr-2">IFSP Status ({stateData.state_code})</th>
                <th className="px-2 py-1.5 text-right">Cases</th>
                <th className="px-2 py-1.5 text-right">Poverty</th>
                <th className="px-2 py-1.5 text-right">No-Car</th>
                <th className="px-2 py-1.5 text-right">audit_Black</th>
                <th className="px-2 py-1.5 text-right">audit_Hisp</th>
                <th className="pl-2 py-1.5 text-right">audit_White</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {stateData.equity_audit.map((row) => (
                <tr key={row.ifsp_status} className="hover:bg-slate-50">
                  <td className="py-2 pr-2 font-semibold">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        row.ifsp_status.includes('Breached')
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {row.ifsp_status}
                    </span>
                  </td>
                  <td className="px-2 py-2 text-right font-mono font-bold">{row.episodes}</td>
                  <td className="px-2 py-2 text-right font-mono">{row.avg_tract_poverty_pct}%</td>
                  <td className="px-2 py-2 text-right font-mono font-semibold text-amber-800">
                    {row.avg_no_vehicle_pct}%
                  </td>
                  <td className="px-2 py-2 text-right font-mono text-slate-600">{row.audit_black_pct}%</td>
                  <td className="px-2 py-2 text-right font-mono text-slate-600">{row.audit_hispanic_pct}%</td>
                  <td className="pl-2 py-2 text-right font-mono text-slate-600">{row.audit_white_pct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
