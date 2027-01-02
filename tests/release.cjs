"use strict";
// Run with node --test tests/release.cjs. Independent of credentials, YDB and the network.
const test=require("node:test"),assert=require("node:assert/strict"),crypto=require("node:crypto");
const fs=require("node:fs"),path=require("node:path"),read=p=>fs.readFileSync(path.resolve(__dirname,"..",p),"utf8");
const source=read("server/api/index.js");
const scripts=source.slice(source.indexOf("const studioKey="),source.indexOf("// Append-only revisions, each INSERT"))+
 source.slice(source.indexOf("// Publishing pilot."),source.indexOf("exports.handler ="));
const sample={id:"c-light",t:"Маяк в тумане",a:"Тестовый автор",c:"game",d:"Управляйте лодкой и обходите рифы.",g:"Аркада",demoUrl:"https://example.org/play",dlUrl:"",par:"",chg:""};
const ticket="ticket12345",uid="account789",sha=x=>crypto.createHash("sha256").update(x).digest("hex");
async function setup(withFile=true){
 const users=[{uid,nick:sample.a}],cfg=new Map(),claims="dsa:creators:1",packages="dsa:packages:1";
 const text="Категория: ИИгра\nНазвание: Маяк в тумане\nДемо: "+sample.demoUrl+"\nЦена: Бесплатно";
 const inbox={kind:"publish",st:"work",contact:"secretContact",text},owner={uid,pid:""};
 const data=Buffer.from([80,75,5,6,...Array(18).fill(0)]),payload=data.toString("base64");
 const file={id:"f".repeat(32),ext:"zip",size:data.length,sha256:sha(data),parts:1,ready:true,uid,ticket};
 const report={ts:123456};
 cfg.set(packages,JSON.stringify(withFile?[file]:[]));
 const sqls=[];
 async function q(sql,p){
  sqls.push(sql);
  if(sql.includes("UPDATE own ON SELECT")){
   assert.equal((sql.match(/FROM \$gate/g)||[]).length,3);
   assert.match(sql,/UPDATE inbox ON SELECT/);
   if(p.$old===cfg.get(claims)&&p.$id===ticket&&p.$uid===owner.uid&&owner.pid===""&&inbox.st==="work"&&report.res===p.$res&&report.verdict===p.$verdict){
    owner.pid=p.$pid;inbox.st="ok";cfg.set(claims,p.$next)
   }
   return []
  }
  if(sql.includes("FROM users"))return users;
  if(sql.includes("FROM inbox"))return [inbox];
  if(sql.includes("FROM own"))return [owner];
  if(sql.includes("FROM checks"))return [report];
  if(sql.includes("FROM projectparts"))return [{payload,digest:sha(payload)}];
  if(sql.includes("UPDATE cfg")||sql.includes("INSERT INTO cfg")){
   if(cfg.get(p.$k)===p.$old)cfg.set(p.$k,p.$v);return []
  }
  throw Error("Unexpected query: "+sql)
 }
 const args={crypto,q,cfgGet:async k=>cfg.get(k)||"",num:Number,u8:String,u64:Number,clean:(x,n)=>String(x||"").trim().slice(0,n)};
 const api=new Function(...Object.keys(args),scripts+";return {catalogue,studioRead,studioCommit,studioModel,studioSubmission,parseScan,publicCatalogue,publicFile,studioForget,releaseBase}")(...Object.values(args));
 const {s}=await api.studioRead();
 api.studioSubmission({proof:sample.demoUrl,license:"Собственная разработка"},ticket,users[0],s,Date.now());
 const change=f=>{const s=JSON.parse(cfg.get(claims));f(s);s.version++;cfg.set(claims,JSON.stringify(s))};
 const decision=status=>change(s=>api.studioModel(s,users,Date.now()).act({action:"review",id:s.claims[0].id,status,version:s.version,reason:"Проверка прав автора"},null,true));
 await api.studioCommit("",s);
 const scan=async()=>Object.assign(report,await api.parseScan({verdict:"ok",upload:withFile?{...file,scan:"clean"}:undefined},ticket));
 const run=(action,x={})=>api.catalogue({ticket,action,card:sample,reviewed:true,...(withFile?{checkedSha:file.sha256}:{}),...x},"admin");
 const approve=async()=>{decision("verified");await scan()};
 const publish=async()=>run("publish",{stamp:(await run("preview")).stamp});
 const download=(x={})=>api.publicFile({pid:sample.id,...x});
 return {api,run,inbox,owner,file,report,change,decision,scan,approve,publish,download,payload}
}
test("Same validation on the site and server, release only via an authenticated administrator",async()=>{
 const lib=read("community.js");
 assert.ok(source.includes(lib.slice(lib.indexOf("const keys="),lib.indexOf("async function read()"))));
 assert.deepEqual((await setup()).api.releaseBase,JSON.parse(read("mod.html").match(/const publicationBase=(\[.*?\]);/)[1]));
 assert.match(source,/if\(op==="catalog"\)return me\.role==="admin"\?responseOf\(origin,\(\)=>catalogue\(b,me.name\)\):NO;/)
});
test("No release before scan and review, no mutable private fields or unexpected links",async()=>{
 const f=await setup();
 await assert.rejects(f.run("inspect",{part:0,sha256:f.file.sha256}),/отчёт/);
 await f.scan();await assert.rejects(f.run("preview"),/права/);f.decision("verified");
 await assert.rejects(f.run("preview",{reviewed:false}));
 await assert.rejects(f.run("preview",{checkedSha:"wrong"}));
 for(const patch of [{c:"app"},{id:"bad"},{a:"Another"},{d:"Заявку прислал secretContact лично нам"},{g:ticket},{demoUrl:"https://unknown.example/"},{dlUrl:sample.demoUrl},{private:"x"},{par:"c-other"}]){
  await assert.rejects(f.run("preview",{card:{...sample,...patch}}))
 }
 f.report.verdict="bad";await assert.rejects(f.run("preview"));
 f.report.verdict="warn";f.report.res="{}";await assert.rejects(f.run("preview"));
 await assert.rejects(f.download());
 assert.deepEqual((await f.api.publicCatalogue()).projects,[])
});
test("Immutable inspection, commit, guest read, hide, restore, revoked proof, account deletion",async()=>{
 const f=await setup();await f.approve();
 assert.deepEqual(await f.run("inspect",{part:0,sha256:f.file.sha256}),{data:f.payload});
 await assert.rejects(f.download());
 const {stamp,upload,verdict}=await f.run("preview");
 assert.equal(verdict,"warn");assert.equal(upload.sha256,f.file.sha256);
 await assert.rejects(f.run("publish",{stamp,card:{...sample,t:"Другое название"}}));
 const ok=await f.run("publish",{stamp});assert.equal(ok.pid,sample.id);
 assert.deepEqual(await f.run("publish",{stamp}),ok);
 assert.equal(f.inbox.st,"ok");assert.equal(f.owner.pid,sample.id);
 assert.deepEqual((await f.api.publicCatalogue()).projects,[{...sample,dlUrl:"https://dsaskarov.github.io/download.html#"+sample.id}]);
 const meta=await f.download();assert.equal(meta.sha256,f.file.sha256);assert.ok(!meta.uid&&!meta.ticket&&!meta.id);
 const part={part:0,sha256:meta.sha256};assert.deepEqual(await f.download(part),{data:f.payload});
 await assert.rejects(f.download({part:0,sha256:"stale"}));
 const version=(await f.run("list")).version;
 await f.run("hide",{pid:sample.id,version});await assert.rejects(f.download(part));
 assert.deepEqual((await f.api.publicCatalogue()).projects,[]);
 await assert.rejects(f.run("restore",{pid:sample.id,version}));
 await f.run("restore",{pid:sample.id,version:(await f.run("list")).version});await f.download();
 f.decision("disputed");await assert.rejects(f.download());
 f.decision("verified");await f.download();await f.api.studioForget(uid);await assert.rejects(f.download())
});
test("Concurrent changes invalidate the preview and paid or rejected requests stay closed",async()=>{
 const f=await setup(false);await f.approve();
 const {stamp}=await f.run("preview");f.change(s=>s.revision="concurrent");
 await assert.rejects(f.run("publish",{stamp}));
 f.inbox.st="no";await assert.rejects(f.run("preview"));f.inbox.st="work";
 f.inbox.text+="\nЦена: 100";await assert.rejects(f.run("preview"));assert.equal(f.owner.pid,"")
});
test("A free demo can be published without a downloadable file",async()=>{
 const f=await setup(false);await f.approve();await f.publish();
 assert.deepEqual((await f.api.publicCatalogue()).projects,[sample]);await assert.rejects(f.download())
});
