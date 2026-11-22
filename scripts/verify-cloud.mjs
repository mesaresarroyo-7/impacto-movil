import { createClient } from '@supabase/supabase-js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';


async function updateVersioned(client, table, id, changes) {
  const current = await client.from(table).select('version').eq('id', id).single();
  if (current.error) return current;
  return client.from(table).update({ ...changes, version: current.data.version + 1 }).eq('id', id).eq('version', current.data.version).select('*').single();
}

export async function verifyCloud({ url, key, password, emails, onProgress = () => {} }) {
  const results = [];
  const clients = {};
  const run = async (name, action) => {
    onProgress(name);
    try { const detail = await action(); results.push({name, passed:true, detail:detail ?? null}); }
    catch (error) { results.push({name, passed:false, detail:error.message}); }
  };
  for (const role of ['supervisor','control','asesor','asesor2']) {
    onProgress('Login '+role);
    const client = createClient(url,key,{db:{retry:false},global:{fetch:(input,init={})=>fetch(input,{...init,signal:AbortSignal.timeout(12000)})},auth:{persistSession:false,autoRefreshToken:false,storageKey:`verify-${role}-${randomUUID()}`}});
    const {data,error}=await client.auth.signInWithPassword({email:emails[role],password});
    if(error) throw new Error(`Login ${role}: ${error.message}`);
    clients[role]={client,user:data.user};
  }
  const anon=createClient(url,key,{db:{retry:false},auth:{persistSession:false,autoRefreshToken:false,storageKey:'verify-anon'}});
  await run('Acceso anónimo denegado a ventas',async()=>{
    const {data,error}=await anon.from('ventas').select('id');
    assert.ok(error || data?.length===0); return 'Sin ventas accesibles';
  });
  const {data:plans,error:planError}=await clients.asesor.client.from('planes').select('*').eq('active',true);
  if(planError)throw planError;
  const plan=plans.find(p=>p.service_type==='movil'); assert.ok(plan);
  const requestId=randomUUID();
  const base={client_name:'Prueba técnica del sistema',document_type:'DNI',document_number:String(Math.floor(10000000+Math.random()*89999999)),phone:'999111222',address:null,district:null,service_type:'movil',operation_type:'linea_nueva',plan_id:plan.id,decoders:0,repeaters:0,duplicate_confirmed:false,capture_started_at:new Date(Date.now()-65000).toISOString()};
  let sale;
  const save=async(client,payload,id=null,version=null,request=requestId)=>client.rpc('save_sale',{p_payload:payload,p_sale_id:id,p_expected_version:version,p_request_id:request});
  const review=async(client,id,status,observation,version)=>client.rpc('review_sale',{p_sale_id:id,p_status:status,p_observation:observation,p_expected_version:version});
  const one=data=>Array.isArray(data)?data[0]:data;
  await run('Registro móvil real y precio del catálogo',async()=>{
    const {data,error}=await save(clients.asesor.client,base);if(error)throw error;sale=one(data);assert.ok(sale.id);assert.equal(Number(sale.monthly_price),Number(plan.monthly_price));return sale.reference;
  });
  if(sale){
    await run('Reintento conserva el mismo identificador',async()=>{
      const {data,error}=await save(clients.asesor.client,base);if(error)throw error;assert.equal(one(data).id,sale.id);return sale.id;
    });
    await run('Asesor no consulta ventas de otro asesor',async()=>{
      const {data,error}=await clients.asesor2.client.from('ventas').select('id').eq('id',sale.id);assert.ok(error||data.length===0);
    });
    await run('Precio protegido frente a cambios directos',async()=>{
      await clients.asesor.client.from('ventas').update({monthly_price:1,version:sale.version+1}).eq('id',sale.id);
      const {data,error}=await clients.asesor.client.from('ventas').select('monthly_price').eq('id',sale.id).single(); if(error)throw error; assert.equal(Number(data.monthly_price),Number(plan.monthly_price));
    });
    await run('Estado protegido frente a actualizaciones directas del asesor',async()=>{
      await clients.asesor.client.from('ventas').update({status:'validada',version:sale.version+1}).eq('id',sale.id);
      const {data,error}=await clients.asesor.client.from('ventas').select('status').eq('id',sale.id).single(); if(error)throw error; assert.equal(data.status,'pendiente');
    });
    await run('Asesor no puede aprobar su venta',async()=>{
      const {error}=await review(clients.asesor.client,sale.id,'validada',null,sale.version);assert.ok(error);return error.message;
    });
    await run('Mesa de control observa con motivo',async()=>{
      const {data,error}=await review(clients.control.client,sale.id,'observada','Verificar teléfono de contacto',sale.version);if(error)throw error;sale=one(data);assert.equal(sale.status,'observada');
    });
    await run('Conflicto de versiones detectado',async()=>{
      const {error}=await save(clients.asesor.client,{...base,phone:'988111222'},sale.id,0);assert.equal(error?.code,'PT409');return error.message;
    });
    await run('Asesor corrige y reenvía para revisión',async()=>{
      const {data,error}=await save(clients.asesor.client,{...base,phone:'988111222'},sale.id,sale.version);if(error)throw error;sale=one(data);assert.equal(sale.status,'pendiente');
    });
    await run('Mesa de control valida la venta corregida',async()=>{
      const {data,error}=await review(clients.control.client,sale.id,'validada',null,sale.version);if(error)throw error;sale=one(data);assert.equal(sale.status,'validada');assert.equal(sale.reviewed_by,clients.control.user.id);
    });
    await run('Bitácora conserva creación y cambios',async()=>{
      const {data,error}=await clients.supervisor.client.from('historial').select('*').eq('sale_id',sale.id);if(error)throw error;assert.ok(data.length>=4);return `${data.length} eventos`;
    });
    await run('Bitácora no permite inserción del cliente',async()=>{
      const {error}=await clients.asesor.client.from('historial').insert({sale_id:sale.id,actor_id:clients.asesor.user.id,action:'evento_falso',details:{}});assert.ok(error);
    });
  }
  await run('Reglas comerciales verificadas en servidor',async()=>{
    const {error}=await save(clients.asesor.client,{...base,document_number:'87654321',decoders:3},null,null,randomUUID());assert.ok(error);return error.message;
  });
  await run('Rol del asesor protegido contra autoasignación',async()=>{
    const current=await clients.asesor.client.from('usuarios').select('version').eq('id',clients.asesor.user.id).single();if(current.error)throw current.error;
    const {error}=await clients.asesor.client.from('usuarios').update({role:'supervisor',version:current.data.version+1}).eq('id',clients.asesor.user.id).eq('version',current.data.version);
    const {data}=await clients.asesor.client.from('usuarios').select('role').eq('id',clients.asesor.user.id).single();assert.equal(data.role,'asesor');return error?.message??'Sin modificación';
  });
  await run('Desactivación bloquea también una sesión existente',async()=>{
    try {
      const {error}=await updateVersioned(clients.supervisor.client,'usuarios',clients.asesor2.user.id,{active:false});if(error)throw error;
      const {data,error:readError}=await clients.asesor2.client.from('ventas').select('id');assert.ok(readError||data.length===0);
      const {error:writeError}=await save(clients.asesor2.client,{...base,document_number:'76543210'},null,null,randomUUID());assert.ok(writeError);
    } finally {
      const {error}=await updateVersioned(clients.supervisor.client,'usuarios',clients.asesor2.user.id,{active:true});if(error)throw error;
    }
  });
  await run('Concurrencia de ocho consultas sin errores',async()=>{
    const times=[]; for(let batch=0;batch<5;batch++) times.push(...await Promise.all(Array.from({length:8},async(_,i)=>{
      const started=performance.now();const {error}=await clients[i%2?'control':'supervisor'].client.from('ventas').select('id').limit(50);if(error)throw error;return Math.round(performance.now()-started);
    })));
    times.sort((a,b)=>a-b);return {operations:times.length,p95Ms:times[Math.ceil(times.length*.95)-1],maxMs:times.at(-1),under3s:times.filter(t=>t<=3000).length};
  });
  for(const {client} of Object.values(clients)) await client.auth.signOut({scope:'local'});
  return {date:new Date().toISOString(),passed:results.filter(r=>r.passed).length,total:results.length,results,saleId:sale?.id};
}





