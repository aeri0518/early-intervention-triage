import React, { useEffect, useRef } from 'react';
import type { TranscriptLine, Workflow } from './stageTypes';

export const TranscriptFeed: React.FC<{ lines: TranscriptLine[]; workflow: Workflow }> = ({ lines, workflow }) => {
  const box = useRef<HTMLDivElement>(null);
  // Scroll only this box, never the page (the approval panel must not be pulled out of view).
  useEffect(() => { const b = box.current; if (b) b.scrollTop = b.scrollHeight; }, [lines.length]);
  const title = (id: string) => workflow.nodes.find((n) => n.id === id)?.title ?? id;
  return (
    <div ref={box} className="thin-scroll max-h-64 space-y-1.5 overflow-y-auto pr-1 text-xs" role="log" aria-live="polite">
      {lines.length === 0 && <p className="text-slate-500">Agents will report here as they work.</p>}
      {lines.map((l, i) => (
        <p key={`${l.seq}-${i}`} className={l.kind === 'error' ? 'text-rose-700' : 'text-slate-700'}>
          <span className="mr-1.5 font-mono text-[10px] font-bold uppercase tracking-wide text-indigo-700">
            {l.nodeId === 'system' ? 'RUN' : title(l.nodeId)}
            {l.iteration && l.iteration > 1 ? ` #${l.iteration}` : ''}
          </span>
          {l.kind === 'tool' ? <span className="font-mono text-slate-600">{l.text}</span> : l.text}
        </p>
      ))}
    </div>
  );
};
