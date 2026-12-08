export interface StateMeta {
  name: string;
  fips: string;
  note: string;
}

export interface StateKpis {
  tracts_count: number;
  children_under_5: number;
  care_nodes_count: number;
  bilingual_nodes_count: number;
  medicaid_nodes_count: number;
  referral_edges_count: number;
  total_chains: number;
  chains_3plus_hops: number;
  breached_45d_chains: number;
  episode_compliance_pct: number;
  regional_ifsp_min_pct: number;
  regional_ifsp_max_pct: number;
  zero_lep_tracts_count: number;
}

export interface AgencyRow {
  agency_id: string;
  state_code: string;
  served_counties: string;
  synthetic_agency_name: string;
  synthetic_office_address: string;
  reporting_fiscal_year: string;
  annual_referrals_received: number;
  evaluations_completed_count: number;
  initial_ifsp_within_45_days_count: number;
  ifsp_delayed_capacity_count: number;
  ifsp_delayed_family_count: number;
  intake_office_lat: number;
  intake_office_lon: number;
  data_provenance: string;
  timely_45d_pct: number;
}

export interface NschStratum {
  survey_stratum_id: string;
  state_code: string;
  state_name: string;
  geographic_level: string;
  survey_cycle: string;
  household_income_fpl_band: string;
  primary_home_language: string;
  sampled_children_9_35m: number;
  standardized_screening_rate_pct: number;
  followup_requested_pct: number;
  margin_of_error_pct: number;
  data_provenance: string;
}

export interface FlatWaitlistRow {
  provider_id: string;
  name: string;
  node_role: string;
  city: string;
  active_waitlist_count: number;
  median_internal_wait_days: number;
  accepts_medicaid: boolean;
  bilingual_services_listed: boolean;
}

export interface CoordinatorAuditRow {
  provider_id: string;
  name: string;
  city: string;
  county_name: string;
  active_waitlist_count: number;
  median_internal_wait_days: number;
  bilingual_services_listed: boolean;
  accepts_medicaid: boolean;
  routed_episodes: number;
  chains_3plus_hops: number;
  chains_over_45d: number;
  breach_rate_pct: number;
  fax_episodes: number;
  mean_episode_wait_d: number;
  counterfactual_rescued_episodes: number;
  counterfactual_child_days_saved: number;
  counterfactual_new_mean_wait_d: number;
}

export interface EquityAuditRow {
  ifsp_status: string;
  episodes: number;
  avg_tract_poverty_pct: number;
  avg_no_vehicle_pct: number;
  audit_black_pct: number;
  audit_hispanic_pct: number;
  audit_asian_pct: number;
  audit_indigenous_pct: number;
  audit_white_pct: number;
}

export interface ReferralHop {
  referral_event_id: string;
  hop_sequence: number;
  source_id: string;
  source_name: string;
  source_role: string;
  source_lat: number;
  source_lon: number;
  target_id: string;
  target_name: string;
  target_role: string;
  target_bilingual: boolean;
  target_medicaid: boolean;
  target_waitlist: number;
  target_internal_wait_d: number;
  target_lat: number;
  target_lon: number;
  transmission_channel: string;
  handoff_reason: string;
  handoff_wait_days: number;
  cumulative_wait_days: number;
  dropoff_rate_pct: number;
}

export interface ReferralChain {
  case_chain_id: string;
  child_home_tract_geoid: string;
  county_name: string;
  tract_poverty_pct: number;
  tract_no_vehicle_pct: number;
  tract_lat: number;
  tract_lon: number;
  child_age_months: number;
  age_out_risk: boolean;
  months_until_36m_cliff: number;
  concern_domain: string;
  receiving_agency_id: string;
  referral_date: string;
  total_hops: number;
  total_wait_days: number;
  breached_45d: boolean;
  days_over_45: number;
  fax_hops: number;
  had_bounce: boolean;
  intake_coordinator_id: string | null;
  origin_clinic_id: string | null;
  final_vendor_id: string | null;
  hops: ReferralHop[];
}

