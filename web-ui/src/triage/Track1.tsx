// Track 1 — Caseload Triage & Provider Matching, wired to the deployed case-manager ADK service (server.py).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ReferralChain } from '../types';

const API = ((import.meta.env.VITE_CASE_MANAGER_API as string | undefined) ||
  'https://ei-triage-case-manager-346556988196.us-central1.run.app').replace(/\/+$/, '');

type Any = Record<string, any>;
type Tab = 'queue' | 'cohort' | 'single';

async function call(path: string, init?: RequestInit): Promise<Any> {
  const r = await fetch(`${API}${path}`, {
    ...init,
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
  });
  const text = await r.text();
  let body: Any;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`HTTP ${r.status}: ${text.slice(0, 200)}`);
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail ?? body).slice(0, 300)}`);
  return body;
}

// Runs a slow agent call with an elapsed-seconds counter.
function useAgentCall() {
  const [busy, setBusy] = useState(false);
  const [secs, setSecs] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [data, setData] = useState<Any | null>(null);
  const timer = useRef<number>();
  const run = async (path: string, body?: Any) => {
    setBusy(true); setErr(null); setData(null); setSecs(0);
    const t0 = Date.now();
    timer.current = window.setInterval(() => setSecs(Math.round((Date.now() - t0) / 1000)), 1000);
    try {
      setData(await call(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      clearInterval(timer.current); setBusy(false);
    }
  };
  useEffect(() => () => clearInterval(timer.current), []);
  return { busy, secs, err, data, run, reset: () => { setData(null); setErr(null); } };
}

const clockTone = (left: number) =>
  left <= 7 ? 'bg-red-100 text-red-800' : left <= 15 ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800';

const ALERT_STYLE: Record<string, string> = {
  ALERT_1: 'border-red-300 bg-red-50 text-red-900',
  ALERT_2: 'border-amber-300 bg-amber-50 text-amber-900',
  NONE: 'border-emerald-300 bg-emerald-50 text-emerald-900',
};

const label = (s: string) => s.replace(/_/g, ' ');

// Embedded in the triage workspace: live calls to the deployed case-manager API.
export default function LiveApiPanel({ chain, medicaid, spanish }: { chain: ReferralChain; medicaid: boolean; spanish: boolean }) {
  const [tab, setTab] = useState<Tab>('single');
  return (
    <section className="rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Live case-manager agents (deployed API)</span>
        <nav className="ml-auto flex gap-1.5 text-xs font-semibold">
          {([['single', 'This case'], ['cohort', 'Cohort optimization'], ['queue', "Today's queue"]] as [Tab, string][]).map(([k, t]) => (
            <button key={k} onClick={() => setTab(k)} aria-pressed={tab === k}
              className={`rounded-md border px-2.5 py-1 ${tab === k ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white text-slate-700'}`}>
              {t}
            </button>
          ))}
        </nav>
      </div>
      <div className="border-t border-slate-100 bg-slate-50">
        {/* Keep tabs mounted so in-flight agent runs survive tab switches. */}
        <div className={tab === 'single' ? '' : 'hidden'}><SingleTab key={chain.case_chain_id} chain={chain} medicaid={medicaid} spanish={spanish} /></div>
        <div className={tab === 'cohort' ? '' : 'hidden'}><CohortTab /></div>
        <div className={tab === 'queue' ? '' : 'hidden'}><QueueTab /></div>
      </div>
    </section>
  );
}

// ---------------- Today's queue ----------------

