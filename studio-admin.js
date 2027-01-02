/* Creator moderation. The server verifies the administrator and the version of every change. */
(() => {
  "use strict";
  const make = (tag, text, cls) => {
    const n=document.createElement(tag);
    if(text!=null)n.textContent=text;
    if(cls)n.className=cls;
    return n;
  };
  const button=(text,action,cls)=>{
    const b=make("button",text,cls);
    b.type="button";b.onclick=action;return b;
  };
  function field(text,control){
    const l=make("label",text);
    l.style.cssText="display:grid;gap:4px;margin:9px 0;min-width:0";
    control.style.cssText="width:100%;max-width:100%;min-width:0;font-size:16px";
    l.append(control);return l;
  }
  const msg=()=>{
    const m=make("p","","msg");m.setAttribute("role","status");return m;
  };
  const hint=t=>make("p",t,"muted");
  const section=title=>{
    const c=make("section");
    c.style.cssText="margin-top:16px;border-top:1px solid var(--line);padding-top:12px;min-width:0";
    c.append(make("h2",title));return c;
  };
  const date=t=>Number(t)>0?new Date(Number(t)).toLocaleString("ru-RU"):"—";
  const state={pending:"Ожидает проверки",verified:"Подтверждено",rejected:"Отклонено",disputed:"Спор"};
  const kind={work:"Авторство и вклад",channel:"Канал",support:"Страница поддержки"};
  const reasonNeeded=s=>s==="rejected"||s==="disputed";
  function evidence(url){
    const line=make("p");
    line.style.overflowWrap="anywhere";
    try{
      const u=new URL(url);
      if(u.protocol!=="https:"||u.username||u.password)throw Error();
      const a=make("a",u.href);
      a.href=u.href;a.target="_blank";a.rel="noopener noreferrer nofollow ugc";a.style.color="var(--gold)";
      line.append(a);
    }catch{line.textContent=String(url||"Ссылка не указана")}
    return line;
  }
  function google(container,call){
    const box=section("Вход через Google"),info=msg(),id=make("input");
    id.type="text";id.autocomplete="off";id.maxLength=240;
    id.placeholder="…apps.googleusercontent.com";
    container.append(box);
    async function query(update){
      const value=id.value.trim();
      if(update){
        if(!/^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(value)){
          info.textContent="Проверьте публичный идентификатор веб-клиента Google.";return;
        }
        if(!confirm("Изменить идентификатор Google для входа на сайт?"))return;
      }
      id.disabled=save.disabled=reload.disabled=true;
      info.textContent=update?"Сохраняем…":"Проверяем настройки…";
      try{
        const r=await call(update?{op:"googleClient",clientId:value}:{op:"googleClient",get:1});
        if(update&&!r.ok)throw Error("Изменение не подтверждено.");
        id.value=r.clientId||"";
        info.textContent=r.enabled?"Вход включён в настройках. Проверьте авторизацию с сайта.":"Вход через Google пока не настроен.";
      }catch(e){info.textContent=e.message||"Не удалось загрузить настройки Google."}
      finally{id.disabled=save.disabled=reload.disabled=false}
    }
    const save=button("Сохранить ID",()=>query(true),"main"),reload=button("Проверить настройки",()=>query(false));
    const actions=make("div",null,"row");actions.append(save,reload);
    box.append(hint("В Google Cloud создайте OAuth-клиент для веб-приложения. В разрешённые источники JavaScript добавьте https://dsaskarov.github.io. Секрет клиента здесь не нужен."),
      hint("Вход подтверждает аккаунт Google. Каналы, работы и ссылки для поддержки проверяются отдельно."),
      field("Публичный Client ID",id),actions,info);
    query(false);
  }
  window.DSAAdmin=(container,call)=>{
    if(container.dataset.ready==="1")return;
    container.dataset.ready="1";
    const area=make("div"),status=msg(),content=make("div");
    let busy=false;
    const refresh=button("Обновить заявки",()=>load());
    area.append(status,refresh,content);
    container.replaceChildren(area);
    google(container,call);
    function lock(v){
      busy=v;refresh.disabled=v;
      if(v)content.setAttribute("inert","");else content.removeAttribute("inert");
      content.setAttribute("aria-busy",String(v));
    }
    async function load(change,local){
      if(busy)return;
      lock(true);
      let saved=false;
      status.textContent=change?"Сохраняем…":"Загрузка…";
      if(local)local.textContent=status.textContent;
      try{
        if(change){
          const res=await call({op:"creators",...change});
          if(!res.ok)throw Error("Сохранение не подтверждено.");
          saved=true;
        }
        const data=await call({op:"creators",action:"list"});
        if(data.version==null||!Array.isArray(data.claims)||!Array.isArray(data.founders))throw Error("Сервер не вернул данные авторов.");
        render(data);
        status.textContent=(saved?"Сохранено. ":"")+"Ожидают проверки — "+data.claims.filter(c=>c.status==="pending").length+".";
        if(saved)status.scrollIntoView({block:"nearest"});
      }catch(e){
        if(saved)content.replaceChildren();
        status.textContent=(saved?"Изменение сохранено. Обновите список. ":"")+(e.message||"Нет связи с сервером.");
        if(local)local.textContent=status.textContent;
      }finally{lock(false)}
    }
    function render({version,founders,claims,reserved=[],grants=[]}){
      const benefits=section("Основатели и льготы"),rows=make("div"),review=section("Проверка заявок");
      const count=founders.length+reserved.length;
      benefits.append(make("strong","Мест занято — "+count+" из 10, включая резерв"),
        hint("Первые десять подтверждённых авторов получают значок и шесть месяцев без комиссии площадки с личной поддержки. Стандартная ставка с донатов — 1%. С продаж — 10%."));
      for(const f of founders){
        benefits.append(make("p","№ "+f.number+" · "+f.nick+" · льгота до "+date(f.until)));
      }
      for(const n of reserved){
        const line=make("div",null,"row"),feedback=msg();
        line.append(make("span","Резерв · "+n),button("Снять резерв",()=>{
          if(confirm("Освободить место для "+n+"?"))load({action:"unreserve",version,nick:n},feedback);
        }),feedback);
        benefits.append(line);
      }
      const active=grants.filter(g=>Number(g.until)>Date.now());
      if(active.length){
        const personal=make("details");personal.append(make("summary","Действующие персональные льготы · "+active.length));
        for(const g of active){
          const line=make("div",null,"row"),feedback=msg();
          line.append(make("span",g.nick+" · до "+date(g.until)),button("Снять льготу",()=>{
            if(confirm("Снять персональную льготу для "+g.nick+"? Льгота основателя сохранится.")){
              load({action:"benefit",version,nick:g.nick,months:0,founder:false},feedback);
            }
          }),feedback);
          personal.append(line);
        }
        benefits.append(personal);
      }
      const nick=make("input"),months=make("input"),founder=make("input"),tick=make("label"),result=msg();
      nick.maxLength=30;nick.autocomplete="off";
      months.type="number";months.step="1";months.min="0";months.max="36";months.value="6";
      founder.type="checkbox";founder.disabled=count>=10;
      tick.className="row";tick.style.margin="10px 0";tick.append(founder,"Дать место основателя или зарезервировать его до подтверждения работы");
      const grant=button("Изменить льготу",()=>{
        const n=nick.value.trim(),m=months.valueAsNumber;
        if(!n||!Number.isInteger(m)||m<0||m>36){result.textContent="Укажите ник и целое число месяцев от 0 до 36.";return}
        const summary=m?"Льгота на "+m+" мес. для "+n:"Снять персональную льготу для "+n;
        if(confirm(summary+(founder.checked?" и выделить место основателя":"")+"?")){
          load({action:"benefit",version,nick:n,months:m,founder:founder.checked},result);
        }
      },"main");
      benefits.append(field("Ник аккаунта",nick),field("Месяцы без комиссии с донатов",months),hint("Отсчёт с текущего дня. 0 снимает только персональную льготу. Льгота основателя сохраняется. Максимум 36 месяцев. Чтобы выделить место без личной льготы, укажите 0."),tick,grant,result);
      const filter=make("select");
      for(const [key,text] of Object.entries({all:"Все статусы",...state})){
        const o=make("option",text);o.value=key;filter.append(o);
      }
      function paint(){
        rows.replaceChildren();
        const selected=claims.filter(c=>filter.value==="all"||filter.value===c.status);
        if(!selected.length)rows.append(hint("Заявок с таким статусом нет."));
        for(const c of selected){
          const card=make("details"),decision=make("textarea"),message=msg(),buttons=make("div",null,"row");
          const title=[kind[c.kind]||c.kind,c.nick,c.pid||"",state[c.status]||c.status].filter(Boolean).join(" · ");
          card.style.cssText="margin:10px 0;padding:10px;border:1px solid var(--line);border-radius:11px";
          const toggle=make("summary",title);toggle.style.cursor="pointer";card.append(toggle);
          if(c.googleLinked)card.append(hint("Google привязан к профилю. Отдельно проверьте права на работу или канал."));
          if(c.role)card.append(make("p","Роль — "+c.role));
          if(c.parent)card.append(make("p","Предыдущая версия — "+c.parent));
          if(c.note)card.append(make("p",c.note));
          if(c.url)card.append(evidence(c.url));
          if(c.reason)card.append(hint("Предыдущее решение — "+c.reason));
          if(c.kind==="work"){
            card.append(hint("Сверьте историю публикаций, исходный проект, разрешение на доработку и роль участника. Первая подтверждённая работа может автоматически занять место в десятке."));
          }else{
            card.append(hint("Сверьте адрес и одноразовый код в описании указанного ресурса. Проверка канала не подтверждает права на работу."));
            if(c.code)card.append(make("p",c.code,"code"));
            if(c.expires)card.append(hint((c.status==="verified"?"Проверка действует до ":"Код действует до ")+date(c.expires)));
          }
          decision.maxLength=240;
          card.append(field("Причина решения",decision));
          for(const [next,text] of [["verified","Подтвердить"],["rejected","Отклонить"],["disputed","Открыть спор"]]){
            if(c.status===next)continue;
            const btn=button(text,()=>{
              const reason=decision.value.trim();
              if(reasonNeeded(next)&&!reason){message.textContent="Укажите причину решения.";decision.focus();return}
              if(next==="verified"&&c.kind!=="work"&&(!c.code||Number(c.expires)<=Date.now())){
                message.textContent="Код отсутствует или истёк. Запросите повторную проверку.";return;
              }
              if(confirm(text+"? "+title))load({action:"review",version,id:c.id,status:next,reason},message);
            },next==="verified"?"main":"");
            buttons.append(btn);
          }
          card.append(buttons,message);
          rows.append(card);
        }
      }
      filter.onchange=paint;
      review.append(field("Статус проверки",filter),rows);
      paint();
      const invite=section("Приглашение автору"),channel=make("input"),title=make("input"),draft=make("textarea"),resultCopy=msg();
      channel.placeholder="Как обратиться к автору";title.placeholder="Название проекта";
      channel.maxLength=60;title.maxLength=100;draft.rows=10;
      function prepare(){
        const who=channel.value.trim(),project=title.value.trim(),left=Math.max(0,10-count);
        draft.value="Привет"+(who?", "+who:"")+"! Предлагаю добавить "+(project?"«"+project+"»":"твой проект")+" на «прИИложения». Можно продолжать выкладывать обновления в своём канале. У нас будет одна ссылка на актуальную версию, демо, другие работы и твой канал. Читатели смогут оставить отзыв, сообщить об ошибке или предложить помощь. Размещение бесплатное."+
          (left?" Для первых десяти подтверждённых авторов есть значок основателя и полгода без комиссии площадки с личной поддержки.":"")+
          " Как тебе идея начать с одной работы? https://dsaskarov.github.io/kak-opublikovat.html";
        resultCopy.textContent="Черновик готов. Автоматической отправки нет."
      }
      const copy=button("Скопировать",async()=>{
        try{await navigator.clipboard.writeText(draft.value);resultCopy.textContent="Скопировано. Ничего не отправлено."}
        catch{draft.focus();draft.select();resultCopy.textContent="Текст выделен. Скопируйте его вручную."}
      });
      invite.append(field("Имя или ник",channel),field("Проект",title),button("Подготовить текст",prepare),field("Черновик",draft),copy,resultCopy);
      prepare();
      content.replaceChildren(benefits,invite,review);
    }
    load();
  };
})();

