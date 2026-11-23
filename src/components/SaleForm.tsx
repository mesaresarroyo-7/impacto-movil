import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowRight, Check, Clock3, FileText, Home, Info, LoaderCircle, ShieldCheck, Smartphone, UserRound } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { MEASUREMENT_CASES, type ClientDataOrigin, type ClientDniMatch, type MeasurementCase, type MeasurementPhase, type Plan, type Profile, type Sale, type SaleInput, type ServiceType } from '../lib/types';
import { useConsultaDni } from '../hooks/useConsultaDni';
import { errorText, Modal, money } from './shared';
import './forms.css';

export interface SaleFormProps { sale?: Sale | null; plans: Plan[]; users: Profile[]; profile: Profile; onClose: () => void; onSaved: (sale: Sale) => void; }
type FormValues = { client_name: string; document_type: 'DNI' | 'CE'; document_number: string; phone: string; address: string; district: string; service_type: ServiceType; operation_type: SaleInput['operation_type']; plan_id: string; decoders: string; repeaters: string; assigned_control_id: string; origen_datos_cliente: ClientDataOrigin; measure: boolean; measurement_phase: MeasurementPhase | ''; measurement_run: string; measurement_case: MeasurementCase | ''; };
const lookupMessages = {
  inactivo: '',
  buscando: 'Consultando DNI…',
  cache: 'Cliente registrado. Revisa el nombre y el teléfono.',
  reniec_demo: 'DNI encontrado en modo demo. Completa los campos pendientes.',
  reniec: 'DNI encontrado. Revisa el nombre y completa el teléfono.',
  'no-encontrado': 'DNI no encontrado. Completa los datos a mano.',
  error: 'No se pudo consultar el DNI. Completa los datos a mano.',
};
const appRelease = import.meta.env.VITE_IMPACTO_RELEASE as string;
type CaptureClock = { startedAt: number; release: string };
function monotonicNow() {
  // timeOrigin keeps readings comparable when this tab reloads a saved draft.
  return performance.timeOrigin + performance.now();
}
function startClock(): CaptureClock {
  return { startedAt: monotonicNow(), release: appRelease };
}
type Draft = { clock?: CaptureClock | null; schema: 1; saleVersion: number | null; data: FormValues; requestId: string; captureStartedAt: string; };
type Errors = Partial<Record<keyof FormValues, string>>;
function initialValues(sale?: Sale | null): FormValues { return { client_name: sale?.client_name || '', document_type: sale?.document_type || 'DNI', document_number: sale?.document_number || '', phone: sale?.phone || '', address: sale?.address || '', district: sale?.district || '', service_type: sale?.service_type || 'movil', operation_type: sale?.operation_type || 'linea_nueva', plan_id: sale?.plan_id || '', decoders: String(sale?.decoders || 0), repeaters: String(sale?.repeaters || 0), assigned_control_id: sale?.assigned_control_id || '', origen_datos_cliente: 'manual', measure: false, measurement_phase: '', measurement_run: '', measurement_case: '' }; }
function readDraft(key: string, sale?: Sale | null): Draft | null { try { const value = JSON.parse(sessionStorage.getItem(key) || 'null') as Draft | null; if (value?.schema === 1 && value.saleVersion === (sale?.version ?? null) && value.data && typeof value.requestId === 'string' && typeof value.captureStartedAt === 'string') return value; } catch { /* Storage is optional. */ } return null; }
function Field({ id, label, required, hint, error, children, className = '' }: { id: string; label: string; required?: boolean; hint?: string; error?: string; children: ReactNode; className?: string }) { return <div className={`sf-field ${className}`}><label htmlFor={id}>{label}{required && <span aria-hidden="true"> *</span>}</label>{children}{error ? <small className="sf-field-error" id={`${id}-error`}>{error}</small> : hint ? <small id={`${id}-hint`}>{hint}</small> : null}</div>; }

