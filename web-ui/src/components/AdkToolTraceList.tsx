import React, { useState } from 'react';
import { AlertOctagon, ChevronDown, ChevronRight, Database, Terminal } from 'lucide-react';
import type {
  AgentSourceBadge,
  ParsedErrorEventRow,
  ParsedToolCallRow,
} from '../lib/adkEventParser';

interface AdkToolTraceListProps {
  sourceBadge: AgentSourceBadge;
  toolRows: ParsedToolCallRow[];
  errorRows: ParsedErrorEventRow[];
}

export const AdkToolTraceList: React.FC<AdkToolTraceListProps> = ({
  sourceBadge,
  toolRows,
  errorRows,
}) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const badgeStyle =
    sourceBadge === 'live agent'
      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
      : sourceBadge === 'precomputed'
        ? 'bg-slate-100 text-slate-700 border-slate-200'
        : 'bg-amber-100 text-amber-900 border-amber-300';

  return (
    <div className="mt-2 space-y-1.5 text-[11px]">
      {/* Required Source Badge */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${badgeStyle}`}
        >
          {sourceBadge}
        </span>
        {toolRows.length > 0 && (
          <span className="font-mono text-[10px] text-slate-500">
            {toolRows.length} tool call{toolRows.length === 1 ? '' : 's'} paired by id
          </span>
        )}
      </div>

      {/* Paired Tool Call Rows */}
      {toolRows.map((row) => {
        const isOpen = expandedId === row.callId;
        return (
          <div
            key={row.callId}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
          >
            <button
              type="button"
              onClick={() => setExpandedId(isOpen ? null : row.callId)}
              className="flex w-full flex-wrap items-center justify-between gap-1.5 text-left"
            >
              <div className="flex items-center gap-1.5">
                {isOpen ? (
                  <ChevronDown className="h-3 w-3 text-slate-400" />
                ) : (
                  <ChevronRight className="h-3 w-3 text-slate-400" />
                )}
                <Database className="h-3 w-3 text-indigo-600" />
                <span className="font-mono font-bold text-slate-900">{row.name}</span>
                {row.statusTag === 'template (not executed)' && (
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-900">
                    template (not executed)
                  </span>
                )}
                {row.statusTag === 'error' && (
                  <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[9px] font-bold text-rose-800">
                    tool error
                  </span>
                )}
                {row.statusTag === 'pending' && (
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[9px] font-semibold text-slate-600">
                    no response
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 font-mono text-[10px] text-slate-600">
                <span>rows: {row.rowCountLabel}</span>
                <span>·</span>
                <span>{row.elapsedMsLabel}</span>
              </div>
            </button>

            {row.isError && row.errorDetail && (
              <div className="mt-1.5 rounded bg-rose-50 px-2 py-1 text-[10px] font-medium text-rose-800">
                {row.errorDetail}
              </div>
            )}

            {isOpen && row.queryText && (
              <pre className="mt-2 max-h-40 overflow-auto rounded-md bg-slate-900 p-2 font-mono text-[10px] leading-relaxed text-indigo-100">
                {row.queryText}
              </pre>
            )}
          </div>
        );
      })}

      {/* Explicit Error Event Rows */}
      {errorRows.map((err) => (
        <div
          key={err.eventId}
          className="flex items-start gap-2 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-2 text-rose-900"
        >
          <AlertOctagon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-mono text-[10px] font-extrabold text-rose-800">
              <Terminal className="h-3 w-3" />
              <span>{err.errorCode}</span>
              <span className="font-normal text-rose-600">({err.author})</span>
            </div>
            <p className="mt-0.5 text-[11px] leading-snug">{err.errorMessage}</p>
          </div>
        </div>
      ))}
    </div>
  );
};
