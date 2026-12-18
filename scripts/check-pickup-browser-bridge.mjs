// Local-only transport for the independent CRM browser test; Supabase Auth is a fixture.
// The real checkout route, administration page, role checks and SQL RPCs are exercised.
import http from 'node:http';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import admin from '../api/medar-admin.js';
import cod from '../api/medar-cod.js';
export default async function browserTest(db,product,staff) {
 const env={MEDAR_CRM_PICKUP_ENABLED:'true',MEDAR_COD_TEST_ORIGIN:'https://medar.test',MEDAR_ORIGINS:'https://medar.test',SUPABASE_URL:'https://fixture.supabase.co',MEDAR_DB_SECRET_KEY:'sb_secret_not_a_credential',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',MEDAR_OWNER_IDS:randomUUID(),MEDAR_SELLER_IDS:staff};
 async function transport(url,init){
  const p=new URL(url); if(p.hostname!=='fixture.supabase.co')throw Error('fixture host');
  if(p.pathname==='/auth/v1/user')return init.headers.Authorization==='Bearer qa.fixture.seller'?Response.json({id:staff,email_confirmed_at:'2026-01-01'}):Response.json({}, {status:401});
  const fn=p.pathname.split('/').pop();
  const allowed=new Set(['medar_cod_pickup_ready_v2','medar_cod_catalog_ready_v2','medar_cod_ready_v2','medar_cod_pickup_create_v1','medar_cod_status','medar_cod_pickup_list_v1','medar_cod_pickup_transition_v1','medar_cod_pickup_stock_v1','medar_cod_pickup_payment_review_v1']);
  if(!allowed.has(fn))throw Error('unknown fixture RPC: '+fn);
  const args=Object.entries(JSON.parse(init.body));if(args.some(([k])=>!/^p_[a-z_]+$/.test(k)))throw Error('key');
  const q='select '+fn+'('+args.map(([k],i)=>k+'=> $'+(i+1)).join(',')+') AS value';
  const {rows}=await db.query(q,args.map(([k,v])=>k==='p_items'?JSON.stringify(v):v));return Response.json(rows[0].value);
 }
 const ac=admin.handlerFactory(env,transport),co=cod.handlerFactory(env,transport);
 const svc=http.createServer((req,res)=>{if(req.url==='/admin.html')return ac(req,res);if(req.url.startsWith('/api/medar-cod?'))return co(req,res);res.statusCode=404;res.end();});
 await new Promise(r=>svc.listen(0,'127.0.0.1',r));
 try{await new Promise((ok,fail)=>{const py=spawn('python3',[fileURLToPath(new URL('./check-pickup-browser.py',import.meta.url)),String(svc.address().port),product],{stdio:'inherit'});py.on('error',fail);py.on('exit',c=>c===0?ok():fail(Error('Chromium suite exit '+c)));});}finally{svc.closeAllConnections();await new Promise(r=>svc.close(r));}
}
