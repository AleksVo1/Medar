// Keep classic scripts in their original execution order and share them across routes.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve('.medar-output'),file=path.join(root,'index.html');
let html=fs.readFileSync(file,'utf8').replace(/<script>([\s\S]*?)<\/script>/g,(tag,source)=>{
  if(source.length<4096)return tag;
  const hash=crypto.createHash('sha256').update(source).digest('hex').slice(0,16);
  const asset='storefront-'+hash+'.js';
  fs.writeFileSync(path.join(root,'assets',asset),source);
  return '<script src="/assets/'+asset+'"></script>';
});
fs.writeFileSync(file,html);
for(const route of ['catalog','contacts','terms','privacy','payment-returns']){
  const page=html.replace(/(<link rel="alternate" hreflang="([^"]+)" href=")(https?:\/\/[^/"]+)[^"]*/g,
    (_,tag,lang,origin)=>tag+origin+(route==='catalog'&&lang==='ru-UA'?'/ru':'')+'/'+route+(route==='catalog'?'/':lang==='ru-UA'?'?lang=ru':''));
  fs.writeFileSync(path.join(root,route+'-page.html'),page);
}
