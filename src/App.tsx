import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { LayoutDashboard, ShoppingBag, ClipboardCheck, ChartNoAxesCombined, Layers3, UsersRound, History, LogOut, Bell, Menu, ChevronRight, RefreshCw, X, ShieldCheck } from 'lucide-react';
import { api } from './lib/api';
import { supabase } from './lib/supabase';
import type { Plan, Profile, Sale } from './lib/types';
import Auth from './components/Auth';
import Dashboard from './components/Dashboard';
import SalesReports from './components/SalesReports';
const Administration=lazy(()=>import('./components/Administration'));
const SaleForm=lazy(()=>import('./components/SaleForm'));
const SaleDetail=lazy(()=>import('./components/SaleDetail'));
import { Brand, Spinner, errorText, roleLabels } from './components/shared';
type Page='dashboard'|'ventas'|'validaciones'|'reportes'|'catalogo'|'usuarios'|'auditoria';
const navigation=[{id:'dashboard' as const,label:'Resumen general',icon:LayoutDashboard},{id:'ventas' as const,label:'Ventas',icon:ShoppingBag},{id:'validaciones' as const,label:'Mesa de control',icon:ClipboardCheck},{id:'reportes' as const,label:'Reportes',icon:ChartNoAxesCombined}];
const administration=[{id:'catalogo' as const,label:'Catálogo de planes',icon:Layers3},{id:'usuarios' as const,label:'Equipo y accesos',icon:UsersRound},{id:'auditoria' as const,label:'Bitácora',icon:History}];
export default function App() {
  const identity = useRef({ id: null as string | null, epoch: 0 });
  const [auth, setAuth] = useState<{ session: Session | null; epoch: number }>({ session: null, epoch: 0 });
  const [booting, setBooting] = useState(true);
  const isIdentityCurrent = useCallback((userId: string, epoch: number) => identity.current.id === userId && identity.current.epoch === epoch, []);

  useEffect(() => {
    let live = true;
    let authEvents = 0;
    function acceptSession(session: Session | null) {
      if (!live) return;
      const id = session?.user.id ?? null;
      if (identity.current.id !== id) identity.current = { id, epoch: identity.current.epoch + 1 };
      setAuth({ session, epoch: identity.current.epoch });
      setBooting(false);
    }
    const subscription = api.onAuthStateChange((_event, next) => { authEvents += 1; acceptSession(next); });
    const requestedAt = authEvents;
    api.getSession().then(session => { if (authEvents === requestedAt) acceptSession(session); }).catch(() => {
      if (live && authEvents === requestedAt) acceptSession(null);
    });
    return () => { live = false; subscription.unsubscribe(); };
  }, []);

  if (booting) return <div className="boot-screen"><Brand/><Spinner text="Preparando tu espacio de trabajo…"/></div>;
  if (!auth.session) return <Auth/>;
  return <Workspace key={auth.session.user.id + ':' + auth.epoch} userId={auth.session.user.id} identityEpoch={auth.epoch} isIdentityCurrent={isIdentityCurrent}/>;
}

