import React, { useEffect, useState } from 'react';
import type { ApprovalPayload, FixSummary, StageState } from './stageTypes';

const verdictStyle = (v?: string) =>
  v === 'does_not_fix_clock' ? 'bg-rose-100 text-rose-800'
    : v === 'partial' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800';
const verdictText = (v?: string) =>
  v === 'does_not_fix_clock' ? 'does not fix the clock' : v === 'fund_first' ? 'fund first' : v ?? '';

const FixRow: React.FC<{ f: FixSummary; tag?: string }> = ({ f, tag }) => (
  <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
    <div>
      <span className="text-xs font-bold text-slate-900">{f.fix_label} · {f.node_label}</span>
      {tag && <span className="ml-2 text-[10px] font-semibold uppercase text-slate-500">{tag}</span>}
      <div className="text-[11px] text-slate-600">
        clears {f.cleared ?? '?'} of {f.affected_late_chains ?? '?'} late children · {f.child_days_removed ?? '?'} child-days past day 45 removed
      </div>
    </div>
    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${verdictStyle(f.verdict)}`}>{verdictText(f.verdict)}</span>
  </li>
);

interface Props { state: StageState; replay: boolean; track1Connected?: boolean; onDecide: (approved: boolean, rungs: number, note: string) => void }

export const ApprovalPanel: React.FC<Props> = ({ state, replay, track1Connected, onDecide }) => {
  const [rungs, setRungs] = useState(2);
  const [note, setNote] = useState('');
  const [sent, setSent] = useState(false);
  useEffect(() => { if (state.status === 'idle' || (state.status === 'running' && !state.approval)) setSent(false); }, [state.status, state.approval]);
  const a = state.approval;
  if (!a) return null;
  const p: ApprovalPayload = a.payload;
  const today = (p.ladder ?? []).find((r) => r.step === 0);
  const ladder = (p.ladder ?? []).filter((r) => r.step >= 1); // step 0 is today's baseline, not an option
  const waiting = state.status === 'awaiting_approval' && !sent;
  const rec = p.recommended_fix;
  const same = (x: FixSummary, y?: FixSummary) => !!y && x.fix_label === y.fix_label && x.node_label === y.node_label;
  const failed = (p.attempts ?? []).filter((f) => f.verdict === 'does_not_fix_clock' || f.cleared === 0);
  const send = (approved: boolean) => {
    if (sent) return;
    setSent(true);
    onDecide(approved, Math.min(rungs, maxRung), note);
  };
  const maxRung = Math.max(1, Math.min(10, ladder.length || 10));

  return (
    <section className="rounded-2xl border-2 border-amber-300 bg-amber-50/60 p-4 shadow-sm" aria-label="Approval">
      <h3 className="text-sm font-extrabold text-slate-900">Your approval</h3>
      <p className="mt-0.5 text-xs text-slate-700">{a.message ?? 'Approve or decline the recommended fix.'}</p>

      <h4 className="mt-3 text-[11px] font-bold uppercase tracking-wide text-slate-500">Attempts (the failed one stays on screen)</h4>
      <ul className="mt-1 space-y-1.5">
        {(p.attempts ?? []).map((f, i) => (
          <FixRow key={i} f={f} tag={failed.includes(f) ? 'tried, failed' : same(f, rec) ? 'recommended' : 'tried'} />
        ))}
      </ul>

      {ladder.length > 0 && (
        <>
          <h4 className="mt-3 text-[11px] font-bold uppercase tracking-wide text-slate-500">How many coordinators to switch</h4>
          <fieldset className="mt-1 flex flex-wrap gap-1.5" disabled={!waiting}>
            <legend className="sr-only">Number of ladder steps to approve</legend>
            {ladder.map((r) => (
              <label key={r.step}
                className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-left text-[11px] focus-within:ring-2 focus-within:ring-indigo-400 ${rungs === r.step
                  ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white text-slate-800'}`}>
                <input type="radio" name="rungs" className="sr-only" checked={rungs === r.step} onChange={() => setRungs(r.step)} />
                <div className="font-bold">{r.step} · {r.label}</div>
                <div>on time {today ? `${today.on_time_share}% → ` : '→ '}{r.on_time_share}%</div>
                {r.cumulative_child_days_removed != null && <div>{r.cumulative_child_days_removed} child-days past day 45 removed</div>}
              </label>
            ))}
          </fieldset>
        </>
      )}

      {p.equity && (p.equity.over_60_km != null || p.equity.recommendation) && (
        <p className="mt-3 rounded-lg bg-white px-3 py-2 text-[11px] text-slate-700">
          <strong>Travel caveat (post-recommendation only):</strong>{' '}
          {p.equity.over_60_km != null ? `${p.equity.over_60_km} of the affected children face trips over 60 km. ` : ''}
          {p.equity.avg_km_to_eval != null ? `Average ${p.equity.avg_km_to_eval} km to an evaluation hub. ` : ''}
          {p.equity.recommendation}
        </p>
      )}

      {waiting ? (
        <div className="mt-3 space-y-2">
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note for Track 1 (optional)"
            className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs" aria-label="Approval note" />
          <div className="flex gap-2">
            <button type="button" onClick={() => send(true)}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700">
              Approve {Math.min(rungs, maxRung)} rung{Math.min(rungs, maxRung) > 1 ? 's' : ''}{replay ? ' (replay: nothing is sent)' : ''}
            </button>
            <button type="button" onClick={() => send(false)}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
              Decline
            </button>
          </div>
        </div>
      ) : sent && !state.decision ? (
        <p className="mt-3 rounded-lg bg-white px-3 py-2 text-xs font-semibold text-slate-800">Decision sent. Waiting for the agents…</p>
      ) : state.decision ? (
        <p className="mt-3 rounded-lg bg-white px-3 py-2 text-xs font-semibold text-slate-800">
          {state.decision.approved
            ? replay ? `Approved ${state.decision.rungs} rung(s) in replay. Nothing was sent to Track 1.`
              : track1Connected === false
                ? `Approved ${state.decision.rungs} rung(s). Stored as ${patchId(state) ?? 'a network patch'}; Track 1 is not connected yet, so nothing was delivered.`
                : `Approved ${state.decision.rungs} rung(s). Sent to Track 1${patchId(state) ? ` as ${patchId(state)}` : ''}.`
            : 'Declined. Nothing goes to Track 1.'}
        </p>
      ) : null}
    </section>
  );
};

function patchId(s: StageState): string | undefined {
  const np = (s.result as { network_patch?: { patch_id?: string } } | undefined)?.network_patch;
  return np?.patch_id;
}
