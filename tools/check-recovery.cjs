/* node --test tools/check-recovery.cjs
   Uses production handlers and in-memory YDB / SMTP adapters. No network or credentials. */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict'),test=require('node:test');
const src=fs.readFileSync(path.join(__dirname,'../server/api/index.js'),'utf8');
function slice(left,right='\n') {
 const a=src.indexOf(left),b=src.indexOf(right,a+left.length);
 assert.ok(a>=0&&b>a,'Missing server section '+left);
 return src.slice(a,b)+'\n';
}
const routes=[
 slice('if ((a === "elogin"','if (a === "profile"'),
 slice('if (a === "u" && method === "POST")','if (!u) return reply(401'),
 slice('if (!u) return reply(401, { error: "Войдите заново", need: "login" }'),
 slice('if (op === "ways")'),
 slice('if (op === "linkemail")','if (op === "linktg")'),
 slice('if (op === "unlink")','if (op === "games")'),
 slice('if (op === "out")'),
 '} throw Error("Unexpected route");'
].join('\n');
function fixture() {
 const people=new Map(),codes=new Map(),ways=new Map(),sessions=new Map(),mail=[];
 let now=Date.parse('2027-01-02T00:00:00Z'),fail=false;
 const found=(m,k)=>m.has(k)?[{...m.get(k)}]:[];
 async function q(sql,p={}) {
  if(sql.includes('INTO rl ('))return [];
  if(sql.includes('FROM ucode WHERE')) {
   if(sql.includes('DELETE')){codes.delete(p.$k);return []}
   return found(codes,p.$k);
  }
  if(sql.includes('INTO ucode ('))codes.set(p.$k,{exp:p.$e,h:p.$h,n:0,uid:p.$u});
  else if(sql.includes('UPDATE ucode SET n'))codes.get(p.$k).n++;
  else if(sql.includes('INTO users ('))people.set(p.$u,{uid:p.$u,nick:p.$n,ts:p.$ts,chat:p.$c});
  else if(sql.includes('FROM users WHERE uid'))return found(people,p.$u);
  else if(sql.includes('INTO usess ('))sessions.set(p.$h,{exp:p.$e,uid:p.$u});
  else if(sql.includes('DELETE FROM usess'))sessions.delete(p.$h);
  else if(sql.includes('FROM usess WHERE'))return found(sessions,p.$h);
  else if(sql.includes('INTO uauth ('))ways.set(p.$k,{uid:p.$u});
  else if(sql.includes('DELETE FROM uauth'))ways.delete(p.$k);
  else if(sql.includes('FROM uauth WHERE'))return found(ways,p.$k);
  else if(sql.includes('SELECT k, uid FROM uauth'))return [...ways].map(([k,row])=>({k,...row}));
  else throw Error('Unsupported mock query '+sql);
  return [];
 }
 const adapters={
  q,Date:{now:()=>now},crypto:require('node:crypto'),salt:'isolated-test',u8:String,u64:Number,num:Number,
  cfgGet:async()=>'',smtpPass:async()=>'dummy',limit:async()=>({cnt:0}),ipOf:()=>'fixture',
  sendMail:async(to,subject,text)=>{
   if(fail)return false;
   const code=text.match(/\b[0-9]{6}\b/)?.[0];assert.ok(code);mail.push({to,code});return true
  },
  NEED:{need:'captcha'},passOk:p=>p==='fixture',reply:(status,data)=>({status,...data}),
  parse:x=>x,fetch:()=>{throw Error('Network calls forbidden')}
 };
 const body=[
  slice('const clean = '),slice('const Hs = '),slice('const same = '),
  slice('const EMAIL_RE = ','let mailer = '),
  slice('async function isBanned(', 'async function userByChat('),
  slice('async function codeSender()','const AV = '),
  'return {userOf,handle:async(a,event)=>{const origin="fixture",method="POST",hd={};',
  routes,'}}'
 ].join('\n');
 const api=new Function(...Object.keys(adapters),body)(...Object.values(adapters));
 const request=email=>api.handle('elogin',{email,pass:'fixture'});
 const confirm=(email,code)=>api.handle('echeck',{email,code});
 const account=(token,op,extra={})=>api.handle('u',{token,op,...extra});
 async function login(email) {
  const prior=mail.length;
  assert.equal((await request(email)).ok,true);
  assert.equal(mail.length,prior+1);
  assert.equal(mail.at(-1).to,email.toLowerCase().trim());
  const r=await confirm(email,mail.at(-1).code);
  assert.equal(r.st,'ok');
  assert.match(r.token,/^[A-Za-z0-9_-]{43}$/);
  const {uid}=await api.userOf(r.token);
  return {uid,token:r.token}
 }
 return {request,confirm,account,login,mail,people,codes,api,tick:ms=>{now+=ms},setFail:value=>{fail=value}}
}
const first='alpha@example.com',other='bravo@example.net',backup='backup@example.org';
test('Two authors retain independent identities across sign-out, new sessions and expiry',async()=>{
 const f=fixture(),a=await f.login('  ALPHA@EXAMPLE.COM  '),b=await f.login(other);
 assert.notEqual(a.uid,b.uid);assert.notEqual(a.token,b.token);
 assert.equal((await f.account(a.token,'out')).ok,true);
 assert.equal((await f.account(a.token,'ways')).status,401);
 const a2=await f.login(first);
 assert.equal(a.uid,a2.uid);assert.notEqual(a.token,a2.token);
 assert.equal((await f.api.userOf(b.token)).uid,b.uid);
 f.tick(31*86400000);
 assert.equal((await f.account(a2.token,'ways')).status,401);
 assert.equal((await f.login(other)).uid,b.uid);
 assert.equal(f.people.size,2)
});
test('Linking a backup, restoring ownership, removing the original address and preserving the last method',async()=>{
 const f=fixture(),a=await f.login(first),b=await f.login(other);
 const run=(op,args)=>f.account(a.token,op,args);
 const original=(await run('ways')).keys[0];
 assert.equal(original.t,'e');assert.notEqual(original.m,first);
 assert.equal((await run('unlink',{id:original.id})).status,400);
 assert.equal((await run('linkemail',{email:other})).status,400);
 assert.equal((await run('linkemail',{email:backup})).ok,true);
 const code=f.mail.at(-1).code;
 assert.equal((await run('linkemail2',{email:backup,code})).ok,true);
 assert.equal((await run('ways')).keys.length,2);
 assert.equal((await run('linkemail',{email:'third@example.com'})).status,400);
 assert.equal((await run('unlink',{id:original.id})).ok,true);
 const restored=await f.login(backup);
 assert.equal(restored.uid,a.uid);
 const remaining=await f.account(restored.token,'ways');
 assert.equal(remaining.keys.length,1);
 assert.equal((await run('unlink',{id:remaining.keys[0].id})).status,400);
 assert.equal((await f.api.userOf(b.token)).uid,b.uid);
 assert.equal(f.people.size,2)
});
test('Expired and consumed codes cannot restore access, delivery failure creates no account',async()=>{
 const f=fixture();
 assert.equal((await f.api.handle('elogin',{email:first})).status,401);
 assert.equal((await f.request('invalid')).status,400);
 f.setFail(true);assert.equal((await f.request(first)).status,502);
 assert.equal(f.mail.length,0);assert.equal(f.people.size,0);
 f.setFail(false);assert.equal((await f.request(other)).ok,true);
 const code=f.mail.at(-1).code;
 assert.equal((await f.request(other)).status,429);
 f.tick(601000);
 assert.equal((await f.confirm(other,code)).status,400);
 assert.equal(f.people.size,0);
 await f.login(other);
 assert.equal((await f.confirm(other,f.mail.at(-1).code)).status,400);
 assert.equal(f.people.size,1)
});

