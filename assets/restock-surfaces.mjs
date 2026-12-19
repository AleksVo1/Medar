// Pass the selected, published row itself, not another item's fallback / first variant.
import {createRestockEmail} from './restock-email.mjs';

export function createRestockSurfaces(options){
  const mounts=new Map();
  function close(surface){
    const mounted=mounts.get(surface);if(!mounted)return;
    mounted.controller.destroy();mounted.host.hidden=true;mounts.delete(surface);
  }
  function bind(surface,host,sku,availability){
    const last=mounts.get(surface);
    if(!host||!host.isConnected||typeof sku!=='string'||availability!=='out_of_stock'){
      close(surface);return;
    }
    if(last?.host===host&&last.sku===sku)return last.ready;
    close(surface);
    host.classList.add('medar-restock-slot');
    host.hidden=false;
    const controller=createRestockEmail(host,options);
    const ready=controller.show(sku);
    mounts.set(surface,{host,sku,controller,ready});return ready;
  }
  return {
    quickView:(host,sku,availability)=>bind('quick',host,sku,availability),
    productPage:(host,sku,availability)=>bind('pdp',host,sku,availability),
    closeQuickView:()=>close('quick'),
    leaveProductPage:()=>close('pdp'),
    destroy:()=>{close('quick');close('pdp');}
  };
}