function QueueTab() {
  const [queue, setQueue] = useState<Any | null>(null);
  const [qErr, setQErr] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [spanishOnly, setSpanishOnly] = useState(false);
  const [sel, setSel] = useState<string>('');
  const [detail, setDetail] = useState<Any | null>(null);
  const [dErr, setDErr] = useState<string | null>(null);
  const [dLoading, setDLoading] = useState(false);
  const agent = useAgentCall();

  useEffect(() => {
    call('/api/queue/latest?limit=100').then(setQueue).catch((e) => setQErr(e.message));
  }, []);

  const kids: Any[] = useMemo(() => {
    const all: Any[] = queue?.children ?? [];
    const q = search.trim().toLowerCase();
    return all
      .filter((c) => !spanishOnly || c.requires_bilingual_spanish)
      .filter((c) => !q || `${c.child_id} ${c.county_name} ${c.concern_domain}`.toLowerCase().includes(q))
      .sort((a, b) => a.remaining_45d_budget_days - b.remaining_45d_budget_days || a.months_until_part_c_ageout - b.months_until_part_c_ageout);
  }, [queue, search, spanishOnly]);

  useEffect(() => {
    if (!sel && kids.length) setSel(kids[0].child_id);
  }, [kids, sel]);

  useEffect(() => {
    if (!sel) return;
    let live = true;
    setDetail(null); setDErr(null); setDLoading(true); agent.reset();
    call(`/api/cohort/result/${encodeURIComponent(sel)}`)
      .then((d) => live && setDetail(d))
      .catch((e) => live && setDErr(e.message))
      .finally(() => live && setDLoading(false));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel]);

  return (
    <div className="grid grid-cols-1 gap-4 p-4 xl:grid-cols-[300px_1fr]">
      <aside className="flex max-h-[640px] flex-col rounded-lg border bg-white">
        <div className="border-b p-3">
          <div className="mb-2 flex items-baseline justify-between">
            <h2 className="font-semibold">Active referrals</h2>
            <span className="text-xs text-slate-500">
              {queue ? `${queue.count} · run ${queue.latest_run_date}` : ''}
            </span>
          </div>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search child, county, concern"
            className="w-full rounded border px-2 py-1.5 text-sm" />
          <label className="mt-2 flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" checked={spanishOnly} onChange={(e) => setSpanishOnly(e.target.checked)} />
            Spanish-speaking households only
          </label>
          {queue && <p className="mt-1 text-[11px] text-slate-400">Source: {label(queue.data_source)} · sorted by days left on 45-day clock</p>}
        </div>
        <ul className="flex-1 overflow-y-auto">
          {qErr && <li className="p-3 text-sm text-red-700">Queue failed to load: {qErr}</li>}
          {!queue && !qErr && <li className="p-3 text-sm text-slate-500">Loading today's queue from BigQuery…</li>}
          {queue && !kids.length && <li className="p-3 text-sm text-slate-500">No children match.</li>}
          {kids.map((c) => (
            <li key={c.child_id}>
              <button onClick={() => setSel(c.child_id)}
                className={`w-full border-b px-3 py-2 text-left text-sm hover:bg-slate-50 ${sel === c.child_id ? 'bg-teal-50' : ''}`}>
                <div className="flex items-center justify-between">
                  <span className="font-mono font-medium">{c.child_id}</span>
                  <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${clockTone(c.remaining_45d_budget_days)}`}>
                    {c.remaining_45d_budget_days}d left
                  </span>
                </div>
                <div className="mt-0.5 text-xs text-slate-500">
                  {c.child_age_months}mo · {c.county_name} · {c.concern_domain}
                </div>
                <div className="mt-1 flex flex-wrap gap-1 text-[10px]">
                  {c.months_until_part_c_ageout <= 6 && <Chip tone="red">ages out in {c.months_until_part_c_ageout}mo</Chip>}
                  {c.requires_bilingual_spanish && <Chip>Spanish</Chip>}
                  {c.medicaid_enrolled && <Chip>Medicaid</Chip>}
                  {!c.has_household_vehicle && <Chip tone="amber">no vehicle</Chip>}
                </div>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <main className="space-y-4">
        {dLoading && <Card><p className="text-sm text-slate-500">Optimizing pathway for {sel}…</p></Card>}
        {dErr && <Card><p className="text-sm text-red-700">Could not load {sel}: {dErr}</p></Card>}
        {detail && <ChildDetail d={detail} />}
        {detail && (
          <Card title="Multi-agent review (ADK)">
            <p className="mb-3 text-sm text-slate-600">
              Runs the coordinator over intake/geo, graph pathway, ML + MILP optimizer and equity brief agents for this child.
              This makes several Gemini calls and usually takes 30–120 seconds.
            </p>
            <button disabled={agent.busy} onClick={() => agent.run(`/api/agent/triage-child/${encodeURIComponent(sel)}`)}
              className="rounded bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {agent.busy ? `Agents working… ${agent.secs}s` : 'Run multi-agent review'}
            </button>
            <AgentResult a={agent} />
          </Card>
        )}
      </main>
    </div>
  );
}

function ChildDetail({ d }: { d: Any }) {
  const p = d.child_profile ?? {};
  const pr = d.priority ?? {};
  const path = d.recommended_pathway;
  const cal = d.calendar_schedule;
  const naive = d.naive_route_comparison;
  const a2 = d.alert_2_barrier_and_workaround;
  return (
    <>
      <Card>
        <div className="flex flex-wrap items-start gap-4">
          <div>
            <h2 className="font-mono text-xl font-bold">{d.child_id}</h2>
            <p className="text-sm text-slate-600">
              {p.child_age_months} months · {p.county_name} (tract {p.child_home_tract_geoid}) · {p.primary_home_language} ·{' '}
              {p.medicaid_enrolled ? 'Medicaid' : 'Commercial'} · {p.has_household_vehicle ? 'has vehicle' : 'no vehicle'}
            </p>
            <p className="text-sm text-slate-600">
              Concern: <b>{p.concern_domain}</b> · referred {p.referral_date} by {p.origin_clinic_id || '—'}
            </p>
          </div>
          <div className="ml-auto flex gap-2">
            <Stat k="Days elapsed" v={`${p.days_elapsed_since_referral} / 45`} />
            <Stat k="Days left" v={p.remaining_45d_budget_days} tone={clockTone(p.remaining_45d_budget_days)} />
            <Stat k="Until age-out" v={`${p.months_until_part_c_ageout} mo`} />
            {pr.priority_tier && <Stat k="Priority" v={`${label(pr.priority_tier)}`} sub={`score ${pr.priority_score}`} />}
          </div>
        </div>
        {pr.factor_breakdown && (
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
            {Object.entries(pr.factor_breakdown as Record<string, number>).map(([k, v]) => (
              <div key={k} className="rounded bg-slate-50 px-2 py-1">
                <div className="text-slate-500">{label(k.replace(/^f\d_/, ''))}</div>
                <div className="font-semibold">{v}</div>
              </div>
            ))}
          </div>
        )}
        {pr.priority_rationale?.length > 0 && <p className="mt-2 text-xs text-slate-500">Why: {pr.priority_rationale.join(' · ')}</p>}
      </Card>

      {d.alert_headline && (
        <div className={`rounded-lg border p-4 ${ALERT_STYLE[d.alert_type] ?? ALERT_STYLE.NONE}`}>
          <div className="text-xs font-bold uppercase tracking-wide">
            {d.alert_type === 'NONE' ? 'On track' : label(d.alert_type)} · {label(d.outcome_status ?? '')}
          </div>
          <p className="mt-1 text-sm">{d.alert_headline}</p>
          {d.emergency_escalation_protocol && (
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
              {d.emergency_escalation_protocol.map((s: string, i: number) => <li key={i}>{s}</li>)}
            </ol>
          )}
          {a2 && (
            <div className="mt-2 space-y-1 text-sm">
              <p className="font-medium">{a2.explicit_refusal_statement}</p>
              {a2.distance_barriers_on_45d_compliant_network_path?.length > 0 && (
                <ul className="list-disc pl-5">{a2.distance_barriers_on_45d_compliant_network_path.map((b: string, i: number) => <li key={i}>{b}</li>)}</ul>
              )}
              <p className="font-medium">Workarounds:</p>
              <ul className="list-disc pl-5">{a2.prescribed_telehealth_and_transport_workarounds?.map((w: string, i: number) => <li key={i}>{w}</li>)}</ul>
            </div>
          )}
        </div>
      )}

      {path && (
        <Card title="Recommended ≤45-day pathway">
          <div className="mb-3 flex flex-wrap gap-2">
            <Stat k="Projected IFSP day" v={path.projected_ifsp_completion_day} tone={path.projected_ifsp_completion_day > 45 ? 'bg-red-100 text-red-800' : 'bg-emerald-100 text-emerald-800'} />
            <Stat k="ML remaining wait" v={`${path.ml_predicted_remaining_wait_days}d`} sub={`p90 ${path.ml_p90_remaining_wait_days}d`} />
            <Stat k="Drop-off risk" v={pct(path.ml_cumulative_dropoff_risk)} />
            <Stat k="Max travel" v={`${path.max_patient_road_km} km`} sub={`${path.max_patient_transit_minutes} min transit`} />
            {cal && <Stat k="45-day deadline" v={cal.federal_45d_deadline_date} sub={`${cal.days_headroom_before_45d_limit}d headroom`} />}
          </div>
          {cal?.step_milestones?.length ? (
            <ol className="relative space-y-3 border-l-2 border-teal-200 pl-5">
              {cal.step_milestones.map((m: Any) => (
                <li key={m.hop_sequence}>
                  <span className="absolute -left-[7px] mt-1.5 h-3 w-3 rounded-full bg-teal-600" />
                  <div className="text-sm font-medium">
                    {m.from_provider_id} → {m.to_provider_id}
                    <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-normal text-slate-600">{label(m.transmission_channel)}</span>
                    <span className="ml-1 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-normal text-amber-800">[Synthetic]</span>
                  </div>
                  <div className="text-xs text-slate-500">
                    {m.step_label} · ~{m.expected_step_wait_days}d wait · by <b>{m.target_completion_date}</b> (day {m.cumulative_day_on_45d_clock})
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm">{(path.node_sequence ?? []).join(' → ')}</p>
          )}
          {path.live_google_maps_verification && (
            <p className="mt-3 text-xs text-slate-500">Maps check: {summarize(path.live_google_maps_verification)}</p>
          )}
        </Card>
      )}

      {naive && (
        <Card title="vs. naive referral route">
          <p className="text-sm">
            Historical paper-fax bounce chain <span className="font-mono">{naive.naive_case_chain_id ?? '—'}</span>:{' '}
            {naive.naive_total_hops} hops{naive.naive_fax_hops != null && `, ${naive.naive_fax_hops} by fax`},{' '}
            {naive.naive_route_wait_days ?? naive.naive_total_wait_days} days of waiting → projected day{' '}
            <b className="text-red-700">{naive.naive_projected_completion_day ?? naive.naive_projected_day}</b>
            {naive.breaches_45d_by_days > 0 && <> (breaches 45 days by {naive.breaches_45d_by_days})</>}.
            {naive.days_saved_by_optimized_route != null && (
              <> Optimized route saves <b className="text-emerald-700">{naive.days_saved_by_optimized_route} days</b>.</>
            )}
          </p>
        </Card>
      )}

      {d.caregiver_action_note && <CaregiverNote note={d.caregiver_action_note} />}
      <p className="text-[11px] text-slate-400">Result source: {label(d.source ?? 'api')}</p>
    </>
  );
}

function CaregiverNote({ note }: { note: Any }) {
  const [lang, setLang] = useState<'english' | 'spanish'>('english');
  const text = note[lang] ?? '';
  return (
    <Card title="Caregiver action note">
      <div className="mb-2 flex items-center gap-2">
        {(['english', 'spanish'] as const).map((l) => (
          <button key={l} onClick={() => setLang(l)}
            className={`rounded px-2 py-1 text-xs font-medium ${lang === l ? 'bg-teal-700 text-white' : 'bg-slate-100'}`}>
            {l === 'english' ? 'English' : 'Español'}
          </button>
        ))}
        <button onClick={() => navigator.clipboard.writeText(text)} className="ml-auto text-xs text-teal-800 underline">Copy</button>
      </div>
      <p className="whitespace-pre-wrap text-sm leading-relaxed">{text}</p>
      {lang === 'spanish' && <p className="mt-2 text-[11px] text-slate-400">Machine-generated Spanish, pending bilingual staff review.</p>}
    </Card>
  );
}

// ---------------- Cohort optimization ----------------

function CohortTab() {
  const [limit, setLimit] = useState(100);
  const [county, setCounty] = useState('');
  const [spanish, setSpanish] = useState(false);
  const agent = useAgentCall();
  const routing: Any | undefined = agent.data?.structured_state?.routing_decisions_data;
  const summary = routing?.cohort_summary;
  const slots: Any[] = routing?.provider_slot_allocation ?? [];
  const assigns: Any[] = routing?.assignments ?? [];

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4">
      <Card title="Batch cohort optimization (ML + MILP)">
        <p className="mb-3 text-sm text-slate-600">
          Predicts waits/drop-off per child, then allocates scarce evaluation slots across the whole cohort with scipy.optimize.milp.
          Alert #1 / #2 cases are surfaced with barriers and workarounds, followed by the post-output equity audit.
        </p>
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <Field label="Children (1–100)">
            <input type="number" min={1} max={100} value={limit}
              onChange={(e) => setLimit(Math.max(1, Math.min(100, Number(e.target.value) || 1)))} className="w-24 rounded border px-2 py-1.5" />
          </Field>
          <Field label="County filter (optional)">
            <input value={county} onChange={(e) => setCounty(e.target.value)} placeholder="e.g. Bronx County" className="w-48 rounded border px-2 py-1.5" />
          </Field>
          <label className="flex items-center gap-2 pb-2"><input type="checkbox" checked={spanish} onChange={(e) => setSpanish(e.target.checked)} /> Spanish-speaking only</label>
          <button disabled={agent.busy}
            onClick={() => agent.run('/api/agent/triage-cohort', { limit, filter_county: county.trim(), only_spanish: spanish })}
            className="rounded bg-teal-700 px-4 py-2 font-semibold text-white disabled:opacity-50">
            {agent.busy ? `Optimizing… ${agent.secs}s` : 'Run cohort optimization'}
          </button>
        </div>
      </Card>

      {summary && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat k="Children evaluated" v={summary.total_children_evaluated} />
          <Stat k="Cleared 45d (local)" v={summary.cleared_45d_with_local_in_person_route} tone="bg-emerald-100 text-emerald-800" />
          <Stat k="Alert #2 workaround" v={summary.alert_2_refused_local_breach_with_workaround} tone="bg-amber-100 text-amber-800" />
          <Stat k="Alert #1 escalations" v={summary.alert_1_clock_critical_unroutable_escalations} tone="bg-red-100 text-red-800" />
        </div>
      )}

      {slots.length > 0 && (
        <Card title={`Provider slot allocation · ${routing?.solver_status ?? ''}`}>
          <Table
            cols={['Provider', 'Role', 'County', 'Open slots', 'Assigned', 'Tele overflow']}
            rows={slots.map((s) => [
              <span className="font-mono">{s.provider_id} <span className="text-amber-700">[Synthetic]</span></span>,
              label(s.node_role), s.county_name, s.net_open_monthly_slots, s.cohort_children_assigned, s.overflow_tele_slots_needed,
            ])}
          />
        </Card>
      )}

      {assigns.length > 0 && (
        <Card title="Assignments">
          <Table
            cols={['Child', 'Priority', 'Outcome', 'Projected day', 'Days left']}
            rows={assigns.map((a) => [
              <span className="font-mono">{a.child_id}</span>,
              a.priority?.priority_tier ? label(a.priority.priority_tier) : '—',
              <span className={`rounded px-1.5 py-0.5 text-xs ${ALERT_STYLE[a.alert_type] ?? ''}`}>{label(a.outcome_status ?? '')}</span>,
              a.recommended_pathway?.projected_ifsp_completion_day ?? '—',
              a.child_profile?.remaining_45d_budget_days ?? '—',
            ])}
          />
        </Card>
      )}

      <AgentResult a={agent} />
    </div>
  );
}

// ---------------- New single referral ----------------

const CONCERNS = ['Expressive Speech/Language', 'Gross Motor', 'Fine Motor', 'Social-Emotional', 'Cognitive', 'Adaptive/Feeding'];

function SingleTab({ chain, medicaid, spanish }: { chain: ReferralChain; medicaid: boolean; spanish: boolean }) {
  const [f, setF] = useState({
    child_age_months: Math.min(35, chain.child_age_months),
    child_home_tract_geoid: chain.child_home_tract_geoid,
    primary_home_language: spanish ? 'Spanish' : 'English',
    medicaid_enrolled: medicaid,
    has_household_vehicle: chain.tract_no_vehicle_pct < 25,
    concern_domain: chain.concern_domain,
    days_elapsed_since_referral: Math.min(44, chain.total_wait_days),
    origin_clinic_id: '',
    prior_eval_completed: false,
  });
  const agent = useAgentCall();
  const set = (k: keyof typeof f, v: any) => setF((p) => ({ ...p, [k]: v }));
  const tractOk = /^36\d{9}$/.test(f.child_home_tract_geoid);

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <Card title={`Triage ${chain.case_chain_id} with agents`}>
        <p className="mb-3 text-xs text-slate-500">
          Pre-filled from this case; check before sending. Language, Medicaid and vehicle are assumptions (the case record has none).
          {chain.total_wait_days > 44 && ` This case is at day ${chain.total_wait_days}; the API accepts at most 44, so 44 is sent.`}
        </p>
        <form className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3"
          onSubmit={(e) => { e.preventDefault(); if (tractOk) agent.run('/api/agent/triage-single', f); }}>
          <Field label="Age (months, 0–35)">
            <input type="number" min={0} max={35} required value={f.child_age_months}
              onChange={(e) => set('child_age_months', Number(e.target.value))} className="w-full rounded border px-2 py-1.5" />
          </Field>
          <Field label="Days since referral (0–44)">
            <input type="number" min={0} max={44} required value={f.days_elapsed_since_referral}
              onChange={(e) => set('days_elapsed_since_referral', Number(e.target.value))} className="w-full rounded border px-2 py-1.5" />
          </Field>
          <Field label="NY census tract (11 digits)">
            <input value={f.child_home_tract_geoid} onChange={(e) => set('child_home_tract_geoid', e.target.value.trim())}
              className={`w-full rounded border px-2 py-1.5 font-mono ${tractOk ? '' : 'border-red-400'}`} />
          </Field>
          <Field label="Home language">
            <select value={f.primary_home_language} onChange={(e) => set('primary_home_language', e.target.value)} className="w-full rounded border px-2 py-1.5">
              {['Spanish', 'English', 'Chinese', 'Other'].map((l) => <option key={l}>{l}</option>)}
            </select>
          </Field>
          <Field label="Concern domain">
            <select value={f.concern_domain} onChange={(e) => set('concern_domain', e.target.value)} className="w-full rounded border px-2 py-1.5">
              {[...new Set([f.concern_domain, ...CONCERNS])].map((c) => <option key={c}>{c}</option>)}
            </select>
          </Field>
          <Field label="Origin clinic (optional)">
            <input value={f.origin_clinic_id} onChange={(e) => set('origin_clinic_id', e.target.value.trim())} placeholder="SYN-PROV-NY-001"
              className="w-full rounded border px-2 py-1.5 font-mono" />
          </Field>
          <div className="flex flex-wrap gap-4 sm:col-span-3">
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.medicaid_enrolled} onChange={(e) => set('medicaid_enrolled', e.target.checked)} /> Medicaid enrolled</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.has_household_vehicle} onChange={(e) => set('has_household_vehicle', e.target.checked)} /> Household vehicle</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.prior_eval_completed} onChange={(e) => set('prior_eval_completed', e.target.checked)} /> Prior evaluation completed</label>
          </div>
          <div className="sm:col-span-3">
            <button type="submit" disabled={agent.busy || !tractOk} className="rounded bg-teal-700 px-4 py-2 font-semibold text-white disabled:opacity-50">
              {agent.busy ? `Agents working… ${agent.secs}s` : 'Triage with agents'}
            </button>
            {!tractOk && <span className="ml-3 text-xs text-red-700">Tract must be an 11-digit NY GEOID starting with 36.</span>}
          </div>
        </form>
      </Card>
      <AgentResult a={agent} />
    </div>
  );
}

// ---------------- Shared agent output ----------------

function AgentResult({ a }: { a: ReturnType<typeof useAgentCall> }) {
  if (a.err) return <div className="mt-3 rounded border border-red-300 bg-red-50 p-3 text-sm text-red-800">Agent run failed: {a.err}</div>;
  if (!a.data) return null;
  const d = a.data;
  const equity = d.structured_state?.equity_audit_data;
  return (
    <div className="mt-4 space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-slate-500">Agents invoked:</span>
        {/* Sub-agents run as ADK AgentTools, so they show up as tool calls of the coordinator. */}
        {[...new Set<string>([...(d.agents_invoked ?? []), ...(d.agent_trace ?? []).flatMap((e: Any) => e.tool_calls ?? [])])].map((n) => <Chip key={n}>{n}</Chip>)}
        <span className="ml-auto font-mono text-slate-400">{d.session_id}</span>
      </div>
      <Card title="Coordinator brief">
        {d.final_markdown_brief ? <Markdown src={d.final_markdown_brief} /> : <p className="text-sm">The agent returned no brief text.</p>}
      </Card>
      {equity && (
        <Card title="Post-output equity audit">
          <p className="mb-2 text-xs text-slate-500">Demographics joined only after routing decisions were made.</p>
          <pre className="max-h-72 overflow-auto rounded bg-slate-50 p-2 text-xs">{JSON.stringify(equity, null, 2)}</pre>
        </Card>
      )}
      <details className="rounded-lg border bg-white p-3">
        <summary className="cursor-pointer text-sm font-semibold">Agent trace ({d.agent_trace?.length ?? 0} events)</summary>
        <ol className="mt-2 space-y-2">
          {(d.agent_trace ?? []).map((e: Any, i: number) => (
            <li key={i} className="border-l-2 border-slate-200 pl-3 text-xs">
              <b>{e.author_agent}</b>
              {e.tool_calls?.length > 0 && <span className="ml-2 text-teal-700">→ {e.tool_calls.join(', ')}</span>}
              {e.text_preview && <p className="mt-0.5 whitespace-pre-wrap text-slate-600">{e.text_preview}</p>}
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}

// ---------------- Small bits ----------------

// ponytail: minimal markdown (headings, tables, lists, bold/code, hr) for the agent brief; swap for react-markdown if briefs get richer.
function inline(t: string): React.ReactNode[] {
  return t.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((p, i) =>
    p.startsWith('**') ? <b key={i}>{p.slice(2, -2)}</b> : p.startsWith('`') ? <code key={i} className="rounded bg-slate-100 px-1 text-xs">{p.slice(1, -1)}</code> : p);
}
function Markdown({ src }: { src: string }) {
  const lines = src.split('\n');
  const out: React.ReactNode[] = [];
  const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*\|/.test(l)) {
      const rows: string[] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(lines[i++]);
      i--;
      const body = rows.filter((r) => !/^\s*\|[\s:|-]+\|\s*$/.test(r));
      out.push(
        <table key={i} className="my-2 w-full text-sm"><tbody>
          {body.map((r, j) => <tr key={j} className={j ? 'border-t' : 'bg-slate-50 font-semibold'}>{cells(r).map((c, k) => <td key={k} className="px-2 py-1 align-top">{inline(c)}</td>)}</tr>)}
        </tbody></table>);
    } else if (/^#{1,6}\s/.test(l)) {
      out.push(<h4 key={i} className="mt-4 mb-1 font-semibold">{inline(l.replace(/^#+\s/, ''))}</h4>);
    } else if (/^\s*([-*]|\d+\.)\s/.test(l)) {
      out.push(<li key={i} className="ml-5 list-disc">{inline(l.replace(/^\s*([-*]|\d+\.)\s/, ''))}</li>);
    } else if (/^\s*(---|\*\*\*)\s*$/.test(l)) {
      out.push(<hr key={i} className="my-3" />);
    } else if (l.trim()) {
      out.push(<p key={i} className="my-1">{inline(l.replace(/^>\s?/, ''))}</p>);
    }
  }
  return <div className="text-sm leading-relaxed">{out}</div>;
}

const pct = (x: any) => (typeof x === 'number' ? `${Math.round(x * 100)}%` : '—');
const summarize = (v: any) =>
  typeof v === 'object' && v ? Object.entries(v).filter(([, x]) => typeof x !== 'object').map(([k, x]) => `${label(k)}: ${x}`).join(' · ') : String(v);

function Card({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border bg-white p-4">
      {title && <h3 className="mb-3 font-semibold">{title}</h3>}
      {children}
    </section>
  );
}

function Stat({ k, v, sub, tone = 'bg-slate-100 text-slate-900' }: { k: string; v: React.ReactNode; sub?: string; tone?: string }) {
  return (
    <div className={`rounded-lg px-3 py-2 ${tone}`}>
      <div className="text-[10px] uppercase tracking-wide opacity-70">{k}</div>
      <div className="text-base font-bold">{v}</div>
      {sub && <div className="text-[10px] opacity-70">{sub}</div>}
    </div>
  );
}

function Chip({ children, tone }: { children: React.ReactNode; tone?: 'red' | 'amber' }) {
  const c = tone === 'red' ? 'bg-red-100 text-red-800' : tone === 'amber' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-700';
  return <span className={`rounded px-1.5 py-0.5 ${c}`}>{children}</span>;
}

function Field({ label: l, children }: { label: string; children: React.ReactNode }) {
  return <label className="block"><span className="mb-1 block text-xs text-slate-500">{l}</span>{children}</label>;
}

function Table({ cols, rows }: { cols: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className="max-h-96 overflow-auto">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-white text-left text-xs text-slate-500">
          <tr>{cols.map((c) => <th key={c} className="border-b px-2 py-1.5">{c}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => <tr key={i} className="border-b last:border-0">{r.map((c, j) => <td key={j} className="px-2 py-1.5">{c}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}
