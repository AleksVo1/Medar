'use strict';
// Staff and the CRM feature gate are enforced by medar-pickup-crm before dispatch.
module.exports=async ({rpc,send,fail})=>{
  const o=await rpc('order_metrics_v1');
  if(!o||o.mode!=='sandbox'||o.realRevenueMinor!==null||typeof o.day!=='string'||!/^\d{4}-\d\d-\d\d$/.test(o.day)||
     ![o.pickupCount,o.cardCount,o.orderCount,o.deliveryCount].every(n=>Number.isSafeInteger(n)&&n>=0)||
     o.orderCount!==o.pickupCount+o.cardCount+o.deliveryCount)return fail(503,'unavailable');
  return send(200,{day:o.day,mode:'sandbox',orderCount:o.orderCount,pickupCount:o.pickupCount,
    cardCount:o.cardCount,deliveryCount:o.deliveryCount,realRevenueMinor:null});
};
