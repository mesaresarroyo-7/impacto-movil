import { createClient } from '@supabase/supabase-js';
import assert from 'node:assert/strict';
import { randomUUID, randomInt } from 'node:crypto';

const one = data => Array.isArray(data) ? data[0] : data;
const checked = (result, label) => {
  if (result.error) throw new Error(`${label}: ${result.error.code || 'error_de_red'}`);
  return result.data;
};
const timedFetch = (input, init = {}) => fetch(input, { ...init, signal: AbortSignal.timeout(15000) });

/**
 * Prueba técnica con ocho cuentas ficticias distintas: cuatro asesores y cuatro
 * controles activos del mismo equipo. Crea veinte ventas de demostración.
 * No mide interacción humana ni reemplaza una UAT. Autenticación y preparación
 * están fuera del cronómetro; cada operación mide la respuesta completa de API.
 */
export async function verifyConcurrency({ url, key, password, emails, onProgress = () => {} }) {
  assert.equal(emails?.asesores?.length, 4, 'Se requieren cuatro cuentas de asesor');
  assert.equal(emails?.controles?.length, 4, 'Se requieren cuatro cuentas de control');
  const specs = [
    ...emails.asesores.map((email, index) => ({ email, role: 'asesor', index })),
    ...emails.controles.map((email, index) => ({ email, role: 'control', index })),
  ];
  assert.equal(new Set(specs.map(item => item.email.toLowerCase())).size, 8, 'Las ocho identidades deben ser distintas');
  const participants = [];
  const operations = [];
  const results = [];
  const runId = randomUUID();
  const report = {
    date: new Date().toISOString(), runId,
    scope: 'Prueba técnica RNF03/RNF04: ocho sesiones autenticadas distintas, cuatro asesores y cuatro controles; cinco grupos concurrentes, veinte guardados y veinte consultas. Datos ficticios. No constituye UAT.',
    thresholdMs: 3000, minimumWithinThreshold: 0.95, operations, results,
  };
  try {
    for (const spec of specs) {
      onProgress(`Autenticando ${spec.role} ${spec.index + 1}/4`);
      const client = createClient(url, key, {
        db: { retry: false }, global: { fetch: timedFetch },
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: `concurrency-${runId}-${participants.length}` },
      });
      const login = await client.auth.signInWithPassword({ email: spec.email, password });
      checked(login, 'Inicio de sesión');
      assert.ok(login.data.session && login.data.user, 'No se obtuvo una sesión');
      const profile = checked(await client.from('usuarios').select('id,role,active,team_id').eq('id', login.data.user.id).single(), 'Perfil de prueba');
      assert.equal(profile.role, spec.role, 'La cuenta no tiene el rol de la muestra');
      assert.equal(profile.active, true, 'La cuenta está inactiva');
      participants.push({ ...spec, client, profile });
    }
    assert.equal(new Set(participants.map(item => item.profile.id)).size, 8, 'Las sesiones no corresponden a ocho usuarios');
    assert.equal(new Set(participants.map(item => item.profile.team_id)).size, 1, 'Las cuentas deben pertenecer al mismo equipo');
    const plans = checked(await participants[0].client.from('planes').select('*').eq('active', true).eq('service_type', 'movil'), 'Catálogo');
    const plan = plans[0];
    assert.ok(plan, 'Se necesita un plan móvil activo');
    const created = [];
    const documents = new Set();
    function documentNumber() { let value; do { value = String(randomInt(10000000, 100000000)); } while (documents.has(value)); documents.add(value); return value; }
    for (let group = 0; group < 5; group++) {
      onProgress(`Grupo concurrente ${group + 1}/5: cuatro guardados y cuatro consultas`);
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      const tasks = participants.map((participant, participantIndex) => {
        const requestId = randomUUID();
        const payload = participant.role === 'asesor' ? {
          client_name: `Prueba concurrencia ${runId.slice(0, 8)} · demo`, document_type: 'DNI', document_number: documentNumber(),
          phone: '999111222', address: null, district: null, service_type: 'movil', operation_type: 'linea_nueva',
          plan_id: plan.id, decoders: 0, repeaters: 0, duplicate_confirmed: false,
          assigned_control_id: participants[4 + participant.index].profile.id,
          capture_started_at: new Date().toISOString(),
        } : null;
        return (async () => {
          await gate;
          const startedAt = performance.now();
          const record = { group: group + 1, participant: participantIndex + 1, role: participant.role, operation: payload ? 'guardado' : 'consulta', startedAtMs: startedAt };
          try {
            if (payload) {
              const sale = one(checked(await participant.client.rpc('save_sale', { p_payload: payload, p_sale_id: null, p_expected_version: null, p_request_id: requestId }), 'Guardado'));
              assert.ok(sale?.id, 'El guardado no devolvió una venta');
              assert.equal(sale.advisor_id, participant.profile.id, 'Autoría incorrecta');
              created.push(sale.id);
              record.saleId = sale.id;
            } else {
              const rows = checked(await participant.client.from('ventas').select('id,status').order('created_at', { ascending: false }).limit(50), 'Consulta');
              assert.ok(Array.isArray(rows), 'La consulta no devolvió registros');
              record.rows = rows.length;
            }
            record.succeeded = true;
          } catch (error) {
            record.succeeded = false;
            record.error = error.message;
          }
          record.durationMs = Math.round((performance.now() - startedAt) * 100) / 100;
          record.withinThreshold = record.succeeded && record.durationMs <= 3000;
          operations.push(record);
        })();
      });
      release();
      await Promise.all(tasks);
    }
    operations.sort((a, b) => a.group - b.group || a.participant - b.participant);
    const uniqueCreated = new Set(created);
    const count = await participants[4].client.from('ventas').select('id', { count: 'exact' }).in('id', created);
    checked(count, 'Verificación posterior de persistencia');
    const allSucceeded = operations.length === 40 && operations.every(item => item.succeeded);
    const within = operations.filter(item => item.withinThreshold).length;
    const durations = operations.map(item => item.durationMs).sort((a, b) => a - b);
    const groupStartSpreadMs = Array.from({ length: 5 }, (_, i) => {
      const starts = operations.filter(item => item.group === i + 1).map(item => item.startedAtMs);
      return Math.round((Math.max(...starts) - Math.min(...starts)) * 100) / 100;
    });
    report.summary = {
      sessions: 8, distinctUsers: 8, advisors: 4, controls: 4, groups: 5,
      operations: operations.length, writes: operations.filter(item => item.operation === 'guardado').length,
      reads: operations.filter(item => item.operation === 'consulta').length, succeeded: operations.filter(item => item.succeeded).length,
      under3s: within, percentageUnder3s: within / 40 * 100, p95Ms: durations[Math.ceil(durations.length * .95) - 1],
      maxMs: durations.at(-1), groupStartSpreadMs, createdSales: uniqueCreated.size, persistedSales: count.count,
    };
    results.push({ name: 'RNF03: ocho sesiones distintas operan en cinco grupos concurrentes sin errores', passed: allSucceeded });
    results.push({ name: 'Persistencia: veinte guardados producen veinte ventas distintas', passed: uniqueCreated.size === 20 && count.count === 20 });
    results.push({ name: 'RNF04: al menos 38 de 40 guardados y consultas responden en hasta tres segundos', passed: allSucceeded && within >= 38 });
  } catch (error) {
    results.push({ name: 'Preparación o ejecución de ocho sesiones', passed: false, detail: error.message });
  } finally {
    for (const participant of participants) {
      try { await participant.client.auth.signOut({ scope: 'local' }); } catch { /* El informe conserva los resultados de las operaciones. */ }
    }
  }
  report.passed = results.filter(item => item.passed).length;
  report.total = results.length;
  report.success = report.total === 3 && report.passed === report.total;
  return report;
}