export interface ProviderNode {
  provider_id: string;
  name: string;
  address: string;
  city: string;
  county_name: string;
  census_tract_geoid: string;
  node_role:
    | 'Screening_Pediatric_Clinic'
    | 'Part_C_Intake_Coordinator'
    | 'Multidisciplinary_Eval_Hub'
    | 'EI_Therapy_Vendor'
    | string;
  specialty: string;
  part_c_vendor_enrolled: boolean;
  accepts_medicaid: boolean;
  bilingual_services_listed: boolean;
  monthly_slot_capacity: number;
  active_waitlist_count: number;
  median_internal_wait_days: number;
  latitude: number;
  longitude: number;
}

export interface OutreachTract {
  census_tract_geoid: string;
  county_name: string;
  children_under_5_count: number;
  poverty_pct: number;
  no_vehicle_pct: number;
  limited_english_rate_raw: number;
  km_to_bilingual_medicaid_eval: number;
  nearest_bilingual_eval_id: string | null;
  nearest_bilingual_eval_name: string | null;
  downstream_45d_ready: boolean;
  priority_score: number;
  latitude: number;
  longitude: number;
  post_audit_black_pct: number;
  post_audit_hispanic_pct: number;
  post_audit_white_pct: number;
}

export interface StateBundle {
  state_code: string;
  state_name: string;
  state_fips: string;
  state_note: string;
  kpis: StateKpis;
  agencies: AgencyRow[];
  nsch_strata: NschStratum[];
  flat_top_waitlist: FlatWaitlistRow[];
  coordinator_audit: CoordinatorAuditRow[];
  top_bounce_hub: CoordinatorAuditRow | null;
  equity_audit: EquityAuditRow[];
  spotlight_breach_chain_id: string;
  chains: ReferralChain[];
  providers: ProviderNode[];
  outreach_tracts: OutreachTract[];
}

export interface UiDataBundle {
  generated_from: string;
  statutory_limit_days: number;
  part_c_age_out_months: number;
  states_meta: Record<string, StateMeta>;
  states: Record<string, StateBundle>;
}

/* Coordinator Decision Engine Types */

export type PriorityTier = 'P1 Critical' | 'P2 Urgent' | 'P3 Watch' | 'On Track';

export interface CasePriorityAssessment {
  score: number; // 0-100, strictly operational/clinical (zero audit_* fields)
  tier: PriorityTier;
  reasons: string[];
  statutoryLabel: string;
}

export type WeightPreset = 'balanced' | 'fastest' | 'closest';

export interface MatchingPreferences {
  requireMedicaid: boolean;
  requireBilingual: boolean;
  teleAssessmentOk: boolean;
  weightPreset: WeightPreset;
}

export type TransportMode = 'public_transit' | 'walk' | 'tele_home_ei' | 'drive';

export interface MapsRouteMetric {
  distanceKm: number;
  driveMinutes: number;
  walkMinutes: number | null; // null if > 10 km
  transitAvailable: boolean;
  transitMinutes: number | null;
  transitModeLabel: string; // e.g., "MTA Bus / Subway" vs "Rural County Transit (Limited)"
  recommendedMode: TransportMode;
  recommendedModeLabel: string;
  whyNotDriving: string;
  distanceSource: 'google_maps_mcp' | 'haversine_estimate';
  distanceMethodLabel: string;
  driveSource: 'google_maps_mcp' | 'haversine_estimate';
  walkSource: 'google_maps_mcp' | 'haversine_estimate';
  source: 'google_maps_mcp' | 'haversine_estimate';
  transitNote: string;
}

export interface AccessTimelineMilestone {
  stepNumber: number;
  label: string;
  providerId: string;
  providerName: string;
  dayOffset: number;
  calendarDate: string; // e.g., "Jul 20, 2025"
  waitAddedDays: number;
  channel: string;
  edgeStatus?: 'observed' | 'assumed';
  distanceLabel?: string;
  farForZeroVehicle?: boolean;
  status: 'start' | 'intake' | 'eval_access' | 'ifsp_start';
  detail: string;
}

export interface DelayBreakdown {
  currentTotalDays: number;
  currentOverdueDays: number;
  currentHopDelays: {
    hop: number;
    providerId: string;
    providerName: string;
    channel: string;
    waitDays: number;
    cumulativeDays: number;
    reason: string;
    dropoffPct: number;
    isBounce: boolean;
    isFax: boolean;
  }[];
  matchedTotalDays: number;
  intakeQueueDays: number;
  evalQueueDays: number;
  therapyQueueDays: number;
  bridgeDelayDays: number; // e.g., +2d for certified interpreter booking if fallback needed
  netDaysSaved: number;
  within45dCeiling: boolean;
}

