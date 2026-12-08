/**
 * R8 ADK Event Stream Parser (works identically for live ADK `/run` responses and mock fixtures).
 *
 * Rules enforced from UI_REACT_TASKS.md (R8):
 * 1. Pairs `functionCall` and `functionResponse` parts by `id` into inspectable tool rows
 *    (name, query text, row_count, elapsed_ms, query_status).
 * 2. Row count priority: `response.row_count` if present; else `structuredContent.rows.length`
 *    labelled "(counted by UI)"; else "not reported".
 * 3. GQL template detection: when `response.query_status === "template"`, tags the row as
 *    "template (not executed)".
 * 4. Error events: surfaces any event carrying `errorCode` or `errorMessage` as an explicit error row.
 * 5. Answer extraction: uses the last text event whose `author !== "brief_agent"`.
 * 6. Brief extraction: reads `actions.stateDelta.brief` ONLY — never parses brief JSON out of text.
 * 7. Source badge: detects `_mock === true` -> "MOCK (MS sample data)" vs "live agent" vs "precomputed".
 */

import type { AgentBriefJson, TransportMode } from '../types';

export type AgentSourceBadge = 'live agent' | 'MOCK (MS sample data)' | 'mock' | 'precomputed';

export interface ParsedToolCallRow {
  callId: string;
  name: string;
  author: string;
  queryText: string | null;
  rowCountLabel: string;
  elapsedMsLabel: string;
  statusTag: 'template (not executed)' | 'executed' | 'error' | 'pending';
  isError: boolean;
  errorDetail: string | null;
}

export interface ParsedErrorEventRow {
  eventId: string;
  author: string;
  errorCode: string;
  errorMessage: string;
}

export interface ParsedAdkRunResult {
  sourceBadge: AgentSourceBadge;
  isMock: boolean;
  answerText: string;
  answerAuthor: string | null;
  toolRows: ParsedToolCallRow[];
  errorRows: ParsedErrorEventRow[];
  stateDeltaBrief: Record<string, unknown> | null;
}

interface RawAdkPart {
  text?: string;
  functionCall?: {
    id?: string;
    name?: string;
    args?: Record<string, unknown>;
  };
  functionResponse?: {
    id?: string;
    name?: string;
    response?: Record<string, unknown>;
  };
}

export interface RawAdkEvent {
  _mock?: boolean;
  id?: string;
  author?: string;
  errorCode?: string;
  errorMessage?: string;
  content?: {
    role?: string;
    parts?: RawAdkPart[];
  };
  actions?: {
    stateDelta?: Record<string, unknown>;
  };
}

function extractQueryFromArgsOrResponse(
  args?: Record<string, unknown>,
  response?: Record<string, unknown>
): string | null {
  if (typeof response?.query === 'string' && response.query.trim()) {
    return response.query.trim();
  }
  if (typeof args?.query === 'string' && args.query.trim()) {
    return args.query.trim();
  }
  if (args && Object.keys(args).length > 0) {
    return JSON.stringify(args);
  }
  return null;
}

function extractRowCountLabel(response?: Record<string, unknown>): string {
  if (!response) return 'not reported';
  if (typeof response.row_count === 'number') {
    return String(response.row_count);
  }
  const sc = response.structuredContent as Record<string, unknown> | undefined;
  if (sc && Array.isArray(sc.rows)) {
    return `${sc.rows.length} (counted by UI)`;
  }
  if (Array.isArray(response.rows)) {
    return `${response.rows.length} (counted by UI)`;
  }
  return 'not reported';
}

