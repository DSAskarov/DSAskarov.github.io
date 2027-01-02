/* The server owns review, publication, attachment access and catalogue revisions. */
(()=>{
"use strict";
const E=(tag,text,cls)=>{const a=document.createElement(tag);if(text!=null)a.textContent=text;if(cls)a.className=cls;return a};
const msg=t=>E("p",t,"muted"),button=t=>{const b=E("button",t);b.type="button";return b};
const types={app:"ПрИИложение",game:"ИИгра",mod:"МодИИфикация",server:"Онлайн-сервер или сборка"};
const fail=message=>{throw Error(message)};
const sizeText=n=>n<1024?n+" Б":n<1048576?(n/1024).toFixed(1)+" КиБ":(n/1048576).toFixed(2)+" МиБ";
const validID=id=>typeof id==="string"&&/^c-[a-z0-9][a-z0-9_-]{0,37}$/.test(id);
function openCard(pid){
 const a=E("a","Открыть карточку ↗");
 a.href="./?project="+encodeURIComponent(pid)+"#catalog";
 a.target="_blank";a.rel="noopener noreferrer";return a
}
const refreshQueue=fn=>Promise.resolve().then(()=>fn?.()).catch(()=>{});
let syncCatalogue=()=>{};

function manage(host,call,refresh){
 const panel=E("div",null,"pubbuild"),head=E("div",null,"row"),status=msg(""),last=msg(""),list=E("div",null,"list"),reload=button("Обновить каталог");
 head.append(E("b","Выпущенные проекты"),reload);status.setAttribute("role","status");last.setAttribute("role","status");
 panel.append(head,last,status,list);host.replaceChildren(panel);
 let revision=0;
 async function load(){
  const req=++revision;
  reload.disabled=true;list.replaceChildren();status.textContent="Загружаем каталог…";
  try{
   const r=await call({op:"catalog",action:"list"});
   if(req!==revision||!panel.isConnected)return;
   if(!r?.ok||!Number.isSafeInteger(r.version)||!Array.isArray(r.items)||
      !Number.isSafeInteger(r.used)||!Number.isSafeInteger(r.capacity))fail("Не удалось получить состояние каталога.");
   status.textContent="Выпущено проектов · "+r.items.length+". Занято "+sizeText(r.used)+" из "+sizeText(r.capacity)+".";
   for(const item of r.items){
    if(!validID(item.pid))continue;
    const row=E("div",null,"it"),tx=E("div",null,"tx"),toggle=button(item.hidden?"Вернуть":"Снять");
    tx.append(E("b",item.title),msg(item.pid+" · "+(item.hidden?"снято с публикации":item.active?"в каталоге":"временно недоступно")));
    if(!item.hidden&&item.active)tx.append(openCard(item.pid));
    row.append(tx,toggle);list.append(row);
    toggle.onclick=async()=>{
     if(reload.disabled||!panel.isConnected||req!==revision)return;
     const question=item.hidden?"Вернуть проект в каталог после повторной проверки?":"Снять проект с публикации?";
     if(!confirm(question+"\n"+item.title+" · "+item.pid))return;
     reload.disabled=true;list.querySelectorAll("button").forEach(b=>b.disabled=true);
     last.textContent="Сохраняем изменения…";
     try{
      const answer=await call({op:"catalog",action:item.hidden?"restore":"hide",pid:item.pid,version:r.version,reviewed:true});
      if(!answer?.ok)fail(answer?.error||"Изменение не подтверждено.");
      last.textContent=(item.hidden?"Возврат подтверждён. ":"Снятие подтверждено. ")+item.title;
      refreshQueue(refresh)
     }catch(e){last.textContent=(e.message||"Не удалось сохранить изменение.")+" Сверьте обновлённый список."}
     finally{if(panel.isConnected)await load()}
    }
   }
   if(!list.children.length)list.append(msg("Здесь появятся проекты после первого выпуска из очереди."))
  }catch(e){if(req===revision)status.textContent=e.message||"Не удалось загрузить каталог."}
  finally{if(req===revision)reload.disabled=false}
 }
 reload.onclick=()=>load();
 syncCatalogue=pid=>{
  if(!panel.isConnected)return;
  last.replaceChildren("Проект опубликован. ",openCard(pid));load()
 };
 return load()
}

const PART=393216;
function validUpload(u){
 return ["zip","apk","exe"].includes(u.ext)&&Number.isSafeInteger(u.size)&&u.size>0&&u.size<=16*1024*1024&&
        typeof u.sha256==="string"&&/^[a-f0-9]{64}$/.test(u.sha256)
}
function inspectAttachment(root,x,call,start,finish){
 const u=x.upload,inspect=button("Скачать для проверки"),info=msg("");
 info.setAttribute("aria-live","polite");
 root.append(E("b","Вложение · "+u.ext.toUpperCase()+" · "+sizeText(u.size)),msg("SHA-256 · "+u.sha256),
  msg("Проверяйте файл в изолированной среде. Не запускайте его на своём устройстве. Для защиты от случайного запуска мы добавим к имени файла .quarantine."),inspect,info);
 inspect.onclick=async()=>{
  if(inspect.disabled||!root.isConnected)return;
  inspect.disabled=true;start();
  let verified=false;
  try{
   if(!window.crypto?.subtle)fail("Для проверки файла нужен браузер с поддержкой SHA-256 и HTTPS.");
   const bytes=new Uint8Array(u.size),parts=Math.ceil(u.size/PART);
   for(let part=0;part<parts;part++){
    if(!root.isConnected)return;
    const start=part*PART,n=Math.min(PART,u.size-start);
    info.textContent="Проверка вложения · часть "+(part+1)+" из "+parts;
    let r,timer;
    try{
     r=await Promise.race([
      call({op:"catalog",action:"inspect",ticket:x.id,sha256:u.sha256,part}),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("Сервер не ответил. Повторите скачивание.")),30000)})
     ])
    }finally{clearTimeout(timer)}
    if(r?.ok===false||typeof r?.data!=="string"||r.data.length!==4*Math.ceil(n/3))fail("Не удалось получить проверенную часть файла.");
    const raw=atob(r.data);
    if(raw.length!==n||btoa(raw)!==r.data)fail("Неполная часть файла. Скачивание отменено.");
    for(let i=0;i<raw.length;i++)bytes[start+i]=raw.charCodeAt(i)
   }
   const digest=await crypto.subtle.digest("SHA-256",bytes);
   const hex=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
   if(hex!==u.sha256)fail("SHA-256 не совпадает. Скачивание отменено, обновите заявку.");
   if(!root.isConnected)return;
   const a=E("a"),url=URL.createObjectURL(new Blob([bytes],{type:"application/octet-stream"}));
   a.href=url;a.download="review-"+hex.slice(0,12)+"."+u.ext+".quarantine";
   try{root.append(a);a.click();verified=true;info.textContent="Размер и SHA-256 совпали. Файл передан браузеру."}
   finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
  }catch(e){info.textContent=e.message||"Не удалось проверить вложение."}
  finally{inspect.disabled=false;finish(verified)}
 }
}

