/* A file stays in memory until all parts, the digest and publication state agree. */
(()=>{
"use strict";
const API="https://functions.yandexcloud.net/d4enbk0c6huhltqsm5av?a=publicFile";
const PART=393216,LIMIT=16*1024*1024;
const $=id=>document.getElementById(id);
const ident=()=>location.hash.slice(1);
const say=(text,tone="")=>{$("message").textContent=text;$("message").dataset.tone=tone};
const sizeLabel=size=>size<1024?size+" Б":new Intl.NumberFormat("ru-RU",{maximumFractionDigits:2}).format(size/(size<1048576?1024:1048576))+(size<1048576?" КиБ":" МиБ");
let active=null,info=null;
class Failure extends Error{}
const invalid=()=>new Failure("Получены некорректные данные. Файл не сохранён. Обновите сведения о версии.");
function assertLive(job){
 if(job!==active||job.signal.aborted||job.pid!==ident())throw new DOMException("Отменено","AbortError")
}
function show(infoVisible,action=""){
 $("info").hidden=!infoVisible;
 for(const id of ["retry","download","cancel"])$(id).hidden=id!==action;
 $("progress").hidden=action!=="cancel"
}
function pause(ms,signal){
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{signal.removeEventListener("abort",stop);resolve()},ms);
  function stop(){clearTimeout(timer);reject(new DOMException("Отменено","AbortError"))}
  signal.addEventListener("abort",stop,{once:true})
 })
}
async function boundedJSON(response,max){
 const stream=response.body?.getReader();
 if(!stream)throw invalid();
 const decoder=new TextDecoder();
 let total=0,text="";
 for(;;){
  const piece=await stream.read();
  if(piece.done)break;
  total+=piece.value.byteLength;
  if(total>max){await stream.cancel().catch(()=>{});throw invalid()}
  text+=decoder.decode(piece.value,{stream:true})
 }
 try{return JSON.parse(text+decoder.decode())}catch{throw invalid()}
}
async function post(job,fields={}){
 for(let attempt=0;attempt<3;attempt++){
  assertLive(job);
  const c=new AbortController(),stop=()=>c.abort(),timer=setTimeout(stop,20000);
  job.signal.addEventListener("abort",stop,{once:true});
  try{
   const r=await fetch(API,{method:"POST",cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",signal:c.signal,
    headers:{"Content-Type":"application/json"},body:JSON.stringify({pid:job.pid,...fields})});
   if([403,404,410].includes(r.status))throw new Failure("Версия снята с публикации или недоступна. Вернитесь в каталог.");
   if([400,409].includes(r.status))throw new Failure("Версия изменилась или ссылка устарела. Обновите сведения о файле.");
   if(!r.ok){
    if(r.status>=500||r.status===408||r.status===429)throw Error();
    throw invalid()
   }
   const data=await boundedJSON(r,fields.part==null?8192:4*PART/3+1024);
   assertLive(job);
   if(!data||typeof data!=="object"||data.error||data.ok===false)throw invalid();
   return data
  }catch(e){
   assertLive(job);
   if(e instanceof Failure)throw e;
   if(attempt===2)throw new Failure("Нет ответа от сервера. Проверьте соединение и попробуйте ещё раз.");
   say("Связь прервалась. Повторяем запрос ("+(attempt+1)+" из 2)…")
  }finally{clearTimeout(timer);job.signal.removeEventListener("abort",stop)}
  await pause(500*(attempt+1),job.signal)
 }
}
async function metadata(job){
 const {ok,ext,size,sha256,parts,title}=await post(job);
 if(ok!==true||!["zip","apk","exe"].includes(ext)||!Number.isSafeInteger(size)||size<=0||size>LIMIT||
    parts!==Math.ceil(size/PART)||typeof sha256!=="string"||!/^[a-f0-9]{64}$/i.test(sha256)||
    typeof title!=="string"||!title.trim()||title.length>80||/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(title))throw invalid();
 return {pid:job.pid,ext,size,sha256:sha256.toLowerCase(),parts,title}
}
function display(meta){
 $("title").textContent=meta.title;
 $("name").textContent=meta.pid+"."+meta.ext;
 $("ext").textContent=meta.ext.toUpperCase();
 $("size").textContent=sizeLabel(meta.size);
 $("hash").textContent=meta.sha256
}
function decodeInto(data,view){
 if(typeof data!=="string"||data.length!==4*Math.ceil(view.length/3))throw invalid();
 let bytes;
 try{bytes=atob(data)}catch{throw invalid()}
 if(bytes.length!==view.length||btoa(bytes)!==data)throw invalid();
 for(let i=0;i<bytes.length;i++)view[i]=bytes.charCodeAt(i)
}
async function download(job,meta){
 const {sha256,parts,size,ext}=meta;
 const data=new Uint8Array(size);
 $("progress").max=size;$("progress").value=0;
 for(let part=0;part<parts;part++){
  say("Загрузка · "+Math.floor(100*part*PART/size)+" % · часть "+(part+1)+" из "+parts);
  const piece=await post(job,{sha256,part});
  assertLive(job);
  decodeInto(piece.data,data.subarray(part*PART,(part+1)*PART));
  $("progress").value=Math.min((part+1)*PART,size)
 }
 say("Файл получен. Сверяем SHA-256…");
 const digest=await crypto.subtle.digest("SHA-256",data);
 assertLive(job);
 if(Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("")!==sha256)
  throw new Failure("Контрольная сумма SHA-256 не совпала. Файл не сохранён. Загрузите его заново.");
 // Recheck the same revision immediately before requesting a save.
 const latest=await metadata(job);
 assertLive(job);
 if(latest.sha256!==sha256||latest.size!==size||latest.ext!==ext||latest.title!==meta.title)
  throw new Failure("Автор обновил версию. Файл не сохранён. Проверьте новый выпуск.");
 const link=document.createElement("a");
 const url=URL.createObjectURL(new Blob([data],{type:"application/octet-stream"}));
 try{
  link.href=url;link.download=job.pid+"."+ext;link.hidden=true;
  document.body.append(link);link.click()
 }finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
 say("SHA-256 совпала. Запрос на сохранение передан браузеру. Проверьте папку загрузок.","good");
 $("download").textContent="Скачать ещё раз"
}
function stop(){
 const running=active;
 active=null;running?.controller.abort()
}
async function run(save=false){
 stop();
 const pid=ident();
 if(!save){
  info=null;show(false);$("title").textContent="Уточняем версию…";
  $("download").textContent="Скачать и проверить";
  $("back").href="./#catalog";$("back").textContent="← В каталог";
  say("");
  if(!/^c-[a-z0-9][a-z0-9_-]{0,37}$/.test(pid)){
   $("title").textContent="Ссылка неполная";
   say("Откройте карточку проекта и нажмите «Скачать».","bad");return
  }
  $("back").href="./?project="+pid+"#catalog";$("back").textContent="← К проекту";
  if(!window.crypto?.subtle||!window.AbortController){
   $("title").textContent="Нужен современный браузер";
   say("Откройте страницу по HTTPS в обновлённом браузере с поддержкой проверки SHA-256.","bad");return
  }
 }else if(!info||info.pid!==pid){return run()}
 const controller=new AbortController(),job=active={pid,controller,signal:controller.signal};
 try{
  if(save){
   show(true,"cancel");await download(job,info)
  }else{
   const meta=await metadata(job);
   assertLive(job);info=meta;display(meta);say("")
  }
  assertLive(job);show(true,"download")
 }catch(e){
  if(active!==job||pid!==ident())return;
  info=null;show(false,"retry");
  $("title").textContent=save?"Загрузка остановлена":"Файл недоступен";
  say(e instanceof Failure?e.message:"Не удалось проверить файл. Он не сохранён. Повторите попытку.","bad")
 }finally{if(active===job)active=null}
}
$("cancel").onclick=()=>{stop();show(!!info,"download");say("Загрузка отменена. Файл не сохранён.")};
$("download").onclick=()=>run(true);
$("retry").onclick=()=>run();
addEventListener("hashchange",()=>run());
addEventListener("pagehide",stop);
addEventListener("pageshow",e=>{if(e.persisted)run()});
run()
})();
