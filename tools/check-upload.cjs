"use strict";
// Private quarantine. The queue supplies object metadata, never a download URL.
const {createHash}=require("node:crypto");
const {spawnSync}=require("node:child_process");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const API="https://functions.yandexcloud.net/d4enbk0c6huhltqsm5av";
const PART=393216,MAX=16*1024*1024;

async function decodePart(response,expected) {
  const encodedLength=4*Math.ceil(expected/3),limit=encodedLength+1024;
  if(response.status!==200||response.redirected||!response.body||
     Number(response.headers.get("content-length"))>limit)throw Error("part");
  const chunks=[];
  let size=0;
  for await(const chunk of response.body) {
    size+=chunk.length;
    if(size>limit)throw Error("part");
    chunks.push(chunk);
  }
  const {data}=JSON.parse(Buffer.concat(chunks,size).toString("utf8"));
  if(typeof data!=="string"||data.length!==encodedLength)throw Error("part");
  const bytes=Buffer.from(data,"base64");
  if(bytes.length!==expected||bytes.toString("base64")!==data)throw Error("part");
  return bytes;
}

function clamScan(dir,file,run) {
  // A positive encryption, malformed executable or archive-limit result blocks publication.
  const result=run("clamscan",["--no-summary","--scan-archive=yes","--heuristic-alerts=yes",
    "--alert-encrypted=yes","--alert-exceeds-max=yes","--alert-broken=yes",
    "--max-recursion=12","--max-files=2048","--max-filesize=48M","--max-scansize=128M",
    "--max-scantime=30000",file],{
      timeout:45000,killSignal:"SIGKILL",maxBuffer:65536,encoding:"utf8",
      env:{PATH:process.env.PATH,HOME:dir,TMPDIR:dir,LANG:"C"},cwd:dir,shell:false
    });
  if(result.error||result.signal)return "error";
  if(result.status===1)return "bad";
  if(result.status!==0||result.stderr?.trim()||result.stdout?.trim()!==file+": OK")return "error";
  return "clean";
}

async function scanUpload(item,headers,{request=fetch,run=spawnSync}={}) {
  const {id,sha256,size,parts,ext}=item.upload||{};
  const answer={id,sha256,size,scan:"error"};
  if(typeof item.id!=="string"||!/^[a-z0-9]{8,20}$/.test(item.id)||
     typeof id!=="string"||!/^[a-f0-9]{32}$/.test(id)||
     typeof sha256!=="string"||!/^[a-f0-9]{64}$/.test(sha256)||
     !Number.isSafeInteger(size)||size<1||size>MAX||parts!==Math.ceil(size/PART)||
     !["zip","apk","exe"].includes(ext)||!headers?.["X-Cron-Key"])return answer;
  let dir;
  try {
    dir=fs.mkdtempSync(path.join(os.tmpdir(),"dsa-scan-"));
    const file=path.join(dir,"upload."+ext),hash=createHash("sha256");
    fs.writeFileSync(file,"",{mode:0o600,flag:"wx"});
    const deadline=AbortSignal.timeout(70000);
    for(let part=0;part<parts;part++){
      const expected=Math.min(PART,size-part*PART);
      const response=await request(API+"?a=checkfile",{
        method:"POST",headers,redirect:"error",cache:"no-store",
        signal:AbortSignal.any([deadline,AbortSignal.timeout(15000)]),
        body:JSON.stringify({id:item.id,upload:id,part})
      });
      const chunk=await decodePart(response,expected);
      hash.update(chunk);
      fs.appendFileSync(file,chunk);
    }
    if(fs.statSync(file).size===size&&hash.digest("hex")===sha256)
      answer.scan=clamScan(dir,file,run);
  } catch {
    // No HTTP body, token, applicant identifier or scanner output in logs or in a ticket.
    answer.scan="error";
  } finally {
    if(dir)try{fs.rmSync(dir,{recursive:true,force:true})}catch{answer.scan="error"}
  }
  return answer;
}
module.exports={API,scanUpload};
