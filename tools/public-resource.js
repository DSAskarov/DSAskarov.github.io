"use strict";
// Download only a bounded public HTTPS resource. Each request and redirect
// pins an already checked address while preserving hostname TLS validation.
const https=require("node:https"),dns=require("node:dns").promises,net=require("node:net");
const privateRanges=new net.BlockList();
for(const cidr of ["0.0.0.0/8","10.0.0.0/8","100.64.0.0/10","127.0.0.0/8","169.254.0.0/16","172.16.0.0/12","192.0.0.0/24","192.0.2.0/24","192.88.99.0/24","192.168.0.0/16","198.18.0.0/15","198.51.100.0/24","203.0.113.0/24","224.0.0.0/4","240.0.0.0/4"]){
 const [addr,len]=cidr.split("/");privateRanges.addSubnet(addr,+len,"ipv4")
}
async function endpoint(raw,lookup=dns.resolve4){
 const u=new URL(raw);
 if(u.protocol!=="https:"||u.port||u.username||u.password||u.href.length>2048||!u.hostname.includes(".")||net.isIP(u.hostname)||!/^[a-z0-9.-]+$/.test(u.hostname)||/\.(local|internal|localhost)\.?$/.test(u.hostname))throw Error("Нужен публичный HTTPS-адрес");
 const addresses=await lookup(u.hostname);
 if(!addresses.length||addresses.some(ip=>!net.isIPv4(ip)||privateRanges.check(ip,"ipv4")))throw Error("Непубличный адрес недоступен");
 return {u,address:addresses[0]}
}
function connect(u,address,signal){
 return new Promise((ok,no)=>{
  const req=https.get(u,{signal,agent:false,family:4,autoSelectFamily:false,lookup:(name,opts,done)=>done(null,address,4),
   headers:{"Accept-Encoding":"identity","User-Agent":"DSAProject release review"}},ok);
  req.on("error",no)
 })
}
async function readBounded(stream,max){
 if(+stream.headers["content-length"]>max){stream.destroy();throw Error("Превышен размер файла")}
 let n=0;const chunks=[];
 for await(const x of stream){n+=x.length;if(n>max)throw Error("Превышен размер файла");chunks.push(x)}
 if(!n)throw Error("Пустой ответ");
 return Buffer.concat(chunks,n)
}
async function resource(raw,max=300e6,mode={}){
 const signal=AbortSignal.timeout(25000);
 for(let i=0;i<5;i++){
  const {u,address}=await endpoint(raw,mode.lookup);
  const r=await (mode.connect||connect)(u,address,signal);
  if([301,302,303,307,308].includes(r.statusCode)&&r.headers.location){r.destroy();raw=new URL(r.headers.location,u).href;continue}
  if(r.statusCode!==200||(r.headers["content-encoding"]||"identity")!=="identity"){r.destroy();throw Error("Не удалось проверить ответ HTTPS")}
  const headers=new Headers(),type=r.headers["content-type"]||"application/octet-stream";
  for(const k of ["content-type","content-disposition","content-security-policy","x-content-type-options","access-control-allow-origin"]){
   if(typeof r.headers[k]==="string")headers.set(k,r.headers[k])
  }
  const cap=type.toLowerCase().includes("text/html")?Math.min(max,12e6):max;
  return {url:u.href,headers,buf:await readBounded(r,cap)}
 }
 throw Error("Слишком много перенаправлений")
}
module.exports={resource,endpoint,readBounded};