function prepare(host,x,call,base,pi,refresh){
 if(!x.acc||!x.acc.workId||x.acc.pid)return;
 const root=E("details",null,"pubbuild");
 root.append(E("summary","Подготовить карточку"));host.append(root);
 if(x.st!=="work"){root.append(msg("Для выпуска выберите «В работу» и откройте заявку в списке «В работе»."));return}
 const source=String(x.text||"").replace(/\r/g,"").split("\n");
 function one(name){
  const a=source.filter(t=>t.startsWith(name+": "));
  return a.length===1?a[0].slice(name.length+2).trim():""
 }
 if(one("Цена")!=="Бесплатно"){root.append(msg("Помощник выпускает только бесплатные проекты. Платная или нестандартная заявка требует отдельной проверки условий и доступа к версии."));return}
 const category=one("Категория"),kind=Object.keys(types).find(k=>category===types[k]||category.startsWith(types[k]+" для «"));
 if(!kind||!one("Название")||!one("Демо")){root.append(msg("Не удаётся однозначно определить поля. Сверьте заявку с автором."));return}
 const changes=source.find(s=>s.startsWith("Доработка проекта «")),match=changes?.match(/, ([\w:-]+)\) — что изменено: (.+)$/);
 if(changes&&!match||!changes&&!source.includes("Оригинал")){root.append(msg("Уточните основу и изменения у автора."));return}
 const form=E("div",null,"pubgrid"),out=E("div",null,"pubout"),status=msg(""),publish=button("Опубликовать"),preview=button("Предпросмотр");
 status.setAttribute("role","status");publish.className="main";publish.disabled=true;
 const field=(label,value,max,fixed=false)=>{
  const l=E("label",label),i=E(max===400?"textarea":"input");
  i.value=value||"";i.readOnly=fixed;i.maxLength=max;i.autocomplete="off";l.append(i);form.append(l);return i
 };
 root.append(msg("Предпросмотр сверяет права и отчёт на сервере. «Опубликовать» откроет карточку посетителям и привяжет её к автору."),form);
 const id=field("ID карточки","c-",40),title=field("Название",one("Название"),80),author=field("Ник автора",x.acc.nick,30,true);
 field("Категория",types[kind],60,true);
 const genre=field(/mod|server/.test(kind)?"Для какой игры":"Жанр или назначение",category.match(/ для «(.*)»$/)?.[1]||one("Жанр"),60);
 const desc=field("Описание",one("Описание"),400),demo=field("Демо",one("Демо"),300,true),full=x.upload?"":one("Полная версия");
 const parent=match?.[1]||"";
 if(parent)field("Основа",parent,40,true);
 const change=parent?field("Что изменено",match[2],140):null;
 function tick(t){
  const l=E("label",null,"pubtick"),i=E("input");i.type="checkbox";l.append(i,E("span",t));root.append(l);return i
 }
 if(x.upload){
  if(!validUpload(x.upload)){root.append(msg("Не удалось сверить данные вложения. Обновите заявку."));return}
  inspectAttachment(root,x,call,()=>{
   reset(true);preview.disabled=true;attachment.disabled=true
  },verified=>{
   reset(true);preview.disabled=!verified;attachment.disabled=!verified
  })
 }
 const attachment=x.upload?tick("Проверил вложение с указанным SHA-256 и разрешаю бесплатную публикацию этого файла."):null;
 if(attachment)attachment.disabled=preview.disabled=true;
 const dl=full?tick("Разрешено опубликовать ссылку на полную версию бесплатно. "+full):null;
 const rights=tick("Проверил права, авторство и основу."),version=tick("Проверил именно эту версию, демо и указанные файлы. Все замечания разобраны вручную."),privacy=tick("В карточке только публичные данные. Нет контактов, номеров заявок и закрытых ссылок.");
 const actions=E("div",null,"row");actions.append(preview,publish);root.append(actions,status,out);
 let ready=null,busy=false;
 function reset(clear){
  ready=null;publish.disabled=true;out.replaceChildren();status.textContent="";
  if(clear){rights.checked=version.checked=privacy.checked=false;if(attachment)attachment.checked=false}
 }
 root.addEventListener("input",e=>reset(form.contains(e.target)||e.target===dl));
 async function run(commit){
  if(busy||!root.isConnected||commit&&!ready)return;
  if(!rights.checked||!version.checked||!privacy.checked){status.textContent="Завершите три проверки перед выпуском.";return}
  if(attachment&&!attachment.checked){status.textContent="Подтвердите публикацию вложения.";return}
  const p={id:id.value.trim(),a:author.value,c:kind,t:title.value.trim(),d:desc.value.trim(),g:genre.value.trim(),demoUrl:demo.value,dlUrl:dl?.checked?full:"",par:parent,chg:change?.value.trim()||""};
  if(!validID(p.id)){status.textContent="Укажите ID вида c-mayak. До 40 знаков, строчные латинские буквы и цифры, дефис или подчёркивание.";return}
  if([x.id,x.acc.workId,x.contact].some(s=>s&&s.length>4&&JSON.stringify(p).includes(s))){status.textContent="Уберите номер заявки, контакт и код работы.";return}
  if(commit&&ready.input!==JSON.stringify(p)){reset(true);status.textContent="Данные изменились. Проверьте карточку заново.";return}
  busy=true;
  const controls=[...root.querySelectorAll("button,input,textarea")].filter(el=>!el.disabled);
  for(const el of controls)el.disabled=true;
  let released=false;
  try{
   const body={op:"catalog",action:commit?"publish":"preview",ticket:x.id,card:p,reviewed:true};
   if(x.upload)body.checkedSha=x.upload.sha256;
   if(commit)body.stamp=ready.stamp;
   status.textContent=commit?"Публикуем карточку…":"Проверяем права, отчёт и актуальность каталога…";
   const res=await call(body);
   if(!root.isConnected)return;
   if(!res?.ok)fail(res?.error||"Сервер не подтвердил операцию.");
   if(commit){
    if(res.pid!==p.id)fail("Не удалось сверить ID опубликованного проекта.");
    released=true;ready=null;
    if(pi)pi.value=res.pid;
    status.replaceChildren("Проект опубликован. ",openCard(res.pid));
    syncCatalogue(res.pid);refreshQueue(refresh)
   }else{
    if(x.upload?res.upload?.sha256!==x.upload.sha256:!!res.upload)
     fail("Вложение изменилось или SHA-256 не подтверждён. Обновите заявку и повторите проверку.");
    const card=res.card;
    if(!card||card.id!==p.id||typeof res.stamp!=="string"||!res.stamp||!["ok","warn"].includes(res.verdict))
     fail("Не удалось подтвердить предпросмотр.");
    ready={stamp:res.stamp,input:JSON.stringify(p)};
    out.replaceChildren(E("b",card.t),msg(types[card.c]+" · @"+card.a+" · "+card.g+" · бесплатно"),E("p",card.d),msg("Демо · "+card.demoUrl));
    if(x.upload)out.append(msg("Вложение · "+x.upload.ext.toUpperCase()+" · SHA-256 "+res.upload.sha256));
    else if(card.dlUrl)out.append(msg("Скачать · "+card.dlUrl));
    if(card.par)out.append(msg("Основа · "+card.par+" · "+card.chg));
    out.append(msg("После выпуска · https://dsaskarov.github.io/?project="+card.id+"#catalog"));
    status.textContent=res.verdict==="warn"?"Есть замечания. Перед публикацией сверьте ручную проверку.":"Предпросмотр готов. Проверьте карточку перед выпуском."
   }
  }catch(e){
   reset(true);if(dl)dl.checked=false;
   status.textContent=(e.message||"Сервер не подтвердил операцию.")+(commit?" Обновите каталог и проверьте статус перед повтором.":"")
  }finally{
   busy=false;
   if(!released)for(const el of controls)el.disabled=false;
   publish.disabled=!ready
  }
 }
 preview.onclick=()=>run(false);publish.onclick=()=>run(true)
}
window.DSAPublish={prepare,manage};
})();
