// Screen text for the triage workspace in EN / ES / ZH. ES and ZH are machine-translated;
// provider names, county names, concern names and numbers are data and stay as they are.
import type { UiLang } from '../lib/i18n';

export interface TriageText {
  subtitle: string;
  breached: (n: number) => string;
  aging: (n: number) => string;
  decided: (a: number, b: number) => string;
  synthetic: string;
  agents: string;
  agentsTitle: string;
  close: string;
  fullView: string;
  caveat: string | null;
  queue: string;
  sortedBy: string;
  searchPh: string;
  colScore: string; colCase: string; colAge: string; colClock: string;
  fAll: string; fNoCar: string;
  toCliff: (n: number) => string;
  defer: string; deferred: string; assign: string; assigned: string;
  banner: (x: string) => string;
  childLine: (age: number, county: string, concern: string) => string;
  tractLine: (g: string, pov: number, nov: number) => string;
  clock: string; day: (n: number) => string; over: (n: number) => string; left: (n: number) => string;
  referral: string; limit45: string; today: string;
  cliff: string; monthsLeft: (n: number) => string; ofMonths: (age: number) => string; birth: string; partCEnds: string;
  path: string; hops: (n: number, f: number) => string;
  roles: Record<string, string>; channels: Record<string, string>;
  bounced: string; dayN: (n: number) => string; now: string;
  evaluators: string; medicaid: string; spanish: string; tele: string;
  hProvider: string; hDrive: string; hBus: string; hWait: string; hTotal: string; hFit: string;
  noneMatch: string;
  tagBilingual: string; tagMedicaid: string; tagTele: string;
  foot: string;
  mapTitle: string;
  hours: string;
  tabMaps: string;
  tabAudit: string;
  mapsLink: string;
  mapsFull: string;
  mapsNote: string;
}

const EN: TriageText = {
  subtitle: 'Part C Triage · NY (FIPS 36)',
  breached: (n) => `${n} breached >45d`,
  aging: (n) => `${n} aging out ≤6m`,
  decided: (a, b) => `${a}/${b} decided`,
  synthetic: 'Synthetic data',
  agents: 'Agents',
  agentsTitle: 'Agents at work',
  close: 'Close',
  fullView: 'Full detail view',
  caveat: null,
  queue: 'Queue',
  sortedBy: 'sorted by priority score',
  searchPh: 'Case, county, tract…',
  colScore: 'Score', colCase: 'Case', colAge: 'Age', colClock: 'Clock',
  fAll: 'All', fNoCar: 'No-car',
  toCliff: (n) => `${n}m to cliff`,
  defer: 'Defer', deferred: 'Deferred ✓', assign: 'Assign & send referral', assigned: 'Assigned',
  banner: (x) => `Assigned to ${x}. Demo only: nothing was transmitted to any provider.`,
  childLine: (a, c, k) => `${a}-month-old · ${c} · ${k}`,
  tractLine: (g, p, v) => `Tract ${g} · poverty ${p}% · zero-vehicle ${v}%`,
  clock: '45-day clock', day: (n) => `Day ${n}`, over: (n) => `+${n}D OVER`, left: (n) => `${n}D LEFT`,
  referral: 'referral', limit45: '45d limit', today: 'today',
  cliff: 'Aging-out cliff', monthsLeft: (n) => `${n} MONTHS LEFT`, ofMonths: (a) => `${a} / 36 mo`, birth: 'birth', partCEnds: 'Part C ends',
  path: 'Referral path so far', hops: (n, f) => `${n} hops · ${f} fax`,
  roles: { Screening_Pediatric_Clinic: 'Pediatric clinic', Part_C_Intake_Coordinator: 'Intake coordinator', Multidisciplinary_Eval_Hub: 'Evaluation hub', EI_Therapy_Vendor: 'Therapy vendor' },
  channels: { paper_fax: 'fax', ehr_electronic_portal: 'e-portal', phone_voicemail: 'phone' },
  bounced: 'bounced', dayN: (n) => `day ${n}`, now: 'now',
  evaluators: 'Matched evaluators', medicaid: 'Medicaid', spanish: 'Spanish', tele: 'Tele-eval OK',
  hProvider: 'Provider', hDrive: 'Drive', hBus: 'Bus', hWait: 'Typical wait', hTotal: 'Modelled total', hFit: 'Fit',
  noneMatch: 'No evaluator passes these filters. Turn one off.',
  tagBilingual: 'Bilingual', tagMedicaid: 'Medicaid', tagTele: 'tele-eval',
  foot: 'Amber drive time = more than 90 minutes away; tele-eval is the realistic option. Drive and bus minutes are estimates from straight-line distance (assumed speeds). Typical wait is the provider\'s median internal wait in the synthetic data. Modelled total is the whole path under our routing rule, not an observed result. Ranking uses clock, age, Medicaid, language and distance only.',
  mapTitle: 'Map',
  hours: 'h',
  tabMaps: 'Maps agent (Google Maps)',
  tabAudit: 'Network audit agents',
  mapsLink: 'Google Maps route ↗',
  mapsFull: 'Open home → evaluator → therapy vendor in Google Maps ↗',
  mapsNote: 'Opens Google Maps in a new tab. Start = tract centre (not a home address); end = the synthetic provider\'s listed location. Google\'s time can differ from our estimate.',
};

