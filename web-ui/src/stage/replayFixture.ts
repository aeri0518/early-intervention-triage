import type { AuditEvent } from './stageTypes';

/**
 * REPLAY fixture, composed from a real captured run: docs/network_audit_samples/run_events.sse.txt,
 * run_awaiting_approval.json and run_completed.json (checked 2026-12-08). It is NOT a live run: the
 * timings are hand-picked and events are replayed locally, nothing is sent to the audit service.
 * `delay` is ms before the event.
 */
export interface TimedEvent { delay: number; ev: Omit<AuditEvent, 'seq' | 'run_id' | 'ts'> }

const S = {
  planner: 'Find what is driving late cases and test fixes.',
  tracer: '26 of 44 chains passed day 45; late chains ran 67 to 77 days.',
  flat: 'A flat waitlist sort ranks Eval hub 016 (81), Vendor 025 (80), Vendor 024 (72) first.',
  context: 'Agencies at 58.3%, 55.2%, 56.2% on time. limited_english_rate is 0.0 in 89 of 89 tracts and is not used; NSCH has 6 statewide strata, aggregated before use.',
  gather: 'All three parallel agents finished.',
  bottleneck: 'Causes: Coordinator 012, Coordinator 011, Coordinator 010, Coordinator 009. Symptoms: Eval hub 016, Eval hub 015, Eval hub 014, Eval hub 013.',
  prop1: 'Propose: add evaluator slots at Eval hub 016. A flat waitlist sort would fund Eval hub 016 first (81 waiting), so test that.',
  sim1: 'Add evaluator slots at Eval hub 016: 0 of 7 late chains cleared, 158 child-days past day 45 removed. Retry with another fix.',
  prop2: 'Propose: switch to e-referral at Coordinator 012. Coordinator 012 is an upstream routing hub: short own wait, but the children it faxes onward bounce.',
  sim2: 'Switch to e-referral at Coordinator 012: 7 of 7 late chains cleared, 194 child-days past day 45 removed. Stop: fix found.',
  equity: 'Late versus on-time tracts: poverty 21.8% vs 23.9%, no car 32.3% vs 38.7%. After the fix, 5 of 7 children face trips over 60 km; 2 of them live in zero-vehicle-heavy tracts and are flagged for tele-assessment or mobile evaluation.',
  pathway: 'Traced breach CHAIN-NY-004: Clinic 004 → Coordinator 012 (paper fax, 12 d, day 12) → Eval hub 016 (paper fax, 21 d, day 33) → Eval hub 020 (paper fax, 24 d, day 57) → Vendor 029 (e-referral, 15 d, day 72): 72 days, 27 days past day 45. '
    + 'Compliant route for this child: Clinic 001 → Coordinator 009 (e-referral, 7 d, day 7) → Eval hub 017 (e-referral, 14 d, day 21) → Vendor 027 (e-referral, 16 d, day 37): 37 days, 8 days inside day 45. '
    + 'Travel check for CHAIN-NY-004 (Bronx County, 86.2% of households without a car): Rerouted for travel: Eval hub 020 is 160 km away and 86.2% of households in this tract have no vehicle, so the note uses the logged 37-day route through Eval hub 017 (1 km).',
  caregiverNote: 'Caregiver note (template) for CHAIN-NY-004: 3 steps, last on 2027-01-14, deadline 2027-01-22; travel flag ok.',
  assembled: 'Assembled the 45-Day Pathway & Bottleneck Brief with traced paths, equity and the caregiver note.',
};
const handoffText = (approved: boolean, rungs: number) =>
  approved ? `Approved ${rungs} fix(es). Replay: nothing was sent to Track 1.` : 'Not approved. Nothing was sent to Track 1.';
const briefText = (approved: boolean, rungs: number) =>
  'Network audit brief (synthetic provider and referral data). ' + S.bottleneck + ' Flat waitlist sort: ' + S.flat + ' '
  + `Fixes tested: try 1: eval_slots at Eval hub 016 cleared 0 of 7 (does_not_fix_clock); try 2: e_referral at Coordinator 012 cleared 7 of 7 (fund_first). `
  + 'On-time share goes from 41% to 100% across 4 coordinator switches. ' + S.equity + ' Offer tele-assessment and transport support for long trips. '
  + (approved ? `Approved ${rungs} fix(es) in this replay; nothing was sent to Track 1. ` : 'Not approved; nothing sent. ')
  + S.pathway + ' Caregiver note in English and Spanish (template): step 1 intake call by 2026-12-15; step 2 evaluation by 2026-12-29; '
  + 'step 3 ifsp meeting and services by 2027-01-14; 45-day deadline 2027-01-22.';
