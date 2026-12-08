import type {
  AccessTimelineMilestone,
  CandidatePathwayOption,
  CasePriorityAssessment,
  DelayBreakdown,
  MatchingPreferences,
  MatchingResult,
  MapsRouteMetric,
  PriorityTier,
  ProviderNode,
  QuickestFixRecommendation,
  ReferralChain,
  StateBundle,
  TransportMode,
} from '../types';

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)) * 10) / 10;
}

export function cleanOrgName(name: string): string {
  return name.replace(/\s*\[Synthetic\]\s*/gi, '').trim();
}

export function addDaysFormatted(isoDate: string, days: number): string {
  const base = isoDate ? new Date(`${isoDate}T12:00:00`) : new Date();
  if (Number.isNaN(base.getTime())) {
    return `Day +${days}`;
  }
  const d = new Date(base.getTime() + days * 86400000);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export const FALLBACK_RELAXED_TAG = 'Fallback route (filters relaxed)';

export function isRealBridgeAssumption(bridgeTag?: string): boolean {
  return Boolean(bridgeTag && bridgeTag !== FALLBACK_RELAXED_TAG);
}

export const TRANSPORT_ASSUMPTIONS = {
  urbanRoadFactor: 1.28,
  ruralRoadFactor: 1.22,
  urbanDriveKmh: 21,
  ruralDriveKmh: 68,
  walkKmh: 4.8,
  walkMaxKm: 10,
  urbanTransitKmh: 16,
  urbanTransitWaitMin: 7,
  ruralTransitKmh: 26,
  ruralTransitWaitMin: 18,
  urbanTransitMaxKm: 28,
  ruralTransitMaxKm: 18,
  summary:
    'urban drive 21 km/h, rural 68 km/h, walk 4.8 km/h, transit 16 km/h + 7 min, transit viable up to 28 km urban / 18 km rural',
  footnote: 'Assumed speeds; replace with Maps MCP DRIVE/WALK when the live agent supplies them.',
} as const;

/**
 * Multi-modal travel estimation (Public Transit, Walk, Drive, Tele-Assessment / Home EI).
 * - Baseline uses assumed urban vs. rural road/transit speed factors (`TRANSPORT_ASSUMPTIONS`).
 * - Live Maps Grounding Lite / Maps Experience agent tools (`compute_routes` at https://mapstools.googleapis.com/mcp)
 *   supplies DRIVE and WALK only (requires enabled API + API key or OAuth; never returns public-transit times).
 * - Public transit stays a local estimate labelled `Estimate (not from Maps MCP)`.
 */
export function estimateTravelMetric(
  straightKm: number,
  countyName: string,
  noVehiclePct: number,
  liveOverride?: { distanceKm?: number; driveMinutes?: number; walkMinutes?: number },
  teleAssessmentOk: boolean = true
): MapsRouteMetric {
  const isUrban = countyName.toLowerCase().includes('bronx');
  const roadFactor = isUrban ? TRANSPORT_ASSUMPTIONS.urbanRoadFactor : TRANSPORT_ASSUMPTIONS.ruralRoadFactor;
  const hasLiveDist = typeof liveOverride?.distanceKm === 'number' && Number.isFinite(liveOverride.distanceKm);
  const hasLiveDrive = typeof liveOverride?.driveMinutes === 'number' && Number.isFinite(liveOverride.driveMinutes);
  const hasLiveWalk = typeof liveOverride?.walkMinutes === 'number' && Number.isFinite(liveOverride.walkMinutes);

  const roadKm = hasLiveDist
    ? Math.round(liveOverride!.distanceKm! * 10) / 10
    : Math.round(straightKm * roadFactor * 10) / 10;

  const avgDriveSpeedKmh = isUrban ? TRANSPORT_ASSUMPTIONS.urbanDriveKmh : TRANSPORT_ASSUMPTIONS.ruralDriveKmh;
  const driveMinutes = hasLiveDrive
    ? Math.round(liveOverride!.driveMinutes!)
    : Math.max(4, Math.round((roadKm / avgDriveSpeedKmh) * 60));

  const walkMinutes = hasLiveWalk
    ? Math.round(liveOverride!.walkMinutes!)
    : roadKm <= TRANSPORT_ASSUMPTIONS.walkMaxKm
      ? Math.max(3, Math.round((roadKm / TRANSPORT_ASSUMPTIONS.walkKmh) * 60))
      : null;

  // Public Transit local estimate (never from Maps MCP):
  // - Bronx: viable up to 28 km
  // - Rural Upstate NY (St. Lawrence / Delaware): viable up to 18 km
  const transitAvailable = isUrban
    ? roadKm <= TRANSPORT_ASSUMPTIONS.urbanTransitMaxKm
    : roadKm <= TRANSPORT_ASSUMPTIONS.ruralTransitMaxKm;
  const transitMinutes = transitAvailable
    ? isUrban
      ? Math.max(
          8,
          Math.round((roadKm / TRANSPORT_ASSUMPTIONS.urbanTransitKmh) * 60 + TRANSPORT_ASSUMPTIONS.urbanTransitWaitMin)
        )
      : Math.max(
          20,
          Math.round((roadKm / TRANSPORT_ASSUMPTIONS.ruralTransitKmh) * 60 + TRANSPORT_ASSUMPTIONS.ruralTransitWaitMin)
        )
    : null;

  const transitModeLabel = isUrban
    ? 'MTA Bus / Subway'
    : transitAvailable
      ? 'County Bus / Paratransit (Limited)'
      : 'No Direct Public Transit';

  // Decide when driving is NOT the best way!
  let recommendedMode: TransportMode = 'drive';
  let recommendedModeLabel = `Drive (~${driveMinutes} min)`;
  let whyNotDriving = `Personal vehicle (~${driveMinutes} min) is practical in this low zero-vehicle tract (${noVehiclePct}%).`;

  if (walkMinutes !== null && walkMinutes <= 18) {
    recommendedMode = 'walk';
    recommendedModeLabel = `Walk (${walkMinutes} min)`;
    whyNotDriving = `Only ${roadKm} km away (${walkMinutes} min walk) — walking avoids parking/car barriers for families (${noVehiclePct}% zero-vehicle tract).`;
  } else if (isUrban && transitAvailable && transitMinutes !== null && (noVehiclePct >= 25 || roadKm <= 15)) {
    recommendedMode = 'public_transit';
    recommendedModeLabel = `Public Transit · ${transitModeLabel} (~${transitMinutes} min, Estimate (not from Maps MCP))`;
    whyNotDriving = `Driving is not ideal here: ${noVehiclePct}% of households in this Bronx tract have no vehicle, plus urban traffic/parking friction — MTA Public Transit (~${transitMinutes} min, Estimate (not from Maps MCP)) is more practical; ask whether Medicaid non-emergency transportation applies (confirm with the state program).`;
  } else if ((noVehiclePct >= 15 && roadKm > 15) || roadKm > 35) {
    if (teleAssessmentOk) {
      recommendedMode = 'tele_home_ei';
      recommendedModeLabel = 'Tele-Assessment / Home-Based EI (0 min travel)';
      whyNotDriving = `Driving ${roadKm} km (~${driveMinutes} min each way) is a major drop-off risk${
        noVehiclePct >= 15 ? ` with ${noVehiclePct}% zero-vehicle households` : ' in rural terrain'
      } and ${transitAvailable ? 'rural bus headways are sparse' : 'no direct public transit exists'} — Tele-Assessment or Home-Based EI removes travel delay completely.`;
    } else if (transitAvailable && transitMinutes !== null) {
      recommendedMode = 'public_transit';
      recommendedModeLabel = 'Long trip: family transport needed';
      whyNotDriving = `Tele-Eval is turned off: long trip (${roadKm} km; ~${transitMinutes} min ${transitModeLabel}, Estimate (not from Maps MCP)) — ask whether Medicaid non-emergency transportation applies (confirm with the state program).`;
    } else {
      recommendedMode = 'drive';
      recommendedModeLabel = 'Long trip: family transport needed';
      whyNotDriving = `Tele-Eval is turned off and no direct public transit covers ${roadKm} km (~${driveMinutes} min drive each way) — ask whether Medicaid non-emergency transportation applies (confirm with the state program).`;
    }
  } else if (transitAvailable && transitMinutes !== null && noVehiclePct >= 20) {
    recommendedMode = 'public_transit';
    recommendedModeLabel = `Public Transit · ${transitModeLabel} (~${transitMinutes} min, Estimate (not from Maps MCP))`;
    whyNotDriving = `High zero-vehicle rate (${noVehiclePct}%) makes driving unreliable — coordinate ${transitModeLabel} (~${transitMinutes} min, Estimate (not from Maps MCP)) or ask whether Medicaid non-emergency transportation applies (confirm with the state program).`;
  }

  let transitNote = whyNotDriving;
  if (recommendedMode === 'tele_home_ei' && isUrban) {
    transitNote = `Far cross-county evaluation hub (${roadKm} km) — switch to Tele-Assessment or Home-Based EI rather than forcing a long transit/car trip.`;
  }

  const driveSource: 'google_maps_mcp' | 'haversine_estimate' = hasLiveDrive
    ? 'google_maps_mcp'
    : 'haversine_estimate';
  const walkSource: 'google_maps_mcp' | 'haversine_estimate' = hasLiveWalk
    ? 'google_maps_mcp'
    : 'haversine_estimate';
  const source: 'google_maps_mcp' | 'haversine_estimate' =
    driveSource === 'google_maps_mcp' && walkSource === 'google_maps_mcp'
      ? 'google_maps_mcp'
      : 'haversine_estimate';

  return {
    distanceKm: roadKm,
    driveMinutes,
    walkMinutes,
    transitAvailable,
    transitMinutes,
    transitModeLabel,
    recommendedMode,
    recommendedModeLabel,
    whyNotDriving,
    driveSource,
    walkSource,
    source,
    transitNote,
    distanceSource: hasLiveDist ? 'google_maps_mcp' : 'haversine_estimate',
    distanceMethodLabel: hasLiveDist
      ? 'Maps distance'
      : `straight-line x${roadFactor} (${isUrban ? 'Bronx' : 'elsewhere'}), estimate`,
  };
}

/**
 * Computes transparent operational/clinical priority for every child in the coordinator's caseload.
 * STRICT RULE: Never touches `audit_*` demographic columns.
 */
export function computeCasePriority(chain: ReferralChain): CasePriorityAssessment {
  let score = 0;
  const reasons: string[] = [];

  if (chain.child_age_months >= 30) {
    const urgencyPts = Math.min(32, 22 + (chain.child_age_months - 30) * 3);
    score += urgencyPts;
    reasons.push(`Aging-out cliff (${chain.months_until_36m_cliff}m to 36m)`);
  } else if (chain.child_age_months >= 24) {
    score += 10;
  }

  if (chain.breached_45d) {
    const breachPts = Math.min(40, 26 + Math.round(chain.days_over_45 * 0.5));
    score += breachPts;
    reasons.push(`Breached 45d (+${chain.days_over_45}d over)`);
  } else if (chain.total_wait_days >= 35) {
    score += 20;
    reasons.push(`Near 45d cliff (${45 - chain.total_wait_days}d left)`);
  } else {
    score += Math.round((chain.total_wait_days / 45) * 12);
  }

  if (chain.had_bounce) {
    score += 10;
    reasons.push('Re-referral bounce');
  }
  if (chain.fax_hops > 0) {
    score += Math.min(6, chain.fax_hops * 3);
    reasons.push(`${chain.fax_hops} paper-fax hop${chain.fax_hops > 1 ? 's' : ''}`);
  }

  if (chain.tract_no_vehicle_pct >= 50) {
    score += 12;
    reasons.push(`${chain.tract_no_vehicle_pct}% zero-vehicle tract`);
  } else if (chain.tract_no_vehicle_pct >= 20) {
    score += 7;
    reasons.push(`${chain.tract_no_vehicle_pct}% no-vehicle`);
  }

  score = Math.min(100, Math.max(5, score));

  let tier: PriorityTier = 'On Track';
  if (score >= 62 || (chain.age_out_risk && chain.breached_45d)) {
    tier = 'P1 Critical';
  } else if (score >= 42 || chain.breached_45d || chain.age_out_risk) {
    tier = 'P2 Urgent';
  } else if (score >= 25 || chain.fax_hops > 0) {
    tier = 'P3 Watch';
  }

  const statutoryLabel = chain.breached_45d
    ? `BREACHED · ${chain.total_wait_days}d (+${chain.days_over_45}d)`
    : `${chain.total_wait_days}d / 45d (${45 - chain.total_wait_days}d left)`;

  return { score, tier, reasons: reasons.slice(0, 3), statutoryLabel };
}

function buildOptionObject(params: {
  chain: ReferralChain;
  cl: ProviderNode;
  co: ProviderNode;
  ev: ProviderNode;
  vn: ProviderNode;
  prefs: MatchingPreferences;
  faxEdgeSet: Set<string>;
  eportalPairWaits: Map<string, number[]>;
  eportalIncomingWaits: Map<string, number[]>;
  bridgeDelayDays: number;
  isFallbackBridge: boolean;
  bridgeTag?: string;
  liveMapsOverride?: { providerId?: string; distanceKm?: number; driveMinutes?: number; walkMinutes?: number };
}): Omit<CandidatePathwayOption, 'rank' | 'badge'> {
  const {
    chain,
    cl,
    co,
    ev,
    vn,
    prefs,
    faxEdgeSet,
    eportalPairWaits,
    eportalIncomingWaits,
    bridgeDelayDays,
    isFallbackBridge,
    bridgeTag,
    liveMapsOverride,
  } = params;

  const hop1d = Math.max(4, co.median_internal_wait_days);
  const hop2d = Math.max(8, ev.median_internal_wait_days) + bridgeDelayDays;
  const hop3d = Math.max(5, vn.median_internal_wait_days);
  const totalDays = hop1d + hop2d + hop3d;

  const homeLat = chain.tract_lat;
  const homeLon = chain.tract_lon;
  const clinicStraightKm = haversineKm(homeLat, homeLon, cl.latitude, cl.longitude);
  const evalStraightKm = haversineKm(homeLat, homeLon, ev.latitude, ev.longitude);
  const vendorStraightKm = haversineKm(homeLat, homeLon, vn.latitude, vn.longitude);
  const coordStraightKm = haversineKm(homeLat, homeLon, co.latitude, co.longitude);

  const clinicTravel = estimateTravelMetric(
    clinicStraightKm,
    chain.county_name,
    chain.tract_no_vehicle_pct,
    undefined,
    prefs.teleAssessmentOk
  );
  const coordTravel = estimateTravelMetric(
    coordStraightKm,
    chain.county_name,
    chain.tract_no_vehicle_pct,
    undefined,
    prefs.teleAssessmentOk
  );

  const evalOverride =
    liveMapsOverride && liveMapsOverride.providerId === ev.provider_id ? liveMapsOverride : undefined;

  // Check whether unmodified travel would have needed Tele-Eval (long car trip) before applying teleAssessmentOk
  const rawEvalCheck = estimateTravelMetric(
    evalStraightKm,
    chain.county_name,
    chain.tract_no_vehicle_pct,
    evalOverride,
    true
  );
  const evalTravel = estimateTravelMetric(
    evalStraightKm,
    chain.county_name,
    chain.tract_no_vehicle_pct,
    evalOverride,
    prefs.teleAssessmentOk
  );
  const vendorTravel = estimateTravelMetric(
    vendorStraightKm,
    chain.county_name,
    chain.tract_no_vehicle_pct,
    undefined,
    prefs.teleAssessmentOk
  );

  const maxFamilyKm = Math.round(Math.max(evalTravel.distanceKm, vendorTravel.distanceKm) * 10) / 10;
  // zeroVehicleGuardrail is true ONLY when a long car trip exists without viable walk/public_transit
  const zeroVehicleGuardrail =
    rawEvalCheck.recommendedMode === 'tele_home_ei' ||
    (evalTravel.recommendedMode !== 'walk' &&
      evalTravel.recommendedMode !== 'public_transit' &&
      ((chain.tract_no_vehicle_pct >= 15 && maxFamilyKm > 15) || maxFamilyKm > 35));

  const avoidsFax = !faxEdgeSet.has(`${co.provider_id}->${ev.provider_id}`);

  const clockScore = Math.max(0, Math.min(100, ((45 - totalDays) / 30) * 100));
  // Ranking rule (Lead, 12-08): longer vendor trips cost more. Added on top of the family-travel penalty.
  const distPenalty =
    (evalTravel.recommendedMode === 'walk' || evalTravel.recommendedMode === 'public_transit'
      ? Math.min(25, maxFamilyKm * 0.8)
      : prefs.teleAssessmentOk
        ? Math.min(45, maxFamilyKm * 0.14)
        : Math.min(100, maxFamilyKm * 0.55)) + Math.min(30, vendorTravel.distanceKm * 0.05);
  const distScore = Math.max(12, 100 - distPenalty);
  const reliabilityScore =
    (avoidsFax ? 60 : 25) +
    (ev.bilingual_services_listed && vn.bilingual_services_listed ? 25 : 8) +
    (ev.active_waitlist_count < 35 ? 15 : 5) -
    (isFallbackBridge ? 12 : 0);

  let matchScore: number;
  if (prefs.weightPreset === 'fastest') {
    matchScore = Math.round(clockScore * 0.65 + reliabilityScore * 0.2 + distScore * 0.15);
  } else if (prefs.weightPreset === 'closest') {
    matchScore = Math.round(distScore * 0.6 + clockScore * 0.25 + reliabilityScore * 0.15);
  } else {
    matchScore = Math.round(clockScore * 0.45 + distScore * 0.3 + reliabilityScore * 0.25);
  }
  matchScore = Math.max(10, Math.min(99, matchScore));

  const daysSavedVsCurrent = chain.total_wait_days - totalDays;

  const clinicKm = clinicTravel.distanceKm;
  const coordKm = coordTravel.distanceKm;
  const evalKm = evalTravel.distanceKm;
  const vendKm = vendorTravel.distanceKm;

  const meanOf = (arr?: number[]): number | null =>
    arr && arr.length > 0 ? arr.reduce((sum, v) => sum + v, 0) / arr.length : null;

  const resolveHopEdge = (
    fromId: string,
    toId: string
  ): { edgeStatus: 'observed' | 'assumed'; observedMeanWaitDays: number | null } => {
    const pairArr = eportalPairWaits.get(`${fromId}->${toId}`);
    if (pairArr && pairArr.length > 0) {
      return { edgeStatus: 'observed', observedMeanWaitDays: meanOf(pairArr) };
    }
    return { edgeStatus: 'assumed', observedMeanWaitDays: meanOf(eportalIncomingWaits.get(toId)) };
  };

  const hop1Edge = resolveHopEdge(cl.provider_id, co.provider_id);
  const hop2Edge = resolveHopEdge(co.provider_id, ev.provider_id);
  const hop3Edge = resolveHopEdge(ev.provider_id, vn.provider_id);

  const totalWithoutAssumptionDays =
    hop1Edge.observedMeanWaitDays !== null &&
    hop2Edge.observedMeanWaitDays !== null &&
    hop3Edge.observedMeanWaitDays !== null
      ? Math.round(
          (hop1Edge.observedMeanWaitDays +
            hop2Edge.observedMeanWaitDays +
            hop3Edge.observedMeanWaitDays) *
            10
        ) / 10
      : null;

  const hop1Far = clinicKm > 50 || coordKm > 50;
  const hop2Far = evalKm > 50;
  const hop3Far = vendKm > 50;

  const timeline: AccessTimelineMilestone[] = [
    {
      stepNumber: 0,
      label: 'Referral Triggered',
      providerId: cl.provider_id,
      providerName: cleanOrgName(cl.name),
      dayOffset: 0,
      calendarDate: addDaysFormatted(chain.referral_date, 0),
      waitAddedDays: 0,
      channel: 'ehr_electronic_portal',
      distanceLabel: `Clinic ${clinicKm} km`,
      farForZeroVehicle: clinicKm > 50,
      status: 'start',
      detail: `Pediatric screen for ${chain.concern_domain} (${chain.child_age_months}m toddler).`,
    },
    {
      stepNumber: 1,
      label: 'Electronic Intake & Benefits Cleared',
      providerId: co.provider_id,
      providerName: cleanOrgName(co.name),
      dayOffset: hop1d,
      calendarDate: addDaysFormatted(chain.referral_date, hop1d),
      waitAddedDays: hop1d,
      channel: 'ehr_electronic_portal',
      edgeStatus: hop1Edge.edgeStatus,
      distanceLabel: `Clinic ${clinicKm} km · Coord ${coordKm} km`,
      farForZeroVehicle: hop1Far,
      status: 'intake',
      detail: `Modelled e-portal packet checking listed Medicaid & language flags.`,
    },
    {
      stepNumber: 2,
      label: 'Accessible Developmental Evaluation',
      providerId: ev.provider_id,
      providerName: cleanOrgName(ev.name),
      dayOffset: hop1d + hop2d,
      calendarDate: addDaysFormatted(chain.referral_date, hop1d + hop2d),
      waitAddedDays: hop2d,
      channel: 'ehr_electronic_portal',
      edgeStatus: hop2Edge.edgeStatus,
      distanceLabel: `Eval Hub ${evalKm} km`,
      farForZeroVehicle: hop2Far,
      status: 'eval_access',
      detail: `Access mode: ${evalTravel.recommendedModeLabel}${
        bridgeTag ? ` · Bridge: ${bridgeTag}` : ''
      }.`,
    },
    {
      stepNumber: 3,
      label: 'Initial IFSP Signed & Therapy Begins',
      providerId: vn.provider_id,
      providerName: cleanOrgName(vn.name),
      dayOffset: totalDays,
      calendarDate: addDaysFormatted(chain.referral_date, totalDays),
      waitAddedDays: hop3d,
      channel: 'ehr_electronic_portal',
      edgeStatus: hop3Edge.edgeStatus,
      distanceLabel: `Vendor ${vendKm} km`,
      farForZeroVehicle: hop3Far,
      status: 'ifsp_start',
      detail:
        totalDays <= 45
          ? `Delivered ${45 - totalDays} days ahead of the 45-day IDEA Part C statutory ceiling.`
          : `Exceeds 45 days by ${totalDays - 45} — Supervisor Expedite Override (assumption: confirm with lead agency).`,
    },
  ];

  const delayBreakdown: DelayBreakdown = {
    currentTotalDays: chain.total_wait_days,
    currentOverdueDays: chain.days_over_45,
    currentHopDelays: chain.hops.map((h) => ({
      hop: h.hop_sequence,
      providerId: h.target_id,
      providerName: cleanOrgName(h.target_name),
      channel: h.transmission_channel,
      waitDays: h.handoff_wait_days,
      cumulativeDays: h.cumulative_wait_days,
      reason: h.handoff_reason,
      dropoffPct: h.dropoff_rate_pct,
      isBounce: h.handoff_reason.startsWith('Re-Referral Bounce'),
      isFax: h.transmission_channel === 'paper_fax',
    })),
    matchedTotalDays: totalDays,
    intakeQueueDays: hop1d,
    evalQueueDays: Math.max(8, ev.median_internal_wait_days),
    therapyQueueDays: hop3d,
    bridgeDelayDays,
    netDaysSaved: Math.max(0, daysSavedVsCurrent),
    within45dCeiling: totalDays <= 45,
  };

  const whyRecommended: string[] = [];
  whyRecommended.push(
    totalDays <= 45
      ? `Accessible by Day ${totalDays} (${addDaysFormatted(chain.referral_date, totalDays)}) — ${
          45 - totalDays
        }d under the 45-day federal limit${
          daysSavedVsCurrent > 0 ? `, modelled ${daysSavedVsCurrent}d shorter than the observed chain` : ''
        }.`
      : `Quickest available fallback (${totalDays}d; Exceeds 45 days by ${totalDays - 45}) — modelled ${Math.max(
          0,
          daysSavedVsCurrent
        )}d shorter than the observed chain; Supervisor Expedite Override (assumption).`
  );
  whyRecommended.push(`Best Access Mode: ${evalTravel.recommendedModeLabel} (${evalTravel.whyNotDriving})`);
  if (ev.accepts_medicaid && vn.accepts_medicaid && co.accepts_medicaid) {
    whyRecommended.push('Medicaid and Part C enrolment listed in the data.');
  }
  if (ev.bilingual_services_listed && vn.bilingual_services_listed) {
    whyRecommended.push('Bilingual services listed at both Eval Hub and Therapy Vendor.');
  } else if (bridgeTag) {
    whyRecommended.push(
      `Imperfect-match bridge applied: ${bridgeTag}${
        bridgeDelayDays > 0
          ? ` (+${bridgeDelayDays}d assumption buffer included in timeline)`
          : isRealBridgeAssumption(bridgeTag)
            ? ' (assumption)'
            : ''
      }.`
    );
  }
  if (avoidsFax) {
    whyRecommended.push('Bypasses historically bouncing paper-fax links via direct electronic portal.');
  }

  let tradeoffNote = 'Balanced access timeline, multi-modal travel, and credential fit.';
  if (isFallbackBridge && bridgeTag) {
    tradeoffNote = `Quickest pragmatic fix when no perfect match exists (${bridgeTag}).`;
  } else if (evalTravel.recommendedMode === 'public_transit') {
    tradeoffNote = `Best transit-accessible route (${evalTravel.transitModeLabel} ~${evalTravel.transitMinutes}m) — no car required.`;
  } else if (evalTravel.recommendedMode === 'walk') {
    tradeoffNote = `Walkable neighborhood access (${evalTravel.walkMinutes} min walk) — zero transportation barrier.`;
  } else if (zeroVehicleGuardrail) {
    tradeoffNote = prefs.teleAssessmentOk
      ? 'Fastest ≤45d clinical slot, paired with Tele-Assessment / Home-Based EI to bypass long distance.'
      : 'Long trip: family transport needed (Tele-Eval turned off).';
  } else if (totalDays <= 21) {
    tradeoffNote = 'Fastest clinical turnaround — ideal for children approaching the 36-month aging-out cliff.';
  }

  return {
    id: `${co.provider_id}__${ev.provider_id}__${vn.provider_id}${isFallbackBridge ? '__bridge' : ''}`,
    matchScore,
    isFallbackBridge,
    bridgeTag,
    totalExpectedDays: totalDays,
    totalWithoutAssumptionDays,
    hasAssumedHop:
      hop1Edge.edgeStatus === 'assumed' ||
      hop2Edge.edgeStatus === 'assumed' ||
      hop3Edge.edgeStatus === 'assumed',
    assumedHopCount: [hop1Edge, hop2Edge, hop3Edge].filter((e) => e.edgeStatus === 'assumed').length,
    roadDistanceMethodLabel: evalTravel.distanceMethodLabel,
    headroomUnder45d: 45 - totalDays,
    daysSavedVsCurrent,
    clinicKm,
    coordKm,
    clinicStraightKm,
    vendorStraightKm,
    evalHubKm: evalKm,
    vendorKm: vendKm,
    maxFamilyTravelKm: maxFamilyKm,
    evalTravel,
    vendorTravel,
    zeroVehicleGuardrail,
    teleAssessmentRecommended: zeroVehicleGuardrail && prefs.teleAssessmentOk,
    avoidsHistoricalFaxBounce: avoidsFax,
    medicaidVerified: co.accepts_medicaid && ev.accepts_medicaid && vn.accepts_medicaid,
    bilingualVerified: ev.bilingual_services_listed && vn.bilingual_services_listed,
    partCVerified: ev.part_c_vendor_enrolled && vn.part_c_vendor_enrolled,
    clinic: cl,
    coordinator: co,
    evalHub: ev,
    therapyVendor: vn,
    steps: [
      {
        hop: 1,
        from: cl,
        to: co,
        channel: 'ehr_electronic_portal',
        edgeStatus: hop1Edge.edgeStatus,
        observedMeanWaitDays: hop1Edge.observedMeanWaitDays,
        waitDays: hop1d,
        cumulativeDays: hop1d,
        action: 'Electronic Part C intake packet + Medicaid/language pre-check',
        fromDistanceFromHomeKm: clinicKm,
        distanceFromHomeKm: coordKm,
        farForZeroVehicle: hop1Far,
      },
      {
        hop: 2,
        from: co,
        to: ev,
        channel: 'ehr_electronic_portal',
        edgeStatus: hop2Edge.edgeStatus,
        observedMeanWaitDays: hop2Edge.observedMeanWaitDays,
        waitDays: hop2d,
        cumulativeDays: hop1d + hop2d,
        action: `Evaluation via ${evalTravel.recommendedModeLabel}`,
        fromDistanceFromHomeKm: coordKm,
        distanceFromHomeKm: evalKm,
        farForZeroVehicle: hop2Far,
      },
      {
        hop: 3,
        from: ev,
        to: vn,
        channel: 'ehr_electronic_portal',
        edgeStatus: hop3Edge.edgeStatus,
        observedMeanWaitDays: hop3Edge.observedMeanWaitDays,
        waitDays: hop3d,
        cumulativeDays: totalDays,
        action: `Initial IFSP sign-off & therapy start (${vendorTravel.recommendedModeLabel})`,
        fromDistanceFromHomeKm: evalKm,
        distanceFromHomeKm: vendKm,
        farForZeroVehicle: hop3Far,
      },
    ],
    timeline,
    delayBreakdown,
    whyRecommended,
    tradeoffNote,
  };
}

/**
 * Dynamically matches the best <=45-day provider pathways for ANY child in the state,
 * AND always generates an Agent "Quickest Fix" recommendation even when no perfect method exists!
 */
export function matchProviderPathways(
  chain: ReferralChain,
  stateData: StateBundle,
  prefs: MatchingPreferences,
  liveMapsOverride?: { providerId?: string; distanceKm?: number; driveMinutes?: number; walkMinutes?: number }
): MatchingResult {
  const providers = stateData.providers;
  const clinics = providers.filter((p) => p.node_role === 'Screening_Pediatric_Clinic');
  const coords = providers.filter((p) => p.node_role === 'Part_C_Intake_Coordinator');
  const evalHubs = providers.filter((p) => p.node_role === 'Multidisciplinary_Eval_Hub');
  const vendors = providers.filter((p) => p.node_role === 'EI_Therapy_Vendor');

  const faxEdgeSet = new Set<string>();
  const eportalPairWaits = new Map<string, number[]>();
  const eportalIncomingWaits = new Map<string, number[]>();
  for (const c of stateData.chains) {
    for (const h of c.hops) {
      if (h.transmission_channel === 'paper_fax') {
        faxEdgeSet.add(`${h.source_id}->${h.target_id}`);
      } else if (h.transmission_channel === 'ehr_electronic_portal') {
        const pairKey = `${h.source_id}->${h.target_id}`;
        const existingPair = eportalPairWaits.get(pairKey);
        if (existingPair) {
          existingPair.push(h.handoff_wait_days);
        } else {
          eportalPairWaits.set(pairKey, [h.handoff_wait_days]);
        }
        const existingTarget = eportalIncomingWaits.get(h.target_id);
        if (existingTarget) {
          existingTarget.push(h.handoff_wait_days);
        } else {
          eportalIncomingWaits.set(h.target_id, [h.handoff_wait_days]);
        }
      }
    }
  }

  const evalAndVendors = [...evalHubs, ...vendors];
  const nonMedicaidExcluded = prefs.requireMedicaid
    ? evalAndVendors.filter((p) => !p.accepts_medicaid).length
    : 0;
  const nonBilingualExcluded = prefs.requireBilingual
    ? evalAndVendors.filter((p) => !p.bilingual_services_listed).length
    : 0;
  const notPartCEnrolledExcluded = evalAndVendors.filter((p) => !p.part_c_vendor_enrolled).length;

  const homeLat = chain.tract_lat;
  const homeLon = chain.tract_lon;

  const originClinic = providers.find((p) => p.provider_id === chain.origin_clinic_id);
  const nearestClinics = [...clinics]
    .sort(
      (a, b) =>
        haversineKm(homeLat, homeLon, a.latitude, a.longitude) -
        haversineKm(homeLat, homeLon, b.latitude, b.longitude)
    )
    .slice(0, 2);
  const candClinics = originClinic
    ? [originClinic, ...nearestClinics.filter((c) => c.provider_id !== originClinic.provider_id)].slice(0, 2)
    : nearestClinics;

  const eligibleCoords = coords.filter((co) => !prefs.requireMedicaid || co.accepts_medicaid);
  const eligibleEvals = evalHubs.filter(
    (ev) =>
      ev.part_c_vendor_enrolled &&
      (!prefs.requireMedicaid || ev.accepts_medicaid) &&
      (!prefs.requireBilingual || ev.bilingual_services_listed)
  );
  const eligibleVendors = vendors.filter(
    (vn) =>
      vn.part_c_vendor_enrolled &&
      (!prefs.requireMedicaid || vn.accepts_medicaid) &&
      (!prefs.requireBilingual || vn.bilingual_services_listed)
  );

  const over45PairSet = new Set<string>();
  const teleOffHiddenPairSet = new Set<string>();
  const rawOptions: Omit<CandidatePathwayOption, 'rank' | 'badge'>[] = [];

  for (const cl of candClinics) {
    for (const co of eligibleCoords) {
      for (const ev of eligibleEvals) {
        for (const vn of eligibleVendors) {
          const pairKey = `${ev.provider_id}__${vn.provider_id}`;
          const hop1d = Math.max(4, co.median_internal_wait_days);
          const hop2d = Math.max(8, ev.median_internal_wait_days);
          const hop3d = Math.max(5, vn.median_internal_wait_days);
          const totalDays = hop1d + hop2d + hop3d;

          if (totalDays > 45) {
            over45PairSet.add(pairKey);
            continue;
          }

          const candidateOption = buildOptionObject({
            chain,
            cl,
            co,
            ev,
            vn,
            prefs,
            faxEdgeSet,
            eportalPairWaits,
            eportalIncomingWaits,
            bridgeDelayDays: 0,
            isFallbackBridge: false,
            liveMapsOverride,
          });

          // When coordinator disables Tele-Eval, hide only routes that needed long car travel (never hide Bronx MTA transit/walk)
          if (!prefs.teleAssessmentOk && candidateOption.zeroVehicleGuardrail) {
            teleOffHiddenPairSet.add(pairKey);
            continue;
          }

          rawOptions.push(candidateOption);
        }
      }
    }
  }
  const over45dExcluded = over45PairSet.size;
  const teleOffHiddenExcluded = teleOffHiddenPairSet.size;

  rawOptions.sort((a, b) => {
    if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
    if (a.totalExpectedDays !== b.totalExpectedDays) return a.totalExpectedDays - b.totalExpectedDays;
    return a.maxFamilyTravelKm - b.maxFamilyTravelKm;
  });

  const seenEvalVendor = new Set<string>();
  const diverse: CandidatePathwayOption[] = [];

  for (const opt of rawOptions) {
    const key = `${opt.evalHub.provider_id}__${opt.therapyVendor.provider_id}`;
    if (seenEvalVendor.has(key)) continue;
    seenEvalVendor.add(key);

    const rank = diverse.length + 1;
    let badge = `Option #${rank}`;
    if (rank === 1) badge = 'BEST OPTION';
    else if (opt.totalExpectedDays < diverse[0].totalExpectedDays) badge = 'FASTEST CLOCK';
    else if (opt.evalTravel.recommendedMode === 'public_transit') badge = 'BEST TRANSIT';
    else if (opt.evalHubKm < diverse[0].evalHubKm) badge = 'CLOSEST HUB';
    else if (opt.avoidsHistoricalFaxBounce) badge = 'ZERO FAX RISK';

    diverse.push({ ...opt, rank, badge });
    if (diverse.length >= 4) break;
  }

  // Ensure a closest / transit-friendly option appears in the top choices
  if (rawOptions.length > 0 && diverse.length >= 2) {
    const closest = [...rawOptions].sort((a, b) => a.evalHubKm - b.evalHubKm)[0];
    const alreadyIn = diverse.some((d) => d.evalHub.provider_id === closest.evalHub.provider_id);
    if (!alreadyIn) {
      diverse[diverse.length - 1] = {
        ...closest,
        rank: diverse.length,
        badge: closest.evalTravel.recommendedMode === 'public_transit' ? 'BEST TRANSIT' : 'CLOSEST HUB',
      };
    }
  }

  // If NO strict <=45d match exists (or if coordinator disabled Tele-Eval and everything has travel barriers),
  // ALWAYS synthesize a "Quickest Bridge Fix" (e.g. fastest Medicaid hub + Certified Medical Interpreter +2d)
  if (diverse.length === 0 && candClinics[0] && eligibleCoords[0]) {
    const fallbackEvals = evalHubs.filter((ev) => ev.part_c_vendor_enrolled && ev.accepts_medicaid);
    const fallbackVendors = vendors.filter((vn) => vn.part_c_vendor_enrolled && vn.accepts_medicaid);
    const fallbackCandidates: Omit<CandidatePathwayOption, 'rank' | 'badge'>[] = [];

    for (const ev of fallbackEvals) {
      for (const vn of fallbackVendors) {
        const needsInterpreter =
          prefs.requireBilingual && (!ev.bilingual_services_listed || !vn.bilingual_services_listed);
        const bridgeDelay = needsInterpreter ? 2 : 0;
        const candTotalDays =
          Math.max(4, eligibleCoords[0].median_internal_wait_days) +
          Math.max(8, ev.median_internal_wait_days) +
          bridgeDelay +
          Math.max(5, vn.median_internal_wait_days);
        const computedBridgeTag = needsInterpreter
          ? 'Certified Medical Interpreter Bridge (+2d)'
          : candTotalDays > 45
            ? 'Supervisor Expedite Override'
            : FALLBACK_RELAXED_TAG;

        fallbackCandidates.push(
          buildOptionObject({
            chain,
            cl: candClinics[0],
            co: eligibleCoords[0],
            ev,
            vn,
            prefs,
            faxEdgeSet,
            eportalPairWaits,
            eportalIncomingWaits,
            bridgeDelayDays: bridgeDelay,
            isFallbackBridge: true,
            bridgeTag: computedBridgeTag,
            liveMapsOverride,
          })
        );
      }
    }

    fallbackCandidates.sort((a, b) => a.totalExpectedDays - b.totalExpectedDays);
    if (fallbackCandidates[0]) {
      diverse.push({
        ...fallbackCandidates[0],
        rank: 1,
        badge: 'QUICKEST FIX',
      });
    }
  }

  // Synthesize the Agent's explicit Quickest Fix & Solution Recommendation
  const best = diverse[0] ?? null;
  let quickestFix: QuickestFixRecommendation;

  if (!best) {
    quickestFix = {
      status: 'fallback_bridge_fix',
      headline: 'No automated route found — Escalate to Regional Part C Lead Agency',
      whatIsImperfect: 'No enrolled Medicaid providers available under current filters.',
      agentSolutionSummary: prefs.teleAssessmentOk
        ? 'Request emergency out-of-network Single-Case Agreement (SCA) with home-based evaluation (target ~30 days (assumption)).'
        : 'Request emergency out-of-network Single-Case Agreement (SCA) (target ~30 days (assumption); Long trip: family transport needed).',
      quickestAccessDays: 30,
      isAssumedTargetDays: true,
      exceeds45ByDays: 0,
      hasAssumptions: true,
      delayCutDays: Math.max(0, chain.total_wait_days - 30),
      recommendedTransportMode: prefs.teleAssessmentOk ? 'tele_home_ei' : 'drive',
      recommendedTransportLabel: prefs.teleAssessmentOk
        ? 'Home-Based Emergency EI'
        : 'Long trip: family transport needed',
      actionSteps: [
        'Trigger Regional Part C Supervisor Single-Case Agreement (SCA) (assumption).',
        prefs.teleAssessmentOk
          ? 'Dispatch mobile evaluator to family home tract (target ~30 days (assumption)).'
          : 'Coordinate family travel or ask whether Medicaid non-emergency transportation applies (confirm with the state program) (target ~30 days (assumption)).',
      ],
      targetOption: null,
    };
  } else {
    const hasImperfection =
      best.isFallbackBridge ||
      best.zeroVehicleGuardrail ||
      !best.avoidsHistoricalFaxBounce ||
      best.totalExpectedDays > 45;

    const overBy = Math.max(0, best.totalExpectedDays - 45);
    const usesTransportAssumption = best.evalTravel.whyNotDriving.includes('Medicaid non-emergency transportation');

    if (!hasImperfection) {
      quickestFix = {
        status: 'perfect_match',
        headline: `Clean ≤45d Match Ready — Access in ${best.totalExpectedDays}d via ${best.evalTravel.recommendedModeLabel}`,
        whatIsImperfect: 'No hard constraint conflicts — Medicaid, Bilingual, 45d clock, and local access all clear cleanly.',
        agentSolutionSummary: `Route electronically through ${cleanOrgName(best.coordinator.name)} to ${cleanOrgName(
          best.evalHub.name
        )} (${best.evalTravel.recommendedModeLabel}). Modelled ${Math.max(
          0,
          best.daysSavedVsCurrent
        )}d shorter than the observed chain.`,
        quickestAccessDays: best.totalExpectedDays,
        isAssumedTargetDays: false,
        exceeds45ByDays: 0,
        hasAssumptions: usesTransportAssumption,
        delayCutDays: Math.max(0, best.daysSavedVsCurrent),
        recommendedTransportMode: best.evalTravel.recommendedMode,
        recommendedTransportLabel: best.evalTravel.recommendedModeLabel,
        actionSteps: [
          `Send e-portal intake packet to ${best.coordinator.provider_id} today (Day 0) — zero paper fax.`,
          `Book ${best.evalTravel.recommendedModeLabel} evaluation at ${best.evalHub.provider_id} by ${best.timeline[2].calendarDate}.`,
          `Lock IFSP & therapy slot at ${best.therapyVendor.provider_id} by ${best.timeline[3].calendarDate} (${best.headroomUnder45d}d headroom).`,
        ],
        targetOption: best,
      };
    } else {
      const imperfectReasons: string[] = [];
      if (best.zeroVehicleGuardrail) {
        imperfectReasons.push(
          `No local bilingual/Medicaid hub within safe car-free distance (${best.maxFamilyTravelKm} km; tract has ${chain.tract_no_vehicle_pct}% zero-vehicle households)`
        );
      }
      if (best.isFallbackBridge && best.bridgeTag) {
        imperfectReasons.push(
          !prefs.teleAssessmentOk
            ? `All in-person routes needed long car travel (Tele-Eval off) — bridged via ${best.bridgeTag}`
            : `Strict filters yielded 0 in-person matches — bridged via ${best.bridgeTag}`
        );
      }
      if (overBy > 0) {
        imperfectReasons.push(`Exceeds 45 days by ${overBy}`);
      }
      if (!best.avoidsHistoricalFaxBounce) {
        imperfectReasons.push('Coordinator→Eval link previously used paper_fax (override to e-portal required)');
      }

      quickestFix = {
        status: best.isFallbackBridge ? 'fallback_bridge_fix' : 'imperfect_quickest_fix',
        headline:
          overBy > 0
            ? `No ≤45d Match Under Filters — Quickest Fallback Takes ${best.totalExpectedDays}d (Exceeds 45 days by ${overBy})`
            : `No Perfect In-Person Match — Quickest Fix Clears 45d Clock in ${best.totalExpectedDays}d`,
        whatIsImperfect: imperfectReasons.join(' · ') + '.',
        agentSolutionSummary:
          best.zeroVehicleGuardrail && prefs.teleAssessmentOk
            ? `Do NOT force a ${best.evalTravel.driveMinutes}-min car trip. Book ${cleanOrgName(
                best.evalHub.name
              )} electronically for Day ${best.timeline[2].dayOffset} using Tele-Assessment or Home-Based EI dispatch (0 min family travel), modelled ${Math.max(
                0,
                best.daysSavedVsCurrent
              )}d shorter than the observed chain.`
            : `Use ${cleanOrgName(best.evalHub.name)} with ${best.bridgeTag ?? 'direct e-portal override'} to hit Day ${
                best.totalExpectedDays
              } access (${
                overBy > 0 ? `Exceeds 45 days by ${overBy}` : `${45 - best.totalExpectedDays}d under 45-day mandate`
              }; ask whether Medicaid non-emergency transportation applies (confirm with the state program)).`,
        quickestAccessDays: best.totalExpectedDays,
        isAssumedTargetDays: false,
        exceeds45ByDays: overBy,
        hasAssumptions: Boolean(
          isRealBridgeAssumption(best.bridgeTag) ||
            best.delayBreakdown.bridgeDelayDays > 0 ||
            overBy > 0 ||
            usesTransportAssumption
        ),
        delayCutDays: Math.max(0, best.daysSavedVsCurrent),
        recommendedTransportMode: best.evalTravel.recommendedMode,
        recommendedTransportLabel: best.evalTravel.recommendedModeLabel,
        actionSteps: [
          `Override paper_fax: transmit digital Part C packet to ${best.coordinator.provider_id} today (${best.timeline[0].calendarDate}).`,
          best.zeroVehicleGuardrail && prefs.teleAssessmentOk
            ? `Check "Tele-Assessment / Home-Based EI" on referral order for ${best.evalHub.provider_id} so family avoids ${best.evalTravel.distanceKm} km travel.`
            : `Arrange access to ${best.evalHub.provider_id} by ${best.timeline[2].calendarDate}; ask whether Medicaid non-emergency transportation applies (confirm with the state program).`,
          `Confirm Medicaid + bilingual therapy start at ${best.therapyVendor.provider_id} by ${best.timeline[3].calendarDate} (${
            best.headroomUnder45d >= 0
              ? `${best.headroomUnder45d}d under 45d ceiling`
              : `Exceeds 45 days by ${overBy} — Supervisor Expedite Override`
          }).`,
        ],
        targetOption: best,
      };
    }
  }

  return {
    options: diverse,
    quickestFix,
    excludedStats: {
      nonMedicaidExcluded,
      nonBilingualExcluded,
      notPartCEnrolledExcluded,
      over45dExcluded,
      teleOffHiddenExcluded,
    },
  };
}

export function generateCaregiverNote(
  chain: ReferralChain,
  option: CandidatePathwayOption,
  stateName: string
): { en: string; es: string; markdownBrief: string } {
  const evalName = cleanOrgName(option.evalHub.name);
  const vendorName = cleanOrgName(option.therapyVendor.name);
  const coordName = cleanOrgName(option.coordinator.name);

  const over45By = Math.max(0, option.totalExpectedDays - 45);
  let travelLineEn = `Recommended travel: ${option.evalTravel.recommendedModeLabel} (${option.evalTravel.distanceKm} km from your neighborhood).`;
  let travelLineEs = `Transporte recomendado: ${option.evalTravel.recommendedModeLabel} (${option.evalTravel.distanceKm} km de su vecindario).`;

  if (option.evalTravel.recommendedMode === 'tele_home_ei') {
    travelLineEn =
      'No car or long commute needed: your coordinator is requesting a free Home-Based Evaluation or Video Tele-Assessment so your family has 0 minutes of travel.';
    travelLineEs =
      'No necesita auto ni viaje largo: su coordinador solicitará una Evaluación a Domicilio o Tele-Evaluación por video gratuita (0 minutos de viaje).';
  } else if (option.evalTravel.recommendedMode === 'public_transit') {
    travelLineEn = `Accessible by Public Transit (${option.evalTravel.transitModeLabel}, ~${option.evalTravel.transitMinutes} min (Estimate, not from Maps MCP)) — ask whether Medicaid non-emergency transportation applies (confirm with the state program).`;
    travelLineEs = `Accesible en transporte público (${option.evalTravel.transitModeLabel}, ~${option.evalTravel.transitMinutes} min (Estimación, no de Maps MCP)) — consulte si aplica el transporte no urgente de Medicaid (confirmar con el programa estatal).`;
  } else if (option.evalTravel.recommendedModeLabel === 'Long trip: family transport needed') {
    travelLineEn = `Long trip: family transport needed (${option.evalTravel.distanceKm} km, ~${option.evalTravel.driveMinutes} min drive) — ask whether Medicaid non-emergency transportation applies (confirm with the state program).`;
    travelLineEs = `Viaje largo: se requiere transporte familiar (${option.evalTravel.distanceKm} km, ~${option.evalTravel.driveMinutes} min en auto) — consulte si aplica el transporte no urgente de Medicaid (confirmar con el programa estatal).`;
  }

  const deadlineTailEn =
    option.headroomUnder45d >= 0
      ? `${option.headroomUnder45d} days ahead of the 45-day federal deadline.`
      : `Exceeds 45 days by ${over45By}.`;
  const deadlineTailEs =
    option.headroomUnder45d >= 0
      ? `${option.headroomUnder45d} días antes del límite federal de 45 días.`
      : `supera el límite de 45 días por ${over45By} días.`;

  const medicaidLangEn = `Medicaid${
    option.bilingualVerified ? ' and language support are' : ' is'
  } listed in the provider data; your coordinator will confirm.`;
  const medicaidLangEs = `Medicaid${
    option.bilingualVerified ? ' y el apoyo bilingüe figuran' : ' figura'
  } en los datos del proveedor; su coordinador lo confirmará.`;

  const en = [
    `Hello — here is your child's ${stateName} Early Intervention (IDEA Part C) plan for ${chain.concern_domain}:`,
    `1. Intake Confirmed (by ${option.timeline[1].calendarDate}, Day ${option.steps[0].cumulativeDays}): ${coordName} is sending your referral electronically (no paper fax delays). ${medicaidLangEn}`,
    `2. Free Developmental Evaluation (by ${option.timeline[2].calendarDate}, Day ${option.steps[1].cumulativeDays}): Scheduled with ${evalName} [Synthetic]. ${travelLineEn}`,
    `3. Therapy & Family Service Plan (by ${option.timeline[3].calendarDate}, Day ${option.totalExpectedDays}): ${vendorName} [Synthetic] will begin sessions — ${deadlineTailEn}`,
    chain.age_out_risk
      ? `Important timing note: Because your child is ${chain.child_age_months} months old, we prioritized this pathway so services start well before age 3 (36 months).`
      : `There is no cost to your family for the evaluation or service coordination.`,
  ].join('\n\n');

  const es = [
    `Hola — aquí está el plan de Intervención Temprana de ${stateName} (IDEA Parte C) para su hijo/a (${chain.concern_domain}):`,
    `1. Registro Confirmado (para el ${option.timeline[1].calendarDate}, Día ${option.steps[0].cumulativeDays}): ${coordName} enviará su referencia electrónicamente (sin retrasos por fax). ${medicaidLangEs}`,
    `2. Evaluación Gratuita del Desarrollo (para el ${option.timeline[2].calendarDate}, Día ${option.steps[1].cumulativeDays}): Programada con ${evalName} [Synthetic]. ${travelLineEs}`,
    `3. Terapia y Plan Familiar IFSP (para el ${option.timeline[3].calendarDate}, Día ${option.totalExpectedDays}): ${vendorName} [Synthetic] iniciará las sesiones — ${deadlineTailEs}`,
    chain.age_out_risk
      ? `Nota importante: Como su hijo/a tiene ${chain.child_age_months} meses, dimos máxima prioridad para comenzar antes de los 3 años (36 meses).`
      : `La evaluación y la coordinación de servicios no tienen ningún costo para su familia.`,
  ].join('\n\n');

  const pathwaySectionHeading =
    over45By > 0
      ? `Quickest Fallback Pathway (Exceeds 45 days by ${over45By})`
      : `Coordinator-Approved <=45-Day Provider Pathway (${option.badge})`;
  const ceilingSummary =
    over45By > 0 ? `Exceeds 45 days by ${over45By}` : `${option.headroomUnder45d}d under 45-day ceiling`;
  const bridgeAssumptionLine = isRealBridgeAssumption(option.bridgeTag)
    ? `\n- **Assumption:** ${option.bridgeTag} - Not in the dataset; coordinator must confirm with the lead agency.`
    : '';
  const walkSourceNote =
    option.evalTravel.walkSource === 'google_maps_mcp'
      ? 'Maps MCP'
      : 'Estimate unless walkSource = google_maps_mcp';
  const driveSourceNote =
    option.evalTravel.driveSource === 'google_maps_mcp'
      ? 'Maps MCP'
      : 'Estimate unless driveSource = google_maps_mcp';

  const markdownBrief = `# 45-Day Pathway & Bottleneck Brief — ${chain.case_chain_id} (${stateName})

> **Provenance Notice:** All provider organizations (\`SYN-PROV-*\`), lead agencies (\`SYN-PARTC-*\`), and referral chains are **100% [Synthetic]** to protect real clinicians. Census tract demographics are public US Census ACS; NSCH screening strata are Statewide-only.

## 1. Child Triage Profile
- **Case ID:** \`${chain.case_chain_id}\` · **County:** ${chain.county_name} · **Home Tract:** \`${chain.child_home_tract_geoid}\`
- **Age:** ${chain.child_age_months} months (${chain.months_until_36m_cliff} months until 36-month Part C cliff${chain.age_out_risk ? ' — **HIGH AGING-OUT RISK**' : ''})
- **Concern:** ${chain.concern_domain}
- **Current Multi-Hop Wait / Delay:** ${chain.total_wait_days} days across ${chain.total_hops} hops (${chain.breached_45d ? `**BREACHED 45-DAY LIMIT by +${chain.days_over_45}d**` : 'Within 45d'})

## 2. ${pathwaySectionHeading}
- **Accessible Timeline:** Intake by **${option.timeline[1].calendarDate}** (Day ${option.steps[0].cumulativeDays}) → Evaluation by **${option.timeline[2].calendarDate}** (Day ${option.steps[1].cumulativeDays}) → Initial IFSP by **${option.timeline[3].calendarDate}** (Day ${option.totalExpectedDays})
- **Modelled difference vs observed chain:** **${option.delayBreakdown.netDaysSaved} days** (route modelled from node medians; not observed; ${ceilingSummary})${bridgeAssumptionLine}
- **Recommended Access Mode:** **${option.evalTravel.recommendedModeLabel}**
  - Public Transit: ${option.evalTravel.transitAvailable ? `${option.evalTravel.transitModeLabel} (~${option.evalTravel.transitMinutes} min (Estimate, not from Maps MCP))` : 'No direct public transit (Estimate, not from Maps MCP)'}
  - Walk: ${option.evalTravel.walkMinutes !== null ? `${option.evalTravel.walkMinutes} min (${walkSourceNote})` : `Not walkable (>10 km) (${walkSourceNote})`}
  - Drive: ${option.evalTravel.distanceKm} km (~${option.evalTravel.driveMinutes} min, ${driveSourceNote})
  - Why this mode: ${option.evalTravel.whyNotDriving}
- **Medicaid Listed in Data:** ${option.medicaidVerified ? 'Yes' : 'No'} · **Bilingual Listed in Data:** ${option.bilingualVerified ? 'Yes' : 'No'} · **Part C Enrolled in Data:** ${option.partCVerified ? 'Yes' : 'No'}

### Provider Sequence
- **Total with the assumption:** ${option.totalExpectedDays} days
- **Total without the assumption:** ${
    option.totalWithoutAssumptionDays !== null
      ? `${option.totalWithoutAssumptionDays} days`
      : 'not computable from the edge data'
  }
1. **Origin Clinic:** ${option.clinic.name} (\`${option.clinic.provider_id}\`) — Clinic ${option.clinicKm} km${
    option.clinicKm > 50 ? ' *(far for a zero-vehicle family)*' : ''
  }
2. **Intake Coordinator:** ${option.coordinator.name} (\`${option.coordinator.provider_id}\`) — ${
    option.steps[0].waitDays
  }d via \`ehr_electronic_portal (${option.steps[0].edgeStatus})\` · Clinic ${option.clinicKm} km / Coord ${
    option.coordKm
  } km${option.steps[0].farForZeroVehicle ? ' *(far for a zero-vehicle family)*' : ''}
3. **Evaluation Hub:** ${option.evalHub.name} (\`${option.evalHub.provider_id}\`) — ${
    option.steps[1].waitDays
  }d via \`ehr_electronic_portal (${option.steps[1].edgeStatus})\` · Eval Hub ${option.evalHubKm} km${
    option.steps[1].farForZeroVehicle ? ' *(far for a zero-vehicle family)*' : ''
  }
4. **Therapy Vendor:** ${option.therapyVendor.name} (\`${option.therapyVendor.provider_id}\`) — ${
    option.steps[2].waitDays
  }d via \`ehr_electronic_portal (${option.steps[2].edgeStatus})\` · Vendor ${option.vendorKm} km${
    option.steps[2].farForZeroVehicle ? ' *(far for a zero-vehicle family)*' : ''
  }

## 3. Caregiver Action Note (English)
${en}

## 4. Nota para la Familia (Español)
${es}
`;

  return { en, es, markdownBrief };
}