export function parseAdkRunEvents(
  events: unknown,
  defaultSource: AgentSourceBadge = 'live agent'
): ParsedAdkRunResult {
  const list: RawAdkEvent[] = Array.isArray(events) ? (events as RawAdkEvent[]) : [];

  const anyMock = list.some((e) => e && e._mock === true);
  const sourceBadge: AgentSourceBadge = anyMock
    ? 'MOCK (MS sample data)'
    : defaultSource;

  const callOrder: string[] = [];
  const callMap = new Map<
    string,
    {
      name: string;
      author: string;
      args?: Record<string, unknown>;
      response?: Record<string, unknown>;
    }
  >();

  const errorRows: ParsedErrorEventRow[] = [];
  let lastNonBriefText = '';
  let lastNonBriefAuthor: string | null = null;
  let stateDeltaBrief: Record<string, unknown> | null = null;

  for (let i = 0; i < list.length; i++) {
    const ev = list[i];
    if (!ev || typeof ev !== 'object') continue;

    // Surface explicit error events (errorCode / errorMessage)
    if (ev.errorCode || ev.errorMessage) {
      errorRows.push({
        eventId: ev.id || `err-${i}`,
        author: ev.author || 'agent',
        errorCode: ev.errorCode || 'AGENT_ERROR',
        errorMessage: ev.errorMessage || 'Unknown agent error',
      });
    }

    // Read structured brief strictly from actions.stateDelta.brief (never from text)
    const briefObj = ev.actions?.stateDelta?.brief;
    if (briefObj && typeof briefObj === 'object' && !Array.isArray(briefObj)) {
      stateDeltaBrief = briefObj as Record<string, unknown>;
    }

    const parts = ev.content?.parts;
    if (!Array.isArray(parts)) continue;

    for (const part of parts) {
      if (part?.functionCall) {
        const callId = part.functionCall.id || `call-${i}`;
        if (!callMap.has(callId)) {
          callOrder.push(callId);
        }
        callMap.set(callId, {
          ...(callMap.get(callId) ?? {}),
          name: part.functionCall.name || 'unknown_tool',
          author: ev.author || 'agent',
          args: part.functionCall.args,
        });
      }

      if (part?.functionResponse) {
        const callId = part.functionResponse.id || `resp-${i}`;
        if (!callMap.has(callId)) {
          callOrder.push(callId);
        }
        const prev = callMap.get(callId);
        callMap.set(callId, {
          name: part.functionResponse.name || prev?.name || 'unknown_tool',
          author: prev?.author || ev.author || 'agent',
          args: prev?.args,
          response: part.functionResponse.response,
        });
      }

      if (
        typeof part?.text === 'string' &&
        part.text.trim() &&
        ev.author !== 'brief_agent'
      ) {
        lastNonBriefText = part.text.trim();
        lastNonBriefAuthor = ev.author || 'agent';
      }
    }
  }

  const toolRows: ParsedToolCallRow[] = callOrder.map((callId) => {
    const entry = callMap.get(callId)!;
    const resp = entry.response;
    const isTemplate = resp?.query_status === 'template';
    const isErr = resp?.isError === true;

    let elapsedMsLabel = 'not reported';
    if (typeof resp?.elapsed_ms === 'number') {
      elapsedMsLabel =
        resp.elapsed_ms_status === 'mock_value'
          ? `${resp.elapsed_ms} ms (mock)`
          : `${resp.elapsed_ms} ms`;
    }

    const statusTag: ParsedToolCallRow['statusTag'] = !resp
      ? 'pending'
      : isErr
        ? 'error'
        : isTemplate
          ? 'template (not executed)'
          : 'executed';

    return {
      callId,
      name: entry.name,
      author: entry.author,
      queryText: extractQueryFromArgsOrResponse(entry.args, resp),
      rowCountLabel: extractRowCountLabel(resp),
      elapsedMsLabel,
      statusTag,
      isError: isErr,
      errorDetail: isErr && typeof resp?.error === 'string' ? resp.error : null,
    };
  });

  return {
    sourceBadge,
    isMock: anyMock,
    answerText:
      lastNonBriefText ||
      (errorRows.length > 0
        ? `Agent stopped with ${errorRows[0].errorCode}: ${errorRows[0].errorMessage}`
        : 'No text answer returned by non-brief agent.'),
    answerAuthor: lastNonBriefAuthor,
    toolRows,
    errorRows,
    stateDeltaBrief,
  };
}