interface WorkspaceProps {
  userId: string;
  identityEpoch: number;
  isIdentityCurrent: (userId: string, epoch: number) => boolean;
}
function Workspace({ userId, identityEpoch, isIdentityCurrent }: WorkspaceProps) {
 const [profile,setProfile]=useState<Profile|null>(null),[profileError,setProfileError]=useState('');
 const [sales,setSales]=useState<Sale[]>([]),[plans,setPlans]=useState<Plan[]>([]),[users,setUsers]=useState<Profile[]>([]),[loading,setLoading]=useState(false),[error,setError]=useState(''),[toast,setToast]=useState('');
 const [page,setPage]=useState<Page>('dashboard'),[mobileNav,setMobileNav]=useState(false),[form,setForm]=useState<Sale|null|undefined>(undefined),[detailId,setDetailId]=useState<string|null>(null),[revision,setRevision]=useState(0);
 const live=useRef(true),profileRequest=useRef(0),dataRequest=useRef(0),accessScope=useRef('');
 const isCurrent=useCallback(()=>live.current&&isIdentityCurrent(userId,identityEpoch),[userId,identityEpoch,isIdentityCurrent]);
 useEffect(()=>{live.current=true;return()=>{live.current=false;profileRequest.current++;dataRequest.current++;};},[]);
 const loadProfile=useCallback(async()=>{
   const request=++profileRequest.current;
   if(!isCurrent())return;
   setProfileError('');
   try{
     const next=await api.getProfile();
     if(!isCurrent()||request!==profileRequest.current||next.id!==userId)return;
     const nextScope=[next.id,next.team_id,next.role,next.active].join(':');
     if(accessScope.current!==nextScope){
       dataRequest.current++;setSales([]);setPlans([]);setUsers([]);setDetailId(null);setForm(undefined);setPage('dashboard');setError('');setToast('');setLoading(false);
       accessScope.current=nextScope;
     }
     setProfile(next);
   }catch(err){
     if(!isCurrent()||request!==profileRequest.current)return;
     dataRequest.current++;accessScope.current='';setProfileError(errorText(err));setProfile(null);setSales([]);setPlans([]);setUsers([]);setDetailId(null);setForm(undefined);setToast('');
   }
 },[isCurrent,userId]);
 useEffect(()=>{void loadProfile();},[loadProfile]);
 const refresh=useCallback(async():Promise<boolean>=>{
   if(!profile||!isCurrent())return false;
   const request=++dataRequest.current;
   setLoading(true);setError('');
   try{
     const [nextSales,nextPlans,nextUsers]=await Promise.all([api.listSales(),api.listPlans(),api.listUsers()]);
     if(!isCurrent()||request!==dataRequest.current)return false;
     setSales(nextSales);setPlans(nextPlans);setUsers(nextUsers);setRevision(v=>v+1);return true;
   }catch(err){if(isCurrent()&&request===dataRequest.current)setError(errorText(err));return false;}
   finally{if(isCurrent()&&request===dataRequest.current)setLoading(false);}
 },[profile,isCurrent]);
 useEffect(()=>{if(profile)void refresh();},[profile,refresh]);
 useEffect(()=>{
   if(!profile)return;
   let timer:number|undefined;
   function schedule(){window.clearTimeout(timer);timer=window.setTimeout(()=>void refresh(),450);}
   // Un mismo canal sigue las tablas publicadas durante el cambio de nombre.
   const channel = supabase.channel(`workspace-${profile.id}`)
     .on('postgres_changes', { event: '*', schema: 'public' }, payload => {
       switch (payload.table) {
         case 'usuarios':
         case 'profiles':
           if ((payload.new as { id?: string }).id === profile.id) void loadProfile();
           schedule();
           break;
         case 'ventas':
         case 'sales':
         case 'planes':
         case 'plans':
           schedule();
           break;
       }
     }).subscribe();
   return()=>{window.clearTimeout(timer);void supabase.removeChannel(channel);};
 },[profile,refresh,loadProfile]);
 useEffect(()=>{if(!toast)return;const timer=window.setTimeout(()=>setToast(''),5500);return()=>window.clearTimeout(timer);},[toast]);
 async function logout(){try{await api.signOut();}catch(err){if(isCurrent())setError(errorText(err));}}
 function navigate(next:Page){setPage(next);setMobileNav(false);setError('');}
 const renderScope=profile?[profile.id,profile.team_id,profile.role,profile.active].join(':'):'';
 function isCurrentScope(){return isCurrent()&&Boolean(renderScope)&&accessScope.current===renderScope;}
 function openDetail(sale:Sale){setDetailId(sale.id);}
 function saved(sale:Sale){if(!isCurrentScope())return;dataRequest.current++;setLoading(false);setSales(previous=>[sale,...previous.filter(item=>item.id!==sale.id)].sort((a,b)=>b.created_at.localeCompare(a.created_at)));setForm(undefined);setDetailId(null);setRevision(v=>v+1);setToast('Venta guardada. La información está actualizada.');}
 function reviewed(sale:Sale){if(!isCurrentScope())return;dataRequest.current++;setLoading(false);setSales(previous=>previous.map(item=>item.id===sale.id?sale:item));setDetailId(null);setRevision(v=>v+1);setToast(sale.status==='validada'?'Venta validada correctamente.':'Observación registrada. El asesor puede corregir la venta.');}
 if(!profile)return <div className="boot-screen"><Brand/>{profileError?<div className="account-blocked"><ShieldCheck size={36}/><h1>Revisemos tu acceso</h1><p>{profileError}</p><p>Las nuevas cuentas necesitan confirmar su correo y ser activadas por el supervisor.</p><div className="button-row"><button className="button secondary" onClick={()=>void loadProfile()}>Volver a comprobar</button><button className="button primary" onClick={()=>void logout()}>Cerrar sesión</button></div></div>:<Spinner text="Verificando tu acceso…"/>}</div>;
 const detail=sales.find(sale=>sale.id===detailId)??null;
 const pending=sales.filter(item=>item.status==='pendiente').length;
 const navItems=navigation.filter(item=>item.id!=='validaciones'||profile.role!=='asesor');
 const activeLabel=[...navigation,...administration].find(item=>item.id===page)?.label||'Resumen general';
 const initials=profile.full_name.trim().split(/\s+/).slice(0,2).map(word=>word[0]).join('').toUpperCase();
 return <div className="app-layout">{mobileNav&&<div className="sidebar-shade" onClick={()=>setMobileNav(false)}/>}<aside className={`sidebar ${mobileNav?'is-open':''}`}><div className="sidebar-brand"><Brand/><button className="icon-button mobile-close" aria-label="Cerrar menú" onClick={()=>setMobileNav(false)}><X size={20}/></button></div><div className="workspace-tag"><span className="workspace-avatar">IM</span><div><strong>Espacio comercial</strong><small>Impacto Móvil</small></div><ChevronRight size={15}/></div><span className="nav-label">PRINCIPAL</span><nav aria-label="Navegación principal">{navItems.map(item=><button className={`nav-item ${page===item.id?'active':''}`} key={item.id} onClick={()=>navigate(item.id)}><item.icon size={19}/><span>{item.label}</span>{item.id==='validaciones'&&pending>0&&<b>{pending}</b>}</button>)}</nav>{profile.role==='supervisor'&&<><span className="nav-label">ADMINISTRACIÓN</span><nav aria-label="Administración">{administration.map(item=><button key={item.id} className={`nav-item ${page===item.id?'active':''}`} onClick={()=>navigate(item.id)}><item.icon size={19}/><span>{item.label}</span></button>)}</nav></>}<div className="sidebar-bottom"><div className="operation-note"><span className="live-dot"/> Operación conectada<p>Información compartida, equipo alineado.</p></div><button className="sidebar-user" onClick={()=>void logout()} title="Cerrar sesión"><span className="avatar">{initials}</span><span><strong>{profile.full_name}</strong><small>{roleLabels[profile.role]}</small></span><LogOut size={17}/></button></div></aside><div className="main-layout"><header className="topbar"><div className="breadcrumb"><button className="icon-button mobile-menu" aria-label="Abrir menú" onClick={()=>setMobileNav(true)}><Menu size={22}/></button><span>Mi espacio</span><ChevronRight size={14}/><strong>{activeLabel}</strong></div><div className="topbar-right"><span className="today">{new Intl.DateTimeFormat('es-PE',{day:'numeric',month:'long',year:'numeric'}).format(new Date())}</span><button className="icon-button refresh-button" title="Actualizar información" aria-label="Actualizar información" disabled={loading} onClick={()=>void refresh()}><RefreshCw className={loading?'spin':''} size={18}/></button>{profile.role!=='asesor'&&<button className="notification" aria-label={`${pending} ventas pendientes de revisión`} onClick={()=>navigate('validaciones')}><Bell size={19}/>{pending>0&&<i/>}</button>}<span className="avatar top-avatar">{initials}</span></div></header><main className="page-content">{error&&<div className="alert error global-alert" role="alert"><span>{error}</span><button className="text-link" onClick={()=>void refresh()}>Reintentar</button><button className="icon-button" onClick={()=>setError('')} aria-label="Cerrar aviso"><X size={16}/></button></div>}{loading&&sales.length===0?<Spinner/>:page==='dashboard'?<Dashboard sales={sales} profile={profile} users={users} onNew={()=>setForm(null)} onOpen={openDetail} onNavigate={navigate}/>:page==='ventas'||page==='validaciones'||page==='reportes'?<SalesReports key={page} mode={page} sales={sales} profile={profile} users={users} onOpen={openDetail} onNew={()=>setForm(null)}/>:<Suspense fallback={<Spinner/>}><Administration mode={page} plans={plans} users={users} profile={profile} revision={revision} onPlansChange={next=>{if(isCurrentScope())setPlans(next);}} onUsersChange={next=>{if(isCurrentScope())setUsers(next);}} notify={message=>{if(isCurrentScope())setToast(message);}}/></Suspense>}<footer className="page-footer"><span>© {new Date().getFullYear()} Impacto Móvil</span><span>Gestión comercial · Cada venta cuenta.</span></footer></main></div>{toast&&<div className="toast" role="status"><ShieldCheck size={19}/>{toast}<button className="icon-button" aria-label="Cerrar notificación" onClick={()=>setToast('')}><X size={16}/></button></div>}{form!==undefined&&profile.role!=='control'&&<Suspense fallback={<div className="modal-backdrop"><Spinner text="Preparando formulario…"/></div>}><SaleForm sale={form} plans={plans} users={users} profile={profile} onClose={()=>setForm(undefined)} onSaved={saved}/></Suspense>}{detail&&<Suspense fallback={<div className="modal-backdrop"><Spinner text="Preparando detalle…"/></div>}><SaleDetail sale={detail} users={users} profile={profile} onClose={()=>setDetailId(null)} onEdit={sale=>{setDetailId(null);setForm(sale);}} onUpdated={reviewed} onRefresh={refresh}/></Suspense>}</div>;
}


