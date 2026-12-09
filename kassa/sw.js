const CACHE='a4print-kassa-v52';
const CORE=[
  "./manifest.webmanifest","./assets/a4-kassa-logo-white.svg","./assets/a4-kassa-mark-white.svg","./return-idempotency.js","./cash-operation-idempotency.js","./shift-mobile-resilience.js",
  './','./index.html','./styles.css','./modules.css','./shift.css','./shift-layout-fix.css','./shift-profile.css','./shift-compact.css','./sale-finish.css','./config.js','./db.js','./bootstrap.js','./network-safety.js','./shift-session-gate.js','./shift-fast-open.js','./sync-throttle.js','./app.js','./modules.js','./ui.js','./shift-page-resilience.js','./catalog-quick-add.js','./shift-operator.js','./shift-state-sync.js','./shift-profile.js','./shift-profile-compact.js','./cash-operations.js','./cash-balance-dialog-sync.js','./sale-submit-guard.js','./sale-finish.js','./queue-recovery.js','./return-finish.js','./history-hub.js','./held-receipts.js','./report-source-summary.js','./settings-help.js','./sale-view-fix.js','./startup-shift.js','./runtime-stability.js','./jarvis-workday.js','./jarvis-cashier-events.js',
  '../admin/vendor/supabase.js','../admin/voice-engine.js','../admin/jarvis-assistant.js','../admin/jarvis-wake.js','../admin/guard.js','../admin/assets/a4print-hub-logo-white.svg'
];
// Cache only known static assets, never same-origin API responses.
const scope=new URL(self.registration.scope);
const staticPaths=new Set(CORE.map(path=>new URL(path,scope).pathname));
function cacheKey(request){const url=new URL(request.url);url.search='';url.hash='';return url.href;}
function cacheable(request,response){
  if(!response.ok||response.redirected||response.type==='opaque')return false;
  const path=new URL(request.url).pathname;
  const type=(response.headers.get('content-type')||'').toLowerCase();
  if(/\.js$/i.test(path))return /javascript|ecmascript/.test(type);
  if(/\.css$/i.test(path))return type.includes('text/css');
  if(/\.webmanifest$/i.test(path))return /manifest\+json|application\/json/.test(type);
  if(/\.svg$/i.test(path))return type.includes('image/svg+xml');
  return type.includes('text/html');
}
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  await Promise.all(CORE.map(async path=>{
    const request=new Request(new URL(path,scope),{cache:'reload'});
    const response=await fetch(request);
    if(!cacheable(request,response))throw Error('Invalid offline asset: '+path);
    await cache.put(cacheKey(request),response);
  }));
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('a4print-kassa-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  const url=new URL(event.request.url);
  if(url.origin!==scope.origin||!staticPaths.has(url.pathname))return;
  const navigation=event.request.mode==='navigate';
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    try{
      const response=await fetch(new Request(event.request,{cache:'no-store'}));
      if(cacheable(event.request,response)){
        try{await cache.put(cacheKey(event.request),response.clone())}catch{}
        return response;
      }
      if(response.status<500)return response;
      throw Error('Static asset temporarily unavailable');
    }catch(error){
      const cached=await cache.match(cacheKey(event.request));
      if(cached&&cacheable(event.request,cached))return cached;
      if(navigation){
        const index=await cache.match(new URL('./index.html',scope));
        if(index&&cacheable(event.request,index))return index;
      }
      return Response.error();
    }
  })());
});
self.addEventListener('message',event=>{if(event.data==='SKIP_WAITING')self.skipWaiting()});