const ES: TriageText = {
  subtitle: 'Triaje Parte C · NY (FIPS 36)',
  breached: (n) => `${n} pasaron de 45 d`,
  aging: (n) => `${n} salen de Parte C en ≤6 m`,
  decided: (a, b) => `${a}/${b} decididos`,
  synthetic: 'Datos sintéticos',
  agents: 'Agentes',
  agentsTitle: 'Agentes trabajando',
  close: 'Cerrar',
  fullView: 'Vista detallada',
  caveat: 'Interfaz traducida automáticamente. Los nombres y los datos se mantienen en inglés.',
  queue: 'Cola',
  sortedBy: 'ordenada por prioridad',
  searchPh: 'Caso, condado, sector…',
  colScore: 'Punt.', colCase: 'Caso', colAge: 'Edad', colClock: 'Reloj',
  fAll: 'Todos', fNoCar: 'Sin auto',
  toCliff: (n) => `${n} m para el límite`,
  defer: 'Aplazar', deferred: 'Aplazado ✓', assign: 'Asignar y enviar derivación', assigned: 'Asignado',
  banner: (x) => `Asignado a ${x}. Solo demostración: no se transmitió nada a ningún proveedor.`,
  childLine: (a, c, k) => `${a} meses · ${c} · ${k}`,
  tractLine: (g, p, v) => `Sector censal ${g} · pobreza ${p}% · sin vehículo ${v}%`,
  clock: 'Reloj de 45 días', day: (n) => `Día ${n}`, over: (n) => `+${n} D DE RETRASO`, left: (n) => `QUEDAN ${n} D`,
  referral: 'derivación', limit45: 'límite 45 d', today: 'hoy',
  cliff: 'Límite de edad', monthsLeft: (n) => `QUEDAN ${n} MESES`, ofMonths: (a) => `${a} / 36 meses`, birth: 'nacimiento', partCEnds: 'termina Parte C',
  path: 'Recorrido de la derivación', hops: (n, f) => `${n} traspasos · ${f} fax`,
  roles: { Screening_Pediatric_Clinic: 'Clínica pediátrica', Part_C_Intake_Coordinator: 'Coordinador de admisión', Multidisciplinary_Eval_Hub: 'Centro de evaluación', EI_Therapy_Vendor: 'Proveedor de terapia' },
  channels: { paper_fax: 'fax', ehr_electronic_portal: 'portal electrónico', phone_voicemail: 'teléfono' },
  bounced: 'rebotado', dayN: (n) => `día ${n}`, now: 'ahora',
  evaluators: 'Evaluadores sugeridos', medicaid: 'Medicaid', spanish: 'Español', tele: 'Tele-evaluación OK',
  hProvider: 'Proveedor', hDrive: 'Auto', hBus: 'Bus', hWait: 'Espera típica', hTotal: 'Total modelado', hFit: 'Ajuste',
  noneMatch: 'Ningún evaluador cumple estos filtros. Desactive uno.',
  tagBilingual: 'Bilingüe', tagMedicaid: 'Medicaid', tagTele: 'tele-evaluación',
  foot: 'Tiempo de auto en ámbar = a más de 90 minutos; la tele-evaluación es la opción realista. Los minutos en auto y bus son estimaciones a partir de la distancia en línea recta (velocidades supuestas). La espera típica es la espera interna mediana del proveedor en los datos sintéticos. El total modelado es el recorrido completo bajo nuestra regla de enrutamiento, no un resultado observado. La clasificación usa solo reloj, edad, Medicaid, idioma y distancia.',
  mapTitle: 'Mapa',
  hours: 'h',
  tabMaps: 'Agente de mapas (Google Maps)',
  tabAudit: 'Agentes de auditoría de red',
  mapsLink: 'Ruta en Google Maps ↗',
  mapsFull: 'Abrir hogar → evaluador → proveedor de terapia en Google Maps ↗',
  mapsNote: 'Abre Google Maps en una pestaña nueva. Inicio = centro del sector censal (no una dirección de hogar); destino = ubicación del proveedor sintético. El tiempo de Google puede diferir de nuestra estimación.',
};

