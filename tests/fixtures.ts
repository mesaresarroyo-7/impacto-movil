import type { Profile, Sale } from '../src/lib/types';
export const supervisor: Profile = { id: 'supervisor-a', full_name: 'Supervisora A', role: 'supervisor', team_id: 'team', active: true, email: 'a@example.test', version: 1, created_at: '2026-11-16T12:00:00Z' };
export const advisor: Profile = { ...supervisor, id: 'advisor-b', full_name: 'Asesor B', role: 'asesor', email: 'b@example.test' };
export function sale(overrides: Partial<Sale> = {}): Sale {
  return { id: 'sale-a', reference: 'IM-TEST-1', team_id: 'team', advisor_id: supervisor.id, assigned_control_id: null, client_name: 'Cliente privado A', document_type: 'DNI', document_number: '12345678', phone: '999111222', address: null, district: null, service_type: 'movil', operation_type: 'linea_nueva', plan_id: 'plan', plan_name: 'Plan Demo', monthly_price: 29.9, plan_version: 1, plan_includes_tv: false, technology: null, status: 'pendiente', observation: null, version: 1, request_id: 'req', created_at: '2026-11-16T12:00:00Z', updated_at: '2026-11-16T12:00:00Z', reviewed_by: null, reviewed_at: null, capture_started_at: '2026-11-16T11:59:00Z', decoders: 0, repeaters: 0, ...overrides };
}
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
