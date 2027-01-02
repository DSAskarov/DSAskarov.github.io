/* node --test tools/check-release.cjs. No remote requests, tokens, orders or users. */
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {endpoint,readBounded,resource}=require("./public-resource"),{Readable}=require("node:stream");
const src=fs.readFileSync(path.resolve(__dirname,"../server/api/index.js"),"utf8");
const id=x=>x;
const fake=(s,h={})=>Object.assign(Readable.from([Buffer.from(s)]),{headers:h,statusCode:200});
test("Публичная загрузка ограничивает размер, адрес и все перенаправления",async()=>{
 const lookup=async host=>host==="asset.example"?["8.8.8.8"]:["127.0.0.1"];
 const u="https://asset.example/file";
 const safe=await endpoint(u,lookup);assert.equal(safe.address,"8.8.8.8");
 for(const bad of ["http://asset.example/","https://name:password@asset.example","https://invalid.example",u.replace("example","example:8100")])await assert.rejects(endpoint(bad,lookup));
 await assert.rejects(readBounded(fake("12345"),4));
 await assert.rejects(readBounded(fake("1",{"content-length":"345"}),4));
 let calls=0;
 await assert.rejects(resource(u,16,{lookup,connect:async()=>{calls++;return Object.assign(fake("",{location:"https://invalid.example/file"}),{statusCode:302})}}));
 assert.equal(calls,1);
 const r=await resource(u,16,{lookup,connect:async()=>fake("ok")});assert.equal(r.buf.toString(),"ok")
});
test("Заявка требует заключения. Администратор вручную подтверждает только замечания",async()=>{
 let verdict;
 const gate=new Function("q","u8",src.slice(src.indexOf("async function publicationGate"),src.indexOf("// Author pilot."))+";return publicationGate")(async()=>verdict?[{verdict}]:[],id);
 assert.ok(await gate("p",true,true));verdict="bad";assert.ok(await gate("p",true,true));
 verdict="warn";assert.ok(await gate("p",false,true));assert.ok(await gate("p",true,false));assert.equal(await gate("p",true,true),"");
 verdict="ok";assert.equal(await gate("p",false,false),"")
});
test("Редактор сохраняет размеры трёх экранов. Версии конфликтов, права и правка новости",async()=>{
 const db=new Map();
 const ctx={TypedValues:{utf8:id},clean:(x,n)=>x.trim().slice(0,n),reply:(code,data)=>({code,data}),cfgGet:async k=>db.get(k),
 q:async(sql,params)=>{
  if(sql.includes("INSERT INTO cfg")){assert.ok(!db.has(params.$k));db.set(params.$k,params.$v);return []}
  return db.size?[{v:[...db.values()].at(-1)}]:[]
 }};
 const {publishArticle,newsFeed}=new Function(...Object.keys(ctx),src.slice(src.indexOf('const newsPrefix='),src.indexOf('const VOICE='))+";return {publishArticle,newsFeed}")(...Object.values(ctx));
 const layer={kind:"break",target:"minecraft",color:"amber",size:18,label:"Перейти на Горизонт",phone:{x:1,y:5,w:82,h:13},tablet:{x:20,y:33,w:30,h:22},desktop:{x:5,y:1,w:32,h:41}};
 const post={id:"post-"+"b".repeat(24),t:"Проверка",x:"Тестовый черновик",theme:"forest",cat:"games",layers:[layer]};
 const send=(version,role="admin")=>publishArticle({version,post},{role},"test");
 assert.equal((await send(0,"moderator")).code,403);assert.equal((await send(0)).code,200);
 assert.equal((await send(0)).code,409);layer.phone.x=53;assert.equal((await send(1)).code,400);
 layer.phone.x=12;post.t="Другая редакция";assert.equal((await send(1)).code,200);
 const feed=await newsFeed();assert.equal(feed.items.length,1);assert.equal(feed.version,2);assert.deepEqual(feed.items[0].layers,[layer])
});
test("В кабинете только свои проверенные проекты и агрегаты",async()=>{
 const ctx={Hs:id,dayNow:()=>"2026-12-20",u8:id,num:Number,studioRead:async()=>({s:{claims:[{uid:"a",kind:"work",pid:"p01",status:"verified"},{uid:"a",kind:"work",pid:"p02",status:"pending"},{uid:"b",kind:"work",pid:"p03",status:"verified"}]}}),q:async sql=>sql.includes("hstat")?[{k:"am:file:am|p01",n:4},{k:"am:tip:am|a",n:8}]:[]};
 const api=new Function(...Object.keys(ctx),src.slice(src.indexOf("function metricKey"),src.indexOf("async function publicationGate"))+";return insights")(...Object.values(ctx));
 assert.deepEqual(await api("a"),{tip:8,channel:0,projects:[{pid:"p01",title:"",card:0,file:4}]})
});
