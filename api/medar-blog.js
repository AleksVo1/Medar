'use strict';
const {randomUUID}=require('node:crypto');
const {ownerFor,originsFor}=require('../server/medar-access');
const {readJsonSource, parseJsonSource}=require('../server/medar-json-body');
const view=require('../server/medar-blog-view');
const {maxEncoded,decodeCover,coverInfo,coverURL,coverStore}=require('../server/medar-blog-cover');
const slugPattern=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const idPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const maxArticleBytes=196608;
const maxBytes=maxArticleBytes+maxEncoded+32;
const categories=new Set(['Мед','Карпатські трави']);
const fields='id,slug,version,updated_at,published_at,draft';
const publicFields='slug,published,published_at,published_updated_at';
const meta=row=>({id:row.id,slug:row.slug,version:row.version,updatedAt:row.updated_at,publishedAt:row.published_at,title:row.title??row.draft?.title});
const editor=row=>({...meta(row),...Object.fromEntries(['title','category','image','description','body'].map(k=>[k,row.draft[k]]))});
async function input(req) {
  if(Number(req.headers['content-length'])>maxBytes) throw Error('size');
  const data=parseJsonSource(await readJsonSource(req,maxBytes),maxBytes);
  if(!data||Array.isArray(data)||typeof data!=='object'||Buffer.byteLength(JSON.stringify(data))>maxBytes)throw Error('body');
  const {coverUpload,...article}=data;
  if(Buffer.byteLength(JSON.stringify(article))>maxArticleBytes)throw Error('size');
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
    const seoView=query.get('view');
    if (['catalog','product','sitemap-products','home-ru'].includes(seoView) ||
        /^\/(?:catalog|product|ru)(?:\/|$)/.test(incoming.pathname) ||
        incoming.pathname==='/sitemap-products.xml') {
      return require('../server/medar-seo-pages').handlerFactory(env,request)(req,res);
    }
    const pathArticle=/^\/blog\/articles\/([^/]+)(?:\/index\.html|\/)?$/.exec(incoming.pathname);
    const pathList=/^\/blog(?:\/index\.html|\/)?$/.test(incoming.pathname);
    const route=pathArticle?'article':pathList?'list':incoming.pathname==='/sitemap.xml'?'sitemap':query.get('view');
    const mode=query.get('mode');
    const slug=pathArticle?.[1]||query.get('slug')||'';
    const wantsPage=['list','article','sitemap'].includes(route);
    const wantsCover=query.has('cover');
    const method=req.method;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','same-origin');
    function out(code,data,type='application/json; charset=utf-8'){
      if (type.startsWith('text/html') && query.get('lang')==='ru' && typeof data==='string') {
        const {translateText}=require('../assets/medar-i18n');
        data=data.replace(/<title>(.*?)<\/title>/,(_,title)=>'<title>'+translateText(title,'ru')+'</title>')
          .replace(/(<link rel="canonical" href="[^"]+)"/,'$1?lang=ru"');
      }
      res.statusCode=code;res.setHeader('Content-Type',type);return res.end(typeof data==='string'?data:JSON.stringify(data));
    }
    const fail=(code,error)=>out(code,{error});
    const pageType=route==='sitemap'?'application/xml; charset=utf-8':'text/html; charset=utf-8';
    function missing(){return out(404,'<!doctype html><html lang="uk"><meta charset="utf-8"><title>Сторінку не знайдено | Медар</title><main><h1>Сторінку не знайдено</h1><a href="/blog/">До блогу</a></main></html>',pageType);}
    try {
      if((wantsPage||wantsCover) && !['GET','HEAD'].includes(method)) {res.setHeader('Allow','GET, HEAD'); return fail(405,'method');}
      if(!wantsPage && !wantsCover && mode!=='admin') return fail(404,'not_found');
      if(route==='article' && (!slugPattern.test(slug) || slug.length>96)) return missing();
      const origin=env.SUPABASE_URL?.replace(/\/$/,'');
      const key=env.MEDAR_DB_SECRET_KEY;
      const configured=/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(origin) && key?.startsWith('sb_secret_');
      const db=async (params,verb='GET',body=undefined)=>{
        if(!configured) throw Error('unconfigured');
        const resp=await request(origin+'/rest/v1/medar_blog_articles?'+new URLSearchParams(params),
          {method:verb,headers:{apikey:key,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{}),...(body||verb==='DELETE'?{Prefer:'return=representation'}:{})},
           body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(3500)});
        if(!resp.ok){const e=Error('unavailable');e.status=resp.status;throw e;}
        const rows=await resp.json();if(!Array.isArray(rows))throw Error('invalid rows');
        return rows;
      };
      const covers=coverStore(configured?origin:null,key,request);
      if(wantsCover){
        const url=incoming.pathname+incoming.search, info=coverInfo(url);
        if(!info)return fail(404,'not_found');
        const imageOf=async field=>(await db({select:'image:'+field+'->>image',id:'eq.'+info.id,limit:'1',
          ...(field==='published'?{published:'not.is.null'}:{})}))[0]?.image;
        if(await imageOf('published')!==url && (!(await ownerFor(req,res,env,request))||await imageOf('draft')!==url))
          return fail(404,'not_found');
        const bytes=await covers.get(url);
        res.setHeader('Content-Type','image/jpeg');
        res.setHeader('Content-Length',String(bytes.length));
        res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");
        res.setHeader('Vary','Cookie');
        res.statusCode=200;
        return res.end(method==='HEAD'?undefined:bytes);
      }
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
      if(!['GET','POST','PATCH','DELETE'].includes(method)){res.setHeader('Allow','GET, POST, PATCH, DELETE');return fail(405,'method');}
      if(method!=='GET'&&method!=='DELETE'&&(!originsFor(env).has(req.headers.origin)||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')))return fail(403,'origin');
      if(method==='DELETE'&&!originsFor(env).has(req.headers.origin))return fail(403,'origin');
      if(!(await ownerFor(req,res,env,request)))return fail(401,'unauthorized');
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
      if(method==='DELETE'){
        if(!id)return fail(400,'input');
        const deleted=await db({select:'id',id:'eq.'+id},'DELETE');
        return deleted.length===1?out(200,{deleted:true,id}):fail(404,'not_found');
      }
      let data;try{data=await input(req);}catch{return fail(400,'input');}
      const upload=data.coverUpload===undefined?null:decodeCover(data.coverUpload);
      if(data.coverUpload!==undefined&&(!upload||(method==='PATCH'&&data.action!=='save')))return fail(400,'input');
      async function save(articleId,params,body) {
        if(upload)await covers.put(body.draft.image,upload);
        try {
          const rows=await db({select:fields,...params},method,body);
          if(upload&&!rows.length)await covers.discard(articleId,body.draft.image);
          return rows;
        } catch(error) {
          // A rejected PostgREST write is definitive. After a timeout or 5xx
          // the write may have committed, so don't remove the referenced file.
          if(upload&&error.status>=400&&error.status<500)await covers.discard(articleId,body.draft.image);
          throw error;
        }
      }
      const now=new Date().toISOString();
      if(method==='POST'){
        const patch=checked(data);
        if(!patch||coverInfo(patch.image))return fail(400,'input');
        const nextId=randomUUID();
        if(upload)patch.image=coverURL(nextId);
        const name='stattya-'+nextId;
        const rows=await save(nextId,{}, {id:nextId,slug:name,draft:patch,updated_at:now});
        return rows.length===1?out(201,{article:editor(rows[0])}):fail(503,'unavailable');
      }
      if(!id||!Number.isSafeInteger(data.version)||data.version<1||!['save','publish','unpublish'].includes(data.action))return fail(400,'input');
      const current=(await db({select:fields+',published_image:published->>image',id:'eq.'+id,limit:'1'}))[0];
      if(!current)return fail(404,'not_found');
      if(current.version!==data.version)return fail(409,'conflict');
      let update={version:current.version+1,updated_at:now};
      if(data.action==='publish'){
        const d=checked(current.draft);
        if(!d?.image||!d.description||!d.body)return fail(400,'incomplete');
        if(coverInfo(d.image)){
          if(coverInfo(d.image).id!==id)return fail(400,'input');
          await covers.get(d.image); // Never replace public content with a missing file.
        }
        update={...update,published:current.draft,published_at:current.published_at||now,published_updated_at:now};
      } else if(data.action==='unpublish'){
        update={...update,published:null,published_at:null,published_updated_at:null};
      } else {
        const d=checked(data);
        if(!d)return fail(400,'input');
        const old=current.draft;
        if(coverInfo(d.image)&&old.image!==d.image)return fail(400,'input');
        if(upload)d.image=coverURL(id);
        const sameImage=old.image===d.image;
        update.draft={...d,...(sameImage?{alt:old.alt,cardAlt:old.cardAlt,cardImage:old.cardImage,credits:old.credits,crop:old.crop}:{}),sources:old.sources};
      }
      const rows=await save(id,{id:'eq.'+id,version:'eq.'+data.version},update);
      if(rows.length!==1)return fail(409,'conflict');
      if(update.published&&current.published_image!==update.published.image)
        await covers.discard(id,current.published_image);
      if(update.draft&&Object.hasOwn(current,'published_image')&&current.draft.image!==update.draft.image&&current.draft.image!==current.published_image)
        await covers.discard(id,current.draft.image);
      return out(200,{article:editor(rows[0])});
    }catch{return fail(503,'unavailable');}
  };
}
module.exports=handlerFactory();
module.exports.handlerFactory=handlerFactory;
