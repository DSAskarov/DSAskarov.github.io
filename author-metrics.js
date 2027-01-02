/* Public clicks only. No account IDs, download URLs, personal text or balances leave the page. */
(()=>{
"use strict";
const endpoint="https://functions.yandexcloud.net/d4enbk0c6huhltqsm5av?a=engagement",last=new Map();
// Use the existing public profile response. Older APIs get no event requests.
const pending=new Set();
window.DSAActivityReady=()=>{
 const ids=[...pending];pending.clear();
 if(window.DSAActivitySupported===true)for(const id of ids)count("card",id)
};
function count(kind,target){
 if(!target||navigator.doNotTrack==="1"||navigator.globalPrivacyControl)return;
 try{if(localStorage.getItem("iigry-team"))return}catch{}
 if(window.DSAActivitySupported!==true){
  if(window.DSAActivitySupported===undefined&&kind==="card"&&pending.size<10)pending.add(target);
  return
 }
 const k=kind+"|"+target, now=Date.now();
 if(now-(last.get(k)||0)<6000)return;
 last.set(k,now);
 fetch(endpoint,{method:"POST",body:JSON.stringify({kind,target}),headers:{"Content-Type":"text/plain"},keepalive:true,referrerPolicy:"no-referrer",credentials:"omit"}).catch(()=>{})
}
window.DSACardView=pid=>count("card",pid);
window.DSAFileOpen=pid=>count("file",pid);
document.addEventListener("click",e=>{
 const a=e.target.closest?.("a");if(!a)return;
 if(a.dataset.authorNick)count(["ko-fi.com","boosty.to"].includes(a.hostname)?"tip":"channel",a.dataset.authorNick);
 else if(a.closest("#dlg .appdl")&&window.__gid)count("file",window.__gid)
},true);
window.DSAInsights=root=>{
 const el=(tag,s,cls="")=>{const x=document.createElement(tag);x.textContent=s;x.className=cls;return x};
 const panel=el("details","","proj"),details=el("div",""),load=el("button","Обновить","btn sm ghost");
 const title=el("summary","Статистика автора за 14 дней");title.style.cssText="font-weight:700;cursor:pointer";
 panel.append(title,details,load);root.append(panel);
 let ready=false;
 async function render(){
  if(load.disabled)return;
  load.disabled=true;details.textContent="Загружаем…";
  try{
   const r=await window.IIGRY_ACC.call("insights");
   if(!Array.isArray(r.projects))throw Error(r.error||"Войдите в кабинет заново.");
   details.replaceChildren(el("p","Переходы на канал · "+r.channel+"   /   К поддержке · "+r.tip));
   for(const p of r.projects){
    const row=el("div","","proj");
    row.append(el("b",p.title||p.pid),el("p","Карточка · "+p.card+"   /   К скачиванию · "+p.file,"muted"));details.append(row)
   }
   if(!r.projects.length)details.append(el("p","Сначала подтвердите работу в студии.","muted"));
   details.append(el("p","Счётчики приблизительные. Нажатие на ссылку не подтверждает скачивание или перевод. Внешние доходы видны у платёжного сервиса.","muted"));
   ready=true
  }catch(e){details.textContent=e.message}
  finally{load.disabled=false}
 }
 load.type="button";load.onclick=render;panel.ontoggle=()=>{if(panel.open&&!ready)render()}
}
})();
