"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const read=f=>fs.readFileSync(path.resolve(__dirname,"..",f),"utf8");
const env={URL,window:{}};
vm.runInNewContext(read("community.js"),env);
const {check,publicLink}=env.window.DSACommunity;
const pending=(...projects)=>({version:1,projects});
const game={id:"c-light",t:"Маяк в тумане",a:"Тестовый автор",c:"game",d:"Управляйте лодкой и обходите рифы.",g:"Аркада",demoUrl:"https://example.org/play#part1",dlUrl:"",par:"",chg:""};
const remix={...game,id:"c-remix",t:"Маяк на двоих",par:game.id,chg:"Режим для двух игроков"};
test("Каталог на диске соответствует основам мастера, сайта и модерации",()=>{
 const builtIn=JSON.parse(read("index.html").match(/const STATIC_P=(\[.*?\]),STATIC_N=/)[1]);
 const wizard=JSON.parse(read("kak-opublikovat.html").match(/const PROJ=(\[.*?\]),API=/)[1]);
 const admin=JSON.parse(read("mod.html").match(/const publicationBase=(\[.*?\]);/)[1]);
 const brief=L=>L.map(({id,a,p,t,c})=>({id,a,p,t,c}));
 assert.deepEqual(brief(wizard),brief(builtIn));
 assert.deepEqual(brief(admin),brief(builtIn));
 check(JSON.parse(read("community.json")),builtIn)
});
test("Разрешены только публичные сведения о бесплатной работе",()=>{
 assert.equal(check(pending(game))[0].p,0);
 for(const bad of [{contact:"private"},{workId:"private"},{ticket:"private"},{buyUrl:"https://example.org"},{p:1},{id:"new-1234"},{d:"Обратная связь по почте author@example.org"}]){
  assert.throws(()=>check(pending({...game,...bad})))
 }
 for(const u of ["http://example.org","https://user:pass@example.org","https://example.org/?token=test","https://example.org/otvet.html#12345678","https://example.org/?signature=secret","https://example.org/#token=private"])assert.equal(publicLink(u),false)
});
test("Копии ID, дубли названий, пропавшие основы и платные родители отклоняются",()=>{
 assert.equal(check(pending(game,remix)).length,2);
 for(const list of [[game,game],[remix,game],[{...game,par:game.id,chg:"Изменено"}],[game,{...remix,t:game.t}],[game,{...remix,id:game.id}]]){
  assert.throws(()=>check(pending(...list)))
 }
 assert.throws(()=>check(pending(remix),[{...game,p:1}]))
});
