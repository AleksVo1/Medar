'use strict';
const {createHmac}=require('node:crypto');
const {productionOriginsFor}=require('./medar-access');
const id=/^(?:nuts-mix|prom-[0-9]{1,24})$/, token=/^[a-zA-Z0-9_-]{43}$/,units=new Set(['piece','kilogram','100g']);
function items(v,quoted=false){
 if(!Array.isArray(v)||!v.length||v.length>20)return false;
 const seen=new Set();let total=0;
 return v.every(x=>{
   if(!x||!id.test(x.productId)||seen.has(x.productId)||x.variantIndex!==0||!Number.isInteger(x.quantity)||x.quantity<1||x.quantity>99||!units.has(x.salesUnit))return false;
   seen.add(x.productId);
   if(quoted){total+=x.quantity*x.unitPriceMinor;return typeof x.name==='string'&&x.name.trim().length>0&&x.name.length<=600&&Number.isSafeInteger(x.unitPriceMinor)&&x.unitPriceMinor>=1&&total<=1000000;}
   return Object.keys(x).length===4;
 });
}
async function body(req){
 let raw=req.body;
 if(raw==null){let n=0;const a=[];for await(const chunk of req){n+=Buffer.byteLength(chunk);if(n>4096)throw Error();a.push(Buffer.from(chunk));}raw=Buffer.concat(a);}
 if(Buffer.isBuffer(raw))raw=raw.toString('utf8');
 if(Buffer.byteLength(typeof raw==='string'?raw:JSON.stringify(raw))>4096)throw Error();
 return typeof raw==='string'?JSON.parse(raw):raw;
}
module.exports=async function repeat({req,res,env,request,url,secret,send,fail,sandbox}){
 res.setHeader('Cache-Control','private, no-store');res.setHeader('Referrer-Policy','no-referrer');
 if(!sandbox)return fail(503,'unavailable');
 if(req.method!=='POST'){res.setHeader('Allow','POST');return fail(405,'method');}
 if(!productionOriginsFor(env).has(req.headers.origin)||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return fail(403,'invalid');
 if(Number(req.headers['content-length'])>4096)return fail(413,'invalid');
 let b;try{b=await body(req);}catch{return fail(400,'invalid');}
 if(!b||Object.keys(b).length!==2)return fail(400,'invalid');
 const kind=b.kind;let h=null;
 if(kind==='items'){
   res.setHeader('Vary','Cookie, Origin');
   if(!items(b.items))return fail(400,'invalid');
   const crm=require('./medar-pickup-crm');
   const user=await crm.authenticateStaff(req,res,env,request,{db:url});
   if(user.error)return fail(user.status,user.error);
   if(!crm.enabled(env)||crm.paused(env))return fail(503,'unavailable');
 }
 else if(kind==='cod'||kind==='card'){
   if(typeof b.receipt!=='string'||!token.test(b.receipt))return fail(404,'not_found');
   const prefix=kind==='cod'?'medar:cod:sandbox:guest-lookup:':'medar:card:sandbox:guest-lookup:';
   h=createHmac('sha256',secret).update(prefix+b.receipt).digest('hex');
 }else return fail(400,'invalid');
 const r=await request(url+'/rest/v1/rpc/medar_repeat_quote_v1',{method:'POST',headers:{apikey:secret,'Content-Type':'application/json',Accept:'application/json'},
   body:JSON.stringify({p_kind:kind,p_hash:h,p_items:kind==='items'?b.items:null}),redirect:'error',signal:AbortSignal.timeout(5000)});
 if(!r.ok)return fail(503,'unavailable');const dto=await r.json();
 if(dto===null)return fail(404,'not_found');
 if(dto?.error==='unavailable_items')return fail(409,'unavailable_items');
 if(!items(dto?.lines,true))return fail(503,'unavailable');
 return send(200,{lines:dto.lines.map(({productId,variantIndex,quantity,unitPriceMinor,salesUnit,name})=>({productId,variantIndex,quantity,unitPriceMinor,salesUnit,name}))});
};
