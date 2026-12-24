'use strict';
const {createHash} = require('node:crypto');
// Each replacement matches a verified unique section of the original panel.
const entries = [
  [
    "                <button type=\"button\" id=\"aip-gemini\" onclick=\"setAiProvider('gemini')\">Gemini</button>\n                <button type=\"button\" id=\"aip-openai\" onclick=\"setAiProvider('openai')\">OpenAI</button>\n",
    899,
    "485c98bdc21afb3fb76014324f33d20b3e8fc77378ccbf9661e0b951424905dd",
    "                <button type=\"button\" id=\"aip-gemini\" onclick=\"setAiProvider('gemini')\">Gemini</button>\n                <button type=\"button\" id=\"aip-openai\" onclick=\"setAiProvider('openai')\">OpenAI</button>\n              </div>\n              <div class=\"row settings-actions\">\n                <button type=\"button\" class=\"primary\" onclick=\"refreshAiSettings()\">Перевірити підключення</button>\n              </div>\n            </div>\n          </section>\n        </section>\n"
  ],
  [
    "    };\n\n",
    496,
    "a3ff6d7a79b4cce7d30c114be2eed37664251c5cf9be98edd7b14865a82ad2ac",
    "    };\n\n    const serverRole = adminUi.role;\n    window.addEventListener('storage', (e) => {\n      if (e.key === MedarStore.STORAGE_KEY) {\n        store = MedarStore.load();\n"
  ],
  [
    "    function setAdminFilter(f) { adminUi.filter = f; renderAdmin(); }\n    function setAdminRole(r) {\n",
    353,
    "1ba9d91edf71e880a4abd7abaa08a3eca672a0e6056815f8486df8e4b8d34c7d",
    "    function setAdminFilter(f) { adminUi.filter = f; renderAdmin(); }\n    function setAdminRole(r) {\n      if (serverRole !== 'owner' || !['owner','seller'].includes(r)) return;\n      adminUi.role = r;\n      if (r !== 'owner' && ['blog','comments','pay'].includes(adminUi.tab)) {\n        switchAdminTab('inv');\n"
  ],
  [
    "    }\n\n    // =========================================================================\n    // AI credentials live only until this tab reloads; never put them in MedarStore.\n",
    1249,
    "e5fe678a3d46128e54e21c2a15062ba75f9773fadc2e2c24212f38248d17d172",
    "    }\n\n    // =========================================================================\n    // AI provider keys are only read on the server.\n    let aiReady = null;\n    function setAiProvider(p) {\n      if (adminUi.role !== 'owner' || !['auto','gemini','openai'].includes(p)) return;\n      store.apiSettings = Object.assign({}, store.apiSettings, { aiProvider: p });\n      persist();\n      renderAdmin();\n    }\n    function resolveAiProvider() {\n      const pref=store.apiSettings?.aiProvider;\n      return ['gemini','openai'].includes(pref) ? pref : 'auto';\n    }\n    function paintAiStatus() {\n      const pref=resolveAiProvider();\n      const provider=pref==='auto'?(aiReady?.gemini?'gemini':'openai'):pref;\n      document.getElementById('ai-status-badge').textContent=adminUi.role!=='owner'?'Недоступно':\n        !aiReady?'Не перевірено':!aiReady[provider]?'Не налаштовано':provider==='gemini'?'Gemini':'OpenAI';\n    }\n    async function refreshAiSettings(report=true) {\n      if (adminUi.role!=='owner') return;\n      try {\n        const resp=await fetch('/api/medar-ai',{cache:'no-store',credentials:'same-origin'});\n        if (!resp.ok) throw Error('connection');\n        const settings=await resp.json();\n        aiReady={gemini:settings.gemini===true,openai:settings.openai===true};\n      } catch {aiReady=null;if(report)toast('Не вдалося перевірити підключення.', 'warn');}\n      paintAiStatus();\n    }\n\n    function compressImageDataUrl(dataUrl, maxDim = 560, quality = 0.82) {\n"
  ],
  [
    "      reader.readAsDataURL(file);\n    }\n\n",
    15079,
    "ae9c2458189fc66c15ecde4ec43c32a315eb6f67ddfa161d9f2dba3f4aed6e45",
    "      reader.readAsDataURL(file);\n    }\n\n    function generateAiProductDescription(mode){return generateMedarAi(mode,'description');}\n    function generateAiProductImage(mode){return generateMedarAi(mode,'image');}\n    async function generateMedarAi(mode,type) {\n      if (adminUi.role!=='owner') return;\n      const prefix=mode==='edit'?'ep':'np';\n      const field=s=>document.getElementById(prefix+'-'+s);\n      const modal=document.getElementById(mode==='edit'?'edit-product-modal':'add-modal');\n      const name=field('name')?.value.trim();\n      if (!name) {toast('Спочатку введіть назву товару.', 'warn');return;}\n      const btn=field(type==='image'?'ai-img-btn':'ai-desc-btn');\n      if (btn?.disabled) return;\n      const prev=btn?.textContent;\n      if(btn){btn.disabled=true;btn.textContent='⏳ Генерація…';}\n      let stale=false;\n      const watch=new MutationObserver(()=>{if(modal.classList.contains('hidden'))stale=true;});\n      watch.observe(modal,{attributes:true,attributeFilter:['class']});\n      const stillCurrent=()=>!stale && adminUi.role==='owner'&&!modal.classList.contains('hidden')&&field('name')?.value.trim()===name;\n      const cat=field('cat');\n      const category=cat?.selectedOptions?.[0]?.textContent.trim()||catMap[cat?.value]||'Мед';\n      const pack=(mode==='edit'?adminUi.editVariants[0]?.label:field('vol')?.value?.trim())||'';\n      try {\n        const resp=await fetch('/api/medar-ai',{method:'POST',credentials:'same-origin',cache:'no-store',\n          headers:{'Content-Type':'application/json'},body:JSON.stringify({type,provider:resolveAiProvider(),name,category,pack})});\n        const result=await resp.json();\n        if (!stillCurrent()) return;\n        if (!resp.ok) {\n          const message=result.error==='not_configured'?'Провайдер не налаштований на сервері.':\n            resp.status===429?'Ліміт генерацій. Спробуйте пізніше.':'Не вдалося згенерувати. Дані не змінено.';\n          toast(message,'warn');return;\n        }\n        if(type==='image'){\n          const {mime,data}=result.image;\n          const url=await compressImageDataUrl('data:'+mime+';base64,'+data,512,0.82);\n          if (!stillCurrent()) return;\n          if(field('img-preview'))field('img-preview').src=url;\n          if(field('img-url'))field('img-url').value=url;\n        }else {\n          for(const [id,k] of [['desc','desc'],['sub','sub'],['comp','composition'],['origin','origin']]){\n            if(field(id)&&result.draft[k])field(id).value=result.draft[k];\n          }\n        }\n        toast('Чернетка готова до перевірки.', 'ok');\n      } catch {if(stillCurrent())toast('Не вдалося згенерувати. Дані не змінено.','warn');}\n      finally{watch.disconnect();if(btn){btn.disabled=false;btn.textContent=prev;}}\n    }\n\n    // =========================================================================\n"
  ],
  [
    "      ['auto', 'gemini', 'openai'].forEach(k => {\n        document.getElementById('aip-' + k).setAttribute('aria-pressed', String(aiPref === k));\n",
    463,
    "46971e6fcb28fbde894667109ffd5ae0e0213775dfbf9bad6e4c97c1a015fc5e",
    "      ['auto', 'gemini', 'openai'].forEach(k => {\n        document.getElementById('aip-' + k).setAttribute('aria-pressed', String(aiPref === k));\n      });\n      paintAiStatus();\n\n      const showInv = adminUi.tab === 'inv' || adminUi.tab === 'bom';\n      document.getElementById('apanel-inv').classList.toggle('hidden', !showInv);\n"
  ],
  [
    "    }\n\n    renderAdmin();\n",
    152,
    "a54eadcb93d4f99dca42870a4ad5fe6f6e825e20ec134c06fd82ad4ffc098255",
    "    }\n\n    renderAdmin();\n    void refreshAiSettings(false);\n  </script>\n  <script src=\"/admin-preview/settings.js?v=banner-3\"></script>\n  <script src=\"/admin-preview/integrated.js\" defer></script>\n"
  ]
];
module.exports = function connectMedarAi(panel) {
  for (const [anchor,length,digest,replacement] of entries) {
    const i=panel.indexOf(anchor);
    if (i<0 || panel.indexOf(anchor,i+anchor.length)>=0) throw new Error('AI panel template mismatch');
    const current=panel.slice(i,i+length);
    if (createHash('sha256').update(current).digest('hex')!==digest) throw new Error('AI panel template changed');
    panel=panel.slice(0,i)+replacement+panel.slice(i+length);
  }
  return panel;
};
