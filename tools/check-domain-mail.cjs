const assert=require('node:assert/strict'),fs=require('fs'),s=fs.readFileSync(require('node:path').join(__dirname,'../server/api/index.js'),'utf8')
let store='',sent,config,fail=false
const deps={salt:'fixture',env:()=> 'mock',require:()=>({createTransport:c=>{config=c;return {verify:async()=>{if(fail)throw Error()},sendMail:async m=>{sent=m;if(fail)throw Error();return {accepted:[m.to]}}}}}),cfgGet:async()=>store,cfgSet:async(k,v)=>{store=v},smtpEnc:JSON.stringify,smtpDec:JSON.parse,smtpPass:async()=>'existing',sendMail:async()=>true,mlog:async()=>{},reply:(status,data)=>({status,data})}
const [admin,read,send]=new Function(...Object.keys(deps),s.slice(s.indexOf('// Separate transactional'),s.indexOf('async function authOf(k)'))+';return [async(b,me={role:"admin"})=>{let op="codeMail",NO=403,origin,who;'+s.slice(s.indexOf('if (op === "codeMail")'),s.indexOf('if (op === "smtp")'))+'},codeSender,deliverCode]')(...Object.values(deps))
;(async()=>{
let opt={provider:'yandex',from:'noreply@dsaproject.com',secret:'test-only-password'}
store='corrupt';assert.equal(await read(),null);assert.equal((await admin({get:true})).data.needsReset,true)
await admin({reset:true});assert.equal(store,'')
assert.equal(await admin(opt,{role:'mod'}),403)
assert.equal((await admin({...opt,from:'bad@example.org'})).status,400)
assert.equal((await admin({...opt,provider:'other'})).status,400)
assert.equal((await read()).legacy,true)
for(const provider of ['yandex','resend']){
 assert.equal((await admin({...opt,provider})).status,200)
 assert.equal(config.host,provider==='yandex'?'smtp.yandex.ru':'smtp.resend.com')
 assert.equal(config.auth.user,provider==='yandex'?opt.from:'resend')
 assert.equal(JSON.stringify(await admin({get:true})).includes(opt.secret),false)
 assert.equal(await send(await read(),'sample@example.com','subject','text'),true)
 assert.equal(sent.from.address,opt.from)
 let before=store;fail=true;assert.equal((await admin({...opt,secret:'incorrect'})).status,400);assert.equal(store,before)
 assert.equal(await send(await read(),'sample@example.com','subject','text'),false);fail=false
}
await admin({reset:true});assert.equal((await read()).legacy,true)
console.log('PASS admin guard, domain, providers, SMTP selection, status, failure, rollback (mock transport)')
})()
