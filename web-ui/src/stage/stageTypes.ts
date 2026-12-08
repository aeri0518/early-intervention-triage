// Types for the Network Audit "Agent Stage". Contract source: teammate handoff PDF
// "Network audit UI handoff: screens, endpoints and events" (Dec 8 2026).
// Nothing here imports from the rest of web-ui, so it can be mounted with one import.

export interface WorkflowNode { id: string; kind: string; title: string; does: string }
export interface WorkflowEdge { from: string; to: string; route?: string }
export interface Workflow { nodes: WorkflowNode[]; edges: WorkflowEdge[]; max_fix_attempts?: number }

export type NodeState = 'idle' | 'running' | 'waiting' | 'done' | 'skipped';
export type RunStatus =
  | 'idle' | 'running' | 'awaiting_approval' | 'completed' | 'declined' | 'failed';
export type AuditRoute = 'FIX' | 'REPLAY' | 'WORKING' | 'SCREEN';

/** One SSE message: event name = type, data = JSON with seq, type, run_id, ts + fields. */
export interface AuditEvent {
  seq: number;
  type: string;
  run_id?: string;
  ts?: string;
  [field: string]: unknown;
}

export interface FixSummary {
  fix_label?: string;
  node_label?: string;
  cleared?: number;
  affected_late_chains?: number;
  child_days_removed?: number;
  verdict?: string; // fund_first | partial | does_not_fix_clock
}
export interface LadderRung {
  step: number;
  label: string;
  node_id?: string;
  cleared?: number | null;
  on_time_share: number;
  cumulative_child_days_removed?: number | null;
}
export interface EquityNote {
  over_60_km?: number | null;
  avg_km_to_eval?: number | null;
  recommendation?: string;
}
export interface ApprovalPayload {
  recommended_fix?: FixSummary;
  attempts?: FixSummary[];
  ladder?: LadderRung[];
  equity?: EquityNote;
}

export interface NodeView {
  state: NodeState;
  iteration: number;
  summary?: string;
  route?: string;
  tools: string[];
}

export interface TranscriptLine {
  seq: number;
  nodeId: string;
  kind: 'summary' | 'tool' | 'message' | 'system' | 'error';
  text: string;
  iteration?: number;
}

export interface StageState {
  status: RunStatus;
  runId?: string;
  question?: string;
  llmMode?: string;
  backend?: string;
  nodes: Record<string, NodeView>;
  chosenRoute?: AuditRoute;
  loopActive: boolean;
  transcript: TranscriptLine[];
  approval?: { interruptId?: string; message?: string; payload: ApprovalPayload };
  decision?: { approved: boolean; rungs?: number; note?: string; approvedBy?: string };
  brief?: string;
  briefDocument?: string;
  result?: Record<string, unknown>;
  error?: string;
  lastSeq: number;
}
