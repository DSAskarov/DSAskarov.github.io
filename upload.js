/* Private package until submission, scan and release. No file names, bytes,
   login credentials or upload requests are persisted by this module. */
(function(){
"use strict";
const MAX=16*1024*1024, PART=393216, DAY=86400000;
const idOK=v=>typeof v==="string"&&/^[a-f0-9]{32}$/.test(v);
const valid=x=>x?.version===1&&idOK(x.id)&&["zip","apk","exe"].includes(x.ext)
 &&Number.isInteger(x.size)&&x.size>0&&x.size<=MAX&&typeof x.sha256==="string"&&/^[a-f0-9]{64}$/.test(x.sha256)
 &&Number.isFinite(x.expiresAt);
const describe=x=>valid(x)?x.ext.toUpperCase()+" · "+new Intl.NumberFormat("ru-RU").format(x.size)+" байт · SHA-256 "+x.sha256.slice(0,12)+"…":"Проверьте файл на шаге 5.";
const encode=bytes=>{
 let s="";
 for(let n=0;n<bytes.length;n+=8192)s+=String.fromCharCode(...bytes.subarray(n,n+8192));
 return btoa(s)
};
const E=(tag,text,cls)=>{const a=document.createElement(tag);if(text)a.textContent=text;if(cls)a.className=cls;return a};
const button=(text,id,style="btn ghost")=>Object.assign(E("button",text,style),{id,type:"button"});
const issue=(m,retry=false)=>Object.assign(new Error(m),{retry});
const changed="Сменился аккаунт. Обновите страницу и войдите под своим ником.";
const expired="Срок загрузки истёк. На шаге 5 уберите файл и загрузите его заново.";
const interrupted="Передача остановлена. Повторите загрузку того же файла или уберите его.";
async function json(url,body,signal){
 const timeout=new AbortController(),timer=setTimeout(()=>timeout.abort(),30000);
 const abort=()=>timeout.abort();
 signal?.addEventListener("abort",abort,{once:true});
 try{
  const response=await fetch(url,{signal:timeout.signal,credentials:"omit",redirect:"error",cache:"no-store",referrerPolicy:"no-referrer",
    ...(body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
  const data=await response.json().catch(()=>null);
  if(response.status===401||response.status===403)throw issue(changed);
  if(response.status===410)throw issue(expired);
  if(!response.ok||!data)throw issue(data?.error||"Сервер не подтвердил загрузку.",response.status>=500||response.status===408);
  return data
 }catch(e){
  if(signal?.aborted)throw issue(interrupted);
  if(typeof e.retry==="boolean")throw e;
  throw issue("Нет ответа сервера. Повторите загрузку после восстановления связи.",true)
 }finally{
  clearTimeout(timer);
  signal?.removeEventListener("abort",abort)
 }
}
function create({api,account,draft,user,update,save,busy,price}){
 let enabled=null,ui=null;
 const ping=new AbortController(),timer=setTimeout(()=>ping.abort(),6500);
 json(api+"?a=ping",null,ping.signal).then(p=>{
  enabled=p.ok===true&&p.uploads===true&&p.publishing===true&&!!window.crypto?.subtle
 }).catch(()=>{enabled=false}).finally(()=>{
  clearTimeout(timer);
  if(ui?.visible())update()
 });
 function checks(){
  const w=draft(),f=w.upload;
  if(ui?.visible()&&ui.pending())return [[false,"Дождитесь загрузки файла или уберите его."]];
  if(!f)return [];
  if(!valid(f))return [[false,"Уберите устаревшее вложение и выберите файл заново."]];
  if(f.expiresAt<=Date.now())return [[false,expired]];
  if(!enabled)return [[false,enabled===null?"Проверяем доступность загрузки…":"Загрузка недоступна. Обновите страницу или уберите файл, чтобы указать ссылку."]];
  if(f.ready!==true)return [[false,"Выберите тот же файл, чтобы продолжить, или уберите вложение."]];
  return [[!w.full.trim(),"Для полной версии используется только загруженный файл."]]
 }
 function free(){
  const p=price();
  return p.valid&&p.total===0&&draft().mode==="external"
 }
 function mount(step){
  const w=draft();
  if(ui?.owner===w){step.append(ui.box);return}
  const box=E("section",null,"project-package ym-hide-content");
  box.id="packageBox";box.setAttribute("aria-label","Файл проекта");
  const heading=E("strong","Или загрузите файл с устройства");
  const note=E("p","Для бесплатной версии · ZIP, APK или EXE до 16 МиБ. Демо по ссылке обязательно.","muted");
  const reason=E("p",null,"muted"),status=E("p",null,"muted"),meta=E("p"),row=E("div",null,"row");
  status.setAttribute("role","status");status.id="uploadStatus";
  meta.setAttribute("translate","no");
  const chooser=E("input",null,"ym-disable-keys");
  chooser.type="file";chooser.accept=".zip,.apk,.exe";chooser.id="packageFile";chooser.setAttribute("aria-label","Файл бесплатного проекта");
  const consent=E("label",null,"ck"),agree=E("input");
  agree.type="checkbox";agree.id="packageConsent";
  consent.append(agree,E("span","Разрешаю хранение и автоматическую проверку файла в GitHub Actions. В файле нет ключей, паролей и личных данных. После публикации скачать его сможет каждый."));
  const start=button("Загрузить файл","uploadStart","btn gold"),clear=button("Убрать файл","uploadClear"),cancel=button("Остановить","uploadCancel");
  const bar=E("progress");bar.setAttribute("aria-label","Загрузка файла");bar.hidden=true;
  const detail=E("p","Только для открытых релизов. Файл попадёт в карантин. Отправьте заявку в течение 24 часов, чтобы передать его на проверку антивирусом и модератором.","muted");
  row.append(start,cancel,clear);
  box.append(heading,note,reason,meta,chooser,detail,consent,bar,row,status);
  step.append(box);
  let file=null,action=null;
  function commit(value){
   w.upload=value;w.own=w.pub=w.rules=false;
   if(value){w.full="";delete w.pr.full}
   save()
  }
  function sync(){
   const full=step.querySelector("[data-field=full]"),check=step.querySelector("#probeFull");
   const has=!!(w.upload||file||action),paid=!free(),linked=!!w.full.trim(),running=!!action;
   box.hidden=!enabled&&!has;
   if(full)full.disabled=has;
   if(check)check.disabled=has||!linked;
   const probing=w.pr.demo?.st==="w"&&w.pr.demo.url===w.demo.trim();
   const done=w.upload?.ready===true&&valid(w.upload);
   const disabled=!enabled||linked||paid||probing;
   let hint="";
   if(!enabled)hint=enabled===null?"Проверяем доступность загрузки…":"Сервис недоступен. Обновите страницу или уберите файл и укажите ссылку.";
   else if(linked)hint="Чтобы загрузить файл, очистите ссылку на полную версию.";
   else if(paid)hint="Чтобы загрузить файл, выберите на шаге 6 «Внешняя цена» и 0 ₽. Для платной основы доступна только ссылка.";
   else if(probing)hint="Сначала дождитесь проверки демо.";
   reason.textContent=hint;
   heading.textContent=done?"Файл в карантине":"Или загрузите файл с устройства";
   meta.textContent=w.upload?describe(w.upload):"";
   chooser.hidden=done||!enabled;
   chooser.disabled=disabled||running;
   consent.hidden=!file||done;agree.disabled=disabled||running;
   start.hidden=!file||done||running;
   start.disabled=disabled||!agree.checked;
   clear.hidden=!has||running;cancel.hidden=!running;
   detail.hidden=disabled&&!has;
   if(done&&w.upload.expiresAt>Date.now())status.textContent="Загружено. Отправьте заявку до "+new Date(w.upload.expiresAt).toLocaleString("ru-RU")+".";
   if(w.upload?.expiresAt<=Date.now())status.textContent=expired;
  }
  ui={owner:w,box,visible:()=>box.isConnected&&draft()===w,pending:()=>!!(file||action),sync};
  clear.onclick=()=>{
   chooser.value="";file=null;agree.checked=false;bar.hidden=true;
   commit(null);status.textContent="Вложение убрано из заявки.";update()
  };
  chooser.onchange=()=>{
   file=chooser.files[0]||null;agree.checked=false;bar.hidden=true;status.textContent="";
   if(file&&(!/\.(zip|apk|exe)$/i.test(file.name)||!file.size||file.size>MAX)){
    file=null;chooser.value="";status.textContent="Выберите непустой ZIP, APK или EXE размером до 16 МиБ."
   }
   update()
  };
  agree.onchange=sync;
  cancel.onclick=()=>action?.abort();
  start.onclick=async()=>{
   if(!file||action||!enabled||!agree.checked||w.full.trim()||!free())return;
   const ctrl=new AbortController(),session=account.tok(),owner=user(),source=file;
   const guard=()=>{
    if(ctrl.signal.aborted||draft()!==w||!box.isConnected)throw issue(interrupted);
    if(!session||session!==account.tok()||!owner?.named)throw issue(changed)
   };
   const submit=async body=>{
    for(let i=0;;i++){
     guard();
     try{
      const data=await json(api+"?a=u",{op:"projectUpload",token:session,...body},ctrl.signal);
      guard();
      if(data.ok!==true)throw issue(data.error||"Сервер не подтвердил загрузку.");
      return data
     }catch(e){
      if(!e.retry||i>=2||body.step!=="part")throw e;
      status.textContent="Повторяем передачу части "+(body.part+1)+"…";
      await new Promise(resolve=>setTimeout(resolve,500*(i+1)))
     }
    }
   };
   const controls=[...step.querySelectorAll("input,button")].filter(x=>!box.contains(x)&&!x.disabled);
   controls.forEach(x=>x.disabled=true);
   action=ctrl;busy(true);update();
   bar.hidden=false;bar.max=source.size;bar.value=0;
   status.textContent="Проверяем аккаунт и вычисляем SHA-256…";
   try{
    guard();
    const me=await json(api+"?a=u",{op:"me",token:session},ctrl.signal);
    if(!me.user?.named||me.user.nick!==owner.nick||me.user.since!==owner.since)throw issue(changed);
    const bytes=new Uint8Array(await source.arrayBuffer()),size=bytes.length,ext=source.name.split(".").pop().toLowerCase();
    const sha256=[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))].map(n=>n.toString(16).padStart(2,"0")).join("");
    if(w.upload&&(w.upload.sha256!==sha256||w.upload.ext!==ext))throw issue("Файл изменился. Уберите прежнее вложение перед заменой.");
    const started=Date.now();
    const info=await submit({step:"begin",size,sha256,ext});
    const parts=Math.ceil(size/PART);
    if(!idOK(info.id)||info.partSize!==PART||info.parts!==parts||!Array.isArray(info.received)||!info.received.every(n=>Number.isInteger(n)&&n>=0&&n<parts))throw issue("Сервер вернул неверные параметры загрузки.");
    const expiresAt=Number.isFinite(info.expiresAt)?info.expiresAt:(info.id===w.upload?.id?w.upload.expiresAt:started+DAY);
    if(expiresAt<=Date.now())throw issue(expired);
    const upload={version:1,id:info.id,ext,size,sha256,expiresAt,ready:false};
    commit(upload);
    if(info.ready!==true){
     const sent=new Set(info.received);
     for(let part=0;part<parts;part++){
      const end=Math.min(size,(part+1)*PART);
      status.textContent="Передача части "+(part+1)+" из "+parts+"…";
      if(!sent.has(part))await submit({step:"part",id:info.id,part,data:encode(bytes.subarray(part*PART,end))});
      bar.value=end
     }
     status.textContent="Подтверждаем целостность файла…";
     const reply=await submit({step:"finish",id:info.id});
     if(!reply.ready)throw issue("Передача не завершена. Повторите загрузку этого файла.")
    }
    guard();
    commit({...upload,ready:true});file=null;chooser.value="";agree.checked=false;bar.hidden=true
   }catch(e){
    status.textContent=ctrl.signal.aborted?interrupted:(e.message||"Не удалось загрузить файл. Выберите его заново.")
   }finally{
    controls.forEach(x=>x.disabled=false);action=null;busy(false);update()
   }
  }
 }
 return {mount,checks,describe,free,sync(){if(ui?.visible())ui.sync()}}
}
window.DSAUpload={create};
})();
