const assert=require("node:assert/strict"),fs=require("fs"),crypto=require('crypto');
const source=fs.readFileSync(require('path').join(__dirname,'../server/api/index.js'),'utf8');
const salt='fixture',teamOfUser=async()=>null;
let orders={},claims=[],gateway={},urls={},sent=0,mode='live';
const YK_SECRET="sandbox",YK_SHOP="sandbox",SITE="https://dsaskarov.github.io",u8=String,u64=Number,limit=async()=>({cnt:0}),Hs=s=>crypto.createHash('sha256').update(s).digest('hex'),reply=(code,data)=>({code,...data}),cfgGet=async k=>urls[k],setSt=async(id,s)=>orders[id].st=s,getOrder=async id=>({...orders[id]}),npdReceipt=async()=>'',notify=async()=>{},esc=s=>s,rcUrl=s=>s;
async function yk(path,opt){
 if(path!=="payments")return gateway[path.slice(9)];
 const req=JSON.parse(opt.body),id=req.metadata.order;
 assert.equal(req.amount.value,"100.00");assert.equal(req.confirmation.return_url,SITE+"/hronika.html?return=1");
 assert.equal(opt.headers["Idempotence-Key"],id);
 sent++;
 return gateway[id]={...req,id,status:"pending",test:mode==='test',confirmation:{confirmation_url:mode==='bogus'?'https://not-yookassa.ru/':'https://yoomoney.ru/pay/'+id}}
}
async function q(sql,x){
 if(sql.includes("SELECT id FROM purch"))return claims.filter(c=>c.uid===x.$u&&c.prod===x.$p)
 if(sql.includes('INSERT INTO orders')){
  if(orders[x.$id])throw Error();
  claims.push({uid:x.$u,prod:x.$p,id:x.$id});
  orders[x.$id]={pid:x.$pid,st:x.$st,prod:x.$p};urls[x.$k]=x.$v;return []
 }
 throw Error(sql)
}
// Exercise the exact production gate first, then simulate an enabled release in memory.
function load(enabled) {
const code=source.slice(source.indexOf("const PRODUCTS ="),source.indexOf("const YK_SHOP"))+source.slice(source.indexOf("async function syncOrder"),source.indexOf("// Чеки самозанятого"))+source.slice(source.indexOf("const VOICE="),source.indexOf("exports.handler ="))+";globalThis.verify=diaryVerify;globalThis.access=diaryAccess;globalThis.sync=syncOrder"
assert.ok(code.includes("const DIARY_SALES_OPEN=false;"))
eval(enabled?code.replace("const DIARY_SALES_OPEN=false;","const DIARY_SALES_OPEN=true;"):code)
}
;(async()=>{
let buy={op:"diaryBuy",prod:"hronika-life",accept:"100.00"},send=(uid,b={op:"diaryStatus"})=>access(b,{uid},"site","test")
load(false)
assert.equal((await send("a")).access,false)
assert.equal((await send("a",buy)).code,503)
assert.equal(sent,0)
load(true)
assert.equal((await send("a",{...buy,accept:"1"})).code,400)
for(mode of ['bogus','test'])assert.equal((await send('a',buy)).code,503)
mode='live';let r=await send('a',buy);assert.ok(r.created);let id=claims[0].id,p=gateway[id];
assert.equal((await send("a",buy)).url,r.url);assert.equal(sent,3)
assert.equal((await send('b')).access,false)
p.status='succeeded';p.paid=true;p.amount.value="49.00";assert.equal((await send("a")).code,503);
p.amount.value='100.00';p.metadata.prod='react-full';assert.equal((await send("a")).code,503);
p.metadata.prod='hronika-life';p.paid="yes";assert.equal((await send("a")).code,503)
p.paid=true;p.test=undefined;assert.equal((await send("a")).code,503);p.test=false
assert.equal((await send('a')).lifetime,true);
assert.equal((await send('a',buy)).access,true);assert.equal(sent,3)
load(false)
assert.equal((await send("a")).access,true)
assert.equal((await send("a",buy)).code,503)
assert.equal(sent,3)
const code=(await send("a")).code;
load(true)
assert.equal((await verify({code})).access,true);
assert.equal((await verify({code:'bad'})).access,false);
p.refunded_amount={value:"100.00"};assert.equal((await verify({code})).access,false);delete p.refunded_amount;
assert.equal((await send('b')).access,false);
orders[id].st='refunded';assert.equal((await send("a")).access,false)
assert.ok((await send('a',buy)).created);assert.notEqual(id,claims[1].id)
gateway[claims[1].id].status='canceled';assert.equal((await send('a')).canceled,true)
assert.equal((await send('a')).access,false)
console.log("payment checks passed")
})()
