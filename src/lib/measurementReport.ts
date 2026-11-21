import { MEASUREMENT_CASES, type MeasurementCase, type MeasurementPhase } from './types';

export interface MeasurementRow {
  sale_id: string;
  reference: string;
  request_id: string;
  phase: MeasurementPhase;
  run_code: string;
  case_code: string;
  advisor_id: string;
  advisor_name: string;
  advisor_role: string;
  control_id: string | null;
  service: 'movil' | 'fijo';
  operation: string;
  plan: string;
  plan_version: number;
  decoders: number;
  repeaters: number;
  opened_at: string | null;
  saved_at: string;
  local_date: string;
  minutes: number | null;
  duration_seconds: number | null;
  app_version: string | null;
  corrections: number;
  identified_author: boolean;
  creation_event_id: string | null;
  reviewer_id: string | null;
  review_event_id: string | null;
  review_at: string | null;
}

// Conjunto V01–V08 de la guía de validación. Se compara con el plan de la
// creación, aunque el asesor haya corregido la venta posteriormente.
const caseSettings: Record<MeasurementCase, [plan: string, operation: string, decoders: number, repeaters: number]> = {
  V01: ['Max 29.90', 'linea_nueva', 0, 0],
  V02: ['Max 49.90', 'portabilidad', 0, 0],
  V03: ['Max Ilimitado 69.90', 'linea_nueva', 0, 0],
  V04: ['Max Ilimitado 69.90', 'portabilidad', 0, 0],
  V05: ['Fibra 200 Mbps', 'instalacion', 0, 0],
  V06: ['Fibra 300 Mbps', 'instalacion', 0, 1],
  V07: ['Fibra 300 Mbps + TV Estándar Pro', 'instalacion', 1, 0],
  V08: ['Fibra 300 Mbps + TV Estándar Pro', 'instalacion', 2, 2],
};

export function inspectMeasurement(rows: MeasurementRow[]) {
  const byAdvisor = new Map<string, { name: string; cases: Set<string> }>();
  const deviations: { id: string; advisor: string; code: string; fields: string[] }[] = [];
  let duplicates = 0;
  for (const row of rows) {
    const advisor = byAdvisor.get(row.advisor_id) ?? { name: row.advisor_name, cases: new Set<string>() };
    if (advisor.cases.has(row.case_code)) duplicates++;
    advisor.cases.add(row.case_code);
    byAdvisor.set(row.advisor_id, advisor);
    const code = MEASUREMENT_CASES.find(code => code === row.case_code);
    const fields = [];
    if (code) {
      const [plan, operation, decoders, repeaters] = caseSettings[code];
      if (row.service !== (operation === 'instalacion' ? 'fijo' : 'movil')) fields.push('servicio');
      if (row.plan !== plan) fields.push('plan');
      if (row.operation !== operation) fields.push('operación');
      if (row.decoders !== decoders) fields.push('decodificadores');
      if (row.repeaters !== repeaters) fields.push('repetidores');
    } else fields.push('código del caso');
    if (fields.length) deviations.push({ id: row.sale_id, advisor: row.advisor_name, code: row.case_code, fields });
  }
  const mobile = rows.filter(row => row.service === 'movil').length;
  const fixed = rows.filter(row => row.service === 'fijo').length;
  const missing = [...byAdvisor.values()].map(advisor => ({
    name: advisor.name,
    cases: MEASUREMENT_CASES.filter(code => !advisor.cases.has(code)),
  })).filter(advisor => advisor.cases.length);
  const completeSet = rows.length === 32 && byAdvisor.size === 4 && !missing.length && !duplicates;
  const incompleteTimes = rows.filter(row => row.duration_seconds === null || row.minutes === null || !row.app_version).length;
  const clockErrors = rows.filter(row => row.opened_at && Date.parse(row.opened_at) > Date.parse(row.saved_at)).length;
  const versions = new Set(rows.map(row => row.app_version).filter(Boolean));
  return { mobile, fixed, advisors: byAdvisor.size, missing, completeSet, deviations, duplicates, incompleteTimes, clockErrors, mixedVersions: versions.size > 1 };
}

// Los campos reservados al observador quedan vacíos en la exportación.
// El tiempo transcurrido entre dos marcas no mide el esfuerzo activo de un rol.
const observedFields = [
  'observador', 'codigo_asesor_observador', 'codigo_colaborador_observador',
  'inicio_del_caso', 'fin_del_caso', 'tiempo_activo_asesor_min',
  'tiempo_activo_mesa_min', 'tiempo_activo_otros_min', 'tiempo_espera_y_causa',
  'caso_completado_y_causa', 'detalle_correccion', 'resultado_frente_a_ficha',
  'interrupciones_fallas_cambios', 'evidencia_y_observaciones',
];

function csvCell(value: unknown) {
  let text = String(value ?? '');
  if (typeof value === 'string' && (/^[\t\r\n]/.test(text) || /^[\s]*[=+@-]/.test(text))) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

export function measurementCsv(rows: MeasurementRow[]) {
  const headers = [
    'medicion', 'jornada', 'caso', 'fecha_lima', 'venta_id', 'referencia', 'id_solicitud',
    'cuenta_asesor_id', 'asesor', 'rol_actual', 'cuenta_control_asignada_id',
    'tipo_servicio', 'operacion', 'plan', 'version_plan', 'decodificadores', 'repetidores',
    'abierto_en', 'guardado_en', 'minutos', 'duracion_seg', 'version_app', 'correcciones',
    'registro_corregido', 'autor_identificado', 'evento_creacion_id', 'revisor_verificable',
    'revisor_id', 'evento_revision_id', 'fecha_revision',
    ...observedFields,
  ];
  const lines = rows.map(row => [
    row.phase, row.run_code, row.case_code, row.local_date, row.sale_id, row.reference, row.request_id,
    row.advisor_id, row.advisor_name, row.advisor_role, row.control_id,
    row.service, row.operation, row.plan, row.plan_version, row.decoders, row.repeaters,
    row.opened_at, row.saved_at, row.minutes, row.duration_seconds, row.app_version, row.corrections,
    row.corrections > 0, row.identified_author, row.creation_event_id, Boolean(row.reviewer_id && row.review_event_id),
    row.reviewer_id, row.review_event_id, row.review_at,
    ...observedFields.map(() => ''),
  ]);
  return '\uFEFF' + [headers, ...lines].map(line => line.map(csvCell).join(';')).join('\r\n');
}
