'use strict';
const {randomUUID}=require('node:crypto');
const {ownerFor,originsFor}=require('../server/medar-access');
const view=require('../server/medar-blog-view');
const slugPattern=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const idPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const maxBytes=196608;
const categories=new Set(['Мед','Карпатські трави']);
const fields='id,slug,version,updated_at,published_at,draft';
const publicFields='slug,published,published_at,published_updated_at';
const meta=row=>({id:row.id,slug:row.slug,version:row.version,updatedAt:row.updated_at,publishedAt:row.published_at,title:row.title??row.draft?.title});
const editor=row=>({...meta(row),...Object.fromEntries(['title','category','image','description','body'].map(k=>[k,row.draft[k]]))});
async function input(req) {
  if(Number(req.headers['content-length'])>maxBytes) throw Error('size');
  let data=req.body;
  if(data==null){const parts=[];let size=0;for await(const chunk of req){size+=Buffer.byteLength(chunk);if(size>maxBytes) throw Error('size');parts.push(Buffer.from(chunk));} data=Buffer.concat(parts).toString('utf8');}
  if(typeof data==='string'){if(Buffer.byteLength(data)>maxBytes)throw Error('size');data=JSON.parse(data);}
  if(!data||Array.isArray(data)||typeof data!=='object'||Buffer.byteLength(JSON.stringify(data))>maxBytes)throw Error('body');
  return data;
}
function checked(data) {
  const limits={title:160,category:60,image:2048,description:600,body:60000};
  const safe={};
  for(const [key,limit] of Object.entries(limits)) {
    if(typeof data[key]!=='string' || data[key].length>limit || data[key].includes('\u0000')) return null;
    safe[key]=data[key].trim();
  }
  if(!safe.title || !categories.has(safe.category) || (safe.image && !view.safeUrl(safe.image,true)))return null;
  return safe;
}
function handlerFactory(env=process.env,request=fetch) {
  return async (req,res)=>{
    const incoming = new URL(req.url,'http://localhost');
    const query=incoming.searchParams;
    const pathArticle=/^\/blog\/articles\/([^/]+)(?:\/index\.html|\/)?$/.exec(incoming.pathname);
    const pathList=/^\/blog(?:\/index\.html|\/)?$/.test(incoming.pathname);
    const route=pathArticle?'article':pathList?'list':incoming.pathname==='/sitemap.xml'?'sitemap':query.get('view');
    const mode=query.get('mode');
    const slug=pathArticle?.[1]||query.get('slug')||'';
    const wantsPage=['list','article','sitemap'].includes(route);
    const method=req.method;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','same-origin');
    function out(code,data,type='application/json; charset=utf-8'){
      res.statusCode=code;res.setHeader('Content-Type',type);return res.end(typeof data==='string'?data:JSON.stringify(data));
    }
    const fail=(code,error)=>out(code,{error});
    const pageType=route==='sitemap'?'application/xml; charset=utf-8':'text/html; charset=utf-8';
    function missing(){return out(404,'<!doctype html><html lang="uk"><meta charset="utf-8"><title>Сторінку не знайдено | Медар</title><main><h1>Сторінку не знайдено</h1><a href="/blog/">До блогу</a></main></html>',pageType);}
    try {
      if(wantsPage && !['GET','HEAD'].includes(method)) {res.setHeader('Allow','GET, HEAD'); return fail(405,'method');}
      if(!wantsPage && mode!=='admin') return fail(404,'not_found');
      if(route==='article' && (!slugPattern.test(slug) || slug.length>96)) return missing();
      const origin=env.SUPABASE_URL?.replace(/\/$/,'');
      const key=env.MEDAR_DB_SECRET_KEY;
      const configured=/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(origin) && key?.startsWith('sb_secret_');
      const db=async (params,verb='GET',body=undefined)=>{
        if(!configured) throw Error('unconfigured');
        const resp=await request(origin+'/rest/v1/medar_blog_articles?'+new URLSearchParams(params),
          {method:verb,headers:{apikey:key,Accept:'application/json',...(body?{'Content-Type':'application/json',Prefer:'return=representation'}:{})},
           body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(3500)});
        if(!resp.ok){const e=Error('unavailable');e.status=resp.status;throw e;}
        const rows=await resp.json();if(!Array.isArray(rows))throw Error('invalid rows');
        return rows;
      };
      if(wantsPage){
        try{
          const records=await db({select:publicFields,published:'not.is.null',order:'position.asc,published_at.desc,id.asc',limit:route==='article'?'1':'250',
            ...(route==='article'?{slug:'eq.'+slug}:{})});
          if(route==='article'&&!records.length) return missing();
          const html=route==='article'?view.detail(records[0]):route==='list'?view.list(records):view.sitemap(records);
          return out(200,method==='HEAD'?'':html,pageType);
        }catch{
          const html=view.fallback(route,slug);
          if(html) return out(200,method==='HEAD'?'':html,pageType);
          res.setHeader('Retry-After','30');return out(503,'<!doctype html><meta charset="utf-8"><title>Блог | Медар</title><a href="/blog/">До блогу</a>',pageType);
        }
      }
      if(!['GET','POST','PATCH'].includes(method)){res.setHeader('Allow','GET, POST, PATCH');return fail(405,'method');}
      if(method!=='GET'&&(!originsFor(env).has(req.headers.origin)||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')))return fail(403,'origin');
      if(!(await ownerFor(req,env,request)))return fail(401,'unauthorized');
      const id=query.get('id');
      if(id&&!idPattern.test(id))return fail(404,'not_found');
      if(method==='GET'){
        if(id){
          const result=await db({select:fields,id:'eq.'+id,limit:'1'});
          return result.length===1?out(200,{article:editor(result[0])}):fail(404,'not_found');
        }
        const result=await db({select:'id,slug,version,updated_at,published_at,title:draft->>title',limit:'250',order:'updated_at.desc,id.asc'});
        return out(200,{articles:result.map(meta)});
      }
      let data;try{data=await input(req);}catch{return fail(400,'input');}
      const now=new Date().toISOString();
      if(method==='POST'){
        const patch=checked(data);
        if(!patch)return fail(400,'input');
        const nextId=randomUUID();
        const name='stattya-'+nextId;
        const rows=await db({select:fields},'POST',{id:nextId,slug:name,draft:patch,updated_at:now});
        return rows.length===1?out(201,{article:editor(rows[0])}):fail(503,'unavailable');
      }
      if(!id||!Number.isSafeInteger(data.version)||data.version<1||!['save','publish'].includes(data.action))return fail(400,'input');
      const current=(await db({select:fields,id:'eq.'+id,limit:'1'}))[0];
      if(!current)return fail(404,'not_found');
      if(current.version!==data.version)return fail(409,'conflict');
      let update={version:current.version+1,updated_at:now};
      if(data.action==='publish'){
        const d=checked(current.draft);
        if(!d?.image||!d.description||!d.body)return fail(400,'incomplete');
        update={...update,published:current.draft,published_at:current.published_at||now,published_updated_at:now};
      } else {
        const d=checked(data);
        if(!d)return fail(400,'input');
        const old=current.draft;
        const sameImage=old.image===d.image;
        update.draft={...d,...(sameImage?{alt:old.alt,cardAlt:old.cardAlt,cardImage:old.cardImage,credits:old.credits,crop:old.crop}:{}),sources:old.sources};
      }
      const rows=await db({select:fields,id:'eq.'+id,version:'eq.'+data.version},'PATCH',update);
      return rows.length===1?out(200,{article:editor(rows[0])}):fail(409,'conflict');
    }catch{return fail(503,'unavailable');}
  };
}
module.exports=handlerFactory();
module.exports.handlerFactory=handlerFactory;
