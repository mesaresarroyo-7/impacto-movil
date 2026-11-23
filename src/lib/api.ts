import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from './supabase';
import { cursorFilter, readCursorPages } from './pagination';
import { nextVersion } from './concurrency';
import type { AuditEvent, ClientDniMatch, Plan, PlanInput, Profile, Sale, SaleFilters, SaleInput, SaleStatus, UserChanges } from './types';
export class ApiError extends Error {
  code?: string;
  constructor(message: string, code?: string) { super(message); this.name = 'ApiError'; this.code = code; }
}
function check(error: { message: string; code?: string } | null): void {
  if (!error) return;
  if (error.code === '42501') throw new ApiError('No tienes permiso para esta operación o tu cuenta está deshabilitada.', error.code);
  if (error.code === '23505') throw new ApiError(error.message.includes('Confirma el duplicado') ? error.message : 'El registro ya existe. Actualiza la lista antes de volver a guardar.', error.code);
  if (error.code === 'PT409' || error.code === '40001') throw conflict();
  throw new ApiError(error.message, error.code);
}
function conflict(): ApiError { return new ApiError('Otra persona modificó este registro. Carga la versión actual y revisa los cambios antes de guardar.', 'PT409'); }
function configured() { if (!isSupabaseConfigured) throw new ApiError('Falta configurar la conexión a Supabase. Contacta al administrador.'); }
export async function getSession(): Promise<Session | null> { configured(); const { data, error } = await supabase.auth.getSession(); check(error); return data.session; }
export function onAuthStateChange(callback: (event: AuthChangeEvent, session: Session | null) => void) { return supabase.auth.onAuthStateChange(callback).data.subscription; }
export async function signIn(email: string, password: string): Promise<Session> {
  configured(); const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new ApiError('No pudimos iniciar sesión. Verifica tu correo y contraseña.', error.code);
  if (!data.session) throw new ApiError('No se pudo iniciar la sesión. Inténtalo de nuevo.'); return data.session;
}
export async function signUp(email: string, password: string, fullName: string): Promise<void> {
  configured(); const { error } = await supabase.auth.signUp({ email: email.trim(), password, options: { data: { full_name: fullName.trim() }, emailRedirectTo: window.location.origin } }); check(error);
}
export async function signOut(): Promise<void> { const { error } = await supabase.auth.signOut({ scope: 'local' }); check(error); }
export async function getProfile(): Promise<Profile> {
  const session = await getSession(); if (!session) throw new ApiError('Inicia sesión para continuar.');
  const { data, error } = await supabase.from('usuarios').select('*').eq('id', session.user.id).single(); check(error);
  if (!data?.active) throw new ApiError('Tu cuenta está deshabilitada. Contacta al supervisor.'); return data as Profile;
}
export async function listSales(filters: SaleFilters = {}): Promise<Sale[]> {
  return readCursorPages<Sale>(async (cursor, size) => {
    let query = supabase.from('ventas').select('*').order('created_at', { ascending: false }).order('id', { ascending: false }).limit(size);
    if (cursor) query = query.or(cursorFilter(cursor));
    if (filters.status) query = query.eq('status', filters.status); if (filters.service_type) query = query.eq('service_type', filters.service_type);
    if (filters.from) query = query.gte('created_at', filters.from); if (filters.to) query = query.lte('created_at', filters.to);
    const { data, error } = await query; check(error); return (data || []) as Sale[];
  });
}
export async function listPlans(): Promise<Plan[]> { const { data, error } = await supabase.from('planes').select('*').order('service_type').order('monthly_price'); check(error); return (data || []) as Plan[]; }
export async function listUsers(): Promise<Profile[]> { const { data, error } = await supabase.from('usuarios').select('*').order('full_name'); check(error); return (data || []) as Profile[]; }
export async function getPlan(id: string): Promise<Plan> { const { data, error } = await supabase.from('planes').select('*').eq('id', id).single(); check(error); return data as Plan; }
export async function getUser(id: string): Promise<Profile> { const { data, error } = await supabase.from('usuarios').select('*').eq('id', id).single(); check(error); return data as Profile; }
export async function listAudit(saleId?: string): Promise<AuditEvent[]> {
  return readCursorPages<AuditEvent>(async (cursor, size) => {
    let query = supabase.from('historial').select('*').order('created_at', { ascending: false }).order('id', { ascending: false }).limit(size);
    if (cursor) query = query.or(cursorFilter(cursor));
    if (saleId) query = query.eq('sale_id', saleId);
    const { data, error } = await query; check(error); return (data || []) as AuditEvent[];
  });
}
export const getSaleHistory = (saleId: string) => listAudit(saleId);
export async function consultarClienteDni(dni: string, signal: AbortSignal): Promise<ClientDniMatch | null> {
  configured();
  const { data, error } = await supabase.functions.invoke<unknown>('consulta-dni', {
    body: { dni },
    signal,
    timeout: 7000,
  });
  if (error || typeof data !== 'object' || !data || !('encontrado' in data)) {
    throw new ApiError('No se pudo consultar el DNI.');
  }
  if (data.encontrado === false) return null;
  const { nombre_completo, telefono, origen } = data as Partial<ClientDniMatch>;
  if (data.encontrado !== true || typeof nombre_completo !== 'string' ||
      nombre_completo.trim().length < 3 || nombre_completo.length > 120 ||
      (origen !== 'cache' && origen !== 'reniec_demo' && origen !== 'reniec')) {
    throw new ApiError('No se pudo consultar el DNI.');
  }
  return {
    nombre_completo: nombre_completo.trim(),
    telefono: typeof telefono === 'string' && /^9\d{8}$/.test(telefono) ? telefono : null,
    origen,
  };
}
export async function saveSale(input: SaleInput, id?: string, expectedVersion?: number, requestId?: string): Promise<Sale> {
  const { data, error } = await supabase.rpc('save_sale', { p_payload: input, p_sale_id: id || null, p_expected_version: expectedVersion ?? null, p_request_id: requestId || crypto.randomUUID() }); check(error); return (Array.isArray(data) ? data[0] : data) as Sale;
}
export async function reviewSale(id: string, status: Extract<SaleStatus, 'observada' | 'validada'>, observation: string, expectedVersion: number): Promise<Sale> {
  const { data, error } = await supabase.rpc('review_sale', { p_sale_id: id, p_status: status, p_observation: observation, p_expected_version: expectedVersion }); check(error); return (Array.isArray(data) ? data[0] : data) as Sale;
}
export function savePlan(input: PlanInput): Promise<Plan>;
export function savePlan(input: Partial<PlanInput>, id: string, expectedVersion: number): Promise<Plan>;
export async function savePlan(input: Partial<PlanInput>, id?: string, expectedVersion?: number): Promise<Plan> {
  const query = id
    ? supabase.from('planes').update({ ...input, version: nextVersion(expectedVersion!) }).eq('id', id).eq('version', expectedVersion!)
    : supabase.from('planes').insert(input);
  const { data, error } = await query.select('*').maybeSingle(); check(error);
  if (!data) throw conflict(); return data as Plan;
}
export async function updateUser(id: string, changes: UserChanges, expectedVersion: number): Promise<Profile> {
  const { data, error } = await supabase.from('usuarios').update({ ...changes, version: nextVersion(expectedVersion) }).eq('id', id).eq('version', expectedVersion).select('*').maybeSingle(); check(error);
  if (!data) throw conflict(); return data as Profile;
}
export const api = { getSession, onAuthStateChange, signIn, signUp, signOut, getProfile, listSales, getSaleHistory, listPlans, listUsers, getPlan, getUser, listAudit, consultarClienteDni, saveSale, reviewSale, savePlan, updateUser };
