import type { AuditEvent, Workflow } from './stageTypes';

/** Thin client for the teammate's FastAPI service. All routes live under /api/audit. */
export const DEFAULT_BASE =
  ((import.meta.env.VITE_AUDIT_API as string | undefined) || 'https://network-audit-346556988196.us-central1.run.app').replace(/\/+$/, '');

const EVENT_TYPES = [
  'run_started', 'node_started', 'node_completed', 'tool_call', 'tool_result', 'agent_message',
  'awaiting_approval', 'approval_received', 'brief', 'brief_document', 'run_completed', 'run_failed',
];

async function j<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try { detail = ((await res.json()) as { detail?: string }).detail ?? detail; } catch { /* keep status text */ }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

export interface Overview {
  summary?: string; total_chains?: number; late_chains?: number; on_time_share?: number;
  agencies?: { agency_id: string; name: string; timely_ifsp_share: number }[];
  provenance?: string;
}
export interface Health { status?: string; backend?: string; llm_mode?: string; model?: string; state?: string; dataset?: string; track1_connected?: boolean }

export const getHealth = (b: string) => fetch(`${b}/api/audit/healthz`).then((r) => j<Health>(r));
export const getNetworkPatch = (b: string) => fetch(`${b}/api/audit/network-patch`).then((r) => j<{ patch_id?: string }>(r));
export const getOverview = (b: string) => fetch(`${b}/api/audit/overview`).then((r) => j<Overview>(r));
export const getWorkflow = (b: string) => fetch(`${b}/api/audit/workflow`).then((r) => j<Workflow>(r));

export async function startRun(b: string, question: string, insightId?: string) {
  const res = await fetch(`${b}/api/audit/runs`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(insightId ? { question, insight_id: insightId } : { question }),
  });
  return j<{ run_id: string; status: string; events_url: string; snapshot_url: string }>(res);
}

export async function approveRun(
  b: string, runId: string, body: { approved: boolean; rungs?: number; note?: string; approved_by?: string },
) {
  // Decline is {"approved": false}; rungs (1-10) only accompanies an approval.
  const payload = body.approved ? body : { approved: false };
  const res = await fetch(`${b}/api/audit/runs/${runId}/approve`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  return j<unknown>(res); // 409 if the run is not waiting
}

/** Opens the SSE stream; the server replays from seq 0, and the reducer ignores repeated seq. */
export function openStream(
  b: string, eventsUrl: string,
  onEvent: (e: AuditEvent) => void, onLost: (msg: string) => void, onOpen: () => void = () => undefined,
): () => void {
  const es = new EventSource(b + eventsUrl);
  let finished = false;
  for (const type of EVENT_TYPES) {
    es.addEventListener(type, (m) => {
      try {
        const data = JSON.parse((m as MessageEvent).data) as AuditEvent;
        onEvent({ ...data, type });
        if (type === 'run_completed' || type === 'run_failed') { finished = true; es.close(); }
      } catch { onLost('Could not read an event from the stream.'); }
    });
  }
  es.onopen = () => onOpen();
  es.onerror = () => {
    if (finished) return;
    onLost(es.readyState === EventSource.CLOSED
      ? 'The audit service closed the stream (the run may be gone after a server restart). Press Run again.'
      : 'Connection to the audit service dropped; retrying.');
  };
  return () => { finished = true; es.close(); };
}