const ZH: TriageText = {
  subtitle: 'Part C 分诊 · 纽约州 (FIPS 36)',
  breached: (n) => `${n} 例超过45天`,
  aging: (n) => `${n} 例6个月内超龄`,
  decided: (a, b) => `已决定 ${a}/${b}`,
  synthetic: '合成数据',
  agents: '智能体',
  agentsTitle: '智能体工作中',
  close: '关闭',
  fullView: '完整详情视图',
  caveat: '界面为机器翻译。机构名称和数据保持英文。',
  queue: '队列',
  sortedBy: '按优先级排序',
  searchPh: '个案、县、普查区…',
  colScore: '分数', colCase: '个案', colAge: '月龄', colClock: '天数',
  fAll: '全部', fNoCar: '无车',
  toCliff: (n) => `距36个月还有${n}个月`,
  defer: '暂缓', deferred: '已暂缓 ✓', assign: '指派并发送转介', assigned: '已指派',
  banner: (x) => `已指派给 ${x}。仅为演示：没有向任何机构发送任何内容。`,
  childLine: (a, c, k) => `${a}个月 · ${c} · ${k}`,
  tractLine: (g, p, v) => `普查区 ${g} · 贫困率 ${p}% · 无车家庭 ${v}%`,
  clock: '45天时限', day: (n) => `第${n}天`, over: (n) => `超出${n}天`, left: (n) => `剩余${n}天`,
  referral: '转介', limit45: '45天限', today: '今天',
  cliff: '超龄节点', monthsLeft: (n) => `还剩${n}个月`, ofMonths: (a) => `${a} / 36个月`, birth: '出生', partCEnds: 'Part C 结束',
  path: '目前的转介路径', hops: (n, f) => `${n}次转手 · ${f}次传真`,
  roles: { Screening_Pediatric_Clinic: '儿科诊所', Part_C_Intake_Coordinator: '接收协调员', Multidisciplinary_Eval_Hub: '评估中心', EI_Therapy_Vendor: '治疗机构' },
  channels: { paper_fax: '传真', ehr_electronic_portal: '电子门户', phone_voicemail: '电话' },
  bounced: '被退回', dayN: (n) => `第${n}天`, now: '现在',
  evaluators: '匹配的评估机构', medicaid: 'Medicaid', spanish: '西班牙语', tele: '可远程评估',
  hProvider: '机构', hDrive: '驾车', hBus: '公交', hWait: '常规等待', hTotal: '模型估算总计', hFit: '匹配度',
  noneMatch: '没有评估机构符合这些筛选条件。请关闭一项。',
  tagBilingual: '双语', tagMedicaid: 'Medicaid', tagTele: '远程评估',
  foot: '琥珀色的驾车时间表示超过90分钟路程，现实的选择是远程评估。驾车和公交分钟数是根据直线距离（假设速度）估算的。常规等待是合成数据中该机构的内部等待中位数。模型估算总计是按我们的路由规则得出的完整路径，不是观测结果。排序只使用时限、月龄、Medicaid、语言和距离。',
  mapTitle: '地图',
  hours: '小时',
  tabMaps: '地图智能体 (Google Maps)',
  tabAudit: '网络审计智能体',
  mapsLink: 'Google 地图路线 ↗',
  mapsFull: '在 Google 地图中打开：家 → 评估机构 → 治疗机构 ↗',
  mapsNote: '在新标签页打开 Google 地图。起点 = 普查区中心（不是家庭住址）；终点 = 合成机构的登记位置。Google 给出的时间可能与我们的估算不同。',
};

export const TRIAGE_TEXT: Record<UiLang, TriageText> = { en: EN, es: ES, zh: ZH };