const briefDocument = (approved: boolean, rungs: number) =>
  `# 45-Day Pathway & Bottleneck Brief\n\n${briefText(approved, rungs)}\n\n`
  + '## Traced breach: CHAIN-NY-004 (72 days, 27 past day 45, breached at hop 3)\n\n'
  + '| Hop | From | To | Channel | Wait (days) | Day on clock | Days left of 45 |\n|---|---|---|---|---|---|---|\n'
  + '| 1 | Clinic 004 | Coordinator 012 | paper fax | 12 | 12 | 33 |\n'
  + '| 2 | Coordinator 012 | Eval hub 016 | paper fax | 21 | 33 | 12 |\n'
  + '| 3 | Eval hub 016 | Eval hub 020 | paper fax | 24 | 57 | -12 |\n'
  + '| 4 | Eval hub 020 | Vendor 029 | e-referral | 15 | 72 | -27 |\n\n'
  + '## Compliant pathway: 37 days (8 inside day 45)\n\n'
  + '| Hop | From | To | Channel | Wait (days) | Day on clock | Days left of 45 |\n|---|---|---|---|---|---|---|\n'
  + '| 1 | Clinic 001 | Coordinator 009 | e-referral | 7 | 7 | 38 |\n'
  + '| 2 | Coordinator 009 | Eval hub 017 | e-referral | 14 | 21 | 24 |\n'
  + '| 3 | Eval hub 017 | Vendor 027 | e-referral | 16 | 37 | 8 |\n\n'
  + 'Rerouted for travel: Eval hub 020 is 160 km away and 86.2% of households in this tract have no vehicle, so the note uses the logged 37-day route through Eval hub 017 (1 km).\n\n'
  + '## Hub intervention\nSwitch to e-referral at Coordinator 012: 7 of 7 late children cleared, 194 child-days past day 45 removed.\n\n'
  + '## Equity audit and travel guardrail\n' + S.equity + '\n\n'
  + '## Caregiver action note (template)\n\n### English\n\nStep 1. Intake call, by Tuesday, December 15, 2026. Step 2. Evaluation, by Tuesday, December 29, 2026. '
  + 'Step 3. IFSP meeting and services, by Thursday, January 14, 2027. 45-day deadline Friday, January 22, 2027.\n\n'
  + '### Español\n\nPaso 1. Llamada de admisión, a más tardar el martes 15 de diciembre de 2026. Paso 2. Evaluación, a más tardar el martes 29 de diciembre de 2026. '
  + 'Paso 3. Reunión del IFSP y servicios, a más tardar el jueves 14 de enero de 2027. Fecha límite de 45 días: viernes 22 de enero de 2027.\n\n'
  + '_Provider, agency and referral rows are 100% synthetic (SYN-PROV-*, SYN-PARTC-*). Census tract data is real ACS; NSCH screening rates are modeled at state level only._';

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
    message: 'Approve: switch to e-referral at Coordinator 012 (7 of 7 late children cleared, 194 child-days) and send the network patch to Track 1?',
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
      equity: { over_60_km: 5, avg_km_to_eval: 165, over_60_km_low_car_tract: 2,
        recommendation: 'Offer tele-assessment or a mobile evaluation visit, plus transport support, for children with long trips.' },
    } } },
];

/** After approval_gate the real workflow always runs handoff -> pathway_builder -> caregiver_note_writer
 * -> brief_prep -> brief_writer -> brief_assembler, whether approved or declined; only the wording differs. */
export const replayAfterDecision = (approved: boolean, rungs: number, note: string): TimedEvent[] => [
  { delay: 300, ev: { type: 'approval_received', approved, rungs, note, approved_by: 'quality_lead' } },
  { delay: 400, ev: { type: 'node_started', node: 'handoff_to_track1' } },
  { delay: 800, ev: { type: 'node_completed', node: 'handoff_to_track1', iteration: 1, summary: handoffText(approved, rungs) } },
  { delay: 300, ev: { type: 'node_started', node: 'pathway_builder' } },
  { delay: 700, ev: { type: 'node_completed', node: 'pathway_builder', iteration: 1, summary: S.pathway } },
  { delay: 300, ev: { type: 'node_started', node: 'caregiver_note_writer' } },
  { delay: 600, ev: { type: 'node_completed', node: 'caregiver_note_writer', iteration: 1, summary: S.caregiverNote } },
  { delay: 300, ev: { type: 'node_started', node: 'brief_prep' } },
  { delay: 500, ev: { type: 'node_completed', node: 'brief_prep', iteration: 1 } },
  { delay: 300, ev: { type: 'node_started', node: 'brief_writer' } },
  { delay: 800, ev: { type: 'node_completed', node: 'brief_writer', iteration: 1, summary: briefText(approved, rungs) } },
  { delay: 200, ev: { type: 'brief', text: briefText(approved, rungs) } },
  { delay: 300, ev: { type: 'node_started', node: 'brief_assembler' } },
  { delay: 500, ev: { type: 'node_completed', node: 'brief_assembler', iteration: 1, summary: S.assembled } },
  { delay: 200, ev: { type: 'brief_document', markdown: briefDocument(approved, rungs) } },
  { delay: 200, ev: { type: 'run_completed', status: approved ? 'completed' : 'declined', result: {} } },
];
