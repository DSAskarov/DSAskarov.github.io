/* Run node --test tools/check-*.cjs. All data is in memory. */
"use strict";
const assert=require("node:assert/strict"),test=require("node:test");
const src=require("node:fs").readFileSync(require("node:path").join(__dirname,"../server/api/index.js"),"utf8");
const lib=src.slice(src.indexOf("const studioKey="),src.indexOf("// Append-only revisions, each INSERT"));
function setup(){
 let raw="";
 const users=["АвторКатя","Игорь","Пётр"].map((nick,i)=>({nick,uid:"u"+i}));
 const own={uid:users[0].uid,pid:""};
 const env={crypto:require("node:crypto"),u8:String,users,clean:(v,n)=>String(v||"").trim().slice(0,n),cfgGet:async()=>raw,
   q:async(sql,params)=>{
    if(sql.includes("FROM users"))return users;
    if(sql.includes("FROM own"))return [own];
    if(sql.includes("FROM uauth"))return [users[0]];
    if(sql.includes("INTO cfg")||sql.includes("UPDATE cfg")){
     if((!raw&&!params.$old)||params.$old===raw)raw=params.$v;
     return []
    }
    throw Error("Unexpected query")
   },reply:(status,data)=>({status,...data})};
 const api=new Function(...Object.keys(env),lib+";return {studioRead,studioCommit,studioModel,studioAPI,studioSubmission,studioReviewOK,studioAttach,studioForget}")(...Object.values(env));
 const send=async(i,params)=>api.studioAPI({version:(await api.studioRead()).s.version,...params},users[i],i===-1,"test");
 const read=i=>send(i,{action:"list"});
 const review=async i=>send(-1,{action:"review",id:(await read(i)).claims[0].id,status:"verified"});
 const submit=async(ticket,proof="https://example.com/v1")=>{
  const {s,raw}=await api.studioRead();
  const work=api.studioSubmission({proof,license:"Собственная разработка"},ticket,users[0],s,Date.now());
  await api.studioCommit(raw,s);return work;
 };
 return {api,send,read,review,submit,own}
}
test("Публикация, проверка, привязка без раскрытия номера обращения",async()=>{
 const {api,send,read,review,submit,own}=setup();
 await assert.rejects(submit("ticket","invalid"));
 const id="ticket1234",pid=await submit(id);
 assert.ok(!pid.includes(id));
 assert.ok(!await api.studioReviewOK(id));
 await assert.rejects(api.studioAttach(id,own,"p01"));
 assert.equal((await read(-1)).claims[0].googleLinked,true);
 assert.equal((await review(0)).ok,true);
 assert.ok(await api.studioReviewOK(id));
 assert.ok(!await api.studioReviewOK("unrelated"));
 await api.studioAttach(id,own,"p01");
 await api.studioAttach(id,own,"p01");
 own.pid="p01";
 assert.ok(await api.studioReviewOK(id));
 assert.equal((await read(0)).projects[0].pid,"p01");
 await assert.rejects(api.studioAttach(id,own,"p02"));
 const m=await send(0,{action:"review",id:(await read(0)).claims[0].id,status:"verified"});
 assert.notEqual(m.status,200);
 await api.studioForget(own.uid);
 assert.ok(!await api.studioReviewOK(id));
 assert.equal((await read(0)).claims.length,0);
 assert.equal((await read(-1)).founders.length,1)
});
test("Владелец оригинала предложен автоматически. Открыта только итоговая цена после всех согласий.",async()=>{
 const {api,send,read,review,submit,own}=setup();
 const pid=await submit("t1");await review(0);
 await send(1,{action:"claim",kind:"work",role:"Доработка",parent:pid,pid:"p02",url:"https://example.org/v2",note:"Собственный код"});
 assert.equal((await review(1)).ok,true);
 const parts=(await read(1)).projects[0].suggestions;
 assert.deepEqual(parts,[{pid,nick:"АвторКатя",percent:10}]);
 assert.equal((await send(1,{action:"propose",pid:"p02",net:10000,parts})).ok,true);
 const page=async()=> (await api.studioAPI({pid:"p02"},null,false,"test",true)).items[0];
 assert.equal((await page()).quote,undefined);
 await api.studioAttach("t1",own,"p01");
 const deal=(await read(0)).deals[0];
 assert.equal(deal.parts[0].pid,"p01");
 assert.equal(deal.parts[0].amount,1250);
 assert.equal(deal.platform,1250);
 assert.equal((await send(0,{action:"agree",id:deal.id})).ok,true);
 const p=await page();
 assert.equal(p.quote,12500);
 for(const k of ["uid","googleLinked","parts","net","platform","claims","url","note"])assert.equal(p[k],undefined);
 await send(-1,{action:"review",id:(await read(0)).claims[0].id,status:"disputed"});
 assert.equal((await page()).quote,undefined)
});

