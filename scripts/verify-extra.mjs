import { createClient } from '@supabase/supabase-js';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { randomUUID, randomInt } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';


async function updateVersioned(client, table, id, changes) {
  const current = await client.from(table).select('version').eq('id', id).single();
  if (current.error) return current;
  return client.from(table).update({ ...changes, version: current.data.version + 1 }).eq('id', id).eq('version', current.data.version).select('*').single();
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = Object.fromEntries((await readFile(path.join(root,'.env.local'),'utf8')).split(/\r?\n/).filter(line=>line.includes('=')&&!line.trim().startsWith('#')).map(line=>{const i=line.indexOf('=');return [line.slice(0,i).trim(),line.slice(i+1).trim().replace(/^['"]|['"]$/g,'')];}));
const credentialText=await readFile(path.join(root,'CREDENCIALES.txt'),'utf8');
const password=credentialText.match(/Contrasena de las cuatro cuentas:\s*(\S+)/)?.[1];
if(!password||!env.VITE_SUPABASE_URL||!env.VITE_SUPABASE_PUBLISHABLE_KEY) throw new Error('Configuración de pruebas incompleta');
const timedFetch=async(input,init={})=>{const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),10000);try{return await fetch(input,{...init,signal:controller.signal});}finally{clearTimeout(timer);}};
const clients={};
const results=[];
const report={date:new Date().toISOString(),scope:'Pruebas técnicas adicionales con datos ficticios; no constituyen UAT.',results};
const one=value=>Array.isArray(value)?value[0]:value;
const assert=(condition,message)=>{if(!condition)throw new Error(message);};
const ok=(response,label)=>{if(response.error)throw new Error(`${label}: ${response.error.code||'error_de_red'}`);return one(response.data);};
const test=async(name,action)=>{const start=performance.now();try{const detail=await action();results.push({name,passed:true,durationMs:Math.round(performance.now()-start),detail:detail||'Verificado'});}catch(error){results.push({name,passed:false,durationMs:Math.round(performance.now()-start),detail:error.message});}};
const doc=()=>String(randomInt(10000000,99999999));
const payload=(plan,document=doc())=>({client_name:'Prueba reglas adicionales · demo',document_type:'DNI',document_number:document,phone:'999111222',address:plan.service_type==='fijo'?'Av. Prueba 480 · demo':null,district:plan.service_type==='fijo'?'Distrito demo':null,service_type:plan.service_type,operation_type:plan.service_type==='fijo'?'instalacion':'linea_nueva',plan_id:plan.id,decoders:plan.includes_tv?2:0,repeaters:plan.service_type==='fijo'?1:0,duplicate_confirmed:false,capture_started_at:new Date(Date.now()-45000).toISOString()});
const save=(client,input,id=null,version=null,request=randomUUID())=>client.rpc('save_sale',{p_payload:input,p_sale_id:id,p_expected_version:version,p_request_id:request});
let restorePlan=null;
try {
  for(const role of ['supervisor','control','asesor','asesor2']){const client=createClient(env.VITE_SUPABASE_URL,env.VITE_SUPABASE_PUBLISHABLE_KEY,{db:{retry:false},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,storageKey:`extra-${role}-${randomUUID()}`},global:{fetch:timedFetch}});const login=await client.auth.signInWithPassword({email:`${role}@impactomovil.test`,password});if(login.error)throw new Error(`Login de pruebas falló: ${login.error.code||'error'}`);clients[role]=client;}
  const catalogResponse=await clients.asesor.from('planes').select('*').eq('active',true);
  if(catalogResponse.error)throw new Error('No se pudo leer el catálogo de pruebas');
  const plans=catalogResponse.data;
  const tv=plans.find(plan=>plan.service_type==='fijo'&&plan.includes_tv);
  const fixed=plans.find(plan=>plan.service_type==='fijo'&&!plan.includes_tv);
  const mobile=plans.find(plan=>plan.service_type==='movil');
  assert(tv&&fixed&&mobile,'Catálogo de pruebas incompleto');
  const fixedInput=payload(tv);let originalSale;
  await test('Fijo con TV, fibra y equipamiento válido',async()=>{originalSale=ok(await save(clients.asesor,fixedInput),'Registro fijo');assert(originalSale.status==='pendiente'&&originalSale.plan_includes_tv&&originalSale.decoders===2&&originalSale.repeaters===1&&originalSale.technology==='Fibra óptica','Snapshot fijo incorrecto');return 'Fibra, TV y equipos aceptados';});
  await test('Fijo sin dirección rechazado por servidor',async()=>{const result=await save(clients.asesor,{...payload(tv),address:null});assert(result.error?.code==='P0001'&&/dirección/i.test(result.error.message),'No se recibió el rechazo comercial por dirección');return {code:result.error.code};});
  await test('CE de ocho caracteres rechazado',async()=>{const result=await save(clients.asesor,{...payload(mobile),document_type:'CE',document_number:doc()});assert(result.error?.code==='P0001'&&/Documento inválido/i.test(result.error.message),'No se recibió el rechazo comercial por CE de ocho caracteres');return {code:result.error.code};});
  await test('CE de nueve caracteres aceptado',async()=>{const sale=ok(await save(clients.asesor,{...payload(mobile),document_type:'CE',document_number:String(randomInt(100000000,999999999))}),'CE válido');assert(sale.document_type==='CE'&&sale.document_number.length===9,'CE válido incorrecto');return 'CE válido guardado';});
  const duplicateRequest=randomUUID();
  await test('Duplicado entre asesores por documento, plan, fecha Lima y dirección',async()=>{assert(originalSale,'Falta venta inicial');const result=await save(clients.asesor2,{...fixedInput,address:'  AV. PRUEBA 480 · DEMO  '},null,null,duplicateRequest);assert(result.error?.code==='23505','No se detectó el duplicado exacto entre asesores');return {code:result.error.code};});
  await test('Duplicado explícitamente confirmado aceptado',async()=>{assert(originalSale,'Falta venta inicial');const sale=ok(await save(clients.asesor2,{...fixedInput,duplicate_confirmed:true},null,null,duplicateRequest),'Duplicado confirmado');const limaDate=date=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Lima',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(date));assert(sale.id!==originalSale.id&&limaDate(sale.created_at)===limaDate(originalSale.created_at),'Confirmación de duplicado incorrecta');return 'Nueva venta aceptada con confirmación';});
  await test('Mismo documento y fecha con otro plan permitido',async()=>{ok(await save(clients.asesor2,{...payload(fixed,fixedInput.document_number),address:fixedInput.address}),'Otro plan');return 'El plan distinto no dispara duplicado';});
  await test('Mismo documento y plan con otra dirección permitido en fijo',async()=>{ok(await save(clients.asesor2,{...fixedInput,address:'Jr. Otra Prueba 950 · demo'}),'Otra dirección');return 'La dirección distinta no dispara duplicado';});
  await test('Venta conserva precio y versión históricos al corregirse',async()=>{assert(originalSale,'Falta venta inicial');restorePlan={id:tv.id,monthly_price:tv.monthly_price};try{const changed=ok(await updateVersioned(clients.supervisor,'planes',tv.id,{monthly_price:Number(tv.monthly_price)+1.23}),'Cambio temporal de catálogo');assert(Number(changed.monthly_price)!==Number(tv.monthly_price),'El catálogo no cambió');const edited=ok(await save(clients.asesor,{...fixedInput,phone:'988111222'},originalSale.id,originalSale.version),'Corrección con snapshot');assert(Number(edited.monthly_price)===Number(originalSale.monthly_price)&&edited.plan_version===originalSale.plan_version&&edited.plan_includes_tv===originalSale.plan_includes_tv,'La corrección alteró el snapshot histórico');return 'Precio, versión y TV históricos preservados';}finally{ok(await updateVersioned(clients.supervisor,'planes',restorePlan.id,{monthly_price:restorePlan.monthly_price}),'Restauración de catálogo');const restored=ok(await clients.supervisor.from('planes').select('monthly_price').eq('id',restorePlan.id).single(),'Comprobación de restauración');assert(Number(restored.monthly_price)===Number(restorePlan.monthly_price),'El precio no quedó restaurado');restorePlan=null;}});
  await test('Protección del último supervisor activo',async()=>{const users=await clients.supervisor.from('usuarios').select('id,role,active');assert(!users.error,'No se pudieron leer supervisores');const activeSupervisors=users.data.filter(user=>user.role==='supervisor'&&user.active);assert(activeSupervisors.length===1,'Se requiere exactamente un supervisor activo para esta prueba');const id=activeSupervisors[0].id;const result=await updateVersioned(clients.supervisor,'usuarios',id,{role:'asesor'});assert(result.error?.code==='P0001'&&/supervisor activo/i.test(result.error.message),'No se recibió la protección explícita del último supervisor');const unchanged=ok(await clients.supervisor.from('usuarios').select('role,active').eq('id',id).single(),'Verificación de supervisor');assert(unchanged.role==='supervisor'&&unchanged.active,'El último supervisor fue modificado');return {code:result.error.code,unchanged:true};});
} catch(error){results.push({name:'Preparación o ejecución global',passed:false,detail:error.message});}
finally {
  if(restorePlan&&clients.supervisor){try{ok(await updateVersioned(clients.supervisor,'planes',restorePlan.id,{monthly_price:restorePlan.monthly_price}),'Restauración final de catálogo');restorePlan=null;}catch(error){results.push({name:'Restauración final del catálogo',passed:false,detail:error.message});}}
  for(const client of Object.values(clients)){try{await client.auth.signOut({scope:'local'});}catch{}}
  report.passed=results.filter(result=>result.passed).length;report.total=results.length;report.catalogRestored=restorePlan===null;
  await mkdir(path.join(root,'.local'),{recursive:true});await writeFile(path.join(root,'.local','verificacion-extra.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({passed:report.passed,total:report.total,catalogRestored:report.catalogRestored,failed:results.filter(result=>!result.passed).map(result=>({name:result.name,detail:result.detail}))}));
  process.exitCode=report.passed===report.total&&report.catalogRestored?0:1;
}

