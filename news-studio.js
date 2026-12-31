(()=>{
"use strict";
const $=id=>document.getElementById(id);
const urls={minecraft:"https://minecraft.dsaproject.com/",portal:"https://dsaproject.com/",catalog:"/#catalog",games:"/#games",authors:"/#authors",news:"/#news",voice:"/ozvuchka.html"};
const type={text:"Текст",tag:"Метка",link:"Кнопка",break:"Блоки"};
const device=w=>w<560?"phone":w<960?"tablet":"desktop";
const limit=(n,min,max)=>Math.max(min,Math.min(n,max));
const css=document.createElement("style");
css.textContent=`
.dsaStage{isolation:isolate;position:relative;overflow:hidden;border-radius:15px;container-type:inline-size;color:white;background:radial-gradient(ellipse at 75% 4%,#323759,transparent 58%),#10101d;font:600 16px/1.18 system-ui;min-width:0}
.dsaStage.forest{background:radial-gradient(circle at 75% 22%,#f9d988 0 6%,transparent 6.4%),linear-gradient(165deg,#154455,#497f80 65%,#224340)}
.dsaStage.sky{background:linear-gradient(150deg,#183455,#295bad 55%,#745ac6)}
.dsaStage.sunset{background:linear-gradient(150deg,#451b52,#bd4857 60%,#efa650)}
.dsaStage:before,.dsaStage:after{content:"";position:absolute;inset:0;pointer-events:none;z-index:-1}
.dsaStage:before{background:linear-gradient(90deg,#ffffff09 1px,transparent 1px),linear-gradient(#ffffff09 1px,transparent 1px);background-size:28px 28px}
.dsaStage.forest:after{background:linear-gradient(#274a45,#0b2021);clip-path:polygon(0 70%,13% 70%,13% 58%,19% 58%,19% 69%,30% 69%,30% 80%,46% 80%,46% 72%,54% 72%,54% 63%,65% 63%,65% 51%,72% 51%,72% 64%,82% 64%,82% 43%,90% 43%,90% 35%,100% 35%,100% 100%,0 100%)}
.dsaStage .piece{position:absolute;display:flex;align-items:center;justify-content:center;text-align:center;padding:4px;box-sizing:border-box;line-height:1.13;font-family:system-ui;font-weight:800;text-decoration:none;overflow-wrap:anywhere;white-space:pre-wrap;min-width:0;min-height:0;border:0;border-radius:9px;user-select:none;transition:none}
.dsaStage .piece.text{text-align:left;justify-content:flex-start;background:none;text-shadow:0 2px 6px #0008}
.dsaStage .piece.tag{border:1px solid currentColor;background:#0b0c1dbb;border-radius:30px}
.dsaStage .piece.link{color:#14141b;box-shadow:0 4px 0 #0005}
.dsaStage .piece.break{color:white;border-radius:2px;text-shadow:0 2px #151717;background:repeating-linear-gradient(90deg,transparent 0 22px,#1c181b42 22px 24px),repeating-linear-gradient(0deg,#0002 0 4px,transparent 4px 16px),linear-gradient(#86c05a 25%,#416834 25% 35%,#795337 35%);box-shadow:inset 0 0 0 3px #15171866,0 4px #241c18}
.dsaStage .piece:focus-visible{outline:3px solid white;outline-offset:-3px}
.dsaStage.edit .piece{cursor:grab;touch-action:none;outline:1px dashed #ffffff70}
.dsaStage.edit .piece.active{outline:2px solid #ffdc72;outline-offset:-2px;z-index:20}
.dsaStage .grip{position:absolute;right:0;bottom:0;background:#f8cf69;color:#171421;display:grid;place-items:center;width:25px;height:25px;cursor:nwse-resize;touch-action:none;border-radius:6px}
.dsaStage .shard{position:absolute;z-index:23;pointer-events:none}
.dsaStage .piece.broken{background:#ffdf91;color:#211709;text-shadow:none;box-shadow:none}
.dsaStage .piece .caption{max-width:100%;pointer-events:none}
.dsaStage.edit .piece.cramped{outline:3px dashed #ff6c65;outline-offset:-3px}
`;
document.head.append(css);
function position(node,g){
 Object.assign(node.style,{left:g.x+"%",top:g.y+"%",width:g.w+"%",height:g.h+"%"})
}
function fit(node){
 const span=node.firstChild;if(!node.clientWidth)return;
 let fs=Number(node.dataset.fs);
 span.style.fontSize=fs+"px";
 while(fs>11&&(span.scrollHeight>node.clientHeight-7||span.scrollWidth>node.clientWidth-7)){span.style.fontSize=--fs+"px"}
 node.classList.toggle("cramped",span.scrollHeight>node.clientHeight-6||span.scrollWidth>node.clientWidth-6)
}
function crumble(node,e){
 if(node.classList.contains("broken"))return;
 e.preventDefault();node.classList.add("broken");node.firstChild.textContent="Открыть →";fit(node);
 if(!node.animate||matchMedia("(prefers-reduced-motion: reduce)").matches)return;
 for(let k=0;k<32;k++){
  const bit=document.createElement("i");bit.className="shard";
  const x=k%8,y=Math.floor(k/8);
  Object.assign(bit.style,{left:(node.offsetLeft+x*node.offsetWidth/8)+"px",top:(node.offsetTop+y*node.offsetHeight/4)+"px",width:node.offsetWidth/8+1+"px",height:node.offsetHeight/4+1+"px",background:y?["#825838","#60432c","#98704b"][k%3]:k%2?"#70a64b":"#9dcb56"});
  node.parentNode.append(bit);
  bit.animate([{transform:"translate(0,0)"},{transform:"translate("+(x-4)*12+"px,"+(-15-Math.random()*36)+"px)",offset:.35},{transform:"translate("+(x-4)*24+"px,140px) rotate("+k*29+"deg)",opacity:0}],{duration:480+Math.random()*240,easing:"ease-in"}).onfinish=()=>bit.remove()
 }
}
function draw(host,n,width,editor){
 const key=device(width);host.replaceChildren();
 const stage=document.createElement("div");stage.className="dsaStage "+n.theme+(editor?" edit":"");
 stage.style.height=({phone:380,tablet:340,desktop:360})[key]+"px";host.append(stage);
 n.layers.forEach((v,i)=>{
  const link=v.kind==="link"||v.kind==="break",node=document.createElement(link&&!editor?"a":"div");
  node.className="piece "+v.kind;node.dataset.fs=v.size;
  if(link&&!editor){node.href=urls[v.target];if(v.kind==="break"){node.title="Нажмите, чтобы разбить блоки, затем откройте ссылку";node.setAttribute("aria-label",v.label+". Нажмите дважды по очереди, чтобы перейти");node.onclick=e=>crumble(node,e)}}
  const ink={amber:"#ffdb84",white:"#fff",mint:"#9af2ca",red:"#ff958e"}[v.color];
  if(v.kind==="link")node.style.background=ink;else if(v.kind!=="break")node.style.color=ink;
  const span=document.createElement("span");span.className="caption";span.textContent=v.label;node.append(span);
  position(node,v[key]);stage.append(node);fit(node);
  if(editor)editor(node,i,key,stage)
 });
 return stage
}
let watcher, onResize;
function mount(items){
 watcher?.disconnect();if(onResize)removeEventListener("resize",onResize);
 const hosts=new Map();
 function refresh(host){
  const n=hosts.get(host);if(!n||!host.clientWidth)return;
  const signature=host.clientWidth+"-"+device(innerWidth);if(host.dataset.width===signature)return;host.dataset.width=signature;draw(host,n,innerWidth)
 }
 onResize=()=>hosts.forEach((v,host)=>refresh(host));addEventListener("resize",onResize);
 watcher=new ResizeObserver(rs=>rs.forEach(r=>refresh(r.target)));
 document.querySelectorAll("#newsList .dsaNews").forEach(host=>{
  const n=items.find(v=>v.id===host.closest("[data-nid]").dataset.nid);
  if(n?.layers?.length){hosts.set(host,n);refresh(host);watcher.observe(host)}
 })
}
function merge(seed,items){const m=new Map(seed.map(n=>[n.id,n]));for(const v of items)m.set(v.id,{...m.get(v.id),...v});return Array.from(m.values())}
window.DsaNews={merge,mount,init};
function init(call,seed){
 const field=$("studio"),stage=$("stage"),container=$("desk"),msg=t=>$("editStatus").textContent=t;
 let feed={items:[],version:0},draft,selected=-1,testing=false,dirty=false,loaded=false,width=390,history=[];
 const active=()=>draft.layers[selected],key=()=>device(width),copy=x=>JSON.parse(JSON.stringify(x));
 const fresh=()=>({id:"post-"+Array.from(crypto.getRandomValues(new Uint8Array(12)),x=>x.toString(16).padStart(2,"0")).join(""),t:"",x:"",theme:"night",cat:"site",imp:false,layers:[]});
 function change(){dirty=true;msg("Есть изменения. Посетители пока видят прежнюю версию.")}
 function checkpoint(){history.push(copy(draft));if(history.length>35)history.shift();$("backStep").disabled=false}
 function controls(){
  const v=active();$("properties").hidden=!v;
  $("layers").replaceChildren(...draft.layers.map((o,i)=>new Option((i+1)+" · "+type[o.kind]+" · "+o.label.slice(0,24),i)));
  if(!v)return;$("layers").value=selected;
  for(const name of ["kind","label","target","color","size"])$( "obj"+name).value=v[name];
  $("urlBox").hidden=!["link","break"].includes(v.kind);
  $("objlabel").maxLength=v.kind==="text"?240:55;
  numbers()
 }
 function numbers(){const v=active();if(!v)return;for(const k of ["x","y","w","h"])$("geo"+k).value=Math.round(v[key()][k]*10)/10}
 function selectNode(node,i,k,canvas){
  const grip=document.createElement("span");grip.className="grip";grip.textContent="↘";
  if(selected===i){node.classList.add("active");node.append(grip)}
  node.onpointerdown=e=>{
   if(e.button!==0)return;e.preventDefault();
   const resize=e.target===grip,rect=canvas.getBoundingClientRect(),initial={...draft.layers[i][k]};
   selected=i;controls();canvas.querySelectorAll(".piece").forEach(z=>z.classList.toggle("active",z===node));canvas.querySelectorAll(".grip").forEach(z=>z.remove());node.append(grip);
   node.setPointerCapture(e.pointerId);let moved=false;
   node.onpointermove=p=>{
    if(p.pointerId!==e.pointerId)return;
    const dx=(p.clientX-e.clientX)*100/rect.width,dy=(p.clientY-e.clientY)*100/rect.height;
    if(!moved){if(Math.abs(dx)+Math.abs(dy)<.2)return;checkpoint();moved=true}
    const g=active()[k];
    if(resize){g.w=limit(initial.w+dx,12,100-g.x);g.h=limit(initial.h+dy,8,100-g.y)}
    else{g.x=limit(initial.x+dx,0,100-g.w);g.y=limit(initial.y+dy,0,100-g.h)}
    position(node,g);fit(node);numbers();change()
   };
   node.onlostpointercapture=()=>{node.onpointermove=null}
  }
 }
 function paint(){
  const scale=Math.min(1,container.clientWidth/width);
  stage.style.width=width+"px";stage.style.transform="scale("+scale+")";
  $("previewTitle").textContent=draft.t||"Заголовок";
  $("previewBody").textContent=draft.x||"Текст новости";
  $("canvas").hidden=!draft.layers.length;
  draw($("canvas"),draft,width,testing?null:selectNode);
  $("desk").style.height=Math.ceil(stage.offsetHeight*scale)+2+"px";
  $("deviceHint").textContent=width+" px · "+({phone:"Телефон",tablet:"Планшет",desktop:"Компьютер"})[key()]+" · "+Math.round(scale*100)+"%";
  $("layers").disabled=!draft.layers.length;
  $("tryIt").textContent=testing?"К редактированию":"Проверить кнопки";
  $("desk").classList.toggle("testing",testing)
 }
 function show(){
  for(const k of ["t","x","cat","theme"])$("post"+k).value=draft[k];$("postimp").checked=draft.imp;
  controls();paint()
 }
 function begin(n){
  $("viewPost").hidden=true;
  draft=n?{...fresh(),id:n.id,t:n.t,x:n.x,cat:n.cat||"site",imp:!!n.imp,theme:n.theme||"night",layers:copy(n.layers||[])}:fresh();
  history=[];$("backStep").disabled=true;dirty=false;testing=false;selected=draft.layers.length-1;show();msg(n?"Редактируете опубликованную новость.":"Новый черновик.")
 }
 function list(){
  const items=merge(seed,feed.items).sort((a,b)=>b.ts-a.ts);
  $("published").replaceChildren(new Option("Новая новость",""),...items.map(n=>new Option(n.t,n.id)))
 }
 function loadFeed(data){if(!Array.isArray(data.items)||!Number.isInteger(data.version))throw Error("Сервер новостей пока недоступен.");feed=data;list();loaded=true;$("publishNews").disabled=false}
 $("published").onchange=()=>{
  if(dirty&&!confirm("Открыть другую новость и убрать несохранённые изменения?")){$("published").value=draft.id;return}
  begin(merge(seed,feed.items).find(n=>n.id===$("published").value))
 };
 $("newPost").onclick=()=>{if(!dirty||confirm("Начать новый черновик?")){$("published").value="";begin()}};
 for(const k of ["t","x","theme","cat","imp"]){
  const a=$("post"+k);a.onfocus=checkpoint;a.oninput=()=>{draft[k]=a.type==="checkbox"?a.checked:a.value;paint();change()}
 }
 function layer(kind,label,j){
  const v={kind,label,target:"minecraft",color:kind==="link"?"amber":"white",size:kind==="text"?32:18};
  for(const d of ["phone","tablet","desktop"])v[d]={x:6,y:6+(j%4)*23,w:kind==="text"?88:d==="phone"?75:40,h:20};
  return v
 }
 $("addLayer").onclick=()=>{
  if(draft.layers.length>=12)return msg("В одной сцене до 12 элементов.");
  checkpoint();testing=false;selected=draft.layers.length;
  const k=$("addKind").value;draft.layers.push(layer(k,({text:"Заголовок сцены",link:"Открыть",tag:"Анонс",break:"Разбить блоки"})[k],selected));controls();paint();change()
 };
 $("horizon").onclick=()=>{
  if(draft.layers.length&&!confirm("Заменить оформление сцены?"))return;
  checkpoint();testing=false;draft.theme="forest";draft.layers=[layer("tag","НОВОСТИ ПРОЕКТА",0),layer("text","Горизонт",1),layer("break","Разбить блоки",3)];
  draft.layers[1].size=42;selected=2;show();change()
 };
 $("layers").onchange=()=>{selected=+$("layers").value;testing=false;controls();paint()};
 $("removeLayer").onclick=()=>{if(active()){checkpoint();draft.layers.splice(selected,1);selected=draft.layers.length-1;controls();paint();change()}};
 $("backStep").onclick=()=>{if(history.length){draft=history.pop();selected=draft.layers.length-1;show();change();$("backStep").disabled=!history.length}};
 for(const k of ["label","kind","size","color","target"]){
  const a=$("obj"+k);a.onfocus=checkpoint;a.oninput=()=>{if(!active())return;active()[k]=k==="size"?+a.value:a.value;if(k==="kind"){active().label=active().label.slice(0,a.value==="text"?240:55);controls()}
  $("layers").selectedOptions[0].textContent=(selected+1)+" · "+type[active().kind]+" · "+active().label.slice(0,24);paint();change()}
 }
 for(const k of ["x","y","w","h"]){
  const a=$("geo"+k);a.onfocus=checkpoint;a.onchange=()=>{
   const g=active()[key()];g[k]=limit(+a.value,k==="w"?12:k==="h"?8:0,100-g[({x:"w",y:"h",w:"x",h:"y"})[k]]);
   numbers();paint();change()
  }
 }
 $("copyPositions").onclick=()=>{if(!confirm("Заменить позиции и размеры на двух остальных экранах?"))return;checkpoint();for(const v of draft.layers)for(const d of ["phone","tablet","desktop"])v[d]={...v[key()]};change()};
 $("viewport").oninput=()=>{width=+$("viewport").value;paint();numbers()};
 field.querySelectorAll("[data-width]").forEach(b=>b.onclick=()=>{$("viewport").value=b.dataset.width;$("viewport").oninput()});
 $("tryIt").onclick=()=>{testing=!testing;paint()};
 $("desk").addEventListener("click",e=>{const a=e.target.closest("a");if(a&&!e.defaultPrevented){e.preventDefault();msg("Переход посетителя → "+a.href)}});
 $("localSave").onclick=()=>{try{localStorage.setItem("dsa-news-draft",JSON.stringify({draft,version:feed.version}));msg("Черновик сохранён в этом браузере.")}catch{msg("Браузер не разрешил сохранение.")}};
 $("localLoad").onclick=()=>{try{const o=JSON.parse(localStorage.getItem("dsa-news-draft"));if(!o)return msg("Сначала сохраните черновик.");if(dirty&&!confirm("Открыть локальную копию?"))return;
  const conflict=o.version!==feed.version;begin(o.draft);if(conflict)draft.id=fresh().id;$("published").value=draft.id;change();if(conflict)msg("Лента изменилась. Копия открыта как новая новость.")
 }catch{msg("Не удалось открыть копию.")}};
 $("publishNews").onclick=async()=>{
  if(!loaded||!draft.t.trim()||!draft.x.trim()||draft.layers.some(v=>!v.label.trim()))return msg("Заполните заголовок, текст и подписи.");
  if(!confirm("Новость «"+draft.t+"» будет видна всем. Опубликовать эту версию?"))return;
  const selectedPost=copy(draft);field.inert=true;msg("Сохраняю…");
  try{
   const data=await call({op:"newsPublish",version:feed.version,post:selectedPost});
   if(!data.items?.some(n=>n.id===selectedPost.id))throw Error("Запись не подтверждена.");
   loadFeed(data);$("published").value=draft.id;dirty=false;msg("Опубликовано. Версия "+feed.version+".");
   $("viewPost").href="/#news/"+draft.id;$("viewPost").hidden=false
  }catch(e){msg(e.message)}finally{field.inert=false}
 };
 new ResizeObserver(()=>paint()).observe(container.parentElement);
 window.addEventListener("beforeunload",e=>{if(dirty){e.preventDefault();e.returnValue=""}});
 begin();list();
 call({op:"newsList"}).then(data=>{loadFeed(data);if(!dirty)msg("Лента загружена. Выберите новость или создайте новую.")}).catch(e=>msg("Публикация недоступна. "+e.message))
}
})();
