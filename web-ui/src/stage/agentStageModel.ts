import type {
  ApprovalPayload, AuditEvent, AuditRoute, NodeView, StageState, Workflow,
} from './stageTypes';

/** Pure reducer: a card/node changes state only when an event arrives. */

export function initialState(workflow: Workflow): StageState {
  const nodes: Record<string, NodeView> = {};
  for (const n of workflow.nodes) nodes[n.id] = { state: 'idle', iteration: 0, tools: [] };
  return { status: 'idle', nodes, loopActive: false, transcript: [], lastSeq: -1 };
}

const ROUTES: AuditRoute[] = ['FIX', 'REPLAY', 'WORKING', 'SCREEN'];
const asStr = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const asNum = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

/** Organizer rule: limited_english_rate is 0 everywhere and must not be shown in the main view. */
export function redact(text: string | undefined): string | undefined {
  if (!text) return text;
  return text
    .split(/(?<=[.!?])\s+/)
    .map((sent) => (/limited_english_rate/i.test(sent) ? '(A data-quality check is listed under data checks.)' : sent))
    .join(' ');
}

/** When the service reports track1_connected === false, a brief that says it was "sent to Track 1" is wrong: say what really happened. */
export function honestTrack1(text: string | undefined, track1Connected: boolean | undefined): string | undefined {
  if (!text || track1Connected !== false) return text;
  return text
    .split(/(?<=[.!?])\s+/)
    .map((sent) => {
      if (!/(sent|send)[^.]*to Track 1/i.test(sent)) return sent;
      const id = sent.match(/patch-[0-9a-f]+/i)?.[0];
      return `Stored${id ? ` as ${id}` : ''}; Track 1 is not connected, so nothing was delivered.`;
    })
    .join(' ');
}

function patchNode(s: StageState, id: string, p: Partial<NodeView>): StageState['nodes'] {
  const cur = s.nodes[id] ?? { state: 'idle', iteration: 0, tools: [] };
  return { ...s.nodes, [id]: { ...cur, ...p } };
}

/** Nodes reachable only through one route (shared tail nodes belong to no route). */
export function routeMembers(wf: Workflow): Record<AuditRoute, Set<string>> {
  const out: Record<AuditRoute, Set<string>> = { FIX: new Set(), REPLAY: new Set(), WORKING: new Set(), SCREEN: new Set() };
  const reach: Record<AuditRoute, Set<string>> = { FIX: new Set(), REPLAY: new Set(), WORKING: new Set(), SCREEN: new Set() };
  for (const r of ROUTES) {
    const stack = wf.edges.filter((e) => e.route === r).map((e) => e.to);
    while (stack.length) {
      const id = stack.pop()!;
      if (reach[r].has(id)) continue;
      reach[r].add(id);
      for (const e of wf.edges) if (e.from === id && e.route !== 'RETRY') stack.push(e.to);
    }
  }
  for (const r of ROUTES) {
    for (const id of reach[r]) {
      const others = ROUTES.filter((o) => o !== r && reach[o].has(id));
      if (others.length === 0) out[r].add(id);
    }
  }
  return out;
}

