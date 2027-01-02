/* Offline content is public. Never cache API, sign-in or purchase URLs. */
const C="iigry-v2";
const CORE=["/","/manifest.webmanifest","/icon-192.png","/icon-512.png","/discover.js","/discover.css",
 "/author-metrics.js","/author-price.js","/creators.js","/creators.css","/help-project.js","/news-studio.js",
 "/games/pulsar.html","/games/zhezl.html","/games/s-nulya.html","/games/kontinenty.html","/tver.html"];
function allowed(path){
 return CORE.includes(path)||/^\/games\/[a-z0-9-]+\.html$/.test(path)||/^\/icon-\d+\.png$/.test(path)
}
self.addEventListener("install",e=>e.waitUntil((async()=>{
 const cache=await caches.open(C);
 await cache.addAll(CORE.map(path=>new Request(path,{cache:"reload",credentials:"omit"})));
 await self.skipWaiting()
})()));
self.addEventListener("activate",e=>e.waitUntil((async()=>{
 for(const key of await caches.keys())if(/^iigry-v\d+$/.test(key)&&key!==C)await caches.delete(key);
 await self.clients.claim()
})()));
self.addEventListener("fetch",e=>{
 const req=e.request,u=new URL(req.url);
 if(req.method!=="GET"||u.origin!==location.origin||req.headers.has("range")||req.headers.has("authorization"))return;
 const path=u.pathname==="/index.html"?"/":u.pathname;
 if(!allowed(path)||[...u.searchParams.keys()].some(k=>!["v","app","project","support","lang"].includes(k)))return;
 e.respondWith((async()=>{
  const cache=await caches.open(C);
  try{
   const res=await fetch(req);
   if(res.status>=500)return await cache.match(path)||res;
   if(res.status===200&&!res.redirected&&!/no-store|private/i.test(res.headers.get("cache-control")||"")){
    try{await cache.put(path,res.clone())}catch{}
   }
   return res
  }catch{
   const saved=await cache.match(path);
   if(saved)return saved;
   return new Response("Нет сети. Откройте страницу после подключения.",{status:503,headers:{"Content-Type":"text/plain; charset=utf-8"}})
  }
 })())
});
