import React, { useEffect, useRef, useState } from 'react';
import { ApprovalPanel } from './ApprovalPanel';
import { TranscriptFeed } from './TranscriptFeed';
import { WorkflowGraph } from './WorkflowGraph';
import { useStageRun, type StageMode } from './useStageRun';
import { honestTrack1 } from './agentStageModel';

const CHIPS = [
  { q: 'Why is our on-time share falling, and what should we fix first?', id: 'trend' },
];

const SYNTHETIC_FALLBACK = 'Provider, agency and referral rows are 100% synthetic.';

/** Track 2 "Agents at work" screen. Mount with <AgentStage /> (no props required). */
export const AgentStage: React.FC<{ defaultMode?: StageMode }> = ({ defaultMode = 'replay' }) => {
  const s = useStageRun(defaultMode);
  const [question, setQuestion] = useState(s.defaultQuestion);
  const [baseDraft, setBaseDraft] = useState(s.base);
  const approvalRef = useRef<HTMLDivElement>(null);
  const waitingForYou = s.state.status === 'awaiting_approval';
  useEffect(() => { if (waitingForYou) approvalRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [waitingForYou]);
  const st = s.state;
  const replay = s.mode === 'replay';
  const running = st.status === 'running' || st.status === 'awaiting_approval';
  const mode = st.llmMode ?? s.health?.llm_mode;
  const store = s.health?.backend === 'bigquery' ? 'BigQuery' : s.health?.backend === 'local' ? 'local files' : undefined;
  const badge = replay ? 'REPLAY · composed from the handoff docs, not a live run'
    : s.health || st.llmMode
      ? `LIVE BACKEND${store ? ` · ${store}` : ''} · ${mode === 'offline' ? 'offline rules (no Gemini)' : mode ?? 'unknown mode'}`
      : 'LIVE BACKEND · not connected yet';

  return (
    <div className="space-y-3">
      <header className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-extrabold text-slate-900">Network audit · agents at work</h2>
            <span className="rounded-full bg-slate-900 px-2 py-0.5 text-[10px] font-bold text-white">Synthetic data</span>
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${replay ? 'bg-amber-100 text-amber-800' : 'bg-indigo-100 text-indigo-800'}`}>{badge}</span>
          </div>
          <div className="flex items-center gap-2 text-[11px]">
            <label className="font-semibold text-slate-600" htmlFor="stage-mode">Source</label>
            <select id="stage-mode" value={s.mode} onChange={(e) => { setQuestion(s.defaultQuestion); s.setMode(e.target.value as StageMode); }}
              className="rounded-md border border-slate-300 px-2 py-1">
              <option value="replay">Replay (offline demo)</option>
              <option value="live">Live backend</option>
            </select>
            {!replay && (
              <input value={baseDraft} onChange={(e) => setBaseDraft(e.target.value)} aria-label="Audit API base URL (press Enter to connect)"
                onBlur={() => s.setBase(baseDraft.trim().replace(/\/+$/, ''))}
                onKeyDown={(e) => { if (e.key === 'Enter') s.setBase(baseDraft.trim().replace(/\/+$/, '')); }}
                className="w-44 rounded-md border border-slate-300 px-2 py-1 font-mono" />
            )}
          </div>
        </div>
        <p className="mt-1 text-[11px] text-slate-600">
          {s.overview?.provenance ?? SYNTHETIC_FALLBACK}{s.overview?.summary ? ` ${s.overview.summary}` : ''}
          
          {replay && ' On time 41% · 26 of 44 chains late (from the handoff doc).'}
        </p>
        <form className="mt-2 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void s.run(question, CHIPS.find((c) => c.q === question)?.id); }}>
          <input value={question} onChange={(e) => setQuestion(e.target.value)} aria-label="Question for the agents"
            className="min-w-[16rem] flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs" />
          <button type="submit" disabled={running || s.starting} className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-bold text-white disabled:opacity-50">
            {running || s.starting ? 'Running…' : 'Run'}
          </button>
          <button type="button" onClick={s.reset} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700">Reset</button>
        </form>
        {s.notice && <p role="alert" className="mt-2 rounded-lg bg-rose-50 px-3 py-1.5 text-[11px] text-rose-800">{s.notice}</p>}
        {st.status === 'failed' && <p role="alert" className="mt-2 rounded-lg bg-rose-50 px-3 py-1.5 text-[11px] text-rose-800">Run failed: {st.error}</p>}
      </header>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
        <section className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm xl:col-span-8">
          <div className="mb-1 flex items-center justify-between">
            <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Workflow · {s.workflow.nodes.length} agents{st.chosenRoute ? ` · route ${st.chosenRoute}` : ''}
            </h3>
            <span className="text-[10px] text-slate-500">
              layout: {s.workflowSource === 'live' ? 'live GET /workflow' : 'from handoff doc'}
            </span>
          </div>
          <WorkflowGraph workflow={s.workflow} state={st} />
          {st.loopActive && (
            <p className="text-[11px] font-semibold text-rose-700">The first fix failed. The agents are retrying with a different fix.</p>
          )}
        </section>
        <aside className="space-y-3 xl:col-span-4">
          <div ref={approvalRef}><ApprovalPanel state={st} replay={replay} track1Connected={s.health?.track1_connected} onDecide={s.decide} /></div>
          <section className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
            <h3 className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">What the agents say</h3>
            <TranscriptFeed lines={st.transcript} workflow={s.workflow} />
          </section>
        </aside>
      </div>

      {st.briefDocument ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-500">45-Day Pathway & Bottleneck Brief</h3>
          <pre className="mt-1 whitespace-pre-wrap text-sm text-slate-800 font-sans">{honestTrack1(st.briefDocument, s.health?.track1_connected)}</pre>
        </section>
      ) : st.brief && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Brief</h3>
          <p className="mt-1 whitespace-pre-line text-sm text-slate-800">{honestTrack1(st.brief, s.health?.track1_connected)}</p>
        </section>
      )}
    </div>
  );
};

export default AgentStage;
