import type { CandidatePathwayOption, ProviderNode, ReferralChain } from '../types';

export const IDEA_PART_C_NO_COST_EN =
  'Evaluation and service coordination are at no cost under IDEA Part C.';

export const IDEA_PART_C_NO_COST_ES =
  'La evaluación y la coordinación de servicios no tienen costo bajo IDEA Parte C.';

export const SPANISH_TRANSLATION_TAG =
  '[Spanish translation: machine-translated, pending review]';

const FALLBACK_RELAXED_TAG = 'Fallback route (filters relaxed)';

const DRIVE_WALK_ESTIMATE_NOTE_EN = 'Estimate unless driveSource/walkSource = google_maps_mcp';
const DRIVE_WALK_ESTIMATE_NOTE_ES = 'Estimación salvo que driveSource/walkSource = google_maps_mcp';

function isRealBridgeAssumptionR6(bridgeTag?: string): boolean {
  return Boolean(bridgeTag && bridgeTag.trim().length > 0 && bridgeTag !== FALLBACK_RELAXED_TAG);
}

/**
 * R6 / R6c rule: Never print synthetic provider names or city names next to a distance or provider ID.
 * Always format using provider_id + county_name + [Synthetic] only.
 */
export function formatProviderIdCounty(
  provider: Pick<ProviderNode, 'provider_id' | 'county_name'>
): string {
  const county = provider.county_name?.trim() || 'County listed in data';
  return `${provider.provider_id} (${county}) [Synthetic]`;
}

/**
 * Generates R6 + R6b + R6c + R4c + R3b compliant English & Spanish caregiver notes
 * plus the exportable Markdown coordinator brief.
 *
 * Strictly enforces:
 * - Zero occurrences of "free" / "gratuita" on evaluations or therapy; narrow 34 CFR 303.521
 *   sentence printed in EVERY note including age-out cases.
 * - Explicit `[Spanish translation: machine-translated, pending review]` header in ES and `.md`.
 * - Zero occurrences of "verified" / "verificados"; status reflects real flags and assumptions.
 * - Zero synthetic provider/city names next to distances or provider IDs (ID + county + [Synthetic] only).
 * - Plain-language negative headroom ("Exceeds 45 days by N" / "supera el límite de 45 días por N días").
 * - Maps MCP honesty: Transit always `(Estimate, not from Maps MCP)` / `(Estimación, no de Maps MCP)`;
 *   Walk/Drive `(Estimate unless driveSource/walkSource = google_maps_mcp)` unless live `google_maps_mcp`.
 * - `- Assumption: <bridgeTag>...` emitted ONLY when bridgeTag exists and is not `'Fallback route (filters relaxed)'`.
 * - Exported Markdown prominently states `100% synthetic data`.
 */
