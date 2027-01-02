"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createHash}=require("node:crypto");
const fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const {API,scanUpload}=require("../tools/check-upload.cjs");
const headers={"X-Cron-Key":"mock-only","Content-Type":"application/json"};
const PART=393216;
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
function entry(bytes,ext="zip"){
  return {id:"test123456",urls:[],upload:{
    id:"a".repeat(32),size:bytes.length,parts:Math.ceil(bytes.length/PART),sha256:hash(bytes),ext
  }};
}
function reply(bytes){return Response.json({data:bytes.toString("base64")})}
function expected(it,scan){
  const {id,sha256,size}=it.upload;
  return {id,sha256,size,scan};
}
function ok(cmd,args){return {status:0,stdout:args.at(-1)+": OK\n",stderr:""}}
test("Проверяется только точная версия файла. Части возвращаются в порядке, ключ не передаётся сканеру",async()=>{
  for(const [ext,len] of [["zip",1],["exe",PART],["apk",PART+31],["zip",16*1024*1024]]){
    const original=Buffer.alloc(len,90);original[len-1]=1;
    const it=entry(original,ext),calls=[],runs=[];
    const request=async (url,options)=>{
      const part=calls.length;
      calls.push({url,options});
      return reply(original.subarray(part*PART,(part+1)*PART))
    };
    const run=(cmd,args,opts)=>{
      const file=args.at(-1);
      runs.push({cmd,args,opts,file,size:fs.statSync(file).size,mode:fs.statSync(file).mode&0o777,actual:hash(fs.readFileSync(file))});
      return ok(cmd,args)
    };
    const result=await scanUpload(it,headers,{request,run});
    assert.deepEqual(result,expected(it,"clean"));
    assert.equal(calls.length,it.upload.parts);
    calls.forEach(({url,options},part)=>{
      assert.equal(url,API+"?a=checkfile");
      assert.equal(options.method,"POST");assert.equal(options.redirect,"error");
      assert.equal(options.cache,"no-store");assert.ok(options.signal instanceof AbortSignal);
      assert.deepEqual(options.headers,headers);
      assert.deepEqual(JSON.parse(options.body),{id:it.id,upload:it.upload.id,part})
    });
    assert.equal(runs.length,1);
    const {cmd,args,opts,file,mode,actual,size}=runs[0];
    assert.equal(cmd,"clamscan");assert.equal(opts.shell,false);
    assert.ok(opts.timeout>0&&opts.timeout<60000);assert.equal(opts.killSignal,"SIGKILL");
    assert.equal(opts.env.CK,undefined);assert.equal(opts.env.VT_API_KEY,undefined);
    assert.equal(mode,0o600);assert.equal(actual,it.upload.sha256);assert.equal(size,len);
    assert.equal(path.extname(file),"."+ext);assert.ok(!file.includes(it.upload.id));
    assert.ok(!fs.existsSync(path.dirname(file)));
    for(const flag of ["--alert-encrypted=yes","--alert-exceeds-max=yes","--scan-archive=yes"])
      assert.ok(args.includes(flag))
  }
});
test("Неверные метаданные и отсутствие авторизации отклоняются до первого запроса",async()=>{
  let requests=0;
  const opts={request(){requests++;throw Error("unexpected request")}};
  const it=entry(Buffer.from("fixture"));
  for(const patch of [{size:0},{size:16777217,parts:43},{size:1.5},{parts:0},{parts:2},{parts:"1"},{ext:"html"},{id:"bad"},{sha256:"bad"}]){
    const invalid={...it,upload:{...it.upload,...patch}};
    assert.equal((await scanUpload(invalid,headers,opts)).scan,"error")
  }
  assert.equal((await scanUpload(it,{},opts)).scan,"error");
  assert.equal(requests,0)
});
test("Неожиданный ответ, обрыв, неправильная длина и несовпадение SHA-256 закрывают выпуск",async()=>{
  const bytes=Buffer.from("ab"),it=entry(bytes);
  let ran=0;
  const run=()=>{ran++;throw Error("unexpected scan")};
  for(const request of [
    async()=>new Response(null,{status:503}),
    async()=>new Response(null,{status:302,headers:{Location:"https://example.org"}}),
    async()=>{throw Error("private diagnostic")},
    async()=>new Response("{"),
    async()=>Response.json({data:"YWI!"}),
    async()=>Response.json({data:"YWI=" + " ".repeat(1200)}),
    async()=>reply(Buffer.from("x")),
    async()=>reply(Buffer.from("cd"))
  ]){
    assert.deepEqual(await scanUpload(it,headers,{request,run}),expected(it,"error"))
  }
  assert.equal(ran,0)
});
test("Зашифрованные, опасные, непроверенные файлы и таймаут антивируса не дают clean",async()=>{
  const bytes=Buffer.from("sample"),it=entry(bytes);
  const request=async()=>reply(bytes);
  for(const [response,status] of [
    [{status:1,stdout:"Heuristics.Encrypted.Zip FOUND"},"bad"],
    [{status:1,stdout:"Heuristics.Limits.Exceeded FOUND"},"bad"],
    [{status:1,stdout:"virus FOUND"},"bad"],
    [{status:2,stderr:"failure"},"error"],
    [{status:0,stdout:"skipped"},"error"],
    [{status:0,stdout:"",stderr:"warning"},"error"],
    [{status:null,signal:"SIGKILL",error:Error("timeout")},"error"],
    [null,"error"]
  ]){
    let temp;
    const run=(cmd,args)=>{temp=path.dirname(args.at(-1));if(!response)throw Error("startup");return response};
    assert.deepEqual(await scanUpload(it,headers,{request,run}),expected(it,status));
    assert.ok(!fs.existsSync(temp))
  }
});
test("Очередь возвращает upload в корне, без отправки пакета внешним сервисам и без данных в логе",async()=>{
  const script=fs.readFileSync(path.join(__dirname,"../tools/check-project.js"),"utf8");
  const items=["clean","bad","error"].map((scan,i)=>{
    const it=entry(Buffer.from("private data "+i));it.id+=""+i;it.upload.id=(""+i).repeat(32);
    return it
  });
  const calls=[],results=[],logs=[];
  const request=async(url,opts)=>{
    calls.push({url,opts});
    if(url===API+"?a=checkq")return Response.json({items});
    if(url===API+"?a=checkres"){results.push(JSON.parse(opts.body));return Response.json({ok:true})}
    throw Error("unplanned request")
  };
  const env={CK:"mock-queue-key",VT_API_KEY:"mock-vt-key"};
  await vm.runInNewContext(script,{
    fetch:request,URL,AbortSignal,
    process:{env,exit:()=>{throw Error("workflow failed")}},
    console:{log:(...xs)=>logs.push(xs.join(" ")),error:()=>logs.push("error")},
    require(name){
      if(name==="playwright")return {chromium:{launch:async()=>null}};
      if(name==="./public-resource")return {resource:async()=>{throw Error("unexpected external resource")}};
      if(name==="./check-upload.cjs")return {API,scanUpload:async it=>expected(it,["clean","bad","error"][+it.id.at(-1)])};
      if(["fs","child_process","crypto"].includes(name))return {};
      throw Error("unexpected dependency")
    }
  });
  assert.equal(calls.length,4);assert.equal(results.length,3);
  assert.ok(calls.every(({opts})=>opts.method==="POST"&&opts.redirect==="error"&&opts.headers["X-Cron-Key"]===env.CK));
  assert.deepEqual(results.map(r=>r.verdict),["warn","bad","warn"]);
  for(const [i,it] of items.entries()){
    assert.deepEqual(results[i].upload,expected(it,["clean","bad","error"][i]));
    const shared=JSON.stringify([logs,results[i].res]);
    for(const secret of [it.id,it.upload.id,it.upload.sha256,env.CK,env.VT_API_KEY,"private data"])assert.ok(!shared.includes(secret))
  }
});
