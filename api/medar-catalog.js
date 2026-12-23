'use strict';
const {restockActions,handleRestock}=require('../server/medar-restock-runtime');
const cities = require('../assets/ua-review-cities.json');
const {isIP} = require('node:net');
const {createHmac} = require('node:crypto');
const {originsFor, ownerFor} = require('../server/medar-access');
const {readJsonSource, parseJsonSource} = require('../server/medar-json-body');
const maxBytes = 16384;
const id = /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const states = {pending:['approved','rejected'],approved:['hidden'],rejected:[],hidden:['approved']};
const fields = 'id,product_id,display_name,body,status,created_at';
const reviewFields = fields+',rating,city';
const foldCity = value => value.normalize('NFC').replace(/[’ʼ]/g,"'").toLocaleLowerCase('uk-UA');
const cityNames = new Map(cities.map(city=>[foldCity(city),city]));
const present = r => ({id:r.id,productId:r.product_id,displayName:r.display_name,text:r.body,status:r.status,createdAt:r.created_at,
  rating:r.rating??null,city:r.city??null});
const trim = value => typeof value === 'string' ? value.trim() : '';
async function jsonBody(req) {
  const raw=parseJsonSource(await readJsonSource(req,maxBytes),maxBytes);
  if (!raw || Array.isArray(raw) || typeof raw!=='object' || Buffer.byteLength(JSON.stringify(raw))>maxBytes) throw new Error('body');
  return raw;
}
function handlerFactory(env=process.env, request=fetch) {
  return async (req,res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options','nosniff');
    const send=(code,body)=>{res.statusCode=code;return res.end(JSON.stringify(body));};
    const fail=(code,error)=>send(code,{error});
    try {
      const url=new URL(req.url,'http://localhost');
      const action=url.searchParams.get('action'), product=url.searchParams.get('product'), comment=url.searchParams.get('comment');
      if(restockActions.has(action))return await handleRestock({req,res,query:url.searchParams,env,request,send});
      const origin=env.SUPABASE_URL?.replace(/\/$/,'');
      const secret=env.MEDAR_DB_SECRET_KEY;
      const method=req.method;
      if (!['products','comments','moderation'].includes(action)) return fail(404,'not_found');
      const allowed=action==='products'?['GET']:action==='comments'?['GET','POST']:['GET','PATCH'];
      if (!allowed.includes(method)) {res.setHeader('Allow',allowed.join(', '));return fail(405,'method');}
      if (method!=='GET' && (!originsFor(env).has(req.headers.origin) ||
          !/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))) return fail(403,'origin');
      if (method!=='GET' && Number(req.headers['content-length'])>maxBytes) return fail(413,'size');
      if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(origin) || !secret?.startsWith('sb_secret_')) return fail(503,'unavailable');
      const db=(table, query, options={})=>request(origin+'/rest/v1/'+table+(query?'?'+new URLSearchParams(query):''),{
        method:options.method||'GET',headers:{apikey:secret,Accept:'application/json',
          ...(options.body?{'Content-Type':'application/json',Prefer:'return=representation'}:{})},
        body:options.body?JSON.stringify(options.body):undefined,redirect:'error',signal:AbortSignal.timeout(6500)
      });
      const rows=async response=>{if (!response.ok) throw new Error('database');const data=await response.json();if (!Array.isArray(data)) throw new Error('rows');return data;};
      // During rollout, keep stored reviews readable while the migration is pending.
      const selectReviews=async params=>{
        const response=await db('medar_product_comments',{...params,select:reviewFields});
        if (response.ok) return {comments:(await rows(response)).map(present),reviewDetails:true};
        if (response.status===400 && (await response.json().catch(()=>null))?.code==='42703') {
          return {comments:(await rows(await db('medar_product_comments',{...params,select:fields}))).map(present),reviewDetails:false};
        }
        throw new Error('reviews unavailable');
      };
      if (action==='products') {
        const data=await rows(await db('medar_products',{select:'id,sku,name,description,price_kop',published:'eq.true',limit:'100',order:'id'}));
        return send(200,{products:data});
      }
      if (action==='comments') {
        if (!product || !id.test(product)) return fail(404,'not_found');
        if (method==='GET') {
          const active=await rows(await db('medar_products',{select:'id',published:'eq.true',id:'eq.'+product,limit:'1'}));
          if (!active.length) return fail(404,'not_found');
          return send(200,await selectReviews({product_id:'eq.'+product,status:'eq.approved',order:'created_at.desc,id.desc',limit:'100'}));
        }
        let data; try { data=await jsonBody(req); } catch {return fail(400,'input');}
        // Reject ordinary form bots without touching Supabase. This is only a filter,
        // not a replacement for the durable rate limits in the SQL function.
        if (Object.hasOwn(data,'contactWebsite') && data.contactWebsite!=='') return fail(400,'input');
        const body=trim(data.text), name=trim(data.displayName), cityText=trim(data.city);
        const city=cityText?cityNames.get(foldCity(cityText)):null;
        const rating=data.rating;
        if (!name || !body || [...body].length>2000 || [...name].length>80 ||
            (data.city!=null && typeof data.city!=='string') || (cityText&&!city) ||
            /\u0000/.test(body+name)) return fail(400,'input');
        const legacy=rating===undefined && data.city==null;
        if (legacy) {
          // Old form is accepted only while the new schema is genuinely absent.
          const probe=await db('medar_product_comments',{select:'rating',limit:'0'});
          if (probe.ok) return fail(400,'input');
          if (probe.status!==400 || (await probe.json().catch(()=>null))?.code!=='42703') return fail(503,'unavailable');
        } else if (!Number.isInteger(rating) || rating<1 || rating>5) return fail(400,'input');
        const address=String(req.headers['x-vercel-forwarded-for']||'').split(',')[0].trim();
        const actor=createHmac('sha256',secret).update('medar-comment:'+ (isIP(address) ? address.toLowerCase() : 'unknown')).digest('hex');
        const args={p_product:product,p_name:name,p_body:body,p_actor:actor};
        const result=await db(legacy?'rpc/medar_submit_comment':'rpc/medar_submit_review',null,{
          method:'POST',body:legacy?args:{...args,p_rating:rating,p_city:city}
        });
        if (result.status===429) {
          const reason=await result.json().catch(()=>null);
          const minute=reason?.message==='comment burst';
          const period=minute?60:3600;
          res.setHeader('Retry-After',String(period - Math.floor(Date.now()/1000)%period));
          return fail(429,'rate_limit');
        }
        const stored=await rows(result);
        if (stored.length!==1) return fail(404,'not_found');
        return send(201,{comment:present(stored[0])});
      }
      const owner=await ownerFor(req,res,env,request);
      if (!owner) return fail(401,'unauthorized');
      if (method==='GET') {
        const status=url.searchParams.get('status')||'pending';
        if (status==='all') {
          return send(200,await selectReviews({order:'created_at.desc,id.desc',limit:'100'}));
        }
        if (!Object.hasOwn(states,status)) return fail(400,'input');
        return send(200,await selectReviews({status:'eq.'+status,order:status==='pending'?'created_at.asc,id.asc':'created_at.desc,id.desc',limit:'100'}));
      }
      if (!comment || !uuid.test(comment)) return fail(404,'not_found');
      let data; try { data=await jsonBody(req); } catch {return fail(400,'input');}
      const next=data.status;
      const from=Object.keys(states).filter(state=>states[state].includes(next));
      if (!from.length) return fail(400,'input');
      const saved=await rows(await db('medar_product_comments',{select:fields,id:'eq.'+comment,status:'in.('+from.join(',')+')'},{
        method:'PATCH',body:{status:next,moderated_by:owner,moderated_at:new Date().toISOString()}
      }));
      if (saved.length!==1) return fail(409,'stale');
      return send(200,{comment:present(saved[0])});
    } catch {return fail(503,'unavailable');}
  };
}
module.exports=handlerFactory();
module.exports.handlerFactory=handlerFactory;
