const assert=require("node:assert/strict"), fs=require("node:fs"), src=fs.readFileSync(process.argv[2]||require("node:path").join(__dirname,"../server/api/index.js"),"utf8");
const core=src.slice(src.indexOf("const GOOGLE_WEB_ID"),src.indexOf('async function authOf(k)'));
const adm=src.slice(src.indexOf('if (op === "googleClient")'),src.indexOf('if (op === "smtp")'));
let id="", payload={}, bindings=new Map, consumed=new Set(), blocked=false;
const origin='https://dsaskarov.github.io', clientId='12345678901-abcdefghijklmnop.apps.googleusercontent.com'
const d={crypto:require("node:crypto"),salt:"demo",cfgGet:async()=>id,cfgSet:async(k,v)=>id=v,mlog:async()=>{},u8:String,u64:Number,require:()=>({OAuth2Client:class{async verifyIdToken(p){assert.equal(p.audience,clientId);if(p.idToken==="reject")throw Error();return {getPayload:()=>payload}}}}),normEmail:s=>s,limit:async()=>({cnt:0}),reply:(status,data)=>({status,...data}),newSession:async v=>v,userOf:async t=>t==="active"?{uid:"profileA"}:null,isBanned:async()=>blocked,authOf:async k=>bindings.has(k)?{uid:bindings.get(k)}:null,authsOf:async u=>[...bindings.keys()].filter(k=>bindings.get(k)===u),q:async(s,p)=>{
 if(s.includes("INSERT INTO ulogin")){if(consumed.has(p.$c))throw Error();consumed.add(p.$c)}
 if(s.includes("INSERT INTO uauth")){assert(!bindings.has(p.$k));bindings.set(p.$k,p.$u)}
 if(s.includes('SELECT k FROM uauth'))return [...bindings.keys()].filter(k=>k.startsWith('g:'))
}}
const [api,admin]=new Function(...Object.keys(d),core+';return [googleAccount, async (b,me={role:"admin"})=>{let NO=403,op="googleClient",origin="",who="";'+adm+'}]')(...Object.values(d))
const call=b=>api(b,origin,"demo")
async function enter(mode='login',sub='accountA',bad={}){
 const b={mode,token:mode==="link"?"active":""},r=await call({...b,step:"start"});
 payload={sub,nonce:r.nonce,iss:'https://accounts.google.com',aud:clientId,exp:Math.floor(Date.now()/1000)+1000,email:'test@example.com',email_verified:true,...bad}
 return {...b,challenge:r.challenge,step:"finish",credential:"test"}
}
;(async()=>{
 assert.equal((await call({step:"config"})).enabled,false)
 assert.equal(await admin({clientId},{role:'editor'}),403)
 assert.equal((await admin({clientId:"invalid"})).status,400)
 assert.equal((await admin({clientId})).enabled,true)
 assert.equal((await admin({get:1})).clientId,clientId)
 for(const x of [{aud:'other'},{iss:'other'},{exp:1},{nonce:'wrong'},{sub:''}])assert.equal((await call(await enter('login','accountA',x))).status,401)
 assert.equal((await call({...(await enter()),credential:"reject"})).status,401)
 bindings.set('e:test@example.com','profileA')
 let res=await call(await enter());assert.equal(res.status,409);assert(!bindings.has("g:accountA"))
 assert.equal((await call({...(await enter('link')),token:"expired"})).status,401)
 assert.equal((await call({...(await enter()),mode:'link',token:"active"})).status,401)
 const req=await enter('link');assert.equal((await call(req)).ok,true)
 assert.equal((await call(req)).status,409)
 assert.equal((await call(await enter('login','accountA',{email:'changed@example.com'}))).token,'profileA')
 assert.equal((await admin({clientId:""})).status,409)
 blocked=true;assert.equal((await call(await enter())).status,403);blocked=false
 bindings.delete('e:test@example.com')
 const signup=await call(await enter("login","accountB"));assert.equal(signup.token,bindings.get('g:accountB'));assert.notEqual(signup.token,'profileA')
 assert.equal((await call(await enter('link','accountB'))).status,409)
 console.log('Google mocked admin, login, signup, link, collisions, nonce, invalid claims, replay, ban pass')
})()
