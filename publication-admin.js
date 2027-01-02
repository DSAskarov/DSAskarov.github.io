/* Local composition only. Publication requires a separate reviewed GitHub change. */
(()=>{
"use strict";
const E=(tag,text,cls)=>{const a=document.createElement(tag);if(text!=null)a.textContent=text;if(cls)a.className=cls;return a};
const msg=t=>E("p",t,"muted"),button=t=>{const b=E("button",t);b.type="button";return b};
const types={app:"ПрИИложение",game:"ИИгра",mod:"МодИИфикация",server:"Онлайн-сервер или сборка"};
const fail=message=>{throw Error(message)};
const get=async(id)=>{
 const ctrl=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),12000);
 try{
  const r=await fetch("https://functions.yandexcloud.net/d4enbk0c6huhltqsm5av?a=ticket&id="+encodeURIComponent(id),{cache:"no-store",referrerPolicy:"no-referrer",signal:ctrl.signal});
  if(!r.ok)fail("Не удалось сверить отчёт. Обновите заявку.");
  return await r.json()
 }finally{clearTimeout(timeout)}
};
async function validateRelease(x,p,call,base){
 const [report,rights,list]=await Promise.all([get(x.id),call({op:"creators",action:"list"}),DSACommunity.read()]);
 if(report.st!=="В работе")fail("Статус изменился. Обновите заявку и возьмите её в работу.");
 if(!["ok","warn"].includes(report.check?.verdict))fail("Нужен завершённый отчёт без отметки опасности.");
 const work=x.acc.workId,claims=rights.claims.filter(c=>c.kind==="work");
 const proof=claims.find(c=>c.pid===work&&c.nick===x.acc.nick&&c.status==="verified"&&c.role===(p.par?"Доработка":"Автор")&&(c.parent||"")===p.par);
 if(!proof||claims.some(c=>c.pid===work&&c.status==="disputed"))fail("Подтвердите авторство и сверьте основу в разделе авторов. При споре выпуск остановлен.");
 if(claims.some(c=>c.pid===p.id))fail("Такой ID уже использован для подтверждения прав. Выберите другой.");
 let prev=p.par,depth=0;
 while(prev){
  const confirmed=claims.find(c=>c.pid===prev&&c.status==="verified"&&["Автор","Доработка"].includes(c.role));
  if(!confirmed||claims.some(c=>c.pid===prev&&c.status==="disputed")||++depth>12)fail("Сначала сверьте и подтвердите всю цепочку версий.");
  prev=confirmed.parent
 }
 DSACommunity.check(list,base);
 const next={version:1,projects:list.projects.concat([p])};
 DSACommunity.check(next,base);
 return {text:JSON.stringify(next,null,2)+"\n",verdict:report.check.verdict,review:JSON.stringify([report.check,proof.id,proof.updated])}
}
function prepare(host,x,call,base,pi){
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
 const form=E("div",null,"pubgrid"),out=E("div",null,"pubout"),status=msg(""),copy=button("Скопировать каталог"),preview=button("Предпросмотр"),data=E("textarea");
 status.setAttribute("role","status");data.readOnly=true;data.hidden=true;data.rows=6;data.setAttribute("aria-label","Проверенный JSON каталога");
 const link=E("a","Открыть файл на GitHub ↗");link.href="https://github.com/DSAskarov/DSAskarov.github.io/blob/main/community.json";link.target="_blank";link.rel="noopener noreferrer";link.hidden=true;
 const field=(label,value,max,fixed=false)=>{
  const l=E("label",label),i=E(max===400?"textarea":"input");
  i.value=value||"";i.readOnly=fixed;i.maxLength=max;i.autocomplete="off";l.append(i);form.append(l);return i
 };
 root.append(msg("Подготовка не меняет сайт и не уведомляет автора. Заполняйте только публичные данные. Для публикации нужен доступ к репозиторию."),form);
 const id=field("ID карточки","c-",40),title=field("Название",one("Название"),80),author=field("Ник автора",x.acc.nick,30,true);
 field("Категория",types[kind],60,true);
 const genre=field(/mod|server/.test(kind)?"Для какой игры":"Жанр или назначение",category.match(/ для «(.*)»$/)?.[1]||one("Жанр"),60);
 const desc=field("Описание",one("Описание"),400),demo=field("Демо",one("Демо"),300,true),full=one("Полная версия");
 const parent=match?.[1]||"";
 if(parent)field("Основа",parent,40,true);
 const change=parent?field("Что изменено",match[2],140):null;
 function tick(t){
  const l=E("label",null,"pubtick"),i=E("input");i.type="checkbox";l.append(i,E("span",t));root.append(l);return i
 }
 const dl=full?tick("Разрешено опубликовать ссылку на полную версию бесплатно. "+full):null;
 const rights=tick("Проверил права, авторство и основу."),version=tick("Проверил именно эту версию, демо и указанные файлы. Все замечания разобраны вручную."),privacy=tick("В карточке только публичные данные. Нет контактов, номеров заявок и закрытых ссылок.");
 const actions=E("div",null,"row");actions.append(preview,copy,link);
 root.append(actions,status,out,data,msg("После сохранения на GitHub проверьте выпуск Pages и прямую ссылку без входа. Затем привяжите тот же ID и примите заявку."));
 copy.disabled=true;let serial=0,result=null;
 const reset=()=>{
  serial++;result=null;copy.disabled=true;link.hidden=data.hidden=true;data.value="";out.replaceChildren();status.textContent="";
 };
 root.addEventListener("input",e=>{reset();if(form.contains(e.target)||e.target===dl)rights.checked=version.checked=privacy.checked=false});
 async function run(exporting){
  const nonce=++serial;
  preview.disabled=copy.disabled=true;status.textContent="Проверяем права, отчёт и актуальность каталога…";
  try{
   if(!rights.checked||!version.checked||!privacy.checked)fail("Завершите три проверки перед выпуском.");
   const p={id:id.value.trim(),a:author.value,c:kind,t:title.value.trim(),d:desc.value.trim(),g:genre.value.trim(),demoUrl:demo.value,dlUrl:dl?.checked?full:"",par:parent,chg:change?.value.trim()||""};
   if([x.id,x.acc.workId,x.contact].some(s=>s&&s.length>4&&JSON.stringify(p).includes(s)))fail("Уберите номер заявки, контакт и код работы.");
   if(!host.isConnected)return;
   const built=await validateRelease(x,p,call,base);
   if(nonce!==serial||!root.isConnected)return;
   if(exporting&&result?.review!==built.review){
    version.checked=false;
    fail("Отчёт или подтверждение прав изменились. Проверьте версию снова и повторите предпросмотр.")
   }
   if(exporting&&result?.text!==built.text)fail("Каталог изменился. Снова откройте предпросмотр.");
   if(exporting){
    data.value=built.text;data.hidden=false;link.hidden=false;pi.value=p.id;
    try{await navigator.clipboard.writeText(data.value);status.textContent="Каталог скопирован. Перед сохранением на GitHub проверьте, что добавилась только одна карточка."}
    catch{data.focus();data.select();status.textContent="Скопируйте выделенный текст целиком. На GitHub убедитесь, что чужие изменения сохранены."}
   }else{
    result=built;out.replaceChildren(E("b",p.t),msg(types[kind]+" · @"+p.a+" · "+p.g+" · бесплатно"),E("p",p.d),msg("Демо · "+p.demoUrl));
    if(p.dlUrl)out.append(msg("Скачать · "+p.dlUrl));
    if(p.par)out.append(msg("Основа · "+p.par+" · "+p.chg));
    out.append(msg("После выпуска · https://dsaskarov.github.io/?project="+p.id+"#catalog"));
    status.textContent=built.verdict==="warn"?"Есть замечания. Сверьте результат ручной проверки перед копированием.":"Предпросмотр готов. Проверьте карточку перед копированием."
   }
  }catch(e){if(nonce===serial){reset();status.textContent=e.message||"Не удалось подтвердить публикацию."}}
  finally{preview.disabled=false;copy.disabled=!result}
 }
 preview.onclick=()=>run(false);copy.onclick=()=>run(true)
}
window.DSAPublish={prepare};
})();
