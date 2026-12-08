import type { AuditEvent } from './stageTypes';

/**
 * REPLAY fixture. Composed by hand from the teammate's two PDFs and the live read endpoints
 * (/fix-ladder, /overview, /workflow checked 2026-12-08). It is NOT output of a live run: swap it for docs/network_audit_samples/*.json
 * (a real run on the NY data) once those files are in the repo. `delay` is ms before the event.
 */
export interface TimedEvent { delay: number; ev: Omit<AuditEvent, 'seq' | 'run_id' | 'ts'> }

const S = {
  planner: 'Find what is driving late cases and test fixes.',
  tracer: '26 of 44 chains passed day 45; late chains ran 67 to 77 days.',
  flat: 'A flat waitlist sort ranks Eval hub 016 (81), Vendor 025 (80), Vendor 024 (72) first.',
  context: 'Agencies at 58.3%, 55.2%, 56.2% on time. One data field that is zero in every tract was excluded (see data checks).',
  gather: 'All three parallel agents finished.',
  bottleneck: 'Causes: Coordinator 012, 011, 010, 009. Symptoms: Eval hub 016, 015, 014, 013.',
  prop1: 'Propose: add evaluator slots at Eval hub 016. A flat waitlist sort would fund it first, so test that.',
  sim1: 'Add evaluator slots at Eval hub 016: 0 of 7 late chains cleared. Retry with another fix.',
  prop2: 'Propose: switch to e-referral at Coordinator 012.',
  sim2: 'Switch to e-referral at Coordinator 012: 7 of 7 late chains cleared, 194 child-days past day 45 removed.',
  equity: 'After the fix, 5 of 7 children face trips over 60 km.',
};
const handoffText = (rungs: number) => `Approved ${rungs} fix(es). Replay: nothing was sent to Track 1.`;

const failed = { fix_label: 'Add evaluator slots', node_label: 'Eval hub 016', cleared: 0,
  affected_late_chains: 7, child_days_removed: 158, verdict: 'does_not_fix_clock' };
const winning = { fix_label: 'Switch to e-referral', node_label: 'Coordinator 012', cleared: 7,
  affected_late_chains: 7, child_days_removed: 194, verdict: 'fund_first' };

export const REPLAY_QUESTION = 'Why is our on-time share falling, and what should we fix first?';

export const REPLAY_BEFORE_APPROVAL: TimedEvent[] = [
  { delay: 300, ev: { type: 'run_started', question: REPLAY_QUESTION, insight_id: 'trend', } },
  { delay: 500, ev: { type: 'node_started', node: 'audit_planner' } },
  { delay: 900, ev: { type: 'node_completed', node: 'audit_planner', iteration: 1, summary: S.planner } },
  { delay: 300, ev: { type: 'node_started', node: 'chain_tracer' } },
  { delay: 100, ev: { type: 'node_started', node: 'flat_baseline' } },
  { delay: 100, ev: { type: 'node_started', node: 'context_agent' } },
  { delay: 700, ev: { type: 'node_completed', node: 'chain_tracer', iteration: 1, summary: S.tracer } },
  { delay: 400, ev: { type: 'node_completed', node: 'flat_baseline', iteration: 1, summary: S.flat } },
  { delay: 500, ev: { type: 'node_completed', node: 'context_agent', iteration: 1, summary: S.context } },
  { delay: 300, ev: { type: 'node_started', node: 'gather' } },
  { delay: 400, ev: { type: 'node_completed', node: 'gather', iteration: 1, summary: S.gather } },
  { delay: 300, ev: { type: 'node_started', node: 'bottleneck_analyst' } },
  { delay: 900, ev: { type: 'node_completed', node: 'bottleneck_analyst', iteration: 1, route: 'FIX', summary: S.bottleneck } },
  { delay: 300, ev: { type: 'node_started', node: 'fix_proposer' } },
  { delay: 900, ev: { type: 'node_completed', node: 'fix_proposer', iteration: 1, summary: S.prop1 } },
  { delay: 300, ev: { type: 'node_started', node: 'fix_simulator' } },
  { delay: 1000, ev: { type: 'node_completed', node: 'fix_simulator', iteration: 1, route: 'RETRY', summary: S.sim1 } },
  { delay: 600, ev: { type: 'node_started', node: 'fix_proposer' } },
  { delay: 900, ev: { type: 'node_completed', node: 'fix_proposer', iteration: 2, summary: S.prop2 } },
  { delay: 300, ev: { type: 'node_started', node: 'fix_simulator' } },
  { delay: 900, ev: { type: 'node_completed', node: 'fix_simulator', iteration: 2, route: 'DONE', summary: S.sim2 } },
  { delay: 300, ev: { type: 'node_started', node: 'equity_auditor' } },
  { delay: 700, ev: { type: 'node_completed', node: 'equity_auditor', iteration: 1, summary: S.equity } },
  { delay: 400, ev: {
    type: 'awaiting_approval', node: 'approval_gate', interrupt_id: 'replay-1',
    message: 'Approve the recommended fix? Choose how many ladder steps.',
    payload: {
      recommended_fix: winning,
      attempts: [failed, winning],
      ladder: [
        { step: 0, label: 'Today', on_time_share: 41, cumulative_child_days_removed: 0 },
        { step: 1, label: '+ Coordinator 012 to e-referral', cleared: 7, on_time_share: 57, cumulative_child_days_removed: 194 },
        { step: 2, label: '+ Coordinator 011 to e-referral', cleared: 7, on_time_share: 73, cumulative_child_days_removed: 383 },
        { step: 3, label: '+ Coordinator 010 to e-referral', cleared: 6, on_time_share: 86, cumulative_child_days_removed: 543 },
        { step: 4, label: '+ Coordinator 009 to e-referral', cleared: 6, on_time_share: 100, cumulative_child_days_removed: 690 },
      ],
      equity: { over_60_km: 5, avg_km_to_eval: 165 },
    } } },
];

export const replayAfterDecision = (approved: boolean, rungs: number, note: string): TimedEvent[] => [
  { delay: 300, ev: { type: 'approval_received', approved, rungs, note, approved_by: 'quality_lead' } },
  ...(approved ? [
    { delay: 400, ev: { type: 'node_started', node: 'handoff_to_track1' } },
    { delay: 800, ev: { type: 'node_completed', node: 'handoff_to_track1', iteration: 1, summary: handoffText(rungs) } },
    { delay: 300, ev: { type: 'node_started', node: 'brief_prep' } },
    { delay: 500, ev: { type: 'node_completed', node: 'brief_prep', iteration: 1 } },
    { delay: 300, ev: { type: 'node_started', node: 'brief_writer' } },
    { delay: 800, ev: { type: 'node_completed', node: 'brief_writer', iteration: 1, summary: 'Brief written.' } },
    { delay: 200, ev: { type: 'brief', text:
      'On-time share is 41% (26 of 44 chains late). The obvious fix, more evaluator slots at Eval hub 016, clears 0 of 7 late children. ' +
      'The upstream causes are Coordinators 012, 011, 010 and 009. Switching Coordinator 012 to e-referral clears 7 of 7 and lifts on-time share to 57%; the full ladder reaches 100%. ' +
      'Replay text composed from the handoff document, not generated by the agents.' } },
  ] : []),
  { delay: 200, ev: { type: 'run_completed', status: approved ? 'completed' : 'declined', result: {} } },
];
