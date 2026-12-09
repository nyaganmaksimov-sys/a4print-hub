const CACHE='a4print-kassa-v53';
const CORE=[
  "./manifest.webmanifest","./assets/a4-kassa-logo-white.svg","./assets/a4-kassa-mark-white.svg","./return-idempotency.js","./cash-operation-idempotency.js","./shift-mobile-resilience.js",
  './','./index.html','./styles.css','./modules.css','./shift.css','./shift-layout-fix.css','./shift-profile.css','./shift-compact.css','./sale-finish.css','./config.js','./db.js','./bootstrap.js','./network-safety.js','./shift-session-gate.js','./shift-fast-open.js','./sync-throttle.js','./app.js','./modules.js','./ui.js','./shift-page-resilience.js','./catalog-quick-add.js','./shift-operator.js','./shift-state-sync.js','./shift-profile.js','./shift-profile-compact.js','./cash-operations.js','./cash-balance-dialog-sync.js','./sale-submit-guard.js','./sale-finish.js','./queue-recovery.js','./return-finish.js','./history-hub.js','./held-receipts.js','./report-source-summary.js','./settings-help.js','./sale-view-fix.js','./startup-shift.js','./runtime-stability.js',
  '../admin/vendor/supabase.js','../admin/guard.js','../admin/assets/a4print-hub-logo-white.svg'
];
// Secondary modules may be unavailable on older releases; they must not block core installation.
const OPTIONAL=["./mobile-responsive.css","./mobile-ui.css","./mobile-ui-state.css","./shift-mobile-action-fix.css","./shift-mobile.css","./order-bridge.css","./stamp-orders.css","./partner-orders.css","./order-entry-menu.css","./invoices.css","./order-bridge.js","./stamp-orders.js","./partner-orders.js","./order-entry-menu.js","./invoices.js","./desktop-updater.js","./customer-directory.js","./mobile-ui.js","./shift-mobile-action-fix.js","./shift-mobile.js"];
const VOICE_ON_DEMAND=["./jarvis-workday.js","./jarvis-cashier-events.js","../admin/voice-engine.js","../admin/jarvis-assistant.js","../admin/jarvis-wake.js","../admin/jarvis-master-guard.js"];
// Cache only known static assets, never same-origin API responses.
const scope=new URL(self.registration.scope);
const staticPaths=new Set([...CORE,...OPTIONAL,...VOICE_ON_DEMAND].map(path=>new URL(path,scope).pathname));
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
  const precache=async path=>{
    const request=new Request(new URL(path,scope),{cache:'reload'});
    const response=await fetch(request);
    if(!cacheable(request,response))throw Error('Invalid offline asset: '+path);
    await cache.put(cacheKey(request),response);
  };
  await Promise.all(CORE.map(precache));
  await Promise.allSettled(OPTIONAL.map(precache));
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
