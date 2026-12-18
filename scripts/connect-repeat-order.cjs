'use strict';
// Scope the flow to the existing Vercel catalog; standalone HTML keeps its former contract.
module.exports=function(swap){
 const asset='  <script src="./checkout/draft-hold.js?v=1"></script>';
 swap(asset,asset+'\n  <script src="./checkout/repeat-order.js?v=1"></script>');
 swap("const noindexPaths = ['/cart', '/checkout', '/order-success'];","const noindexPaths = ['/cart', '/checkout', '/order-success','/repeat'];");
 const route="      } else if (path === '/order-success') {\n        main.innerHTML = viewOrderSuccess();";
 swap(route,`      } else if(path==='/repeat'){
        main.innerHTML='<section class="max-w-[720px] mx-auto p-6"><div class="bento-surface rounded-[30px] p-6 text-center" data-repeat-slot></div></section>';
        mountRepeat(window.MedarBuyerReorder?.staffInput());
`+route);
 swap('    function viewOrderSuccess() {',`    function mountRepeat(input){
      const slot=document.querySelector('[data-repeat-slot]');
      if(!slot||!input)return;
      const empty=()=>store.cart.length===0 && MedarStore.load().cart.length===0;
      window.MedarBuyerReorder?.mount(slot,input,{empty,async apply(lines,currentMount){
        await window.MedarPublished.load();
        if(!currentMount())return false;
        if(!empty())return 'occupied';
        mergeCatalog();
        if(!lines.every(l=>{const p=getP(l.productId); return p?.ch?.site && published.has(l.productId) &&
          Math.round((p.variants?.[0]?.price||0)*100)===l.unitPriceMinor;}))return false;
        const refs=lines.map(l=>({type:'prod',prodId:l.productId,vIdx:0,qty:l.quantity}));
        // Keep every other latest local field, and never replace an existing cart.
        const current=MedarStore.load();
        if(current.cart.length || store.cart.length)return 'occupied';
        MedarStore.save({...current,cart:refs});
        if(JSON.stringify(MedarStore.load().cart)!==JSON.stringify(refs))return false;
        store.cart=refs;updateNavCartCount();return true;
      }});
    }
    function viewOrderSuccess() {`);
 const status='<p id="checkout-result" class="text-sm text-[#52525B]" role="status"></p>';
 swap(status,status+'\n          <div data-repeat-slot></div>');
 const phrase="result.textContent=(number ? '№ '+number+' · ' : '')+phrases[status];";
 swap(phrase,phrase+"\n          if(cod && status==='unpaid' || !cod && status==='paid')mountRepeat({kind:cod?'cod':'card',receipt:token});\n          else document.querySelector('[data-repeat-slot]')?.replaceChildren();");
};
