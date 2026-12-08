# 45-Day Pathway & Bottleneck Brief

Network audit brief (synthetic provider and referral data). Causes: Coordinator 012, Coordinator 011, Coordinator 010, Coordinator 009. Symptoms: Eval hub 016, Eval hub 015, Eval hub 014, Eval hub 013. Flat waitlist sort: A flat waitlist sort ranks Eval hub 016 (81), Vendor 025 (80), Vendor 024 (72) first. Fixes tested: try 1: eval_slots at Eval hub 016 cleared 0 of 7 (does_not_fix_clock); try 2: e_referral at Coordinator 012 cleared 7 of 7 (fund_first). On-time share goes from 41% to 100% across 4 coordinator switches. Late versus on-time tracts: poverty 21.8% vs 23.9%, no car 32.3% vs 38.7%. After the fix, 5 of 7 children face trips over 60 km; 2 of them live in zero-vehicle-heavy tracts and are flagged for tele-assessment or mobile evaluation. Offer tele-assessment and transport support for long trips. Approved and sent to Track 1 as patch-052b6c4b. Traced breach CHAIN-NY-004: Clinic 004 → Coordinator 012 (paper fax, 12 d, day 12) → Eval hub 016 (paper fax, 21 d, day 33) → Eval hub 020 (paper fax, 24 d, day 57) → Vendor 029 (e-referral, 15 d, day 72): 72 days, 27 days past day 45. Compliant route for this child: Clinic 001 → Coordinator 009 (e-referral, 7 d, day 7) → Eval hub 017 (e-referral, 14 d, day 21) → Vendor 027 (e-referral, 16 d, day 37): 37 days, 8 days inside day 45. Travel check for CHAIN-NY-004 (Bronx County, 86.2% of households without a car): Rerouted for travel: Eval hub 020 is 160 km away and 86.2% of households in this tract have no vehicle, so the note uses the logged 37-day route through Eval hub 017 (1 km). Caregiver note in English and Spanish (template): step 1 intake call by 2026-12-15; step 2 evaluation by 2026-12-29; step 3 ifsp meeting and services by 2027-01-14; 45-day deadline 2027-01-22.

## Traced breach: CHAIN-NY-004 (72 days, 27 past day 45, breached at hop 3)

| Hop | From | To | Channel | Wait (days) | Day on clock | Days left of 45 |
|---|---|---|---|---|---|---|
| 1 | Clinic 004 | Coordinator 012 | paper fax | 12 | 12 | 33 |
| 2 | Coordinator 012 | Eval hub 016 | paper fax | 21 | 33 | 12 |
| 3 | Eval hub 016 | Eval hub 020 | paper fax | 24 | 57 | -12 |
| 4 | Eval hub 020 | Vendor 029 | e-referral | 15 | 72 | -27 |

## Compliant pathway: 37 days (8 inside day 45)

| Hop | From | To | Channel | Wait (days) | Day on clock | Days left of 45 |
|---|---|---|---|---|---|---|
| 1 | Clinic 001 | Coordinator 009 | e-referral | 7 | 7 | 38 |
| 2 | Coordinator 009 | Eval hub 017 | e-referral | 14 | 21 | 24 |
| 3 | Eval hub 017 | Vendor 027 | e-referral | 16 | 37 | 8 |

Rerouted for travel: Eval hub 020 is 160 km away and 86.2% of households in this tract have no vehicle, so the note uses the logged 37-day route through Eval hub 017 (1 km).

Route through the fixed coordinator, for children who live near its hub: Clinic 004 → Coordinator 012 (e-referral, 8 d, day 8) → Eval hub 020 (e-referral, 14 d, day 22) → Vendor 027 (e-referral, 15 d, day 37): 37 days, 8 days inside day 45.

## Hub intervention
Switch to e-referral at Coordinator 012: 7 of 7 late children cleared, 194 child-days past day 45 removed.

## Equity audit and travel guardrail
Late versus on-time tracts: poverty 21.8% vs 23.9%, no car 32.3% vs 38.7%. After the fix, 5 of 7 children face trips over 60 km; 2 of them live in zero-vehicle-heavy tracts and are flagged for tele-assessment or mobile evaluation.
Travel check for CHAIN-NY-004 (Bronx County, 86.2% of households without a car): Rerouted for travel: Eval hub 020 is 160 km away and 86.2% of households in this tract have no vehicle, so the note uses the logged 37-day route through Eval hub 017 (1 km).

## Caregiver action note (template)

### English

Your child's next steps (referral on Tuesday, December 8, 2026)
Early Intervention must finish the evaluation and the first family plan (IFSP) within 45 days, by Friday, January 22, 2027. This route usually takes 37 days.

Step 1. Intake call, by Tuesday, December 15, 2026: Your clinic sends the referral by e-referral to Canton Regional Part C Intake & Service Coordination Desk #09 [Synthetic], the Early Intervention intake coordinator. They should call you to set up the evaluation.
Step 2. Evaluation, by Tuesday, December 29, 2026: Your child is evaluated by Walton Developmental-Behavioral & Speech Evaluation Center #17 [Synthetic]. The coordinator sends your file by e-referral.
Step 3. IFSP meeting and services, by Thursday, January 14, 2027: You meet to write your child's plan (IFSP) and services are assigned to Canton Early Childhood Speech, Occupational & Physical Therapy Organization #27 [Synthetic].

The evaluation site lists Spanish-language services. You can ask for the evaluation in Spanish.
If a date passes and nobody has called you, call the coordinator and say your child was referred on Tuesday, December 8, 2026 and the 45-day deadline is Friday, January 22, 2027.

### Español

Próximos pasos para su hijo o hija (referido el martes 8 de diciembre de 2026)
Intervención Temprana debe terminar la evaluación y el primer plan familiar (IFSP) en 45 días, a más tardar el viernes 22 de enero de 2027. Esta ruta suele tomar 37 días.

Paso 1. Llamada de admisión, a más tardar el martes 15 de diciembre de 2026: Su clínica envía el referido por referido electrónico a Canton Regional Part C Intake & Service Coordination Desk #09 [Synthetic], la coordinación de Intervención Temprana. Deben llamarle para programar la evaluación.
Paso 2. Evaluación, a más tardar el martes 29 de diciembre de 2026: Walton Developmental-Behavioral & Speech Evaluation Center #17 [Synthetic] evalúa a su hijo o hija. La coordinación envía su expediente por referido electrónico.
Paso 3. Reunión del IFSP y servicios, a más tardar el jueves 14 de enero de 2027: Se reúnen para escribir el plan de su hijo o hija (IFSP) y se asignan los servicios a Canton Early Childhood Speech, Occupational & Physical Therapy Organization #27 [Synthetic].

El sitio de evaluación ofrece servicios en español. Puede pedir la evaluación en español.
Si pasa una fecha y nadie le ha llamado, llame a la coordinación y diga que su hijo o hija fue referido el martes 8 de diciembre de 2026 y que la fecha límite de 45 días es el viernes 22 de enero de 2027.

_Provider, agency and referral rows are 100% synthetic (SYN-PROV-*, SYN-PARTC-*). Census tract data is real ACS; NSCH screening rates are modeled at state level only._