export interface CandidatePathwayStep {
  hop: number;
  from: ProviderNode;
  to: ProviderNode;
  channel: 'ehr_electronic_portal';
  edgeStatus: 'observed' | 'assumed';
  observedMeanWaitDays: number | null;
  waitDays: number;
  cumulativeDays: number;
  action: string;
  fromDistanceFromHomeKm: number;
  distanceFromHomeKm: number;
  farForZeroVehicle: boolean;
}

export interface CandidatePathwayOption {
  id: string;
  rank: number;
  badge: string;
  matchScore: number; // 0-100
  isFallbackBridge: boolean;
  bridgeTag?: string; // e.g. "Tele-Assessment Bridge" or "+2d Certified Interpreter"
  totalExpectedDays: number;
  totalWithoutAssumptionDays: number | null;
  hasAssumedHop: boolean;
  assumedHopCount: number;
  roadDistanceMethodLabel: string;
  headroomUnder45d: number;
  daysSavedVsCurrent: number;
  clinicKm: number;
  coordKm: number;
  clinicStraightKm: number;
  vendorStraightKm: number;
  evalHubKm: number;
  vendorKm: number;
  maxFamilyTravelKm: number;
  evalTravel: MapsRouteMetric;
  vendorTravel: MapsRouteMetric;
  zeroVehicleGuardrail: boolean;
  teleAssessmentRecommended: boolean;
  avoidsHistoricalFaxBounce: boolean;
  medicaidVerified: boolean;
  bilingualVerified: boolean;
  partCVerified: boolean;
  clinic: ProviderNode;
  coordinator: ProviderNode;
  evalHub: ProviderNode;
  therapyVendor: ProviderNode;
  steps: CandidatePathwayStep[];
  timeline: AccessTimelineMilestone[];
  delayBreakdown: DelayBreakdown;
  whyRecommended: string[];
  tradeoffNote: string;
}

export interface QuickestFixRecommendation {
  status: 'perfect_match' | 'imperfect_quickest_fix' | 'fallback_bridge_fix';
  headline: string;
  whatIsImperfect: string;
  agentSolutionSummary: string;
  quickestAccessDays: number;
  isAssumedTargetDays?: boolean;
  exceeds45ByDays?: number;
  hasAssumptions?: boolean;
  delayCutDays: number;
  recommendedTransportMode: TransportMode;
  recommendedTransportLabel: string;
  actionSteps: string[];
  targetOption: CandidatePathwayOption | null;
}

export interface MatchingResult {
  options: CandidatePathwayOption[];
  quickestFix: QuickestFixRecommendation;
  excludedStats: {
    nonMedicaidExcluded: number;
    nonBilingualExcluded: number;
    notPartCEnrolledExcluded: number;
    over45dExcluded: number;
    teleOffHiddenExcluded?: number;
  };
}

export interface CoordinatorDecision {
  caseChainId: string;
  optionId: string;
  optionSummary: string;
  expectedDays: number;
  evalHubName: string;
  therapyVendorName: string;
  teleAssessmentFlagged: boolean;
  recommendedAccessMode: string;
  decidedAt: string;
  note: string;
}

export interface AgentBriefJson {
  state_code?: string;
  diagnosed_breach_chain_id?: string;
  top_bounce_hub_id?: string;
  recommended_route?: {
    total_expected_days?: number;
    bilingual_verified?: boolean;
    medicaid_verified?: boolean;
    zero_vehicle_alert?: boolean;
    provider_sequence?: string[];
    maps_mcp_eval_drive_min?: number;
    maps_mcp_eval_walk_min?: number;
    maps_mcp_eval_distance_km?: number;
    recommended_transport_mode?: TransportMode;
  };
  counterfactual_fix?: {
    target_hub_id?: string;
    intervention?: string;
    rescued_episodes?: number;
    child_days_saved?: number;
  };
  caregiver_note?: {
    en?: string;
    es?: string;
  };
}
