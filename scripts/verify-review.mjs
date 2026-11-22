import { createClient } from '@supabase/supabase-js';
import assert from 'node:assert/strict';
import { randomUUID, randomInt } from 'node:crypto';

const one = value => Array.isArray(value) ? value[0] : value;
function checked(result, label) {
  if (result.error) throw new Error(`${label}: ${result.error.code || 'error_de_red'}`);
  return result.data;
}
const timedFetch = (input, init = {}) => fetch(input, { ...init, signal: AbortSignal.timeout(15000) });
const save = (client, input, requestId) => client.rpc('save_sale', { p_payload: input, p_sale_id: null, p_expected_version: null, p_request_id: requestId });

/**
 * Regresiones técnicas: control de versiones administrativo e idempotencia
 * tras respuesta perdida y solicitudes simultáneas. Sólo cuentas ficticias.
 * Desactiva brevemente el segundo asesor y restaura su activación en finally.
 * Conserva dos ventas de prueba y un plan ficticio inactivo como evidencias.
 */
export async function verifyReview({ url, key, password, emails, onProgress = () => {} }) {
  const clients = {};
  const results = [];
  const runId = randomUUID();
  const report = { date: new Date().toISOString(), runId, scope: 'Regresión técnica con datos ficticios. Fallo de red inyectado después de recibir éxito del servidor; no se desconectó físicamente Internet. No constituye UAT.', results };
  let restoreUser = null;
  const lost = { armed: false, count: 0, committedId: null };
  const lossyFetch = async (input, init = {}) => {
    const response = await timedFetch(input, init);
    const requestUrl = input instanceof Request ? input.url : String(input);
    if (lost.armed && new URL(requestUrl).pathname.endsWith('/rpc/save_sale') && response.ok) {
      lost.armed = false;
      lost.count++;
      lost.committedId = one(await response.clone().json())?.id;
      throw new TypeError('Respuesta de guardado perdida: fallo de red inyectado para la prueba');
    }
    return response;
  };
  async function run(name, action) {
    onProgress(name);
    const startedAt = performance.now();
    try { const detail = await action(); results.push({ name, passed: true, durationMs: Math.round(performance.now() - startedAt), detail: detail ?? null }); }
    catch (error) { results.push({ name, passed: false, durationMs: Math.round(performance.now() - startedAt), detail: error.message }); }
  }
  async function login(label, email, fetcher = timedFetch) {
    const client = createClient(url, key, {
      db: { retry: false }, global: { fetch: fetcher },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: `review-${runId}-${label}` },
    });
    const response = await client.auth.signInWithPassword({ email, password });
    checked(response, `Sesión ${label}`);
    assert.ok(response.data.user, 'Falta identidad de la sesión');
    clients[label] = { client, user: response.data.user };
    return clients[label];
  }
  try {
    assert.ok(emails?.supervisor && emails?.asesor && emails?.asesor2, 'Faltan las tres cuentas de prueba');
    await login('supervisor', emails.supervisor);
    await login('asesor', emails.asesor);
    await login('asesor2', emails.asesor2);
    await login('lossy', emails.asesor, lossyFetch);
    const supervisor = clients.supervisor.client;
    const target = checked(await supervisor.from('usuarios').select('*').eq('id', clients.asesor2.user.id).single(), 'Asesor objetivo');
    assert.ok(Number.isInteger(target.version), 'Falta aplicar la migración de versiones de perfiles');
    assert.equal(target.role, 'asesor', 'El objetivo de pruebas debe ser un asesor');
    assert.equal(target.active, true, 'El asesor objetivo debe estar activo al iniciar');
    await run('Perfil: desactivación con versión vigente', async () => {
      const changed = checked(await supervisor.from('usuarios').update({ active: false, version: target.version + 1 }).eq('id', target.id).eq('version', target.version).select('*').single(), 'Desactivación');
      restoreUser = { id: target.id, active: target.active, expectedVersion: changed.version };
      assert.equal(changed.active, false);
      assert.equal(changed.version, target.version + 1);
      return { versionAdvanced: true };
    });
    await run('Perfil: formulario antiguo no reactiva una cuenta deshabilitada', async () => {
      assert.ok(restoreUser, 'No se obtuvo la versión de desactivación');
      const stale = await supervisor.from('usuarios').update({ full_name: target.full_name, role: target.role, active: true, version: target.version + 1 }).eq('id', target.id).eq('version', target.version).select('*').maybeSingle();
      checked(stale, 'Actualización antigua con filtro de versión');
      assert.equal(stale.data, null, 'El formulario antiguo sobrescribió la desactivación');
      const current = checked(await supervisor.from('usuarios').select('active,version').eq('id', target.id).single(), 'Estado tras conflicto');
      assert.equal(current.active, false);
      assert.equal(current.version, target.version + 1);
      return 'Conflicto sin sobrescritura ni reactivación';
    });
    await run('Perfil: trigger rechaza versión antigua incluso sin filtro CAS', async () => {
      assert.ok(restoreUser, 'No se desactivó la cuenta de prueba');
      const stale = await supervisor.from('usuarios').update({ active: true, version: target.version + 1 }).eq('id', target.id);
      assert.equal(stale.error?.code, 'PT409', 'El servidor no rechazó el incremento obsoleto');
      const current = checked(await supervisor.from('usuarios').select('active,version').eq('id', target.id).single(), 'Estado protegido');
      assert.equal(current.active, false);
      assert.equal(current.version, target.version + 1);
      return { code: stale.error.code };
    });
    // Restaurar pronto para no mantener deshabilitada una cuenta durante otras pruebas.
    if (restoreUser) {
      checked(await supervisor.from('usuarios').update({ active: restoreUser.active, version: restoreUser.expectedVersion + 1 }).eq('id', restoreUser.id).eq('version', restoreUser.expectedVersion).select('id,active').single(), 'Restauración del asesor');
      restoreUser = null;
    }
    const originalPlan = checked(await supervisor.from('planes').insert({ name: `Prueba concurrencia administrativa ${runId.slice(0, 8)} · inactivo`, service_type: 'movil', monthly_price: 12.30, technology: null, includes_tv: false, active: false }).select('*').single(), 'Plan ficticio inactivo');
    report.inactiveTestPlanId = originalPlan.id;
    await run('Catálogo: actualización con versión vigente', async () => {
      const changed = checked(await supervisor.from('planes').update({ monthly_price: 13.30, version: originalPlan.version + 1 }).eq('id', originalPlan.id).eq('version', originalPlan.version).select('*').single(), 'Actualización del plan');
      assert.equal(Number(changed.monthly_price), 13.30);
      assert.equal(changed.version, originalPlan.version + 1);
      return { versionAdvanced: true };
    });
    await run('Catálogo: dos formularios antiguos no sobrescriben precio vigente', async () => {
      const staleCas = await supervisor.from('planes').update({ monthly_price: 9.90, version: originalPlan.version + 1 }).eq('id', originalPlan.id).eq('version', originalPlan.version).select('*').maybeSingle();
      checked(staleCas, 'Versión antigua con filtro');
      assert.equal(staleCas.data, null);
      const staleDirect = await supervisor.from('planes').update({ monthly_price: 9.90, version: originalPlan.version + 1 }).eq('id', originalPlan.id);
      assert.equal(staleDirect.error?.code, 'PT409');
      const current = checked(await supervisor.from('planes').select('monthly_price,version').eq('id', originalPlan.id).single(), 'Precio protegido');
      assert.equal(Number(current.monthly_price), 13.30);
      assert.equal(current.version, originalPlan.version + 1);
      return 'CAS y trigger rechazaron el precio obsoleto';
    });
    await run('Catálogo: dos escrituras simultáneas admiten exactamente una versión', async () => {
      const current = checked(await supervisor.from('planes').select('version').eq('id', originalPlan.id).single(), 'Versión actual');
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      const tasks = [14.10, 14.20].map(monthly_price => (async () => {
        await gate;
        return supervisor.from('planes').update({ monthly_price, version: current.version + 1 }).eq('id', originalPlan.id).eq('version', current.version).select('*').maybeSingle();
      })());
      release();
      const responses = await Promise.all(tasks);
      responses.forEach(response => checked(response, 'Escritura simultánea'));
      const accepted = responses.filter(response => response.data !== null);
      assert.equal(accepted.length, 1, 'Se esperaba exactamente un guardado y un conflicto');
      const after = checked(await supervisor.from('planes').select('version,monthly_price').eq('id', originalPlan.id).single(), 'Comprobación de ganador');
      assert.equal(after.version, current.version + 1);
      assert.equal(Number(after.monthly_price), Number(accepted[0].data.monthly_price));
      return { accepted: 1, conflicts: 1, versionAdvanced: true };
    });
    await run('Administración: clientes antiguos sin versión son rechazados', async () => {
      const planAttempt = await supervisor.from('planes').update({ monthly_price: 99.99 }).eq('id', originalPlan.id);
      const profileAttempt = await supervisor.from('usuarios').update({ full_name: target.full_name }).eq('id', target.id);
      assert.equal(planAttempt.error?.code, 'PT409');
      assert.equal(profileAttempt.error?.code, 'PT409');
      return 'No se permiten actualizaciones sin incremento explícito';
    });
    const plans = checked(await clients.asesor.client.from('planes').select('*').eq('active', true).eq('service_type', 'movil'), 'Plan de ventas');
    assert.ok(plans[0], 'Falta un plan móvil activo');
    const payload = () => ({ client_name: `Regresión de red ${runId.slice(0, 8)} · demo`, document_type: 'DNI', document_number: String(randomInt(10000000, 100000000)), phone: '999111222', address: null, district: null, service_type: 'movil', operation_type: 'linea_nueva', plan_id: plans[0].id, decoders: 0, repeaters: 0, duplicate_confirmed: false, capture_started_at: new Date().toISOString() });
    await run('Respuesta perdida después del guardado: reintento recupera una única venta', async () => {
      const input = payload();
      const requestId = randomUUID();
      lost.armed = true;
      const first = await save(clients.lossy.client, input, requestId);
      assert.equal(lost.count, 1, 'No se inyectó la pérdida de respuesta');
      assert.ok(lost.committedId, 'No se observó confirmación de guardado antes del fallo');
      assert.ok(first.error, 'El cliente debió recibir un error de red');
      const retried = one(checked(await save(clients.asesor.client, input, requestId), 'Reintento'));
      assert.equal(retried.id, lost.committedId);
      const persisted = await supervisor.from('ventas').select('id', { count: 'exact' }).eq('advisor_id', clients.asesor.user.id).eq('request_id', requestId);
      checked(persisted, 'Conteo de solicitud');
      assert.equal(persisted.count, 1);
      report.lostResponseSaleId = retried.id;
      return { committedBeforeFailure: true, sameSaleAfterRetry: true, persisted: 1 };
    });
    await run('Dos reintentos simultáneos del mismo envío crean una única venta y evento', async () => {
      const requestId = randomUUID();
      const input = payload();
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      const tasks = [0, 1].map(() => (async () => { await gate; return save(clients.asesor.client, input, requestId); })());
      release();
      const responses = await Promise.all(tasks);
      const rows = responses.map(response => one(checked(response, 'Reintento simultáneo')));
      assert.ok(rows[0]?.id);
      assert.equal(rows[0].id, rows[1].id);
      const persisted = await supervisor.from('ventas').select('id', { count: 'exact' }).eq('advisor_id', clients.asesor.user.id).eq('request_id', requestId);
      checked(persisted, 'Conteo de reintentos');
      assert.equal(persisted.count, 1);
      const audit = await supervisor.from('historial').select('id', { count: 'exact' }).eq('sale_id', rows[0].id).eq('action', 'venta_creada');
      checked(audit, 'Conteo de auditoría');
      assert.equal(audit.count, 1);
      report.concurrentRetrySaleId = rows[0].id;
      return { responses: 2, persisted: 1, creationEvents: 1 };
    });
  } catch (error) {
    results.push({ name: 'Preparación o ejecución global', passed: false, detail: error.message });
  } finally {
    if (restoreUser && clients.supervisor) {
      try {
        checked(await clients.supervisor.client.from('usuarios').update({ active: restoreUser.active, version: restoreUser.expectedVersion + 1 }).eq('id', restoreUser.id).eq('version', restoreUser.expectedVersion).select('id').single(), 'Restauración final del asesor');
        restoreUser = null;
      } catch (error) { results.push({ name: 'Restauración final del asesor', passed: false, detail: error.message }); }
    }
    report.userRestored = restoreUser === null;
    for (const { client } of Object.values(clients)) {
      try { await client.auth.signOut({ scope: 'local' }); } catch { /* No altera los resultados. */ }
    }
  }
  report.passed = results.filter(item => item.passed).length;
  report.total = results.length;
  report.success = report.total === 9 && report.passed === report.total && report.userRestored;
  return report;
}