export function reduce(state: StageState, ev: AuditEvent, wf: Workflow): StageState {
  if (ev.seq <= state.lastSeq) return state; // replayed or duplicate message: ignore
  if (ev.type !== 'run_started' && state.runId && ev.run_id && ev.run_id !== state.runId) return state; // another run's event
  const base: StageState = { ...state, lastSeq: ev.seq };
  const node = asStr(ev.node) ?? '';
  const line = (kind: 'summary' | 'tool' | 'message' | 'system' | 'error', text: string, iteration?: number) => ({
    seq: ev.seq, nodeId: node || 'system', kind, text, iteration,
  });

  switch (ev.type) {
    case 'run_started':
      return {
        ...initialState(wf), lastSeq: ev.seq, status: 'running', runId: asStr(ev.run_id),
        question: asStr(ev.question), llmMode: asStr(ev.llm_mode), backend: asStr(ev.backend),
        transcript: [{ seq: ev.seq, nodeId: 'system', kind: 'system', text: asStr(ev.question) ?? 'Run started' }],
      };
    case 'node_started':
    {
      const cur = base.nodes[node];
      const iteration = (cur?.iteration ?? 0) + (cur?.state === 'done' ? 1 : 0);
      return { ...base, nodes: patchNode(base, node, { state: 'running', iteration }) };
    }
    case 'node_completed': {
      const route = asStr(ev.route);
      const iteration = asNum(ev.iteration) ?? (base.nodes[node]?.iteration ?? 0);
      const summary = redact(asStr(ev.summary));
      let chosen = base.chosenRoute;
      let nodes = patchNode(base, node, { state: 'done', iteration, summary, route });
      if (node === 'bottleneck_analyst' && route && (ROUTES as string[]).includes(route)) {
        chosen = route as AuditRoute;
        const members = routeMembers(wf);
        for (const r of ROUTES) {
          if (r === chosen) continue;
          for (const id of members[r]) nodes = { ...nodes, [id]: { ...(nodes[id] ?? { iteration: 0, tools: [] }), state: 'skipped' as const } };
        }
      }
      const loopActive = node === 'fix_simulator' ? route === 'RETRY' : base.loopActive;
      return {
        ...base, nodes, chosenRoute: chosen, loopActive,
        transcript: summary ? [...base.transcript, line('summary', summary, iteration)] : base.transcript,
      };
    }
    case 'tool_call': {
      const tool = asStr(ev.tool) ?? 'tool';
      const cur = base.nodes[node];
      return {
        ...base,
        nodes: patchNode(base, node, { tools: [...(cur?.tools ?? []), tool] }),
        transcript: [...base.transcript, line('tool', `calling ${tool}`)],
      };
    }
    case 'tool_result':
      return base; // optional truncated preview; not drawn
    case 'agent_message': {
      const t = redact(asStr(ev.text));
      return t ? { ...base, transcript: [...base.transcript, line('message', t)] } : base;
    }
    case 'awaiting_approval':
      return {
        ...base, status: 'awaiting_approval',
        nodes: patchNode(base, node || 'approval_gate', { state: 'waiting' }),
        approval: {
          interruptId: asStr(ev.interrupt_id), message: asStr(ev.message),
          payload: (ev.payload as ApprovalPayload) ?? {},
        },
        transcript: [...base.transcript, line('system', asStr(ev.message) ?? 'Waiting for your approval')],
      };
    case 'approval_received': {
      const approved = ev.approved === true;
      return {
        ...base, status: 'running',
        decision: { approved, rungs: asNum(ev.rungs), note: asStr(ev.note), approvedBy: asStr(ev.approved_by) },
        nodes: patchNode(base, 'approval_gate', { state: 'done' }),
        transcript: [...base.transcript, {
          seq: ev.seq, nodeId: 'approval_gate', kind: 'system',
          text: approved ? `Approved ${asNum(ev.rungs) ?? 1} rung(s)` : 'Declined',
        }],
      };
    }
    case 'brief':
      return { ...base, brief: asStr(ev.text) };
    case 'brief_document':
      return { ...base, briefDocument: asStr(ev.markdown) };
    case 'run_completed': {
      const status = ev.status === 'declined' ? 'declined' : 'completed';
      return { ...base, status, result: (ev.result as Record<string, unknown>) ?? undefined, loopActive: false };
    }
    case 'run_failed':
      return {
        ...base, status: 'failed', error: asStr(ev.error) ?? 'Run failed', loopActive: false,
        nodes: Object.fromEntries(Object.entries(base.nodes).map(([k, v]) => [k, v.state === 'running' ? { ...v, state: 'idle' as const } : v])),
        transcript: [...base.transcript, line('error', asStr(ev.error) ?? 'Run failed')],
      };
    default:
      return base; // unknown event types are ignored, never invented
  }
}

export function reduceAll(events: AuditEvent[], wf: Workflow): StageState {
  return events.reduce((s, e) => reduce(s, e, wf), initialState(wf));
}
