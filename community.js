/* Approved free releases only. This file never receives a session, ticket or moderation metadata. */
(function(root){
"use strict";
const keys=["id","a","c","t","d","g","demoUrl","dlUrl","par","chg"];
const bad=/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069<>]/;
function requireOK(ok,msg){if(!ok)throw Error(msg)}
function publicLink(value){
 if(typeof value!=="string"||!/^https:\/\/[^\s"'<>\\`]+$/i.test(value)||value.length>300)return false;
 try{
  const u=new URL(value);
  if(u.username||u.password||u.port||!u.hostname.includes(".")||/(\.local|\.localhost|\.[0-9]+)\.?$/i.test(u.hostname))return false;
  if(/\/otvet\.html$/i.test(u.pathname)||/\/mod\.html$/i.test(u.pathname))return false;
  for(const key of u.searchParams.keys())if(/token|signature|secret|password|api[-_]?key|session|auth|ticket|^code$|^key$/i.test(key))return false;
  return !/(token|password|secret|ticket|signature|session)=/i.test(decodeURIComponent(u.hash))
 }catch{return false}
}
function check(data,base=[]){
 requireOK(data?.version===1&&Array.isArray(data.projects)&&data.projects.length<=1000&&Object.keys(data).length===2,"Неверный формат community.json. Проверьте версию и список проектов.");
 const catalog=new Map(base.map(g=>[g.id,g])),titles=new Set(base.map(g=>g.t.toLowerCase()));
 return data.projects.map((p,n)=>{
  const requireField=(ok,msg)=>requireOK(ok,"Карточка "+(n+1)+". "+msg);
  requireField(p&&Object.keys(p).length===keys.length&&keys.every(k=>Object.hasOwn(p,k)&&typeof p[k]==="string"&&p[k]===p[k].trim()&&!bad.test(p[k])),"Допустимы только публичные поля. Уберите переносы строк, угловые скобки и лишние пробелы.");
  requireField(/^c-[a-z0-9][a-z0-9_-]{0,37}$/.test(p.id)&&!catalog.has(p.id),"Нужен уникальный ID c-… до 40 знаков. Используйте строчные латинские буквы и цифры, дефис или подчёркивание.");
  requireField(["app","game","mod","server"].includes(p.c),"Неизвестный тип проекта.");
  requireField(p.t.length>=3&&p.t.length<=80&&!titles.has(p.t.toLowerCase()),"Выберите уникальное название длиной 3–80 знаков.");
  requireField(p.d.length>=20&&p.d.length<=400&&p.g.length<=60&&(!["mod","server"].includes(p.c)||p.g.length>=2),"Проверьте описание (20–400 знаков) и жанр или название игры.");
  requireField(p.a.length>=2&&p.a.length<=30&&!/^Автор-/i.test(p.a),"Проверьте ник автора.");
  requireField(![p.t,p.d,p.a,p.g,p.chg].some(v=>/https?:|www\.|[\w.+-]+@[\w.-]+\.|(?:^|\s)new-[\da-f]{20}/i.test(v)),"Не добавляйте контакты, коды и ссылки в описание, название или ник.");
  requireField(publicLink(p.demoUrl)&&(!p.dlUrl||publicLink(p.dlUrl)),"Нужна публичная HTTPS-ссылка до 300 знаков без пароля и временного доступа.");
  const parent=catalog.get(p.par);
  requireField(p.par?parent&&!parent.p&&!parent.soon&&p.chg.length>=5&&p.chg.length<=140:!p.chg,"Основа должна быть опубликована раньше и доступна бесплатно. Укажите изменения только для доработки.");
  let node=parent,depth=0;
  while(node){requireField(++depth<=12,"Слишком длинная цепочка версий.");node=catalog.get(node.par)}
  catalog.set(p.id,p);titles.add(p.t.toLowerCase());
  return {...p,p:0,demo:true,dl:!!p.dlUrl,community:true,order:1000+n,cv:(n+8)%24}
 })
}
async function read(){
 const c=new AbortController(),timer=setTimeout(()=>c.abort(),8000);
 try{
  const r=await fetch("https://functions.yandexcloud.net/d4enbk0c6huhltqsm5av?a=published",{cache:"no-store",credentials:"omit",redirect:"error",signal:c.signal});
  if(!r.ok)throw Error("Каталог недоступен. Обновите страницу позднее.");
  return await r.json()
 }finally{clearTimeout(timer)}
}
root.DSACommunity=Object.freeze({read,check,publicLink});
})(typeof window==="undefined"?globalThis:window);
