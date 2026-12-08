import type { CoordinatorAuditRow } from '../types';

export const FAX_REDUCTION_FACTOR = 0.62;
export const FAX_MIN_WAIT_DAYS = 6;

export function scalePaperFaxWait(days: number): number {
  return Math.max(FAX_MIN_WAIT_DAYS, Math.round(days * FAX_REDUCTION_FACTOR));
}

export const MODELLED_COUNTERFACTUAL_RULE = `Modelled: paper_fax handoffs cut to ${Math.round(
  FAX_REDUCTION_FACTOR * 100
)}% (minimum ${FAX_MIN_WAIT_DAYS} days), re-referral bounces removed. Not observed.`;

export const VENDOR_DISTANCE_RANKING_RULE =
  'ranking rule (Lead, 12-08): longer vendor trips cost more';

export const DEFAULT_STATUTORY_LIMIT_DAYS = 45;
export const DEFAULT_PART_C_AGE_OUT_MONTHS = 36;
export const AGE_OUT_WARNING_LEAD_MONTHS = 6;
export const ASSUMED_SCA_TARGET_DAYS = 30;

export const HOP_MEDIAN_FLOORS = {
  intake: 4,
  eval: 8,
  therapy: 5,
} as const;

export function formatModelledTotalLine(days: number, bridgeDelayDays = 0): string {
  const bridgeNote = bridgeDelayDays > 0 ? `, +${bridgeDelayDays}d bridge assumption` : '';
  return `Modelled total: ${days} days (node medians, floors ${HOP_MEDIAN_FLOORS.intake}/${HOP_MEDIAN_FLOORS.eval}/${HOP_MEDIAN_FLOORS.therapy}${bridgeNote})`;
}

export function formatObservedEdgeEstimateLine(observedDays: number | null): string {
  if (observedDays === null) {
    return 'Observed-edge estimate: not computable from the edge data (mean of observed e-portal waits; not computable for NY-013..016, 021..025)';
  }
  return `Observed-edge estimate: ${observedDays} days (mean of observed e-portal waits; not computable for NY-013..016, 021..025)`;
}

export function rankCoordinatorsByModelledImpact(rows: CoordinatorAuditRow[]): CoordinatorAuditRow[] {
  return [...rows].sort(
    (a, b) =>
      b.counterfactual_child_days_saved - a.counterfactual_child_days_saved ||
      b.counterfactual_rescued_episodes - a.counterfactual_rescued_episodes
  );
}
