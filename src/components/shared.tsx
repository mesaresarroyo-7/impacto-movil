import { useEffect, useRef, type ReactNode } from 'react';
import { X, Inbox, LoaderCircle, ArrowUpRight, RadioTower } from 'lucide-react';
import type { SaleStatus, ServiceType } from '../lib/types';
export const money = (value: number) => new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' }).format(value);
export const day = (value: string) => new Intl.DateTimeFormat('es-PE', { day:'2-digit', month:'short', year:'numeric' }).format(new Date(value));
export const dateTime = (value: string) => new Intl.DateTimeFormat('es-PE', { day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' }).format(new Date(value));
export const statusLabels: Record<SaleStatus,string> = { pendiente: 'Pendiente', observada: 'Observada', validada: 'Validada' };
export const serviceLabels: Record<ServiceType,string> = { movil:'Móvil', fijo:'Hogar' };
export const roleLabels = { asesor:'Asesor comercial', control:'Mesa de control', supervisor:'Supervisor' };
export const errorText = (error:unknown) => error instanceof Error ? error.message : 'No se pudo completar la operación. Inténtalo de nuevo.';
export function Brand({ compact=false }: {compact?:boolean}) { return <div className="brand"><span className="brand-mark"><RadioTower size={23} strokeWidth={2.5}/></span>{!compact && <span>impacto<span className="brand-light">móvil</span><small>GESTIÓN COMERCIAL</small></span>}</div>; }
export function Badge({ status }: {status:SaleStatus}) { return <span className={`badge ${status}`}><i/>{statusLabels[status]}</span>; }
export function Service({ type }: {type:ServiceType}) { return <span className={`service-tag ${type}`}>{serviceLabels[type]}</span>; }
export function Empty({ title='Aún no hay registros', text='Los nuevos registros aparecerán aquí.', action }: { title?:string;text?:string;action?:ReactNode }) { return <div className="empty"><span><Inbox size={29}/></span><h3>{title}</h3><p>{text}</p>{action}</div>; }
export function Spinner({ text='Cargando información…' }: {text?:string}) { return <div className="loading"><LoaderCircle className="spin" size={24}/><span>{text}</span></div>; }
export function Modal({ title, subtitle, children, onClose, wide=false }: {title:string;subtitle?:string;children:ReactNode;onClose:()=>void;wide?:boolean}) {
  const ref=useRef<HTMLDivElement>(null);
  const onCloseRef=useRef(onClose); onCloseRef.current=onClose;
  useEffect(()=>{ const previous=document.activeElement as HTMLElement|null; const original=document.body.style.overflow; document.body.style.overflow='hidden'; ref.current?.focus(); function key(e:KeyboardEvent){ if(e.key==='Escape')onCloseRef.current(); if(e.key==='Tab'){const nodes=ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex="0"]'); if(!nodes?.length)return; const first=nodes[0],last=nodes[nodes.length-1]; if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}} } document.addEventListener('keydown',key); return()=>{document.body.style.overflow=original;document.removeEventListener('keydown',key);previous?.focus();};},[]);
  return <div className="modal-backdrop" onClick={e=>{if(e.target===e.currentTarget)onClose();}}><div className={`modal ${wide?'modal-wide':''}`} ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}><div className="modal-head"><div><h2>{title}</h2>{subtitle&&<p>{subtitle}</p>}</div><button className="icon-button" aria-label="Cerrar ventana" onClick={onClose}><X size={22}/></button></div>{children}</div></div>;
}
export function PageTitle({eyebrow,title,description,action}:{eyebrow:string;title:string;description:string;action?:ReactNode}) { return <div className="page-title"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div>{action}</div>; }
export function Metric({label,value,note,icon,tone='orange'}:{label:string;value:ReactNode;note:string;icon:ReactNode;tone?:string}) {return <article className="metric"><div className="metric-top"><span>{label}</span><span className={`metric-icon ${tone}`}>{icon}</span></div><strong>{value}</strong><small>{note}</small></article>;}
export function TextLink({children,onClick}:{children:ReactNode;onClick:()=>void}){return <button className="text-link" onClick={onClick}>{children}<ArrowUpRight size={15}/></button>;}
