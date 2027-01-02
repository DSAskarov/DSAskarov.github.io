/* DSАProject. Display only public, reviewed roles. Settings and approvals are always read from the API. */
(function(){
"use strict";
const api="https://functions.yandexcloud.net/d4enbk0c6huhltqsm5av?a=creators";
const E=(tag,text,cls)=>{let n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n};
const box=(cls="da")=>E("div",null,cls), hint=t=>E("p",t,"da-note"), chip=t=>E("span",t,"da-chip");
const button=(text,action,cls="")=>{let b=E("button",text,"da-btn "+cls);b.type="button";b.onclick=async()=>{if(b.disabled)return;b.disabled=true;try{await action(b)}finally{b.disabled=false}};return b};
const row=(...nodes)=>{let r=box("da-row");r.append(...nodes);return r};
function link(title,url,external=false){
 let a=E("a",title,"da-link");a.href=url;
 if(external){a.target="_blank";a.rel="noopener noreferrer nofollow ugc"}return a
}
const profile=n=>link("@"+n,"avtor.html#"+encodeURIComponent(n));
const date=t=>new Date(t).toLocaleDateString("ru-RU",{timeZone:"Europe/Moscow"});
const amount=n=>(n/100).toLocaleString("ru-RU",{minimumFractionDigits:2})+" ₽";
const field=(label,node)=>{let l=E("label",label);l.append(node);return l};
function input(placeholder,size=40){let a=E("input");a.placeholder=placeholder;a.maxLength=size;return a}
function select(entries){let a=E("select");entries.forEach(([v,t])=>a.add(new Option(t,v)));return a}
function section(name,open=false){let d=E("details");d.append(E("summary",name));d.open=open;return d}
function badges(x){
 let line=row();
 const rep=window.DSADiscovery?.reputation(x);if(rep)line.append(rep);
 if(x.number)line.append(chip("✦ Основатель № "+x.number));
 if(x.channel){
  const anchor=link("✓ Канал проверен ↗",x.channel,true);
  anchor.dataset.authorNick=x.nick;line.append(anchor)
 }
 return line
}
function personal(x){
 const panel=section("♡ Поддержать "+x.nick);
 panel.append(hint("Личная благодарность. Другие участники проекта не получают долю. Покупки и доступ к версиям оформляются отдельно."));
 if(x.blocked){panel.append(hint("Поддержка приостановлена до подтверждения прав."));return panel}
 const sum=input("Сумма в рублях",6),summary=hint("");sum.type="number";sum.min="1";sum.max="100000";sum.value="100";
 const calc=()=>{let n=Number(sum.value);summary.textContent=Number.isInteger(n)&&n>=1&&n<=100000?
 "Автору "+amount(n*(100-x.fee))+" · площадке "+amount(n*x.fee)+" ("+x.fee+"%).":"Введите целую сумму от 1 до 100 000 ₽."};
 sum.oninput=calc;calc();panel.append(field("Расчёт личной поддержки, ₽",sum),summary,hint("Без учёта расходов сервиса. Сумма из расчёта не списывается."));
 if(x.fee===0&&x.support){
  const u=new URL(x.support);
  if(u.protocol==="https:"&&["boosty.to","ko-fi.com"].includes(u.hostname)){
   const anchor=link("Поддержать на "+u.hostname+" ↗",x.support,true);
   anchor.dataset.authorNick=x.nick;panel.append(anchor,hint("Выбери сумму и доступную валюту на странице сервиса. Площадка не подтверждает внешний перевод."));
   let img=box("da-qr");
   panel.append(button("QR страницы автора",async()=>{
    if(img.childElementCount){img.hidden=!img.hidden;return}
    try{
     if(!window.qrcode)await new Promise((ok,no)=>{const s=E("script");s.src="./author-qr.js";s.onload=ok;s.onerror=no;document.head.append(s)});
     const q=window.qrcode(0,"M");q.addData(x.support);q.make();
     const i=E("img");i.alt="QR страницы поддержки";i.src=q.createDataURL(5,20);img.append(i)
    }catch{img.textContent="QR недоступен. Используйте ссылку."}
   }),img)
  }
 }else panel.append(hint(x.fee?"Автоматическое распределение 99/1 пока не подключено.":"Автор пока не подключил подтверждённую страницу поддержки."));
 return panel
}
async function publicData(params){
 const c=new AbortController(),t=setTimeout(()=>c.abort(),12000);
 try{const r=await fetch(api+"&"+new URLSearchParams(params),{signal:c.signal,cache:"no-store"});
 if(!r.ok)throw Error();let j=await r.json();if(!Array.isArray(j.items))throw Error();
 window.DSAActivitySupported=j.engagement===true;
 window.DSAActivityReady?.();
 return j.items}finally{clearTimeout(t)}
}
window.DSAProfile=async(s,n,p)=>{
 const a=box();a.hidden=true;s.append(a);
 try{
 const [x]=await publicData({nick:p.nick||n});if(!x)return;
 a.append(badges(x));
 const follow=s.querySelector(".ds-actions [data-ds-nick]");
 if(follow&&window.DSADiscovery)follow.replaceWith(DSADiscovery.followButton(x.nick,true,x.projects));
 for(const team of x.teams){let line=row(E("b",team.name));team.members.forEach(m=>line.append(profile(m)));a.append(line)}
 for(const item of x.projects){
  const current=(p.projects||[]).find(w=>w.pid===item.pid);
  a.append(row(chip(item.role),item.pid.startsWith("new-")?hint("Готовится к публикации"):link(current?.title||item.pid,/^g:[a-z0-9_-]+$/i.test(item.pid)?"games/"+item.pid.slice(2)+".html":"./?project="+encodeURIComponent(item.pid)+"#catalog")))
 }
 if(x.projects.length)a.append(personal(x));
 a.hidden=!x.number&&!x.channel&&!x.teams.length&&!x.projects.length
 }catch{}
};
window.DSAProject=async(host,g)=>{
 host.className="da";const msg=hint("Загружаем подтверждённые профили…");
 host.append(E("h3","Участники и поддержка"),msg);
 const route="kabinet.html?work="+encodeURIComponent(g.id)+"#studio";
 try{
  const items=await publicData({pid:g.id});if(!host.isConnected)return;
  msg.remove();
  if(items[0]?.quote)host.append(E("b","Согласованная цена — "+amount(items[0].quote)),hint("Продажи с распределением долей пока не открыты."));
  for(const x of items){
   const person=row(profile(x.nick),chip("✓ "+x.role));
   if(window.DSADiscovery){
    const same=host.parentNode.querySelector(".ds-main-follow");
    if(same?.dataset.dsNick===x.nick.toLowerCase())same.remove();
    person.append(DSADiscovery.followButton(x.nick,true,x.projects))
   }
   host.append(person,badges(x),personal(x))
  }
  if(!items.length)host.append(hint("У этой версии пока нет подтверждённых участников. Поддержка откроется после проверки."));
 }catch{msg.textContent="Не удалось загрузить список авторов."}
 host.append(link("Я участвовал в проекте · подтвердить вклад",route));
 const q=new URLSearchParams(location.search);
 if(q.get("support")==="1"&&q.get("project")===g.id){
  const first=host.querySelector("details");
  if(first&&!host.querySelectorAll("details")[1])first.open=true;
  requestAnimationFrame(()=>host.scrollIntoView({block:"start"}))
 }
};
const labels={work:"Работа",channel:"Канал",support:"Страница поддержки"};
const statuses={pending:"На проверке",verified:"Подтверждено",rejected:"Отклонено",disputed:"Спор",refused:"Не согласовано",agreed:"Согласовано",blocked:"Приостановлено"};
function studioPage(host,user){
 const status=hint(""),content=box("da-content");status.setAttribute("role","status");
 let data;
 async function load(action="list",extra={}){
  status.textContent=action==="list"?"Загружаем студию…":"Сохраняем…";
  const get=(act,body={})=>window.IIGRY_ACC.call("creators",{action:act,version:data?.version,...body});
  try{
   if(action!=="list"){const reply=await get(action,extra);if(!reply.ok)throw Error(reply.error||"Войдите заново.")}
   const j=await get("list");
   if(!j.claims)throw Error(j.error||"Войдите в кабинет заново.");
   data=j;status.textContent=action==="list"?"":"Сохранено";render();
  }catch(e){status.textContent=e.message;status.scrollIntoView({block:"nearest"})}
 }
 function render(){
  const old=Array.from(content.querySelectorAll("details[open]")).map(d=>d.querySelector("summary").textContent);
  const x=data;content.replaceChildren();
  content.append(badges(x),hint("С продаж — 10% площадке. С личной поддержки — "+x.fee+"%"+(x.fee===0?" до "+date(x.until)+" (МСК)":"")+"."));
  if(x.reserved)content.append(chip("Место зарезервировано до проверки работы"));
  if(!x.number)content.append(hint("Первые 10 авторов с подтверждённым вкладом получают значок и 6 месяцев без комиссии с донатов. Вход через Google не подтверждает авторство."));
  const proof=section("Подтвердить работу или канал",true);
  proof.append(hint("Если к профилю привязан Google, проверяющий увидит только факт привязки. Адрес Gmail для проверки прав не нужен."));
  for(const c of x.claims){
   let card=box("da-card"),expired=c.expires&&c.expires<Date.now();
   card.append(E("b",[labels[c.kind],c.pid,c.role].filter(Boolean).join(" · ")),hint(c.url),chip(expired?"Срок истёк":statuses[c.status]));
   if(c.parent)card.append(hint("Основа — "+c.parent));
   if(c.code&&c.status==="pending"&&!expired)card.append(hint("Разместите строку в описании, пока администратор не сверит её. После проверки удалите. Срок до "+date(c.expires)+"."),E("code",c.code));
   if(c.status==="verified"&&c.expires)card.append(hint("Следующая проверка до "+date(c.expires)));
   if(c.reason)card.append(hint(c.reason));
   if(c.status!=="disputed"&&(c.kind!=="work"||c.status!=="verified"))card.append(button("Убрать",()=>{if(confirm("Убрать эту заявку и её отметку?"))return load("remove",{id:c.id})}));
   proof.append(card)
  }
  const kind=select(Object.entries(labels)),pid=input("Например, p01"),parent=input("ID предыдущей версии"),role=select(["Автор","Доработка","Соавтор","Перевод","Графика","Звук"].map(r=>[r,r])),url=input("https://…",350),note=E("textarea"),instructions=hint("");
  note.maxLength=400;note.rows=3;url.type="url";pid.value=new URLSearchParams(location.search).get("work")||"";
  const work=box("da-fields"),basis=field("На основе проекта",parent);
  work.append(field("ID проекта или код работы",pid),field("Моя роль",role),basis);
  const sync=()=>{work.hidden=kind.value!=="work";basis.hidden=role.value!=="Доработка";
   instructions.textContent=kind.value==="work"?"Дайте ссылку на релиз и опишите свой вклад и лицензию. Для закрытых проектов договоритесь с модератором о проверке.":"Укажите "+(kind.value==="channel"?"публичный профиль Telegram, YouTube, VK, Rutube или GitHub.":"профиль Boosty или Ko-fi. Ссылка доступна в период нулевой комиссии.")+" После сохранения разместите полученный код в описании. Замена адреса отменяет прежнюю проверку."};
  kind.onchange=role.onchange=sync;sync();
  proof.append(field("Что проверяем",kind),instructions,work,field("Публичная ссылка (HTTPS)",url),field("Вклад и права · без личных данных и секретов",note),
   button("Передать на проверку",()=>load("claim",{kind:kind.value,url:url.value,note:note.value,...(kind.value==="work"?{role:role.value,pid:pid.value.trim(),parent:role.value==="Доработка"?parent.value.trim():""}:{role:"",pid:""})}),"da-accent"));
  const teams=section("Студия и приглашения");
  teams.append(hint("Студия — группа авторов под общим названием. После принятия приглашения участники появятся в профилях друг друга. Членство не даёт прав на проекты, деньги или чужой аккаунт."));
  for(let t of x.studios){
   const card=box("da-card");card.append(E("b",t.name),hint("Участники · "+t.members.join(", ")));
   const action=(act,nick)=>load(act,{id:t.id,nick});
   if(t.invited)card.append(row(button("Вступить",()=>action("join")),button("Отклонить",()=>action("decline"))));
   else if(t.owner){
    const who=input("Ник на сайте",30);
    card.append(field("Пригласить участника",who),button("Пригласить",()=>action("invite",who.value)));
    for(let n of t.members.slice(1).concat(t.waiting))card.append(row(E("span",n+(t.waiting.includes(n)?" · приглашён":"")),button("Убрать",()=>{if(confirm("Убрать "+n+" из студии?"))return action("kick",n)})));
    card.append(button("Распустить студию",()=>{if(confirm("Распустить студию? Доли останутся прежними."))return action("disband")}))
   }else card.append(button("Выйти из студии",()=>{if(confirm("Выйти из студии?"))return action("leave")}));
   teams.append(card)
  }
  if(!x.studios.some(t=>t.owner)){const name=input("Название студии",48);teams.append(field("Своя студия",name),button("Создать студию",()=>load("create",{name:name.value})))}
  const deals=section("Продажи и согласование долей");
  deals.append(hint("Укажите подтверждённые работы всех участников цепочки. Каждый соглашается в своём кабинете. Новые условия заменяют предыдущие только после одобрения всеми. После согласования все увидят только итоговую цену в карточке. Продажа автоматически не запускается."));
  for(let d of x.deals){
   const card=box("da-card");
   card.append(E("b",d.pid+" · "+d.creator+" · "+statuses[d.status]),hint("Цена "+amount(d.total)+" · площадке "+amount(d.platform)));
   for(let p of d.parts)card.append(hint((p.agreed?"✓ ":"… ")+p.nick+" · "+p.pid+" · "+p.percent+"% · "+amount(p.amount)));
   if(d.status==="pending"&&!d.voted)card.append(hint("После согласия всех участников итоговая цена появится в карточке проекта."),row(button("Согласен с долями",()=>load("agree",{id:d.id})),button("Отклонить",()=>load("refuse",{id:d.id}))));
   deals.append(card)
  }
  const own=x.projects.filter(p=>["Автор","Доработка"].includes(p.role)&&!p.blocked);
  if(own.length){
   const workId=select(own.map(p=>[p.pid,p.pid+" · "+p.role])),net=input("100"),parts=box("da-fields"),preview=hint("");
   net.type="number";net.step="0.01";net.value="100";
   const lines=()=>Array.from(parts.children).map(c=>{const [who,pid,percent]=c.querySelectorAll("input");return{nick:who.value.trim(),pid:pid.value.trim(),percent:Number(percent.value)}});
   const update=()=>{const left=90-lines().reduce((s,x)=>s+x.percent,0),n=DSAPrice.kopecks(net.value);
    preview.textContent=left>=10&&n>=100?"Покупатель увидит около "+amount(Math.round(n*100/left))+". Вам "+left+"%, площадке 10%.":"Проверьте сумму и доли."};
   function add(defaults={}){if(parts.children.length>=24)return;
    const c=box("da-card"),who=input("Ник",30),pid=input("ID версии"),rate=input("Доля");rate.type="number";rate.value=defaults.percent||10;who.value=defaults.nick||"";pid.value=defaults.pid||"";rate.min=1;rate.max=80;
    c.append(field("Участник",who),field("Его версия",pid),field("Доля от цены, %",rate),button("Убрать",()=>{c.remove();update()}));parts.append(c);update()}
   deals.append(field("Продаваемая версия",workId),field("Хочу получить, ₽",net),parts,button("+ Добавить участника",add),preview,
    button("Предложить эти доли",()=>{if(confirm("Сохранить согласие со своей долей и предложить условия участникам?"))return load("propose",{pid:workId.value,net:DSAPrice.kopecks(net.value),parts:lines()})},"da-accent"));
   workId.onchange=()=>{parts.replaceChildren();const project=own.find(x=>x.pid===workId.value);
    if(project?.suggestions)project.suggestions.forEach(p=>add(p));
    else if(project?.role==="Доработка")add({pid:project.parent});update()};
   net.oninput=parts.oninput=update;workId.onchange()
  }else deals.append(hint("Предложить доли сможет подтверждённый автор оригинала или доработки."));
  content.append(proof,teams,deals);for(const d of [proof,teams,deals])if(old.length)d.open=old.includes(d.querySelector("summary").textContent)
 }
 host.append(row(link("Опубликовать работу","kak-opublikovat.html"),button("Обновить",()=>load())),status,content);
 if(!user.named){status.textContent="Сначала выберите постоянный ник в профиле.";return}
 let started=false;const start=()=>{if(!started&&host.getClientRects().length){started=true;load()}};
 requestAnimationFrame(start);if(window.ResizeObserver){const observer=new ResizeObserver(()=>{if(!host.isConnected)observer.disconnect();else start()});observer.observe(host)}else load()
}
window.DSAStudio=(b,user)=>{const h=E("h2","Студия"),root=box();b.append(h,root);studioPage(root,user)};
})();

