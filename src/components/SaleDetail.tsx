import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, Check, CheckCircle2, ChevronRight, Clock3, FileText, History, Home, LoaderCircle, Mail, MapPin, Pencil, Phone, ShieldCheck, Smartphone, UserRound } from 'lucide-react';
import { ApiError, api } from '../lib/api';
import type { AuditEvent, Profile, Sale } from '../lib/types';
import { Badge, dateTime, errorText, Modal, money, Service, Spinner, statusLabels } from './shared';
import './forms.css';

export interface SaleDetailProps { sale: Sale; profile: Profile; users: Profile[]; onClose: () => void; onEdit: (sale: Sale) => void; onUpdated: (sale: Sale) => void; onRefresh: () => Promise<boolean>; }
const operationLabels = { linea_nueva: 'Línea nueva', portabilidad: 'Portabilidad', instalacion: 'Nueva instalación' };
const auditLabels: Record<string, string> = { venta_creada: 'Venta registrada', venta_actualizada: 'Datos de venta corregidos', venta_corregida: 'Datos de venta corregidos', venta_observada: 'Venta observada', venta_validada: 'Venta validada', sale_created: 'Venta registrada', sale_updated: 'Datos de venta corregidos', sale_observed: 'Venta observada', sale_validated: 'Venta validada', sale_reviewed: 'Venta revisada', created: 'Venta registrada', updated: 'Datos de venta corregidos', observed: 'Venta observada', validated: 'Venta validada' };
function auditLabel(event: AuditEvent) { return auditLabels[event.action] || event.action.replace(/[_.]/g, ' '); }
function auditNote(event: AuditEvent): string | null { const details = event.details || {}; const observation = details.observation || details.motivo; if (typeof observation === 'string' && observation.trim()) return observation; const status = details.status || details.new_status; if (status === 'observada' || status === 'validada' || status === 'pendiente') return `Estado: ${statusLabels[status]}`; return null; }
function InfoItem({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) { return <div className={`sd-info-item ${wide ? 'sd-wide' : ''}`}><dt>{label}</dt><dd>{children}</dd></div>; }

export default function SaleDetail({ sale, profile, users, onClose, onEdit, onUpdated, onRefresh }: SaleDetailProps) {
  const [history, setHistory] = useState<AuditEvent[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState('');
  const [reviewMode, setReviewMode] = useState(false);
  const [observation, setObservation] = useState('');
  const [reviewError, setReviewError] = useState('');
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [updatedNotice, setUpdatedNotice] = useState(false);
  const previousVersion = useRef(sale.version);
  const historyRequest = useRef(0);
  useEffect(() => {
    if (previousVersion.current !== sale.version) {
      previousVersion.current = sale.version;
      setUpdatedNotice(true); setReviewMode(false); setReviewError(''); setNeedsRefresh(false);
    }
  }, [sale.version]);
  const person = (id: string | null) => id ? users.find(user => user.id === id)?.full_name || (id === profile.id ? profile.full_name : 'Usuario no disponible') : 'Sin asignar';
  const advisor = users.find(user => user.id === sale.advisor_id) || (sale.advisor_id === profile.id ? profile : undefined);
  const canEdit = sale.status !== 'validada' && sale.advisor_id === profile.id && (profile.role === 'asesor' || profile.role === 'supervisor');
  const canReview = sale.status !== 'validada' && (profile.role === 'supervisor' || (profile.role === 'control' && (!sale.assigned_control_id || sale.assigned_control_id === profile.id)));
  const fixed = sale.service_type === 'fijo';
  const loadHistory = useCallback(async () => {
    const request = ++historyRequest.current;
    setHistoryLoading(true); setHistoryError('');
    try { const events = await api.getSaleHistory(sale.id); if (request === historyRequest.current) setHistory(events); }
    catch (cause) { if (request === historyRequest.current) setHistoryError(errorText(cause)); }
    finally { if (request === historyRequest.current) setHistoryLoading(false); }
  }, [sale.id, sale.version]);
  useEffect(() => { void loadHistory(); return () => { historyRequest.current++; }; }, [loadHistory]);
  async function refreshDetail() {
    setRefreshing(true);
    try { if (await onRefresh()) { setNeedsRefresh(false); setReviewError(''); setReviewMode(false); setUpdatedNotice(true); } }
    finally { setRefreshing(false); }
  }
  async function review(status: 'observada' | 'validada') {
    if (!canReview || saving || refreshing || needsRefresh) return;
    if (status === 'observada' && (observation.trim().length < 5 || observation.trim().length > 1000)) {
      setReviewError('Describe la observación con entre 5 y 1000 caracteres para que el asesor pueda corregirla.');
      document.getElementById('sale-review-observation')?.focus(); return;
    }
    setSaving(true); setReviewError('');
    try { const updated = await api.reviewSale(sale.id, status, status === 'observada' ? observation.trim() : '', sale.version); onUpdated(updated); }
    catch (cause) { setReviewError(errorText(cause)); if (cause instanceof ApiError && (cause.code === 'PT409' || cause.code === '40001')) setNeedsRefresh(true); }
    finally { setSaving(false); }
  }

  return <Modal title="Detalle de venta" subtitle={`${sale.reference} · Registrada el ${dateTime(sale.created_at)}`} onClose={() => { if (!saving) onClose(); }} wide>
    <div className="sd-content">
      {updatedNotice && <div className="alert success" role="status">La venta se actualizó. Revisa los datos actuales antes de continuar.</div>}
      <div className="sd-summary"><div className="sd-customer-icon"><UserRound size={27}/></div><div><span className="sd-reference">{sale.reference}</span><h3>{sale.client_name}</h3><span>{sale.document_type} {sale.document_number}</span></div><Badge status={sale.status}/></div>
      {sale.status === 'observada' && sale.observation ? <div className="sf-observation"><AlertCircle size={20}/><div><strong>Esta venta necesita una corrección</strong><p>{sale.observation}</p>{sale.reviewed_at ? <small>{person(sale.reviewed_by)} · {dateTime(sale.reviewed_at)}</small> : null}</div></div> : null}
      {sale.status === 'validada' ? <div className="sd-validated"><CheckCircle2 size={19}/><div><strong>Venta validada</strong><p>{sale.reviewed_at ? `${person(sale.reviewed_by)} · ${dateTime(sale.reviewed_at)}` : 'La revisión de esta venta ha finalizado.'}</p></div></div> : null}
      <div className="sd-layout"><div className="sd-main">
        <section className="sd-section"><h4><FileText size={17}/>Servicio contratado</h4><dl className="sd-info-grid"><InfoItem label="Servicio"><Service type={sale.service_type}/></InfoItem><InfoItem label="Operación">{operationLabels[sale.operation_type]}</InfoItem><InfoItem label="Plan" wide>{sale.plan_name}</InfoItem><InfoItem label="Cargo fijo mensual"><strong className="sd-price">{money(sale.monthly_price)}</strong></InfoItem><InfoItem label="Versión del plan">{sale.plan_version}</InfoItem>{fixed ? <><InfoItem label="Tecnología">{sale.technology || 'Fibra óptica'}</InfoItem><InfoItem label="Equipos">{sale.decoders} {sale.decoders === 1 ? 'decodificador' : 'decodificadores'} · {sale.repeaters} {sale.repeaters === 1 ? 'repetidor' : 'repetidores'}</InfoItem></> : null}</dl><p className="sd-small-note">El precio y el plan corresponden al momento del registro.</p></section>
        <section className="sd-section"><h4><UserRound size={17}/>Datos de contacto</h4><dl className="sd-info-grid"><InfoItem label="Celular de contacto"><a href={`tel:${sale.phone}`}><Phone size={14}/>{sale.phone}</a></InfoItem><InfoItem label="Documento">{sale.document_type} {sale.document_number}</InfoItem>{fixed ? <><InfoItem label="Dirección de instalación" wide><MapPin size={14}/>{sale.address}</InfoItem><InfoItem label="Distrito">{sale.district}</InfoItem></> : null}</dl></section>
        <section className="sd-section"><h4><ShieldCheck size={17}/>Responsables</h4><dl className="sd-info-grid"><InfoItem label="Asesor comercial">{person(sale.advisor_id)}</InfoItem><InfoItem label="Mesa de control">{person(sale.assigned_control_id)}</InfoItem>{advisor?.email ? <InfoItem label="Correo del asesor" wide><a href={`mailto:${advisor.email}`}><Mail size={14}/>{advisor.email}</a></InfoItem> : null}<InfoItem label="Última actualización">{dateTime(sale.updated_at)}</InfoItem><InfoItem label="Versión del registro">{sale.version}</InfoItem></dl></section>
      </div><aside className="sd-history"><h4><History size={17}/>Historial de actividad</h4>{historyLoading ? <Spinner text="Cargando historial…"/> : historyError ? <div className="sd-history-error"><p role="alert">{historyError}</p><button className="button secondary" onClick={loadHistory}>Reintentar</button></div> : history.length ? <ol className="sd-timeline">{history.map(event => <li key={event.id}><span className={`sd-timeline-dot ${/valid/i.test(event.action) ? 'success' : /observ/i.test(event.action) ? 'warning' : ''}`}>{/valid/i.test(event.action) ? <Check size={11}/> : <Clock3 size={11}/>}</span><div><strong>{auditLabel(event)}</strong><span>{event.actor_id ? person(event.actor_id) : 'Sistema'}</span><time dateTime={event.created_at}>{dateTime(event.created_at)}</time>{auditNote(event) ? <p>{auditNote(event)}</p> : null}</div></li>)}</ol> : <p className="sd-small-note">Aún no hay eventos disponibles en el historial.</p>}</aside></div>
      {canReview ? <section className="sd-review"><div className="sd-review-title"><ShieldCheck size={20}/><div><h4>Revisión de mesa de control</h4><p>Comprueba los datos y el servicio antes de decidir.</p></div></div>{reviewMode ? <div className="sd-observation-editor"><label htmlFor="sale-review-observation">Motivo de la observación <span aria-hidden="true">*</span></label><textarea id="sale-review-observation" placeholder="Indica qué debe corregir el asesor…" minLength={5} maxLength={1000} rows={3} value={observation} disabled={saving} aria-invalid={Boolean(reviewError)} aria-describedby={reviewError ? 'sale-review-error' : 'sale-review-hint'} onChange={event => { setObservation(event.target.value); setReviewError(''); }}/><small id="sale-review-hint">{observation.length}/1000 caracteres · El asesor verá este mensaje.</small></div> : null}{reviewError || needsRefresh ? <div className="alert error" id="sale-review-error" role="alert">{reviewError || 'Actualiza el detalle antes de volver a revisar esta venta.'}{needsRefresh && <button className="button secondary" disabled={refreshing} onClick={() => void refreshDetail()}>{refreshing ? 'Actualizando…' : 'Actualizar detalle'}</button>}</div> : null}<div className="sd-review-actions">{reviewMode ? <><button className="button secondary" disabled={saving} onClick={() => { setReviewMode(false); setReviewError(''); }}>Cancelar observación</button><button className="button sd-observe-button" disabled={saving || refreshing || needsRefresh} onClick={() => review('observada')}>{saving ? <LoaderCircle size={17} className="spin"/> : <AlertCircle size={17}/>}Enviar observación</button></> : <><button className="button secondary" disabled={saving || refreshing || needsRefresh} onClick={() => { setReviewMode(true); setObservation(sale.observation || ''); }}><AlertCircle size={17}/>Observar venta</button><button className="button sd-validate-button" disabled={saving || refreshing || needsRefresh} onClick={() => review('validada')}>{saving ? <LoaderCircle size={17} className="spin"/> : <CheckCircle2 size={17}/>} {saving ? 'Guardando revisión…' : 'Validar venta'}</button></>}</div></section> : null}
      {!canReview && profile.role === 'control' && sale.status !== 'validada' ? <p className="sd-assigned-note"><InfoIcon/>{sale.assigned_control_id ? `La revisión está asignada a ${person(sale.assigned_control_id)}.` : 'Tu cuenta no tiene una revisión disponible para esta venta.'}</p> : null}
      <footer className="sd-footer"><button className="button secondary" onClick={onClose} disabled={saving}>Cerrar detalle</button>{canEdit ? <button className="button primary" onClick={() => onEdit(sale)} disabled={saving}><Pencil size={17}/>{sale.status === 'observada' ? 'Corregir venta' : 'Editar venta'}<ChevronRight size={17}/></button> : null}<span className="sd-footer-service">{fixed ? <Home size={15}/> : <Smartphone size={15}/>}Información protegida de tu equipo</span></footer>
    </div>
  </Modal>;
}
function InfoIcon() { return <AlertCircle size={16}/>; }

