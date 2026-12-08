// Track 3: screening-day planner. Every number comes from GET /api/audit/screening.
import React, { useEffect, useState } from 'react';
import { DEFAULT_BASE } from '../stage/auditApi';

type Status = 'go' | 'go_with_support' | 'fix_first';
interface Row {
  tract: string; county: string; status: Status; need_score: number; children_under_5: number;
  poverty_rate: number; no_vehicle_rate: number; clinic_label: string; clinic_on_time_share: number;
  route: string | null; route_days: number | null; km_to_eval: number | null;
  nearer_qualified_hub: { label: string; km: number } | null;
}
interface Plan {
  summary: string; counts: Record<Status, number>; selected: Row[]; fix_first: Row[];
  equity: Record<'selected' | 'all_tracts', Record<string, number> | undefined>;
  assumptions: string[]; rule: string; provenance: string;
}
interface Comparison { summary: string; today: Plan; after_fix: Plan }

const STATUS: Record<Status, [string, string]> = {
  go: ['Go', 'bg-emerald-100 text-emerald-800'],
  go_with_support: ['Go with support', 'bg-amber-100 text-amber-800'],
  fix_first: ['Fix first', 'bg-red-100 text-red-800'],
};
const AUDIT: [string, string][] = [
  ['poverty_rate', 'Poverty'], ['no_vehicle_rate', 'No car'], ['audit_black_share', 'Black'],
  ['audit_hispanic_share', 'Hispanic'], ['audit_asian_share', 'Asian'],
  ['audit_indigenous_share', 'Indigenous'], ['audit_white_share', 'White'],
];

