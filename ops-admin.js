/* Admin diagnostics, no background polling or writes. */
(() => {
 "use strict";
 const get=id=>document.getElementById(id);
 const date=ms=>new Date(ms).toLocaleString("ru-RU",{timeZone:"Europe/Moscow",dateStyle:"short",timeStyle:"short"})+" МСК";
 const reason={network:"Сеть или API",disk:"Проверьте доступ Диска",upload:"Ошибка загрузки или сверки SHA-256",integrity:"Ошибка восстановления",export:"Неполная выгрузка базы"};
 function backup(b){
  if(!b.on)return [false,"Диск не подключён"];
  const v=b.last;
  if(!v||!Number.isFinite(v.ts))return [false,"Сохранение ещё не подтверждено"];
  const when=date(v.ts);
  if(!v.ok)return [false,(Object.hasOwn(reason,v.error)?reason[v.error]:"Ошибка сохранения")+" · "+when];
  if(!v.verified)return [false,"Старая копия без сверки файлов · "+when];
  if(Date.now()-v.ts>36*3600000||v.ts>Date.now()+60000)return [false,"Проверьте дату копии · "+when];
  return [true,"Файлы сверены · "+when+" · "+Math.ceil(v.size/1024)+" КБ"]
 }
 function compose(){
  const raw=get("postx").value.replace(/^\s*@pic\d+\s*$/gm,"").replace(/^#{1,4}\s+/gm,"").replace(/\*\*/g,"").trim();
  const max=get("opsChannel").value==="tg"?560:950, title=get("postt").value.trim();
  const body=raw.length>max?Array.from(raw).slice(0,max).join("").trimEnd()+"…":raw;
  const link=get("viewPost");
  const valid=!link.hidden&&link.href.startsWith(location.origin+"/#news/");
  get("opsText").value=[title,body,valid?link.href:location.origin+"/#news"].filter(Boolean).join("\n\n");
  get("opsHint").textContent=valid?"Ссылка на публикацию.":"До публикации ссылка ведёт в раздел новостей."
 }
 function social(){
  get("socialBox").ontoggle=()=>{if(get("socialBox").open&&!get("opsText").value)compose()};
  get("opsChannel").onchange=compose;
  get("opsCompose").onclick=compose;
  get("opsCopy").onclick=async()=>{
   const area=get("opsText");
   try{await navigator.clipboard.writeText(area.value);get("opsHint").textContent="Скопировано. Отправки не было."}
   catch(_){area.focus();area.select();get("opsHint").textContent="Выделенный текст можно скопировать вручную."}
  };
  for(const id of ["postx","postt","published","newPost","localLoad","horizon","publishNews"]){
   get(id).addEventListener(["postx","postt"].includes(id)?"input":id==="published"?"change":"click",()=>{
    if(get("opsText").value)get("opsHint").textContent="Проверьте актуальность анонса. Можно обновить его из новости."
   })
  }
 }
 window.DSAOps=(role,api,call)=>{
  const panel=get("opsPanel"),results=get("opsResults"),button=get("opsCheck"),message=get("opsStatus");
  panel.hidden=role!=="admin";
  if(panel.hidden){panel.open=false;results.replaceChildren();get("opsText").value="";return}
  if(panel.dataset.ready)return;
  panel.dataset.ready="1";
  const request=async query=>{
   const r=await fetch(api+"?a="+query,{signal:AbortSignal.timeout(11000),cache:"no-store"});
   if(!r.ok)throw Error();
   return r.json()
  };
  const yes=(ok,note,empty="Не настроено")=>[Boolean(ok),ok?note:empty];
  const checks=[
   ["Резервная копия",()=>call({op:"ydisk",get:true}),backup],
   ["Сервер",()=>request("ping"),j=>yes(j.ok,"Отвечает","Нет ответа")],
   ["Сайт",()=>request("status"),j=>yes(j.maint===false,"Открыт","Проверьте режим работ")],
   ["Новости",()=>request("news"),j=>yes(Array.isArray(j.items)&&Number.isInteger(j.version),"Версия "+j.version,"Нет данных")],
   ["Авторы",()=>request("creators&pid=p01"),j=>yes(Array.isArray(j.items),"Список доступен","Нет данных")],
   ["Озвучка",()=>request("voice"),j=>yes(j.prod==="voice-life"&&j.lifetime===true,"Тариф "+Number(j.price)+" ₽","Тариф недоступен")],
   ["Вход через Google",()=>call({op:"googleClient",get:true}),j=>yes(j.enabled,"Клиент настроен")],
   ["Основная почта",()=>call({op:"smtp",get:true}),j=>yes(j.on,"Настройки сохранены")],
   ["Почта домена",()=>call({op:"codeMail",get:true}),j=>yes(j.enabled,"Подключена",j.needsReset?"Проверьте настройки":"Используется основная почта")],
   ["VirusTotal",()=>call({op:"vtkey",get:true}),j=>yes(j.on,"Ключ задан")],
   ["Подпись APK",()=>call({op:"signkey",get:true}),j=>yes(j.on,"Ключ задан")]
  ];
  async function check(){
   if(button.disabled||panel.hidden)return;
   message.textContent="Проверяем…";button.disabled=true;
   results.replaceChildren();
   let remaining=0;
   const pending=checks.map(([name,load,format])=>{
    const item=document.createElement("div"),title=document.createElement("b"),text=document.createElement("div");
    item.style.cssText="background:#100f15;border:1px solid var(--line);border-radius:11px;padding:11px";
    title.textContent=name;text.textContent="Ожидание…";text.className="muted";item.append(title,text);results.append(item);
    return async()=>{
     let timer,ok=false,label="Нет ответа. Повторите проверку.";
     try{
      const data=await Promise.race([load(),new Promise((_,reject)=>{timer=setTimeout(reject,14000)})]);
      [ok,label]=format(data)
     }catch(_){}finally{clearTimeout(timer)}
     if(!ok)remaining++;
     text.textContent=(ok?"✓ ":"! ")+label;text.style.color=ok?"var(--green)":"var(--gold)"
    }
   });
   try{
    while(pending.length&&!panel.hidden)await Promise.all(pending.splice(0,3).map(task=>task()));
    message.textContent=date(Date.now())+" · Требуют внимания "+remaining+" из "+checks.length+". Проверяется наличие настроек без входа, оплаты или отправки кодов."
   }finally{button.disabled=false}
  }
  panel.ontoggle=()=>{if(panel.open&&!results.children.length)check()};
  button.onclick=check;
  get("opsDisk").onclick=()=>{
   const target=get("ydBox"),fold=target.closest(".shut");
   if(fold)fold.querySelector(".fold")?.click();
   target.scrollIntoView({block:"center"});get("ydTok").focus()
  };
  social()
 }
})();
