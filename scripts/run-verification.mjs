import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { verifyCloud } from './verify-cloud.mjs';
const env=Object.fromEntries((await readFile(new URL('../.env.local',import.meta.url),'utf8')).trim().replace(/^\uFEFF/,'').split(/\r?\n/).map(line=>{const i=line.indexOf('=');return [line.slice(0,i),line.slice(i+1)];}));
const credentials=await readFile(new URL('../CREDENCIALES.txt',import.meta.url),'utf8');
const password=credentials.match(/Contrasena de las cuatro cuentas:\s*(\S+)/)?.[1];
if(!password)throw new Error('Falta la contraseña en CREDENCIALES.txt');
const emails=Object.fromEntries(['supervisor','control','asesor','asesor2'].map(role=>[role,role+'@impactomovil.test']));
const report=await verifyCloud({url:env.VITE_SUPABASE_URL,key:env.VITE_SUPABASE_PUBLISHABLE_KEY,password,emails,onProgress:message=>console.log(message)});
await mkdir(new URL('../.local/',import.meta.url),{recursive:true});
await writeFile(new URL('../.local/verificacion-cloud.json',import.meta.url),JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
process.exit(report.passed===report.total?0:1);

