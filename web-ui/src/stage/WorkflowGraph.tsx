import React from 'react';
import { NODE_SLOTS } from './defaultWorkflow';
import type { NodeState, StageState, Workflow, WorkflowNode } from './stageTypes';

const W = 124, H = 60, PITCH = 140;
const pos = (n: WorkflowNode, i: number) => {
  const s = NODE_SLOTS[n.id];
  return s ? { x: 8 + s.col * PITCH, y: s.y } : { x: 8 + (i % 8) * PITCH, y: 330 };
};

const FILL: Record<NodeState, string> = {
  idle: '#f8fafc', running: '#eef2ff', waiting: '#fef3c7', done: '#ecfdf5', skipped: '#f1f5f9',
};
const STROKE: Record<NodeState, string> = {
  idle: '#cbd5e1', running: '#4f46e5', waiting: '#d97706', done: '#059669', skipped: '#e2e8f0',
};
const TEXT: Record<NodeState, string> = {
  idle: '#475569', running: '#3730a3', waiting: '#92400e', done: '#065f46', skipped: '#475569',
};
const lines = (title: string): string[] => {
  if (title.length <= 13) return [title];
  const mid = title.length / 2;
  const spaces = [...title].flatMap((c, i) => (c === ' ' ? [i] : []));
  if (!spaces.length) return [title];
  const cut = spaces.reduce((a, b) => (Math.abs(b - mid) < Math.abs(a - mid) ? b : a));
  return [title.slice(0, cut), title.slice(cut + 1)];
};
const LABEL: Record<NodeState, string> = {
  idle: 'waiting', running: 'working', waiting: 'needs you', done: 'done', skipped: 'not used',
};

export const WorkflowGraph: React.FC<{ workflow: Workflow; state: StageState }> = ({ workflow, state }) => {
  const at: Record<string, { x: number; y: number }> = {};
  workflow.nodes.forEach((n, i) => { at[n.id] = pos(n, i); });

  const edgePath = (from: string, to: string, retry: boolean) => {
    const a = at[from], b = at[to];
    if (!a || !b) return null;
    if (retry) {
      const x1 = a.x + W / 2, x2 = b.x + W / 2, y = a.y;
      return `M ${x1} ${y} C ${x1} ${y - 34}, ${x2} ${y - 34}, ${x2} ${y}`;
    }
    if (b.x === a.x || b.x < a.x) {
      const down = b.y > a.y, cx1 = a.x + W / 2, cx2 = b.x + W / 2;
      const y1 = down ? a.y + H : a.y, y2 = down ? b.y : b.y + H, my = (y1 + y2) / 2;
      return `M ${cx1} ${y1} C ${cx1} ${my}, ${cx2} ${my}, ${cx2} ${y2}`;
    }
    const x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2, mx = (x1 + x2) / 2;
    return `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
  };

  return (
    <div>
    <svg viewBox="0 0 1960 420" className="w-full" aria-hidden="true">
      <defs>
        <marker id="stage-arr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0 0 L8 4 L0 8 z" fill="#94a3b8" />
        </marker>
      </defs>
      {workflow.edges.map((e, i) => {
        const d = edgePath(e.from, e.to, e.route === 'RETRY');
        if (!d) return null;
        const dead = state.nodes[e.to]?.state === 'skipped' || state.nodes[e.from]?.state === 'skipped';
        const retryLit = e.route === 'RETRY' && state.loopActive;
        return (
          <path key={i} d={d} fill="none" markerEnd="url(#stage-arr)"
            stroke={retryLit ? '#dc2626' : dead ? '#e2e8f0' : '#94a3b8'}
            strokeWidth={retryLit ? 2.5 : 1.4}
            strokeDasharray={e.route === 'RETRY' ? '5 4' : undefined}
            className={retryLit ? 'edge-flow-rose motion-reduce:[animation:none]' : undefined} />
        );
      })}
      {workflow.nodes.map((n) => {
        const p = at[n.id]; const v = state.nodes[n.id];
        const st: NodeState = v?.state ?? 'idle';
        return (
          <g key={n.id} transform={`translate(${p.x},${p.y})`} opacity={st === 'skipped' ? 0.6 : 1}>
            {st === 'running' && (
              <rect x={-3} y={-3} width={W + 6} height={H + 6} rx={12} fill="none" stroke="#4f46e5" strokeWidth={2} className="animate-pulse motion-reduce:animate-none" />
            )}
            <rect width={W} height={H} rx={10} fill={FILL[st]} stroke={STROKE[st]} strokeWidth={1.5} />
            {lines(n.title).map((ln, k) => (
              <text key={k} x={8} y={19 + k * 15} fontSize={13} fontWeight={700} fill="#0f172a">{ln}</text>
            ))}
            <text x={8} y={H - 8} fontSize={11.5} fill={TEXT[st]}>
              {LABEL[st]}{v && v.iteration > 1 ? ` · try ${v.iteration}` : ''}
            </text>
            {n.kind === 'human' && <text x={W - 8} y={H - 8} fontSize={10} fontWeight={700} textAnchor="end" fill="#92400e">HUMAN</text>}
            <title>{`${n.title}: ${n.does}${v?.summary ? ' — ' + v.summary : ''}`}</title>
          </g>
        );
      })}
    </svg>
    <ul className="sr-only" aria-label="Agent states">
      {workflow.nodes.map((n) => (
        <li key={n.id}>{n.title}: {LABEL[state.nodes[n.id]?.state ?? 'idle']}{state.nodes[n.id]?.summary ? `. ${state.nodes[n.id]?.summary}` : ''}</li>
      ))}
    </ul>
    </div>
  );
};
