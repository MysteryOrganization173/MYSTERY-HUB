import React from 'react';
import {createRoot} from 'react-dom/client';
import {AdminSupplierRouting} from '../../../../src/components/admin/sections/AdminSupplierRouting';
import {defaultDirectRoutePolicy} from '../../../../shared/directRoutePolicy';
import {SUPPLIER_SERVICES, SUPPLIER_NETWORKS} from '../../../../shared/supplierRouting';
Object.assign(window,{__routingCalls:0,__routingMode:'success',__routingPending:[]});
window.fetch=async(input:any,options:any)=>{
  if(String(input).endsWith('/supplier-routing/bundles')&&options.method==='GET') {
    return Response.json({checkedAt:'2026-12-30T12:00:00Z',fundingEnabled:false,sbhStatus:'checked',telcoStatus:'checked',
      networks:[{network:'mtn',listed:0,configured:13}],
      rows:[{id:'telecel-5gb',qualified:false,listed:false,sbh:'not_listed',sbhIssues:[],telco:'observed',
        telcoId:8,telcoCostMinor:1950,stock:'unspecified',validity:null}]});
  }
  if(!String(input).endsWith('/api/admin/commercial/supplier-routing')||options.method!=='GET')throw Error('Only synthetic routing GET permitted');
  (window as any).__routingCalls++;
  if((window as any).__routingMode==='hold')await new Promise(r=>(window as any).__routingPending.push(r));
  if((window as any).__routingMode==='error')return new Response('{"error":"Fixture unavailable"}',{status:503});
  const snapshot={mode:'read_only',policy:defaultDirectRoutePolicy(),providers:[{id:'success_biz_hub',name:'Success Biz Hub',implementedServices:SUPPLIER_SERVICES,plannedServices:[],networks:SUPPLIER_NETWORKS,configured:true,qualified:true,acceptsNewOrders:true,restriction:'Existing fulfillment configuration, preflight and payment safeguards remain required.'},{id:'telcogh',name:'TELCOGH',implementedServices:[],plannedServices:['data','airtime'],networks:[],configured:false,qualified:false,acceptsNewOrders:false,restriction:'Not integrated or qualified. Activation is unavailable in this release.'}],routes:SUPPLIER_SERVICES.flatMap(service=>SUPPLIER_NETWORKS.map(network=>({service,network,providerId:'success_biz_hub'})))};
  return new Response(JSON.stringify((window as any).__routingMode==='malformed'?{...snapshot,providers:[null]}:snapshot));
};
createRoot(document.getElementById('root')!).render(<main className="min-h-screen bg-slate-950 p-3 text-white sm:p-6"><p className="mb-3 text-xs">Synthetic review — no production records</p><AdminSupplierRouting token="synthetic-only"/></main>);
