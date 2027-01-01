/* Voluntary contributions and feedback. Drafts are scoped to this card, in memory only. */
(() => {
  "use strict";
  const actions = [
    ["↗", "Рассказать друзьям", "Добавь пару слов о проекте или отправь ссылку как есть."],
    ["⚑", "Сообщить об ошибке", "На каком устройстве? Что сделал, чего ожидал и что произошло?"],
    ["文", "Помочь с переводом", "С какого языка и на какой? Приведи короткий пример."],
    ["⚗", "Стать тестировщиком", "На каком устройстве и как часто можешь проверять новые версии?"],
    ["♫", "Предложить графику или музыку", "Какие материалы ты создал? На каких условиях готов ими поделиться?"],
    ["⌘", "Предложить доработку", "Что предлагаешь изменить? Как это поможет пользователям?"],
    ["☆", "Оставить отзыв", "Что тебе понравилось? Что стоит улучшить?"]
  ];
  const make = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text) n.textContent = text;
    if (cls) n.className = cls;
    if (tag === "button") n.type = "button";
    return n;
  };
  function installStyle() {
    if (document.getElementById("dsa-help-style")) return;
    const css = make("style");
    css.id = "dsa-help-style";
    css.textContent = [
      ".dh{font:400 15px/1.5 'Golos Text',system-ui,sans-serif;color:var(--fg,inherit);padding:14px 0;margin-top:12px;border-top:1px solid var(--line,#57505d);overflow-wrap:anywhere;min-width:0}",
      ".dh summary{cursor:pointer;padding:9px 0;font-weight:700;font-size:16px}",
      ".dh .dh-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(185px,100%),1fr));gap:7px;margin:10px 0}",
      ".dh .dh-list button,.dh .dh-act{display:flex;align-items:center;gap:8px;min-height:44px;background:transparent;color:inherit;border:1px solid var(--line,#57505d);border-radius:11px;padding:9px 12px;text-align:left;font:inherit;cursor:pointer;line-height:1.35}",
      ".dh button:disabled{opacity:.6;cursor:default}.dh .dh-list button[aria-pressed=true]{border-color:#d6a345;background:#e7bd5219}",
      ".dh .dh-icon{min-width:20px;text-align:center;font-size:19px;color:var(--gold,#dcad4a)}",
      ".dh .dh-actions{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}.dh .dh-actions>*{max-width:100%}",
      ".dh .dh-hint{margin:8px 0;font-size:14px;opacity:.87}.dh .dh-input{display:block;width:100%;max-width:100%;font-size:16px;box-sizing:border-box;margin:6px 0;padding:10px;border:1px solid var(--line,#57505d);border-radius:10px;color:inherit;background:transparent;resize:vertical}",
      ".dh .dh-tick{display:flex;align-items:flex-start;gap:8px;font-size:14px;margin:12px 0}.dh .dh-tick input{width:20px;height:20px;flex:none;margin:0}",
      ".dh .dh-sub{background:var(--gold,#e7bd52);color:#1a1306;font-weight:700}.dh a{color:inherit;text-decoration:underline}.dh button:focus-visible,.dh summary:focus-visible{outline:2px solid #d6a345;outline-offset:2px}",
      ".dh .dh-note{display:block;margin-top:8px}.dh .dh-note:empty{display:none}.dh .dh-field{margin:8px 0;display:block;font-weight:600}"
    ].join("\n");
    document.head.append(css);
  }
  window.DSAHelp = (host, opts = {}) => {
    if (!host) return;
    installStyle();
    const title = String(opts.title || "Проект").slice(0,120), pid = String(opts.pid || "").slice(0,120);
    const href = new URL(opts.url || location.href, location.href);
    const url = href.origin === location.origin && /^https?:$/.test(href.protocol) ? href.href : "";
    const items = make("details", "", "dh"), summary = make("summary", "Помочь проекту без денег");
    const list = make("div", "", "dh-list"), panel = make("div");
    items.append(summary, list, panel);
    // In the workshop player, typing and native keyboard controls must not move the game.
    items.addEventListener("keydown", e => e.stopPropagation());
    host.replaceChildren(items);
    const drafts = new Map(), sent = new Map();
    function show(i) {
      const [,label,hint] = actions[i];
      [...list.children].forEach((btn, n) => btn.setAttribute("aria-pressed", String(n === i)));
      panel.replaceChildren();
      const stage = make("div"), note = make("div","","dh-note");
      note.setAttribute("role", "status");
      panel.append(stage);
      if (sent.has(i)) {
        stage.append(make("p","Обращение принято. Номер — "+sent.get(i)), replies(sent.get(i)));
        return;
      }
      const text = make("textarea","","dh-input"), field = make("label",label,"dh-field");
      text.maxLength = 1800;
      text.rows = i ? 4 : 2;
      text.placeholder = hint;
      text.value = drafts.get(i) || "";
      text.oninput = () => drafts.set(i,text.value);
      field.append(text);
      const intro = i ? "Не указывай пароли, банковские данные и чужие контакты." : "Ссылка ведёт на этот проект.";
      const tools = make("div","","dh-actions");
      stage.append(field,make("p",intro,"dh-hint"),tools);
      const format = () => [(i?label+" · ":"")+"«"+title+"»",text.value.trim(),url].filter(Boolean).join("\n");
      if (navigator.share) {
        const share = make("button",i?"Передать через…":"Поделиться","dh-act");
        share.onclick = async () => {
          try { await navigator.share({title, text:format()}); }
          catch (err) { if(err.name!=="AbortError") note.textContent="Не удалось открыть меню. Скопируй текст ниже."; }
        };
        tools.append(share);
      }
      const copy = make("button",i?"Скопировать текст":"Скопировать для друзей","dh-act");
      const manual = make("textarea","","dh-input");
      manual.setAttribute("aria-label","Текст для копирования");
      manual.readOnly = true; manual.hidden = true;
      copy.onclick = async () => {
        const payload = format();
        try { await navigator.clipboard.writeText(payload); note.textContent="Скопировано. Выбери получателя и вставь текст."; manual.hidden=true; }
        catch (_) { manual.value=payload; manual.hidden=false; manual.focus(); manual.select(); note.textContent="Выделенный текст можно скопировать вручную."; }
      };
      tools.append(copy);
      stage.append(manual);
      if (i && opts.author) {
        const author = make("a","Профиль автора ↗","dh-act");
        author.href = "./avtor.html#"+encodeURIComponent(String(opts.author));
        author.target = "_blank"; author.rel = "noopener noreferrer";
        tools.append(author);
      }
      if (i && typeof opts.submit === "function" && pid) {
        const consent = make("input"), tick = make("label","","dh-tick");
        consent.type="checkbox";
        const privacy = make("a","обработкой данных");
        privacy.href="./#privacy"; privacy.target="_blank"; privacy.rel="noopener noreferrer";
        const agreement=make("span","Согласен с ");
        agreement.append(privacy," и передачей текста автору через команду сайта.");
        tick.append(consent,agreement);
        const submit = make("button","Отправить команде сайта","dh-act dh-sub");
        submit.onclick = async () => {
          if (text.value.trim().length<5) { note.textContent="Напиши хотя бы пять символов."; text.focus(); return; }
          if (!consent.checked) { note.textContent="Для отправки нужно согласие. Можно просто скопировать текст."; consent.focus(); return; }
          if (submit.disabled) return;
          const controls = [...items.querySelectorAll("button,textarea,input")];
          controls.forEach(n=>n.disabled=true);
          note.textContent="Отправка…";
          try {
            const id = await opts.submit({kind:"idea",subj:(label+" · "+title).slice(0,120),
              text:["Проект "+pid,title,text.value.trim(),url].join("\n").slice(0,3000)});
            if(!id)throw Error("Отправка не подтверждена.");
            drafts.delete(i); sent.set(i,id); show(i);
          } catch (e) { note.textContent=e.message||"Не удалось отправить. Скопируй текст, чтобы не потерять его."; }
          finally { controls.forEach(n=>n.disabled=false); }
        };
        stage.append(make("p","Команда сайта получит сообщение и сможет передать его автору. Текст не публикуется. Чтобы написать напрямую, скопируй текст и выбери контакт в профиле автора.","dh-hint"),tick,submit);
      } else if (i) {
        stage.append(make("p","Скопируй текст и отправь его создателю игры в удобном мессенджере. Сайт не отправит его автоматически.","dh-hint"));
      }
      stage.append(note);
      field.scrollIntoView({block:"nearest"});
    }
    function replies(id){
      const link = make("a","Проверить ответ →");
      link.href="./otvet.html#"+encodeURIComponent(id);
      link.target="_blank"; link.rel="noopener noreferrer";
      return link;
    }
    actions.forEach(([icon,name],i)=>{
      const btn=make("button"), symbol=make("span",icon,"dh-icon");
      symbol.setAttribute("aria-hidden","true"); btn.setAttribute("aria-pressed","false");
      btn.append(symbol,name); btn.onclick=()=>show(i);
      list.append(btn);
    });
  };
})();

