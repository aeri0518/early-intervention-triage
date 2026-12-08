import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { DEFAULT_WORKFLOW } from './defaultWorkflow';
import { initialState, reduce } from './agentStageModel';
import {
  approveRun, getHealth, getOverview, getWorkflow, openStream, startRun, DEFAULT_BASE, type Health, type Overview,
} from './auditApi';
import { REPLAY_BEFORE_APPROVAL, REPLAY_QUESTION, replayAfterDecision, type TimedEvent } from './replayFixture';
import type { AuditEvent, StageState, Workflow } from './stageTypes';

export type StageMode = 'replay' | 'live';

type Act = { kind: 'reset'; wf: Workflow } | { kind: 'event'; ev: AuditEvent; wf: Workflow };
function reducer(s: StageState, a: Act): StageState {
  return a.kind === 'reset' ? initialState(a.wf) : reduce(s, a.ev, a.wf);
}

export function useStageRun(initialMode: StageMode = 'replay') {
  const [mode, setMode] = useState<StageMode>(initialMode);
  const [base, setBase] = useState(DEFAULT_BASE);
  const [workflow, setWorkflow] = useState<Workflow>(DEFAULT_WORKFLOW);
  const [workflowSource, setWorkflowSource] = useState<'handoff-pdf' | 'live'>('handoff-pdf');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [state, dispatch] = useReducer(reducer, DEFAULT_WORKFLOW, initialState);
  const wfRef = useRef(workflow); wfRef.current = workflow;
  const statusRef = useRef(state.status); statusRef.current = state.status;
  const baseRef = useRef(base); baseRef.current = base;
  const runIdRef = useRef<string | undefined>(state.runId); runIdRef.current = state.runId;
  const timers = useRef<number[]>([]);
  const closeStream = useRef<(() => void) | null>(null);
  const token = useRef(0); // bumps on every run/reset/mode change; stale async work checks it
  const seq = useRef(0);
  const decided = useRef(false);

  const stopAll = useCallback(() => {
    token.current += 1;
    timers.current.forEach((t) => window.clearTimeout(t)); timers.current = [];
    closeStream.current?.(); closeStream.current = null;
    setStarting(false);
  }, []);
  useEffect(() => stopAll, [stopAll]);

  // Mode or base change: stop, reset, and (live) fetch the real workflow and overview once.
  useEffect(() => {
    stopAll(); decided.current = false; setNotice(null);
    dispatch({ kind: 'reset', wf: DEFAULT_WORKFLOW });
    setWorkflow(DEFAULT_WORKFLOW); setWorkflowSource('handoff-pdf'); setOverview(null); setHealth(null);
    if (mode !== 'live') return;
    const my = token.current;
    getWorkflow(base).then((w) => {
      if (token.current !== my) return;
      setWorkflow(w); setWorkflowSource('live');
      if (statusRef.current === 'idle') dispatch({ kind: 'reset', wf: w });
    }).catch((e) => { if (token.current === my) setNotice(`Audit service not reachable at ${base}: ${(e as Error).message}`); });
    getOverview(base).then((o) => { if (token.current === my) setOverview(o); }).catch(() => undefined);
    getHealth(base).then((x) => { if (token.current === my) setHealth(x); }).catch(() => undefined);
  }, [mode, base, stopAll]);

  const emit = useCallback((ev: Omit<AuditEvent, 'seq'>) => {
    seq.current += 1; dispatch({ kind: 'event', ev: { ...ev, seq: seq.current } as AuditEvent, wf: wfRef.current });
  }, []);

  const play = useCallback((list: TimedEvent[]) => {
    let t = 0;
    for (const { delay, ev } of list) {
      t += delay;
      timers.current.push(window.setTimeout(() => emit(ev), t));
    }
  }, [emit]);

  const run = useCallback(async (question: string, insightId?: string) => {
    if (statusRef.current === 'running' || statusRef.current === 'awaiting_approval' || starting) return;
    stopAll(); setNotice(null); decided.current = false;
    const my = token.current;
    if (mode === 'replay') {
      seq.current = 0; dispatch({ kind: 'reset', wf: wfRef.current }); play(REPLAY_BEFORE_APPROVAL); return;
    }
    dispatch({ kind: 'reset', wf: wfRef.current });
    setStarting(true);
    try {
      const r = await startRun(baseRef.current, question, insightId);
      if (token.current !== my) return; // reset, mode switch or unmount happened while starting
      closeStream.current = openStream(baseRef.current, r.events_url,
        (ev) => { if (token.current === my) dispatch({ kind: 'event', ev, wf: wfRef.current }); },
        (m) => { if (token.current === my) setNotice(m); },
        () => { if (token.current === my) setNotice(null); });
    } catch (e) {
      if (token.current === my) setNotice(`Could not start a run: ${(e as Error).message}`);
    } finally { if (token.current === my) setStarting(false); }
  }, [mode, play, stopAll, starting]);

  const decide = useCallback(async (approved: boolean, rungs: number, note: string) => {
    if (decided.current || statusRef.current !== 'awaiting_approval') return; // one decision per run
    decided.current = true;
    if (mode === 'replay') { play(replayAfterDecision(approved, rungs, note)); return; }
    const id = runIdRef.current;
    if (!id) { decided.current = false; return; }
    try { await approveRun(baseRef.current, id, { approved, rungs, note, approved_by: 'quality_lead' }); }
    catch (e) {
      const msg = (e as Error).message;
      // 409 means the run is no longer waiting; the stream shows the real state, so do not alarm.
      if (!/409|not waiting/i.test(msg)) { decided.current = false; setNotice(`Approval failed: ${msg}`); }
    }
  }, [mode, play]);

  const reset = useCallback(() => {
    stopAll(); seq.current = 0; decided.current = false; dispatch({ kind: 'reset', wf: wfRef.current }); setNotice(null);
  }, [stopAll]);

  return useMemo(() => ({
    mode, setMode, base, setBase, workflow, workflowSource, overview, health, notice, state, starting,
    run, decide, reset, defaultQuestion: REPLAY_QUESTION,
  }), [mode, base, workflow, workflowSource, overview, health, notice, state, starting, run, decide, reset]);
}
