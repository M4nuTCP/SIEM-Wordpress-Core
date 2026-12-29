import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Carga public/sw.js en un contexto con un `self` y un Cache Storage falsos.
function loadServiceWorker(){
  const listeners={};const stores=new Map([['siemwp-v2',new Map([['https://x.supabase.co/rest/v1/alerts','secret']])]]);
  const caches={
    async open(name){if(!stores.has(name))stores.set(name,new Map());const m=stores.get(name);return{async put(req,res){m.set(req.url,res);},async addAll(urls){for(const u of urls)m.set(u,'pre');}};},
    async keys(){return[...stores.keys()];},async delete(name){return stores.delete(name);},
    async match(req){for(const m of stores.values())if(m.has(req.url))return m.get(req.url);return undefined;},
  };
  const self={location:{origin:'https://example.com'},addEventListener:(type,fn)=>{listeners[type]=fn;},skipWaiting:async()=>{},clients:{claim:async()=>{}}};
  const ctx={self,caches,URL,Set,Promise,Response:{error:()=>'network-error'},fetch:async()=>{throw new Error('offline');}};
  vm.runInNewContext(readFileSync(new URL('../public/sw.js',import.meta.url),'utf8')+';this.isCacheableRequest=isCacheableRequest;this.isCacheableResponse=isCacheableResponse;',ctx);
  return{ctx,listeners,stores};
}
const req=(url,{method='GET',destination='',auth=false}={})=>({url,method,destination,headers:{has:(h)=>auth&&h==='authorization'}});
const res=({ok=true,type='basic',cc=''}={})=>({ok,type,headers:{get:()=>cc}});

test('only same-origin static GETs are cacheable; Supabase and navigations are not',()=>{
  const {ctx}=loadServiceWorker();
  assert.equal(ctx.isCacheableRequest(req('https://example.com/assets/index-abc.js',{destination:'script'})),true);
  assert.equal(ctx.isCacheableRequest(req('https://example.com/assets/logo.svg')),true);
  assert.equal(ctx.isCacheableRequest(req('https://example.com/fonts/x.woff2',{destination:'font'})),true);
  assert.equal(ctx.isCacheableRequest(req('https://projectref.supabase.co/rest/v1/alerts?select=*')),false);
  assert.equal(ctx.isCacheableRequest(req('https://projectref.supabase.co/storage/v1/object/public/a.png',{destination:'image'})),false);
  assert.equal(ctx.isCacheableRequest(req('https://example.com/app',{destination:'document'})),false);
  assert.equal(ctx.isCacheableRequest(req('https://example.com/assets/x.js',{destination:'script',auth:true})),false);
  assert.equal(ctx.isCacheableRequest(req('https://example.com/assets/x.js',{method:'POST',destination:'script'})),false);
});

test('private, no-store, opaque and error responses are never stored',()=>{
  const {ctx}=loadServiceWorker();
  assert.equal(ctx.isCacheableResponse(res()),true);
  assert.equal(ctx.isCacheableResponse(res({cc:'private, max-age=60'})),false);
  assert.equal(ctx.isCacheableResponse(res({cc:'no-store'})),false);
  assert.equal(ctx.isCacheableResponse(res({type:'opaque'})),false);
  assert.equal(ctx.isCacheableResponse(res({ok:false})),false);
});

test('activation drops the old cache that held authenticated responses; non-static fetches are not intercepted',async()=>{
  const {listeners,stores}=loadServiceWorker();
  let waited;listeners.install({waitUntil:(p)=>{waited=p;}});await waited;
  listeners.activate({waitUntil:(p)=>{waited=p;}});await waited;
  assert.deepEqual([...stores.keys()],['siemwp-v3-static']);
  let responded=false;listeners.fetch({request:req('https://x.supabase.co/rest/v1/alerts'),respondWith:()=>{responded=true;}});
  assert.equal(responded,false);
});

test('logout message empties every SIEM WordPress cache',async()=>{
  const {listeners,stores}=loadServiceWorker();
  let waited;listeners.message({data:{type:'SIEMWP_CLEAR_CACHES'},waitUntil:(p)=>{waited=p;}});await waited;
  assert.equal(stores.size,0);
});
