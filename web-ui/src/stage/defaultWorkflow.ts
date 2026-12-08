import type { Workflow } from './stageTypes';

/**
 * Layout/topology taken from the handoff PDF (15 nodes, 3 routes, 1 loop, 1 human step).
 * Captions and edges match the live GET /workflow response (checked 2026-12-08); a live fetch still replaces them.
 */
export const DEFAULT_WORKFLOW: Workflow = {
  max_fix_attempts: 3,
  nodes: [
    { id: 'audit_planner', kind: 'llm', title: 'Audit planner', does: 'Reads the question and picks a route: why, precheck, replay or working_well.' },
    { id: 'chain_tracer', kind: 'tool', title: 'Chain tracer', does: 'ISO GQL traversal of ReferralGraph, 2 to 4 hops per case_chain_id; finds breached chains.' },
    { id: 'flat_baseline', kind: 'tool', title: 'Flat baseline', does: 'Ranks nodes by waitlist, the way a dashboard would, to show what it gets wrong.' },
    { id: 'context_agent', kind: 'llm+mcp', title: 'Context agent', does: 'Reads agency rates and provider facts through the BigQuery MCP server; checks data traps.' },
    { id: 'gather', kind: 'join', title: 'Gather', does: 'Waits for the three parallel agents.' },
    { id: 'bottleneck_analyst', kind: 'tool', title: 'Bottleneck analyst', does: 'Separates upstream routing hubs (causes) from downstream queues (symptoms).' },
    { id: 'fix_proposer', kind: 'llm', title: 'Fix proposer', does: 'Proposes one fix to test; on retry proposes a different one.' },
    { id: 'fix_simulator', kind: 'tool', title: 'Fix simulator', does: 'Replays late chains with the fix; loops back if it does not clear the clock (max 3).' },
    { id: 'equity_auditor', kind: 'tool', title: 'Equity auditor', does: 'Joins audit_* shares and travel distance after the recommendation exists.' },
    { id: 'approval_gate', kind: 'human', title: 'Your approval', does: 'Pauses the run until the quality lead approves or declines.' },
    { id: 'handoff_to_track1', kind: 'tool', title: 'Handoff to Track 1', does: 'Builds the network patch and bounce-risk edges and sends them to the cohort optimizer.' },
    { id: 'replay_builder', kind: 'tool', title: 'Replay builder', does: 'Finds a late and an on-time child from the same clinic and coordinator.' },
    { id: 'working_well_finder', kind: 'tool', title: 'Working-well finder', does: 'Finds routes and capacity that work and should be protected.' },
    { id: 'brief_prep', kind: 'tool', title: 'Brief prep', does: 'Collects results for the brief.' },
    { id: 'brief_writer', kind: 'llm', title: 'Brief writer', does: 'Writes the plain-language brief.' },
  ],
  edges: [
    { from: 'audit_planner', to: 'chain_tracer' },
    { from: 'audit_planner', to: 'flat_baseline' },
    { from: 'audit_planner', to: 'context_agent' },
    { from: 'chain_tracer', to: 'gather' },
    { from: 'flat_baseline', to: 'gather' },
    { from: 'context_agent', to: 'gather' },
    { from: 'gather', to: 'bottleneck_analyst' },
    { from: 'bottleneck_analyst', to: 'fix_proposer', route: 'FIX' },
    { from: 'bottleneck_analyst', to: 'replay_builder', route: 'REPLAY' },
    { from: 'bottleneck_analyst', to: 'working_well_finder', route: 'WORKING' },
    { from: 'fix_proposer', to: 'fix_simulator' },
    { from: 'fix_simulator', to: 'fix_proposer', route: 'RETRY' },
    { from: 'fix_simulator', to: 'equity_auditor', route: 'DONE' },
    { from: 'equity_auditor', to: 'approval_gate' },
    { from: 'approval_gate', to: 'handoff_to_track1' },
    { from: 'handoff_to_track1', to: 'brief_prep' },
    { from: 'replay_builder', to: 'brief_prep' },
    { from: 'working_well_finder', to: 'brief_prep' },
    { from: 'brief_prep', to: 'brief_writer' },
  ],
};

/** Column/row slots (col 0..7, y in px) for the default 15 ids; unknown ids fall to a bottom row. */
export const NODE_SLOTS: Record<string, { col: number; y: number }> = {
  audit_planner: { col: 0, y: 170 },
  chain_tracer: { col: 1, y: 40 },
  flat_baseline: { col: 1, y: 170 },
  context_agent: { col: 1, y: 300 },
  gather: { col: 2, y: 170 },
  bottleneck_analyst: { col: 3, y: 170 },
  fix_proposer: { col: 4, y: 40 },
  fix_simulator: { col: 5, y: 40 },
  equity_auditor: { col: 6, y: 40 },
  approval_gate: { col: 7, y: 40 },
  handoff_to_track1: { col: 7, y: 140 },
  replay_builder: { col: 4, y: 230 },
  working_well_finder: { col: 4, y: 320 },
  brief_prep: { col: 6, y: 270 },
  brief_writer: { col: 7, y: 270 },
};