export function generateCaregiverNoteR6(
  chain: ReferralChain,
  option: CandidatePathwayOption,
  stateName: string
): { en: string; es: string; markdownBrief: string } {
  const clinicLabel = formatProviderIdCounty(option.clinic);
  const coordLabel = formatProviderIdCounty(option.coordinator);
  const evalLabel = formatProviderIdCounty(option.evalHub);
  const vendorLabel = formatProviderIdCounty(option.therapyVendor);

  const intakeDay = option.steps[0]?.cumulativeDays ?? option.timeline[1]?.dayOffset ?? 0;
  const evalDay = option.steps[1]?.cumulativeDays ?? option.timeline[2]?.dayOffset ?? 0;
  const intakeDate = option.timeline[1]?.calendarDate ?? `Day ${intakeDay}`;
  const evalDate = option.timeline[2]?.calendarDate ?? `Day ${evalDay}`;
  const ifspDate = option.timeline[3]?.calendarDate ?? `Day ${option.totalExpectedDays}`;

  const over45By = Math.max(0, option.totalExpectedDays - 45);
  const exceeds45 = option.headroomUnder45d < 0 || over45By > 0;
  const overDays = exceeds45 ? Math.max(over45By, Math.abs(option.headroomUnder45d)) : 0;

  const driveSourceEn =
    option.evalTravel.driveSource === 'google_maps_mcp' ? 'Maps MCP' : DRIVE_WALK_ESTIMATE_NOTE_EN;
  const walkSourceEn =
    option.evalTravel.walkSource === 'google_maps_mcp' ? 'Maps MCP' : DRIVE_WALK_ESTIMATE_NOTE_EN;
  const driveSourceEs =
    option.evalTravel.driveSource === 'google_maps_mcp' ? 'Maps MCP' : DRIVE_WALK_ESTIMATE_NOTE_ES;
  const walkSourceEs =
    option.evalTravel.walkSource === 'google_maps_mcp' ? 'Maps MCP' : DRIVE_WALK_ESTIMATE_NOTE_ES;

  const isLongTripLabel = option.evalTravel.recommendedModeLabel === 'Long trip: family transport needed';
  const isTeleMode = option.evalTravel.recommendedMode === 'tele_home_ei' && !isLongTripLabel;

  let travelLineEn: string;
  let travelLineEs: string;

  if (isTeleMode) {
    travelLineEn =
      'No car or long commute needed: your coordinator is requesting a Home-Based Evaluation or Video Tele-Assessment so your family has 0 minutes of travel.';
    travelLineEs =
      'No necesita auto ni viaje largo: su coordinador solicitará una Evaluación a Domicilio o Tele-Evaluación por video (0 minutos de viaje).';
  } else if (option.evalTravel.recommendedMode === 'public_transit') {
    const transitMins = option.evalTravel.transitMinutes;
    const transitMinEn =
      transitMins !== null
        ? `~${transitMins} min (Estimate, not from Maps MCP)`
        : 'timetable not available (Estimate, not from Maps MCP)';
    const transitMinEs =
      transitMins !== null
        ? `~${transitMins} min (Estimación, no de Maps MCP)`
        : 'horario no disponible (Estimación, no de Maps MCP)';

    if (isLongTripLabel) {
      travelLineEn = `Long trip: family transport needed (${option.evalTravel.distanceKm} km; ${option.evalTravel.transitModeLabel}, ${transitMinEn}) — ask whether Medicaid non-emergency transportation applies (confirm with the state program).`;
      travelLineEs = `Viaje largo: se requiere transporte familiar (${option.evalTravel.distanceKm} km; ${option.evalTravel.transitModeLabel}, ${transitMinEs}) — consulte si aplica el transporte no urgente de Medicaid (confirmar con el programa estatal).`;
    } else {
      travelLineEn = `Accessible by Public Transit (${option.evalTravel.transitModeLabel}, ${transitMinEn}; ${option.evalTravel.distanceKm} km) — ask whether Medicaid non-emergency transportation applies (confirm with the state program).`;
      travelLineEs = `Accesible en transporte público (${option.evalTravel.transitModeLabel}, ${transitMinEs}; ${option.evalTravel.distanceKm} km) — consulte si aplica el transporte no urgente de Medicaid (confirmar con el programa estatal).`;
    }
  } else if (option.evalTravel.recommendedMode === 'walk') {
    const walkMinText =
      option.evalTravel.walkMinutes !== null ? `~${option.evalTravel.walkMinutes} min` : 'short walk';
    travelLineEn = `Accessible on foot: ${option.evalTravel.distanceKm} km (${walkMinText} walk (${walkSourceEn})).`;
    travelLineEs = `Accesible a pie: ${option.evalTravel.distanceKm} km (${walkMinText} caminando (${walkSourceEs})).`;
  } else if (isLongTripLabel) {
    travelLineEn = `Long trip: family transport needed (${option.evalTravel.distanceKm} km, ~${option.evalTravel.driveMinutes} min drive (${driveSourceEn})) — ask whether Medicaid non-emergency transportation applies (confirm with the state program).`;
    travelLineEs = `Viaje largo: se requiere transporte familiar (${option.evalTravel.distanceKm} km, ~${option.evalTravel.driveMinutes} min en auto (${driveSourceEs})) — consulte si aplica el transporte no urgente de Medicaid (confirmar con el programa estatal).`;
  } else {
    travelLineEn = `Recommended travel: Drive (${option.evalTravel.distanceKm} km, ~${option.evalTravel.driveMinutes} min (${driveSourceEn})).`;
    travelLineEs = `Transporte recomendado: Auto (${option.evalTravel.distanceKm} km, ~${option.evalTravel.driveMinutes} min (${driveSourceEs})).`;
  }

  const deadlineTailEn = exceeds45
    ? `Exceeds 45 days by ${overDays}.`
    : `${option.headroomUnder45d} days ahead of the 45-day federal deadline.`;

  const deadlineTailEs = exceeds45
    ? `supera el límite de 45 días por ${overDays} días.`
    : `${option.headroomUnder45d} días antes del límite federal de 45 días.`;

  const medicaidStatusEn = option.medicaidVerified
    ? 'accepted (listed in provider data)'
    : 'to be confirmed';
  const languageStatusEn = option.bilingualVerified
    ? 'listed in provider data'
    : option.delayBreakdown.bridgeDelayDays > 0
      ? 'via interpreter (assumption)'
      : 'to be confirmed';
  const medicaidLangEn = `Medicaid ${medicaidStatusEn}; language support ${languageStatusEn}. Your coordinator will confirm.`;

  const medicaidStatusEs = option.medicaidVerified
    ? 'aceptado (figura en los datos del proveedor)'
    : 'por confirmar';
  const languageStatusEs = option.bilingualVerified
    ? 'figura en los datos del proveedor'
    : option.delayBreakdown.bridgeDelayDays > 0
      ? 'mediante intérprete (suposición)'
      : 'por confirmar';
  const medicaidLangEs = `Medicaid ${medicaidStatusEs}; apoyo lingüístico ${languageStatusEs}. Su coordinador lo confirmará.`;

  const enParts: string[] = [
    `Hello — here is your child's ${stateName} Early Intervention (IDEA Part C) plan for ${chain.concern_domain}:`,
    `1. Intake Confirmed (by ${intakeDate}, Day ${intakeDay}): ${coordLabel} is sending your referral electronically (no paper fax delays). ${medicaidLangEn}`,
    `2. Developmental Evaluation (by ${evalDate}, Day ${evalDay}): Scheduled with ${evalLabel}. ${travelLineEn}`,
    `3. Therapy & Family Service Plan (by ${ifspDate}, Day ${option.totalExpectedDays}): ${vendorLabel} will begin sessions — ${deadlineTailEn}`,
  ];
  if (chain.age_out_risk) {
    enParts.push(
      `Important timing note: Because your child is ${chain.child_age_months} months old, we prioritized this pathway so services start before age 3 (36 months).`
    );
  }
  enParts.push(IDEA_PART_C_NO_COST_EN);
  const en = enParts.join('\n\n');

  const esParts: string[] = [
    SPANISH_TRANSLATION_TAG,
    `Hola — aquí está el plan de Intervención Temprana de ${stateName} (IDEA Parte C) para su hijo/a (${chain.concern_domain}):`,
    `1. Registro Confirmado (para el ${intakeDate}, Día ${intakeDay}): ${coordLabel} enviará su referencia electrónicamente (sin retrasos por fax). ${medicaidLangEs}`,
    `2. Evaluación del Desarrollo (para el ${evalDate}, Día ${evalDay}): Programada con ${evalLabel}. ${travelLineEs}`,
    `3. Terapia y Plan Familiar IFSP (para el ${ifspDate}, Día ${option.totalExpectedDays}): ${vendorLabel} iniciará las sesiones — ${deadlineTailEs}`,
  ];
  if (chain.age_out_risk) {
    esParts.push(
      `Nota importante de tiempo: Como su hijo/a tiene ${chain.child_age_months} meses, dimos prioridad a esta ruta para iniciar los servicios antes de los 3 años (36 meses).`
    );
  }
  esParts.push(IDEA_PART_C_NO_COST_ES);
  const es = esParts.join('\n\n');

  const pathwaySectionHeading = exceeds45
    ? `Quickest Fallback Pathway (Exceeds 45 days by ${overDays})`
    : `Coordinator-Approved <=45-Day Provider Pathway (${option.badge})`;

  const ceilingSummary = exceeds45
    ? `Exceeds 45 days by ${overDays}`
    : `${option.headroomUnder45d}d under 45-day ceiling`;

  const bridgeAssumptionLine = isRealBridgeAssumptionR6(option.bridgeTag)
    ? `\n- Assumption: ${option.bridgeTag} - Not in the dataset; coordinator must confirm with the lead agency.${
        option.delayBreakdown.bridgeDelayDays > 0
          ? ` (+${option.delayBreakdown.bridgeDelayDays}d assumption buffer included)`
          : ''
      }`
    : '';

  const transitBriefLine =
    option.evalTravel.transitAvailable && option.evalTravel.transitMinutes !== null
      ? `${option.evalTravel.transitModeLabel} (~${option.evalTravel.transitMinutes} min (Estimate, not from Maps MCP))`
      : 'No direct public transit (Estimate, not from Maps MCP)';

  const walkBriefLine =
    option.evalTravel.walkMinutes !== null
      ? `${option.evalTravel.walkMinutes} min (${walkSourceEn})`
      : `Not walkable (>10 km) (${walkSourceEn})`;

  const driveBriefLine = `${option.evalTravel.distanceKm} km (~${option.evalTravel.driveMinutes} min (${driveSourceEn}))`;

  const netDaysSaved = Math.max(0, option.delayBreakdown.netDaysSaved);
  const hop1Wait = option.steps[0]?.waitDays ?? intakeDay;
  const hop2Wait = option.steps[1]?.waitDays ?? Math.max(0, evalDay - intakeDay);
  const hop3Wait = option.steps[2]?.waitDays ?? Math.max(0, option.totalExpectedDays - evalDay);

  const recommendedModeSummary =
    option.evalTravel.recommendedMode === 'drive' && !isLongTripLabel
      ? `${option.evalTravel.recommendedModeLabel} (${driveSourceEn})`
      : option.evalTravel.recommendedMode === 'walk'
        ? `${option.evalTravel.recommendedModeLabel} (${walkSourceEn})`
        : option.evalTravel.recommendedModeLabel;

  const markdownBrief = `# 45-Day Pathway & Bottleneck Brief — ${chain.case_chain_id} (${stateName})

> **Provenance Notice (100% synthetic data):** All provider records (\`SYN-PROV-*\`), lead agencies (\`SYN-PARTC-*\`), and referral chains are **100% synthetic data** (\`[Synthetic]\`) to protect real clinicians and families. Providers are identified by provider ID and county only (no synthetic city names). Census tract indicators are public US Census ACS; HRSA NSCH screening strata are Statewide-only. ${SPANISH_TRANSLATION_TAG}

## 1. Child Triage Profile
- **Case ID:** \`${chain.case_chain_id}\` · **County:** ${chain.county_name} · **Home Tract:** \`${chain.child_home_tract_geoid}\`
- **Age:** ${chain.child_age_months} months (${chain.months_until_36m_cliff} months until 36-month Part C cliff${chain.age_out_risk ? ' — **HIGH AGING-OUT RISK**' : ''})
- **Concern:** ${chain.concern_domain}
- **Observed Multi-Hop Wait / Delay:** ${chain.total_wait_days} days across ${chain.total_hops} hops (${chain.breached_45d ? `**BREACHED 45-DAY LIMIT by +${chain.days_over_45}d**` : 'Within 45d'})

## 2. ${pathwaySectionHeading}
- **Accessible Timeline (Modelled):** Intake by **${intakeDate}** (Day ${intakeDay}) → Evaluation by **${evalDate}** (Day ${evalDay}) → Initial IFSP by **${ifspDate}** (Day ${option.totalExpectedDays})
- **Modelled difference vs observed chain:** **${netDaysSaved} days** (route modelled from node medians; not observed; ${ceilingSummary})${bridgeAssumptionLine}
- **Recommended Access Mode:** **${recommendedModeSummary}**
  - Public Transit: ${transitBriefLine}
  - Walk: ${walkBriefLine}
  - Drive: ${driveBriefLine}
  - Mode rationale: ${option.evalTravel.whyNotDriving}
- **Coverage & Language:** Medicaid ${medicaidStatusEn}; language support ${languageStatusEn}; Part C enrolment ${option.partCVerified ? 'listed in provider data' : 'to be confirmed'}.

### Provider Sequence (ID + County Only · 100% synthetic data)
1. **Origin Clinic:** ${clinicLabel}
2. **Intake Coordinator:** ${coordLabel} — ${hop1Wait}d via \`ehr_electronic_portal\`
3. **Evaluation Hub:** ${evalLabel} — ${hop2Wait}d via \`ehr_electronic_portal\` (${option.evalTravel.distanceKm} km)
4. **Therapy Vendor:** ${vendorLabel} — ${hop3Wait}d via \`ehr_electronic_portal\` (${option.vendorTravel.distanceKm} km)

## 3. Caregiver Action Note (English)
${en}

## 4. Nota para la Familia (Español)
${es}
`;

  return { en, es, markdownBrief };
}