/**
 * Safely adapts either a flat `AgentBriefJson` or the nested `actions.stateDelta.brief` schema
 * (used by `mock_run_events.json` / ADK `brief_agent`) into the UI's `AgentBriefJson` shape.
 * Never fabricates `maps_mcp_*` numbers unless explicitly present in the live brief payload.
 */
export function adaptStateDeltaBriefToAgentBrief(
  raw: Record<string, unknown> | null | undefined
): AgentBriefJson | null {
  if (!raw || typeof raw !== 'object') return null;

  const rec = (raw.recommended_route as Record<string, unknown> | undefined) ?? undefined;
  const req = (raw.requirements as Record<string, unknown> | undefined) ?? undefined;
  const note = (raw.caregiver_note as Record<string, unknown> | undefined) ?? undefined;
  const cf = (raw.counterfactual_fix as Record<string, unknown> | undefined) ?? undefined;

  const extractNoteText = (entry: unknown): string | undefined => {
    if (typeof entry === 'string') return entry;
    if (entry && typeof entry === 'object' && typeof (entry as Record<string, unknown>).text === 'string') {
      return (entry as Record<string, unknown>).text as string;
    }
    return undefined;
  };

  const diagnosedId =
    typeof raw.diagnosed_breach_chain_id === 'string'
      ? raw.diagnosed_breach_chain_id
      : typeof raw.comparison_chain_id === 'string'
        ? raw.comparison_chain_id
        : typeof raw.case_chain_id === 'string'
          ? raw.case_chain_id
          : undefined;

  const totalDays =
    typeof rec?.total_expected_days === 'number'
      ? rec.total_expected_days
      : typeof rec?.total_expected_days_modeled === 'number'
        ? rec.total_expected_days_modeled
        : undefined;

  const seq = Array.isArray(rec?.provider_sequence)
    ? (rec.provider_sequence.filter((x): x is string => typeof x === 'string'))
    : undefined;

  return {
    state_code: typeof raw.state_code === 'string' ? raw.state_code : undefined,
    diagnosed_breach_chain_id: diagnosedId,
    top_bounce_hub_id: typeof raw.top_bounce_hub_id === 'string' ? raw.top_bounce_hub_id : undefined,
    recommended_route: rec
      ? {
          total_expected_days: totalDays,
          bilingual_verified:
            typeof rec.bilingual_verified === 'boolean'
              ? rec.bilingual_verified
              : typeof req?.bilingual === 'boolean'
                ? req.bilingual
                : undefined,
          medicaid_verified:
            typeof rec.medicaid_verified === 'boolean'
              ? rec.medicaid_verified
              : typeof req?.medicaid === 'boolean'
                ? req.medicaid
                : undefined,
          zero_vehicle_alert:
            typeof rec.zero_vehicle_alert === 'boolean' ? rec.zero_vehicle_alert : undefined,
          provider_sequence: seq,
          maps_mcp_eval_drive_min:
            typeof rec.maps_mcp_eval_drive_min === 'number' ? rec.maps_mcp_eval_drive_min : undefined,
          maps_mcp_eval_walk_min:
            typeof rec.maps_mcp_eval_walk_min === 'number' ? rec.maps_mcp_eval_walk_min : undefined,
          maps_mcp_eval_distance_km:
            typeof rec.maps_mcp_eval_distance_km === 'number' ? rec.maps_mcp_eval_distance_km : undefined,
          recommended_transport_mode:
            typeof rec.recommended_transport_mode === 'string'
              ? (rec.recommended_transport_mode as TransportMode)
              : undefined,
        }
      : undefined,
    counterfactual_fix: cf
      ? {
          target_hub_id: typeof cf.target_hub_id === 'string' ? cf.target_hub_id : undefined,
          intervention: typeof cf.intervention === 'string' ? cf.intervention : undefined,
          rescued_episodes: typeof cf.rescued_episodes === 'number' ? cf.rescued_episodes : undefined,
          child_days_saved: typeof cf.child_days_saved === 'number' ? cf.child_days_saved : undefined,
        }
      : undefined,
    caregiver_note: note
      ? {
          en: extractNoteText(note.en),
          es: extractNoteText(note.es),
        }
      : undefined,
  };
}
