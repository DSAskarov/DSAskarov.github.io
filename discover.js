/* Browser-only library. No session identifiers, contact details or author payment data. */
(function(){
"use strict";
const key="dsa-shelf-v1", by=id=>document.getElementById(id);
const E=(tag,text,cls)=>{const a=document.createElement(tag);if(text!=null)a.textContent=text;if(cls)a.className=cls;return a};
const note=t=>E("p",t,"ds-note");
const button=(t,fn)=>{const b=E("button",t,"ds-button");b.type="button";b.onclick=fn;return b};
const anchor=(t,url)=>{const a=E("a",t,"ds-link");a.href=url;return a};
const nick=n=>typeof n==="string"?n.trim().replace(/^@/,"").toLowerCase().slice(0,30):"";
const valid=id=>typeof id==="string"&&/^[a-zA-Z0-9:_-]{1,40}$/.test(id);
const ids=(x,n)=>Array.isArray(x)?[...new Set(x.filter(valid))].slice(0,n):[];
function read(){
 let a;
 try{a=JSON.parse(localStorage.getItem(key))}catch{}
 const subs=Array.isArray(a?.subs)?a.subs.filter(x=>nick(x?.name)).slice(0,20):[];
 return {pinned:ids(a?.pinned,150),recent:ids(a?.recent,30),paused:a?.paused===true,subs:subs.map(x=>({
  name:nick(x.name),profile:x.profile===true,
  catalog:x.catalog&&typeof x.catalog==="object"?x.catalog:null,roles:ids(x.roles,40),alerts:ids(x.alerts,80)
 }))}
}
let state=read(),saved=true,all=[],items=new Map(),openProject,section="pinned",prompt=null,installed=false;
const find=name=>state.subs.find(s=>s.name===nick(name));
const creators=g=>[g.a,...(Array.isArray(g.co)?g.co:[])].map(nick).filter(Boolean);
const profileURL=name=>"avtor.html#"+encodeURIComponent(name);
function version(g){
 // Change detector for the public catalogue only.
 let h=0;
 for(const c of JSON.stringify([g.version,g.updated,g.t,g.d,g.p,g.demoUrl,g.dlUrl,g.par,g.soon]))h=(h*31+c.charCodeAt(0))|0;
 return h
}
function snapshot(s){
 const active=all.filter(g=>creators(g).includes(s.name)||s.roles.includes(g.id));
 return Object.fromEntries(active.slice(0,200).map(g=>[g.id,version(g)]))
}
function commit(){
 try{localStorage.setItem(key,JSON.stringify(state));saved=true}catch{saved=false}
 paint()
}
function restore(){
 if(saved){state=read();paint()}
}
addEventListener("storage",e=>{if(e.key===key||e.key===null)restore()});
addEventListener("pageshow",e=>{if(e.persisted)restore()});
function pin(id){
 if(!valid(id))return;
 if(state.pinned.includes(id))state.pinned=state.pinned.filter(p=>p!==id);
 else if(state.pinned.length<150)state.pinned.unshift(id);
 else return alert("Уже сохранено 150 проектов. Уберите один, чтобы добавить следующий.");
 commit()
}
function seen(id){
 if(!valid(id))return;
 for(const s of state.subs)s.alerts=s.alerts.filter(x=>x!==id);
 if(!state.paused)state.recent=[id,...state.recent.filter(x=>x!==id)].slice(0,30);
 commit()
}
function followButton(name,profile=false,projects=[]){
 const n=nick(name),b=button("",()=>{
  if(!n)return;
  if(find(n))state.subs=state.subs.filter(x=>x.name!==n);
  else{
   if(state.subs.length>=20)return alert("На этом устройстве можно отслеживать до 20 авторов.");
   const s={name:n,profile,roles:ids(projects.filter(x=>!x.blocked).map(x=>x.pid),40),alerts:[]};
   s.catalog=all.length?snapshot(s):null;state.subs.unshift(s)
  }
  commit()
 });
 b.classList.add("ym-hide-content");b.dataset.dsNick=n;
 b.title="Обновления на этом устройстве. Подписка привязана к нику, её можно снять на своей полке.";
 updateFollow(b);
 return b
}
function updateFollow(b){
 const n=b.dataset.dsNick,on=!!find(n);
 b.textContent=(on?"✓ Подписка на @":"Подписаться на @")+n;
 b.setAttribute("aria-label",(on?"Отписаться от @":"Подписаться на @")+n);
 b.setAttribute("aria-pressed",on);
 b.translate=false
}
function updatePin(b){
 b.classList.add("ym-hide-content");const on=state.pinned.includes(b.dataset.fav);
 b.textContent=on?"★ В избранном":"☆ В избранное";
 b.setAttribute("aria-pressed",on);
 b.title=on?"Убрать с полки этого устройства":"Сохранить в этом браузере"
}
function projectRow(id,remove){
 const g=items.get(id),r=E("div",null,"ds-row"),info=E("div",null,"ds-info");
 if(g){
  const b=button(g.t,()=>openProject(id));b.classList.add("ds-title");
  const tag=E("span",[g.g,g.a?"@"+g.a:"",g.soon?"Скоро":g.p?g.p+" ₽":"Бесплатно"].filter(Boolean).join(" · "),"ds-sub");
  tag.translate=false;info.append(b,tag)
 }else info.append(note("Проект "+id+" пока недоступен в каталоге."));
 r.append(info);
 if(remove){const rm=button("Убрать",remove);rm.setAttribute("aria-label","Убрать "+(g?.t||id));r.append(rm)}
 return r
}
function recommendations(){
 const known=[...new Set([...state.pinned,...state.recent])].map(id=>items.get(id)).filter(Boolean);
 const score=g=>(creators(g).some(n=>find(n))?10:0)+known.reduce((sum,k)=>sum+(k.g===g.g?5:0)+(k.c===g.c?3:0)+(k.a===g.a?2:0)+(k.id===g.par?7:0),0);
 return all.filter(g=>!g.soon&&!known.includes(g)).map(g=>[g,score(g)]).filter(x=>x[1]>0).sort((a,b)=>b[1]-a[1]).slice(0,6).map(x=>x[0])
}
function paint(){
 document.querySelectorAll("[data-ds-nick]").forEach(updateFollow);
 document.querySelectorAll("[data-fav]").forEach(updatePin);
 const notices=new Set(state.subs.flatMap(s=>s.alerts)).size;
 for(const a of document.querySelectorAll("[data-ds-link]")){
  a.classList.add("ym-hide-content");a.textContent=notices?"Моя полка · новых "+notices:"Моя полка";
  a.classList.toggle("ds-alert",!!notices)
 }
 const status=by("dsStatus");if(!status)return;
 status.textContent=saved?"Хранится только в этом браузере и доступно всем, кто им пользуется. Подписки работают по нику. Проверяем изменения каталога при открытии сайта.":"Браузер запрещает сохранение. Изменения действуют до перезагрузки.";
 const body=by("dsList");body.replaceChildren();
 const tabs=by("dsTabs");tabs.replaceChildren();
 for(const [k,t] of [["pinned","Избранное"],["recent","История"],["subs","Подписки"+(notices?" · "+notices:"")],["suggest","Для вас"]]){
  const b=button(t,()=>{section=k;paint();by("ds-"+k).focus({preventScroll:true})});
  b.id="ds-"+k;b.setAttribute("aria-pressed",k===section);tabs.append(b)
 }
 if(section==="pinned"){
  if(!state.pinned.length)body.append(note("Откройте карточку приложения или игры и нажмите «В избранное»."));
  for(const id of state.pinned)body.append(projectRow(id,()=>pin(id)))
 }else if(section==="recent"){
  body.append(note("Последние 30 открытых карточек."),button(state.paused?"Записывать историю":"Приостановить историю",()=>{state.paused=!state.paused;commit()}));
  if(state.recent.length)body.append(button("Очистить историю",()=>{if(confirm("Убрать всю историю просмотров на этом устройстве?")){state.recent=[];commit()}}));
  else body.append(note("Здесь ещё нет просмотренных проектов."));
  for(const id of state.recent)body.append(projectRow(id,()=>{state.recent=state.recent.filter(x=>x!==id);commit()}))
 }else if(section==="subs"){
  if(!state.subs.length)body.append(note("Откройте карточку проекта или профиль автора и подпишитесь на обновления."));
  if(notices)body.append(button("Отметить всё просмотренным",()=>{state.subs.forEach(s=>s.alerts=[]);commit()}));
  for(const s of state.subs){
   const group=E("section",null,"ds-group");
   const title=E("div",null,"ds-row"),a=s.profile?anchor("@"+s.name,profileURL(s.name)):E("strong","@"+s.name);
   a.translate=false;title.append(a,button("Отписаться",()=>{state.subs=state.subs.filter(x=>x!==s);commit()}));group.append(title);
   if(s.alerts.length)group.append(note("Новые или обновлённые работы"));
   for(const id of s.alerts)group.append(projectRow(id,()=>{s.alerts=s.alerts.filter(x=>x!==id);commit()}));
   const other=Object.keys(s.catalog||{}).filter(id=>valid(id)&&!s.alerts.includes(id));
   if(other.length){const d=E("details");d.append(E("summary","В каталоге · "+other.length));other.forEach(id=>d.append(projectRow(id)));group.append(d)}
   else if(!s.alerts.length)group.append(note("Сейчас нет доступных работ в каталоге."));
   body.append(group)
  }
 }else{
  const picks=recommendations();
  body.append(note(picks.length?"Подборка по авторам, жанрам и разделам ваших подписок, избранного и истории.":"Чтобы собрать подборку, подпишитесь на автора или добавьте проект в избранное."));
  picks.forEach(g=>body.append(projectRow(g.id)))
 }
}
function catalog(list,open){
 all=list.filter(g=>valid(g.id));items=new Map(all.map(g=>[g.id,g]));openProject=open;
 if(!all.length){paint();return}
 const before=JSON.stringify(state.subs);
 for(const s of state.subs){
  const next=snapshot(s);
  s.alerts=ids([...Object.keys(next).filter(id=>s.catalog&&s.catalog[id]!==next[id]),...s.alerts].filter(id=>Object.hasOwn(next,id)),80);
  s.catalog=next
 }
 if(before!==JSON.stringify(state.subs))commit();else paint()
}
function trackAuthor(host,g){
 if(!g.a||g.ex)return;
 const b=followButton(g.a);b.classList.add("ds-main-follow");host.append(b)
}
function reputation(x){
 const works=new Set((x.projects||[]).filter(p=>!p.blocked&&valid(p.pid)&&!p.pid.startsWith("new-")).map(p=>p.pid));
 if(!works.size)return null;
 const n=works.size;
 const tag=E("span",n>=5?"◆ Пять и более работ":n>=2?"◆ Несколько работ":"✓ Участник проекта","da-chip");
 tag.title="Подтверждённые работы без открытых споров · "+n;return tag
}
addEventListener("beforeinstallprompt",event=>{
 if(!by("dsInstall"))return;
 event.preventDefault();prompt=event
});
addEventListener("appinstalled",()=>{installed=true;prompt=null;updateInstall()});
function updateInstall(){
 const b=by("dsInstall");if(!b)return;
 b.hidden=installed||matchMedia("(display-mode: standalone)").matches||!!navigator.standalone||/IIgryApp/i.test(navigator.userAgent);
 if(b.hidden)by("dsInstallHelp").hidden=true
}
document.addEventListener("DOMContentLoaded",()=>{
 const b=by("dsInstall");if(!b)return;
 const help=by("dsInstallHelp");updateInstall();
 b.onclick=async()=>{
  if(prompt){const event=prompt;prompt=null;help.hidden=true;b.setAttribute("aria-expanded",false);
   try{await event.prompt();await event.userChoice;return}catch{}
   help.hidden=true
  }
  help.hidden=!help.hidden;b.setAttribute("aria-expanded",!help.hidden)
 };
 by("dsReset").onclick=()=>{if(confirm("Очистить избранное, историю и подписки в этом браузере?")){
  state={pinned:[],recent:[],subs:[],paused:true};commit()
 }};
 paint()
});
window.DSADiscovery=Object.freeze({catalog,pin,seen,followButton,reputation,trackAuthor});
})();