export default function SaleForm({ sale, plans, users, profile, onClose, onSaved }: SaleFormProps) {
  const prefix = useId();
  const storageKey = `impacto-sale-draft-v1:${profile.id}:${sale?.id || 'new'}`;
  const [initialDraft] = useState(() => readDraft(storageKey, sale));
  const [values, setValues] = useState<FormValues>(() => ({ ...initialValues(sale), ...initialDraft?.data }));
  const requestId = useRef(initialDraft?.requestId || crypto.randomUUID());
  const captureStartedAt = useRef(initialDraft?.captureStartedAt || new Date().toISOString());
  const [clock, setClock] = useState<CaptureClock | null>(() => initialDraft ? initialDraft.clock ?? null : startClock());
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [duplicate, setDuplicate] = useState(false);
  const [duplicateConfirmed, setDuplicateConfirmed] = useState(false);
  const [storageAvailable, setStorageAvailable] = useState(true);
  const [restored, setRestored] = useState(Boolean(initialDraft));
  const applyClienteDni = useCallback((dni: string, cliente: ClientDniMatch) => {
    setValues(current => {
      if (current.document_type !== 'DNI' || current.document_number !== dni) return current;
      const client_name = current.client_name.trim() ? current.client_name : cliente.nombre_completo;
      const phone = current.phone || cliente.telefono || '';
      if (client_name === current.client_name && phone === current.phone) return current;
      return { ...current, client_name, phone, origen_datos_cliente: cliente.origen };
    });
    setErrors(current => ({
      ...current,
      client_name: undefined,
      phone: cliente.telefono ? undefined : current.phone,
    }));
  }, []);
  const lookup = useConsultaDni(applyClienteDni);
  const lookupMessage = lookupMessages[lookup.estado];
  const canEdit = !sale || (sale.advisor_id === profile.id && sale.status !== 'validada' && (profile.role === 'asesor' || profile.role === 'supervisor'));
  const selectedPlan = plans.find(plan => plan.id === values.plan_id);
  const originalPlan = sale && values.plan_id === sale.plan_id ? sale : null;
  const originalPlanAvailable = sale?.service_type === values.service_type;
  const availablePlans = plans.filter(plan => plan.service_type === values.service_type && plan.active && plan.id !== sale?.plan_id);
  const controls = users.filter(user => user.role === 'control' && user.active && user.team_id === profile.team_id);
  const fixed = values.service_type === 'fijo';
  const hasTv = fixed && Boolean(originalPlan ? originalPlan.plan_includes_tv : selectedPlan?.includes_tv);
  const fieldId = (name: keyof FormValues) => `${prefix}-${name}`;
  const accessibility = (name: keyof FormValues) => ({ id: fieldId(name), required: ['client_name', 'document_type', 'document_number', 'phone', 'plan_id', ...(fixed ? ['address', 'district'] : [])].includes(name), 'aria-invalid': Boolean(errors[name]), 'aria-describedby': errors[name] ? `${fieldId(name)}-error` : undefined });

  useEffect(() => { try { const draft: Draft = { clock, schema: 1, saleVersion: sale?.version ?? null, data: values, requestId: requestId.current, captureStartedAt: captureStartedAt.current }; sessionStorage.setItem(storageKey, JSON.stringify(draft)); } catch { setStorageAvailable(false); } }, [storageKey, sale?.version, values, clock]);

  function change<K extends keyof FormValues>(name: K, value: FormValues[K]) { setValues(current => ({ ...current, [name]: value })); setErrors(current => ({ ...current, [name]: undefined })); if (name === 'address') { setDuplicate(false); setDuplicateConfirmed(false); } }
  function changeDocument(document_type: FormValues['document_type'], document_number: string) {
    if (document_type === values.document_type && document_number === values.document_number) return;
    const clearContact = !sale && values.document_type === 'DNI' && /^\d{8}$/.test(values.document_number);
    setValues(current => ({
      ...current,
      document_type,
      document_number,
      client_name: clearContact ? '' : current.client_name,
      phone: clearContact ? '' : current.phone,
      origen_datos_cliente: 'manual',
    }));
    setErrors(current => ({
      ...current,
      document_number: undefined,
      client_name: clearContact ? undefined : current.client_name,
      phone: clearContact ? undefined : current.phone,
    }));
    setDuplicate(false);
    setDuplicateConfirmed(false);
    lookup.buscar(!sale && profile.role !== 'control' && document_type === 'DNI' ? document_number : '');
  }
  function changeService(service: ServiceType) { setValues(current => ({ ...current, service_type: service, operation_type: service === 'fijo' ? 'instalacion' : 'linea_nueva', plan_id: '', decoders: '0', repeaters: '0' })); setErrors({}); setDuplicate(false); setDuplicateConfirmed(false); }
  function changePlan(id: string) { setDuplicate(false); setDuplicateConfirmed(false); const plan = plans.find(item => item.id === id); setValues(current => ({ ...current, plan_id: id, decoders: (sale && id === sale.plan_id ? sale.plan_includes_tv : plan?.includes_tv) ? (Number(current.decoders) > 0 ? current.decoders : '1') : '0' })); setErrors(current => ({ ...current, plan_id: undefined, decoders: undefined })); }
  function discardDraft() { try { sessionStorage.removeItem(storageKey); } catch { /* Storage is optional. */ } lookup.buscar(''); setValues(initialValues(sale)); requestId.current = crypto.randomUUID(); captureStartedAt.current = new Date().toISOString(); setClock(startClock()); setRestored(false); setErrors({}); setError(''); setDuplicate(false); setDuplicateConfirmed(false); }
  function validate(): Errors { const found: Errors = {}; if (values.client_name.trim().length < 3) found.client_name = 'Ingresa el nombre completo (mínimo 3 caracteres).'; if (values.client_name.trim().length > 120) found.client_name = 'El nombre admite hasta 120 caracteres.'; if (values.document_type === 'DNI' ? !/^\d{8}$/.test(values.document_number) : !/^[a-zA-Z0-9]{9,12}$/.test(values.document_number)) found.document_number = values.document_type === 'DNI' ? 'El DNI debe tener exactamente 8 dígitos.' : 'El CE debe tener entre 9 y 12 caracteres alfanuméricos.'; if (!/^9\d{8}$/.test(values.phone)) found.phone = 'El celular debe tener 9 dígitos y comenzar en 9.'; if (!originalPlan && (!selectedPlan?.active || selectedPlan.service_type !== values.service_type)) found.plan_id = 'Selecciona un plan vigente para este servicio.'; if (fixed && values.address.trim().length < 5) found.address = 'Ingresa una dirección de instalación (mínimo 5 caracteres).'; if (fixed && values.district.trim().length < 2) found.district = 'Ingresa el distrito de instalación.'; if (fixed && hasTv && ![1, 2, 3].includes(Number(values.decoders))) found.decoders = 'Selecciona entre 1 y 3 decodificadores.'; if (fixed && ![0, 1, 2].includes(Number(values.repeaters))) found.repeaters = 'Selecciona entre 0 y 2 repetidores.'; if (!sale && profile.role === 'asesor' && values.measure) {
      if (!values.measurement_phase) found.measurement_phase = 'Selecciona la fase de la medición.';
      if (!values.measurement_run.trim()) found.measurement_run = 'Ingresa el código de jornada acordado con los demás asesores.';
      if (!values.measurement_case) found.measurement_case = 'Selecciona un caso del Anexo 4.';
    }
    return found;
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !canEdit) return;
    const found = validate();
    setErrors(found);
    const firstInvalid = Object.keys(found)[0] as keyof FormValues | undefined;
    if (firstInvalid) {
      document.getElementById(fieldId(firstInvalid))?.focus();
      return;
    }
    if (duplicate && !duplicateConfirmed) {
      setError('Confirma que deseas registrar una venta adicional con el mismo documento, plan y fecha (y dirección en hogar).');
      return;
    }
    const elapsedMs = clock ? monotonicNow() - clock.startedAt : NaN;
    const seconds = Number.isFinite(elapsedMs) && elapsedMs >= 0 ? Math.round(elapsedMs) / 1000 : null;
    if (!sale && profile.role === 'asesor' && values.measure && (seconds === null || clock?.release !== appRelease)) {
      setError('Este borrador se inició sin un cronómetro de esta versión. Para medir el caso, descarta el borrador e inicia una venta nueva.');
      return;
    }
    setSaving(true);
    setError('');
    const payload: SaleInput = {
      client_name: values.client_name.trim(),
      document_type: values.document_type,
      document_number: values.document_number.trim().toUpperCase(),
      phone: values.phone,
      address: fixed ? values.address.trim() : null,
      district: fixed ? values.district.trim() : null,
      service_type: values.service_type,
      operation_type: fixed ? 'instalacion' : values.operation_type,
      plan_id: values.plan_id,
      decoders: hasTv ? Number(values.decoders) : 0,
      repeaters: fixed ? Number(values.repeaters) : 0,
      assigned_control_id: values.assigned_control_id || null,
      duplicate_confirmed: duplicateConfirmed,
    };
    if (!sale) {
      payload.origen_datos_cliente = values.origen_datos_cliente;
      payload.capture_started_at = captureStartedAt.current;
      payload.capture_duration_seconds = seconds;
      payload.app_version = appRelease;
      if (profile.role === 'asesor' && values.measure && values.measurement_case && values.measurement_phase) {
        payload.measurement_phase = values.measurement_phase;
        payload.measurement_run = values.measurement_run.trim();
        payload.measurement_case = values.measurement_case;
      }
    }
    try {
      const saved = await api.saveSale(payload, sale?.id, sale?.version, requestId.current);
      try { sessionStorage.removeItem(storageKey); } catch { /* Storage is optional. */ }
      onSaved(saved);
    } catch (cause) {
      const message = errorText(cause);
      if ((cause instanceof ApiError && cause.code === '23505') || /DUPLICATE_SALE|Confirma el duplicado|venta reciente/i.test(message)) {
        setDuplicate(true);
        setError('Ya existe una venta con el mismo documento, plan y fecha; en hogar, también coincide la dirección. Revisa la información y confirma si corresponde registrar otra.');
      } else {
        setError(message);
      }
    } finally {
      setSaving(false);
    }
  }

  return <Modal title={sale ? 'Corregir venta' : 'Registrar nueva venta'} subtitle={sale ? `${sale.reference} · Al guardar, vuelve a la mesa de control.` : 'Completa los datos para enviarlos a la mesa de control.'} wide onClose={() => { if (!saving) onClose(); }}>
    <form className="sf-form" onSubmit={submit} noValidate>
      {!canEdit ? <div className="alert error" role="alert">Esta venta ya no admite correcciones con tu cuenta.</div> : null}
      {sale?.observation ? <div className="sf-observation"><Info size={18}/><div><strong>Observación de la mesa de control</strong><p>{sale.observation}</p></div></div> : null}
      {restored ? <div className="sf-draft-notice"><Clock3 size={16}/><span>Recuperamos tu borrador de esta sesión.</span><button type="button" onClick={discardDraft}>Descartar borrador</button></div> : null}
      <fieldset disabled={saving || !canEdit} className="sf-fieldset">
        <section className="sf-section"><div className="sf-section-title"><span>01</span><div><h3>Servicio y plan</h3><p>Elige la solución para tu cliente.</p></div></div>
          <div className="sf-service-options" role="group" aria-label="Tipo de servicio"><button type="button" aria-pressed={!fixed} className={!fixed ? 'selected' : ''} onClick={() => changeService('movil')}><Smartphone size={23}/><span><strong>Móvil</strong><small>Líneas y portabilidad</small></span>{!fixed && <Check size={18}/>}</button><button type="button" aria-pressed={fixed} className={fixed ? 'selected' : ''} onClick={() => changeService('fijo')}><Home size={23}/><span><strong>Hogar</strong><small>Internet por fibra óptica</small></span>{fixed && <Check size={18}/>}</button></div>
          <div className="sf-grid"><Field id={fieldId('operation_type')} label="Tipo de operación" required><select {...accessibility('operation_type')} value={values.operation_type} onChange={event => change('operation_type', event.target.value as FormValues['operation_type'])}>{fixed ? <option value="instalacion">Nueva instalación</option> : <><option value="linea_nueva">Línea nueva</option><option value="portabilidad">Portabilidad</option></>}</select></Field>
          <Field id={fieldId('plan_id')} label="Plan contratado" required error={errors.plan_id}><select {...accessibility('plan_id')} value={values.plan_id} onChange={event => changePlan(event.target.value)}><option value="">Selecciona un plan</option>{originalPlanAvailable && sale ? <option value={sale.plan_id}>{sale.plan_name} · {money(sale.monthly_price)} · Contratado</option> : null}{availablePlans.map(plan => <option key={plan.id} value={plan.id}>{plan.name} · {money(plan.monthly_price)}</option>)}</select></Field></div>
          {!availablePlans.length && !originalPlanAvailable ? <div className="sf-inline-note"><Info size={16}/>No hay planes vigentes para este servicio. Solicita al supervisor que habilite uno.</div> : null}
          <div className="sf-plan-summary"><div><span>Cargo fijo mensual</span><strong>{originalPlan ? money(originalPlan.monthly_price) : selectedPlan ? money(selectedPlan.monthly_price) : 'Selecciona un plan'}</strong></div><span><ShieldCheck size={16}/>{originalPlan ? 'Precio original del contrato' : 'Precio del catálogo vigente'}</span>{fixed ? <small>Fibra óptica{hasTv ? ' · Incluye televisión' : ' · Sin televisión'}</small> : null}</div>
          {fixed ? <div className="sf-grid sf-equipment"><Field id={fieldId('decoders')} label="Decodificadores" hint={hasTv ? 'El plan incluye televisión.' : 'Este plan no incluye televisión.'} error={errors.decoders}><select {...accessibility('decoders')} value={hasTv ? values.decoders : '0'} disabled={!hasTv || saving} onChange={event => change('decoders', event.target.value)}>{hasTv ? [1, 2, 3].map(number => <option key={number} value={number}>{number} {number === 1 ? 'decodificador' : 'decodificadores'}</option>) : <option value="0">0 · No aplica</option>}</select></Field><Field id={fieldId('repeaters')} label="Repetidores Wi-Fi" error={errors.repeaters}><select {...accessibility('repeaters')} value={values.repeaters} onChange={event => change('repeaters', event.target.value)}>{[0, 1, 2].map(number => <option key={number} value={number}>{number} {number === 1 ? 'repetidor' : 'repetidores'}</option>)}</select></Field></div> : null}
        </section>
        <section className="sf-section"><div className="sf-section-title"><span>02</span><div><h3>Datos del cliente</h3><p>Verifica los datos antes de registrar.</p></div><UserRound size={19}/></div>
          <div className="sf-grid">
          <Field id={fieldId('document_type')} label="Tipo de documento" required>
            <select {...accessibility('document_type')} value={values.document_type}
              onChange={event => changeDocument(event.target.value as FormValues['document_type'], '')}>
              <option value="DNI">DNI</option><option value="CE">Carné de extranjería</option>
            </select>
          </Field>
          <Field id={fieldId('document_number')} label="Número de documento" required error={errors.document_number}>
            <input {...accessibility('document_number')}
              aria-describedby={errors.document_number ? `${fieldId('document_number')}-error` : lookupMessage ? `${fieldId('document_number')}-consulta` : undefined}
              inputMode={values.document_type === 'DNI' ? 'numeric' : 'text'}
              placeholder={values.document_type === 'DNI' ? '8 dígitos' : '9 a 12 caracteres'}
              maxLength={values.document_type === 'DNI' ? 8 : 12}
              value={values.document_number}
              onChange={event => changeDocument(values.document_type, event.target.value.replace(values.document_type === 'DNI' ? /\D/g : /[^a-zA-Z0-9]/g, ''))}/>
            <small id={`${fieldId('document_number')}-consulta`} role="status" hidden={!lookupMessage}>{lookupMessage}</small>
          </Field>
          <Field id={fieldId('client_name')} label="Nombres y apellidos" required error={errors.client_name} className="sf-full"><input {...accessibility('client_name')} autoComplete="name" placeholder="Nombre completo del titular" maxLength={120} value={values.client_name} onChange={event => change('client_name', event.target.value)}/></Field>
          <Field id={fieldId('phone')} label="Celular de contacto" required error={errors.phone}><input {...accessibility('phone')} inputMode="numeric" autoComplete="tel-national" placeholder="9 dígitos" maxLength={9} value={values.phone} onChange={event => change('phone', event.target.value.replace(/\D/g, ''))}/></Field>
          {fixed ? <><Field id={fieldId('district')} label="Distrito de instalación" required error={errors.district}><input {...accessibility('district')} autoComplete="address-level2" placeholder="Distrito" maxLength={80} value={values.district} onChange={event => change('district', event.target.value)}/></Field><Field id={fieldId('address')} label="Dirección de instalación" required error={errors.address} className="sf-full"><input {...accessibility('address')} autoComplete="street-address" placeholder="Avenida, número, departamento y referencia" maxLength={300} value={values.address} onChange={event => change('address', event.target.value)}/></Field></> : null}
          </div>
        </section>
        <section className="sf-section sf-assignment"><div className="sf-section-title"><span>03</span><div><h3>Asignación de revisión</h3><p>La venta se registra como pendiente.</p></div><FileText size={19}/></div><Field id={fieldId('assigned_control_id')} label="Responsable de mesa de control" hint={sale ? 'Se conserva la asignación de revisión de esta venta.' : 'Sin asignación, cualquier integrante de mesa de control podrá revisarla.'}><select {...accessibility('assigned_control_id')} disabled={Boolean(sale)} value={values.assigned_control_id} onChange={event => change('assigned_control_id', event.target.value)}><option value="">Sin asignar</option>{values.assigned_control_id && !controls.some(user => user.id === values.assigned_control_id) ? <option value={values.assigned_control_id} disabled>Responsable no disponible · reasigna</option> : null}{controls.map(user => <option key={user.id} value={user.id}>{user.full_name}</option>)}</select></Field></section>
        {!sale && profile.role === 'asesor' && <section className="sf-measurement">
          <label className="sf-measurement-toggle">
            <input type="checkbox" checked={values.measure} onChange={event => change('measure', event.target.checked)}/>
            Incluir en la medición del Anexo 4
          </label>
          {values.measure && <div className="sf-grid">
            <Field id={fieldId('measurement_phase')} label="Fase" required error={errors.measurement_phase}>
              <select {...accessibility('measurement_phase')} required value={values.measurement_phase} onChange={event => change('measurement_phase', event.target.value as FormValues['measurement_phase'])}>
                <option value="">Selecciona la fase</option><option value="preprueba">Preprueba</option><option value="posprueba">Posprueba</option>
              </select>
            </Field>
            <Field id={fieldId('measurement_case')} label="Caso del Anexo 4" required error={errors.measurement_case}>
              <select {...accessibility('measurement_case')} required value={values.measurement_case} onChange={event => change('measurement_case', event.target.value as FormValues['measurement_case'])}>
                <option value="">Selecciona el caso</option>{MEASUREMENT_CASES.map(code => <option key={code} value={code}>{code}</option>)}
              </select>
            </Field>
            <Field id={fieldId('measurement_run')} label="Código de jornada" className="sf-full" required error={errors.measurement_run} hint="Los cuatro asesores deben usar el mismo código en esta medición.">
              <input {...accessibility('measurement_run')} aria-describedby={errors.measurement_run ? `${fieldId('measurement_run')}-error` : `${fieldId('measurement_run')}-hint`} required maxLength={80} value={values.measurement_run} onChange={event => change('measurement_run', event.target.value)}/>
            </Field>
            <p className="sf-measurement-release">Versión de la aplicación <code>{appRelease}</code></p>
          </div>}
        </section>}
      </fieldset>
      {error ? <div className="alert error" role="alert">{error}</div> : null}
      {duplicate ? <label className="sf-duplicate-confirm"><input type="checkbox" checked={duplicateConfirmed} disabled={saving} onChange={event => setDuplicateConfirmed(event.target.checked)}/><span>Verifiqué la venta anterior y confirmo registrar una venta adicional con el mismo documento, plan y fecha (y dirección en hogar).</span></label> : null}
      <footer className="sf-footer"><span><Clock3 size={15}/>{storageAvailable ? 'Tu borrador se conserva al cerrar esta ventana.' : 'El navegador no permite conservar el borrador.'}</span><div><button className="button secondary" type="button" disabled={saving} onClick={onClose}>Cancelar</button><button className="button primary" type="submit" disabled={saving || !canEdit || (!availablePlans.length && !originalPlanAvailable) || (duplicate && !duplicateConfirmed)}>{saving ? <LoaderCircle size={18} className="spin"/> : <ArrowRight size={18}/>} {saving ? 'Guardando venta…' : sale ? 'Guardar corrección' : duplicateConfirmed ? 'Confirmar y registrar' : 'Registrar venta'}</button></div></footer>
    </form>
  </Modal>;
}


