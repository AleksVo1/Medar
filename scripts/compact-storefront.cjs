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
const {translateText}=require('../assets/medar-i18n');
const homeRu=html.replace('<head>', '<head><base href="/">').replace('<html lang="uk"', '<html lang="ru"')
  .replace(/<title>(.*?)<\/title>/,(_,title)=>'<title>'+translateText(title,'ru')+'</title>')
  .replace(/(<link rel="canonical" href="[^"]*?\/)"/,'$1ru/"');
fs.writeFileSync(path.join(root,'home-ru.html'),homeRu);
for(const route of ['catalog','contacts','terms','privacy','payment-returns']){
  const page=html.replace(/(<link rel="alternate" hreflang="([^"]+)" href=")(https?:\/\/[^/"]+)[^"]*/g,
    (_,tag,lang,origin)=>tag+origin+(route==='catalog'&&lang==='ru-UA'?'/ru':'')+'/'+route+(route==='catalog'?'/':lang==='ru-UA'?'?lang=ru':''));
  const titles = {
    contacts:'Контакти та крамничка в Одесі | Медар',
    terms:'Договір публічної оферти | Медова крамничка «Медар»',
    privacy:'Політика конфіденційності | Медова крамничка «Медар»',
    'payment-returns':'Оплата, доставка та повернення | Медова крамничка «Медар»'
  };
  if (!titles[route]) {
    fs.writeFileSync(path.join(root,route+'-page.html'),page);
    continue;
  }
  for (const lang of ['uk','ru']) {
    const suffix=lang==='ru'?'?lang=ru':'';
    const localized=page.replace(/<html lang="[^"]+"/,'<html lang="'+lang+'"')
      .replace(/<title>.*?<\/title>/,'<title>'+translateText(titles[route],lang)+'</title>')
      .replace(/(<link rel="canonical" href="https?:\/\/[^/"]+)[^"]*"/,'$1/'+route+suffix+'"');
    fs.writeFileSync(path.join(root,route+(lang==='ru'?'-ru':'')+'-page.html'),localized);
  }
}
