export type Role = 'asesor' | 'control' | 'supervisor';
export type SaleStatus = 'pendiente' | 'observada' | 'validada';
export type ServiceType = 'movil' | 'fijo';
export type OperationType = 'linea_nueva' | 'portabilidad' | 'instalacion';
export interface Profile { id: string; full_name: string; email: string; role: Role; team_id: string; active: boolean; version: number; created_at: string; }
export interface Plan { id: string; name: string; service_type: ServiceType; monthly_price: number; technology: string | null; includes_tv: boolean; active: boolean; version: number; created_at: string; }
export type PlanInput = Pick<Plan, 'name' | 'service_type' | 'monthly_price' | 'technology' | 'includes_tv' | 'active'>;
export type MeasurementPhase = 'preprueba' | 'posprueba';
export const MEASUREMENT_CASES = ['V01', 'V02', 'V03', 'V04', 'V05', 'V06', 'V07', 'V08'] as const;
export type MeasurementCase = typeof MEASUREMENT_CASES[number];
export type ClientDataOrigin = 'cache' | 'reniec_demo' | 'reniec' | 'manual';
export interface ClientDniMatch {
  nombre_completo: string;
  telefono: string | null;
  origen: Exclude<ClientDataOrigin, 'manual'>;
}
export interface SaleMeasurement {
  app_version?: string | null;
  capture_duration_seconds?: number | null;
  measurement_phase?: MeasurementPhase | null;
  measurement_run?: string | null;
  measurement_case?: MeasurementCase | null;
}
export interface SaleInput extends SaleMeasurement { client_name: string; document_type: 'DNI' | 'CE'; document_number: string; phone: string; address: string | null; district: string | null; service_type: ServiceType; operation_type: OperationType; plan_id: string; decoders: number; repeaters: number; assigned_control_id?: string | null; duplicate_confirmed?: boolean; capture_started_at?: string | null; origen_datos_cliente?: ClientDataOrigin; }
export interface Sale extends Omit<SaleInput, 'duplicate_confirmed' | 'origen_datos_cliente'> { id: string; reference: string; team_id: string; advisor_id: string; assigned_control_id: string | null; plan_name: string; monthly_price: number; plan_version: number; plan_includes_tv: boolean; technology: string | null; status: SaleStatus; observation: string | null; version: number; request_id: string; created_at: string; updated_at: string; reviewed_by: string | null; reviewed_at: string | null; capture_started_at: string | null; cliente_dni?: string | null; origen_datos_cliente?: ClientDataOrigin | null; }
export interface AuditEvent { id: string; sale_id: string | null; actor_id: string | null; action: string; details: Record<string, unknown>; created_at: string; }
export interface SaleFilters { status?: SaleStatus; service_type?: ServiceType; from?: string; to?: string; }
export type UserChanges = Partial<Pick<Profile, 'full_name' | 'role' | 'active'>>;

