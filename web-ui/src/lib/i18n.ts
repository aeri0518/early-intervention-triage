/**
 * Lightweight zero-dependency UI localization helper (EN / ES / ZH) for NY multilingual
 * IDEA Part C coordinators. Non-English strings carry an explicit machine-translation notice.
 */

export type UiLang = 'en' | 'es' | 'zh';

export const UI_LANG_OPTIONS: { code: UiLang; label: string; short: string }[] = [
  { code: 'en', label: 'English', short: 'EN' },
  { code: 'es', label: 'Español (machine-translated)', short: 'ES' },
  { code: 'zh', label: '中文 (machine-translated)', short: '中文' },
];

export interface UiCopy {
  track1Tab: string;
  track2Tab: string;
  caseloadTitle: string;
  syntheticChip: string;
  clockKpi: string;
  accessKpi: string;
  eligibilityKpi: string;
  priorityKpi: string;
  medicaidFilter: string;
  bilingualFilter: string;
  teleEvalFilter: string;
  viewDetails: string;
  approvePathway: string;
  approved: string;
  unlockNotePrompt: string;
  agentSidebarTitle: string;
  agentCollapse: string;
  agentExpand: string;
  agentPlaceholder: string;
  loadMockTrace: string;
  loadErrorTrace: string;
  postOutputHeading: string;
  translationCaveat: string | null;
}

export const UI_COPY: Record<UiLang, UiCopy> = {
  en: {
    track1Tab: 'Track 1: Caseload & Match',
    track2Tab: 'Track 2: Top Efforts & Audit',
    caseloadTitle: 'Prioritized Caseload',
    syntheticChip: '100% synthetic data',
    clockKpi: '45-Day Clock',
    accessKpi: 'Recommended Access',
    eligibilityKpi: 'Medicaid & Language',
    priorityKpi: 'Priority & No-Car',
    medicaidFilter: 'Medicaid',
    bilingualFilter: 'Bilingual',
    teleEvalFilter: 'Tele-Eval / Home EI',
    viewDetails: 'View Details',
    approvePathway: 'Approve',
    approved: 'Approved',
    unlockNotePrompt: 'Approve a pathway to unlock Caregiver Note & Export Brief (.md)',
    agentSidebarTitle: 'ADK Agent + Maps MCP',
    agentCollapse: 'Hide Agent',
    agentExpand: 'Agent',
    agentPlaceholder: 'Ask ADK agent about this child, distance, or fax hub...',
    loadMockTrace: 'Load Mock Trace',
    loadErrorTrace: 'Test Error Row',
    postOutputHeading: 'Post-output audit: not used in routing',
    translationCaveat: null,
  },
  es: {
    track1Tab: 'Pista 1: Casos y Emparejamiento',
    track2Tab: 'Pista 2: Auditoría de Red',
    caseloadTitle: 'Lista Priorizada',
    syntheticChip: '100% synthetic data',
    clockKpi: 'Límite de 45 Días',
    accessKpi: 'Acceso Recomendado',
    eligibilityKpi: 'Medicaid e Idioma',
    priorityKpi: 'Prioridad y Sin Auto',
    medicaidFilter: 'Medicaid',
    bilingualFilter: 'Bilingüe',
    teleEvalFilter: 'Tele-Eval / Hogar',
    viewDetails: 'Ver Detalles',
    approvePathway: 'Aprobar',
    approved: 'Aprobado',
    unlockNotePrompt: 'Apruebe una ruta para desbloquear la Nota Familiar y Exportar (.md)',
    agentSidebarTitle: 'Agente ADK + Maps MCP',
    agentCollapse: 'Ocultar',
    agentExpand: 'Agente',
    agentPlaceholder: 'Pregunte al agente ADK sobre este caso o demoras...',
    loadMockTrace: 'Cargar Traza Mock',
    loadErrorTrace: 'Probar Error',
    postOutputHeading: 'Post-output audit: not used in routing',
    translationCaveat: 'UI translation: machine-translated, pending review',
  },
  zh: {
    track1Tab: '赛道 1：个案优先级与匹配',
    track2Tab: '赛道 2：网络瓶颈与 Top Efforts',
    caseloadTitle: '个案优先级队列',
    syntheticChip: '100% synthetic data',
    clockKpi: '45天法定计时',
    accessKpi: '建议出行/评估方式',
    eligibilityKpi: 'Medicaid 与双语',
    priorityKpi: '优先级与无车率',
    medicaidFilter: 'Medicaid',
    bilingualFilter: '双语需求',
    teleEvalFilter: '远程/上门评估',
    viewDetails: '点击查看详情',
    approvePathway: '确认派单',
    approved: '已确认',
    unlockNotePrompt: '请先点击 Approve 确认路径，再解锁照护者通知与导出简报 (.md)',
    agentSidebarTitle: 'ADK 智能体 + Maps MCP',
    agentCollapse: '收起',
    agentExpand: '智能体',
    agentPlaceholder: '向 ADK 智能体提问此个案路径、距离或瓶颈...',
    loadMockTrace: '加载 Mock 工具轨迹',
    loadErrorTrace: '测试错误事件',
    postOutputHeading: 'Post-output audit: not used in routing',
    translationCaveat: '界面译文：机器翻译，待复核 (machine-translated, pending review)',
  },
};

export function getUiCopy(lang: UiLang): UiCopy {
  return UI_COPY[lang] ?? UI_COPY.en;
}