function Table({ rows, caption }: { rows: Row[]; caption: string }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="mb-2 text-sm font-bold">{caption}</h2>
      {rows.length === 0 ? <p className="text-sm text-slate-500">No neighborhoods to show.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-slate-500">
              <tr>{['Neighborhood', 'Status', 'Need', 'Under 5', 'Poverty', 'No car', 'Referral route'].map((h) => <th key={h} className="py-1 pr-3">{h}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.tract} className="border-t border-slate-100 align-top">
                  <td className="py-2 pr-3"><b>{r.county}</b><br /><span className="font-mono text-slate-500">{r.tract}</span></td>
                  <td className="py-2 pr-3"><span className={`whitespace-nowrap rounded px-2 py-0.5 font-semibold ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</span></td>
                  <td className="py-2 pr-3">{r.need_score}</td>
                  <td className="py-2 pr-3">{r.children_under_5}</td>
                  <td className="py-2 pr-3">{r.poverty_rate}%</td>
                  <td className="py-2 pr-3">{r.no_vehicle_rate}%</td>
                  <td className="py-2">
                    {r.route
                      ? <>{r.route}<br /><span className="text-slate-500">{r.route_days} of 45 days · {r.km_to_eval} km to evaluation</span></>
                      : <span className="text-red-700">Only {r.clinic_on_time_share}% of {r.clinic_label} referrals finished in 45 days</span>}
                    {r.nearer_qualified_hub && <><br /><span className="text-amber-800">Check capacity at {r.nearer_qualified_hub.label} ({r.nearer_qualified_hub.km} km)</span></>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default function Screening() {
  const [days, setDays] = useState(5);
  const [perDay, setPerDay] = useState(5);
  const [query, setQuery] = useState({ days: 5, perDay: 5, n: 0 });
  const [view, setView] = useState<'today' | 'after_fix'>('today');
  const [data, setData] = useState<Comparison | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const ctl = new AbortController();
    setLoading(true); setErr(null);
    fetch(`${DEFAULT_BASE}/api/audit/screening?days=${query.days}&referrals_per_day=${query.perDay}`, { signal: ctl.signal })
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((d: Comparison) => { setData(d); setLoading(false); })
      .catch((e: Error) => { if (!ctl.signal.aborted) { setData(null); setErr(e.message); setLoading(false); } });
    return () => ctl.abort();
  }, [query]);

  const plan = data?.[view];
  const input = 'w-20 rounded-lg border border-slate-300 px-2 py-1 text-sm';
  const tab = (on: boolean) => `rounded-md border px-3 py-1.5 text-xs font-semibold ${on ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white text-slate-700'}`;

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      <main className="mx-auto max-w-[1200px] space-y-3 p-4">
        <div className="flex gap-4 text-sm"><a href="#/" className="text-teal-800 underline">← Back to triage</a><a href="#/agents" className="text-teal-800 underline">Ask the agents</a></div>
        <header className="rounded-xl border border-slate-200 bg-white p-4">
          <h1 className="text-lg font-bold">Where should we hold screening days?</h1>
          <p className="text-sm text-slate-600">Only neighborhoods where a positive screen has a working 45-day referral path.</p>
          <form className="mt-3 flex flex-wrap items-end gap-3 text-xs font-semibold" onSubmit={(e) => { e.preventDefault(); setQuery({ days, perDay, n: query.n + 1 }); }}>
            <label>Screening days<br /><input type="number" min={1} max={100} required value={days} onChange={(e) => setDays(Number(e.target.value))} className={input} /></label>
            <label>Referrals per day (assumed)<br /><input type="number" min={1} max={100} required value={perDay} onChange={(e) => setPerDay(Number(e.target.value))} className={input} /></label>
            <button type="submit" disabled={loading} className="rounded-lg bg-indigo-600 px-4 py-1.5 text-white disabled:opacity-50">{loading ? 'Planning…' : 'Plan'}</button>
          </form>
        </header>

        {err && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">Could not load the plan from {DEFAULT_BASE}: {err}</p>}

        {data && plan && (
          <>
            <p className="text-sm font-semibold">{data.summary}</p>
            <div className="flex gap-2">
              <button className={tab(view === 'today')} aria-pressed={view === 'today'} onClick={() => setView('today')}>Today</button>
              <button className={tab(view === 'after_fix')} aria-pressed={view === 'after_fix'} onClick={() => setView('after_fix')}>After hub fixes (simulated)</button>
            </div>
            <div className="grid grid-cols-3 gap-3">
              {(Object.keys(STATUS) as Status[]).map((s) => (
                <div key={s} className={`rounded-xl p-3 ${STATUS[s][1]}`}><div className="text-2xl font-bold">{plan.counts[s]}</div><div className="text-xs font-semibold">{STATUS[s][0]}</div></div>
              ))}
            </div>
            <Table rows={plan.selected} caption={`Screening days: ${plan.selected.length} of ${query.days} placed`} />
            {plan.selected.length < query.days && <p className="text-xs text-amber-800">The other days have no neighborhood with a working path and spare evaluation slots.</p>}
            {plan.fix_first.length > 0 && <Table rows={plan.fix_first} caption="Highest-need neighborhoods blocked: fix the referral path first" />}
            {plan.equity.selected && plan.equity.all_tracts && (
              <section className="rounded-xl border border-slate-200 bg-white p-4">
                <h2 className="mb-2 text-sm font-bold">Equity audit: who the plan reaches</h2>
                <table className="text-left text-xs">
                  <thead className="text-slate-500"><tr><th className="pr-6" /><th className="pr-6">Selected</th><th>All neighborhoods</th></tr></thead>
                  <tbody>{AUDIT.map(([k, l]) => <tr key={k}><td className="pr-6">{l}</td><td className="pr-6">{plan.equity.selected![k]}%</td><td>{plan.equity.all_tracts![k]}%</td></tr>)}</tbody>
                </table>
                <p className="mt-2 text-xs text-slate-500">{plan.rule}</p>
              </section>
            )}
            <footer className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
              <ul className="list-disc pl-4">{plan.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
              <p className="mt-1">{plan.provenance}</p>
            </footer>
          </>
        )}
      </main>
    </div>
  );
}
