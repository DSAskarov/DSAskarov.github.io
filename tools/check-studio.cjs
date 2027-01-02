/* node tools/check-studio.cjs — isolated model tests, no network or production data. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const test = require('node:test');
const src = fs.readFileSync(process.env.STUDIO_SOURCE || path.join(__dirname, '../server/api/index.js'), 'utf8');
const start = src.indexOf('const studioKey=');
const end = src.indexOf('async function studioAPI(', start);
assert.ok(start !== -1 && end > start, 'studio model section not found');
const day = 86400000;
const jan = Date.parse('2027-01-31T12:00:00+03:00');
const feb = Date.parse('2027-02-28T12:00:00+03:00');
const july = Date.parse('2027-07-31T12:00:00+03:00');
const users = Array.from({length: 16}, (_, i) => ({uid:'u'+i, nick:'Artist'+i}));
async function setup() {
  let seq=0, raw='', now=jan;
  const sandbox = {
    clean:(v,n)=>String(v??'').trim().slice(0,n), BAD:/^bad$/i, RESV:/^admin$/i, LINK:/https?:/i,
    crypto:{randomBytes:n=>Buffer.alloc(n,++seq)}, u8:x=>x,
    q:async (sql,p)=>{ if ((!raw && !p.$old) || raw===p.$old) raw=p.$v; },
    cfgGet:async ()=>raw
  };
  const api = new Function(...Object.keys(sandbox), src.slice(start,end)+'\nreturn {studioModel,studioRead,studioCommit,studioMonths};')(...Object.values(sandbox));
  const {s}=await api.studioRead();
  const model=()=>api.studioModel(s,users,now);
  const act=(i,b)=>model().act({version:s.version,...b},users[i].uid,false);
  const mod=b=>model().act({version:s.version,...b},null,true);
  const show=i=>model().summary(users[i].uid);
  const read=i=>model().read(users[i].uid,false);
  function claim(i,kind='work',pid='p'+i,role='Автор',parent='') {
    const url=kind==='channel'?'https://t.me/artist'+i:kind==='support'?'https://boosty.to/artist'+i:'https://example.org/release/'+pid;
    act(i,{action:'claim',kind,url,pid,role,parent,note:'Моя работа и ссылка на публикацию'});
    return s.claims.at(-1).id;
  }
  const review=(id,status='verified')=>mod({action:'review',id,status});
  const work=(...args)=>{const id=claim(args[0],'work',...args.slice(1));review(id);return id};
  const benefit=(i,months,founder=false)=>mod({action:'benefit',nick:users[i].nick,months,founder});
  return {api,s,act,mod,show,read,claim,review,work,benefit,time:t=>{now=t}};
}
test('Первые десять подтверждённых авторов, один номер на человека, полгода и бессрочный значок',async()=>{
  const a=await setup();
  a.work(0);a.work(0,'second');
  for(let i=1;i<=10;i++)a.work(i);
  assert.deepEqual(a.s.founders.map(x=>x.number),[1,2,3,4,5,6,7,8,9,10]);
  assert.equal(a.show(10).number,undefined);
  assert.equal(a.show(0).until,july);
  a.time(july-1);assert.equal(a.show(0).fee,0);
  a.time(july);assert.equal(a.show(0).fee,1);assert.equal(a.show(0).number,1);
});
test('Резерв занимает одно место без значка до проверки работы. Можно освободить резерв',async()=>{
  const a=await setup();
  a.benefit(12,0,true);a.benefit(12,0,true);
  assert.equal(a.s.reserved.length,1);assert.equal(a.show(12).number,undefined);
  a.mod({action:'unreserve',nick:'Artist12'});assert.equal(a.s.reserved.length,0);
  a.benefit(11,0,true);
  for(let i=0;i<10;i++)a.work(i);
  assert.equal(a.show(9).number,undefined);assert.equal(a.s.founders.length,9);
  a.work(11);assert.equal(a.show(11).number,10);assert.equal(a.s.reserved.length,0);
  assert.throws(()=>a.benefit(12,0,true),e=>e.authorStatus===400);
});
test('Ручная льгота по календарным месяцам, продление и истечение',async()=>{
  const a=await setup();
  a.benefit(3,1);assert.equal(a.show(3).until,feb);assert.equal(a.show(3).fee,0);
  a.time(feb-day);a.benefit(3,2);
  const later=a.show(3).until;
  assert.ok(later>feb);a.time(feb);assert.equal(a.show(3).fee,0);
  a.time(later);assert.equal(a.show(3).fee,1);assert.equal(a.show(3).number,undefined);
  assert.throws(()=>a.benefit(3,37),e=>e.authorStatus===400);
});
test('В профиль попадают только проверенные каналы, проекты и ссылки поддержки',async()=>{
  const a=await setup();
  const chan=a.claim(0,'channel'),support=a.claim(0,'support'),work=a.claim(0);
  assert.equal(a.show(0).channel,undefined);assert.equal(a.show(0).support,undefined);
  assert.deepEqual(a.show(0).projects,[]);
  a.review(chan);a.review(support);assert.equal(a.show(0).support,undefined);
  a.review(work);
  assert.equal(a.show(0).channel,'https://t.me/artist0');assert.equal(a.show(0).support,'https://boosty.to/artist0');
  assert.equal(a.show(0).projects[0].pid,'p0');
  for(const key of ['code','note','uid','claims'])assert.equal(a.show(0)[key],undefined);
  a.time(jan+91*day);assert.equal(a.show(0).channel,undefined);assert.equal(a.show(0).support,undefined);
  assert.equal(a.show(0).projects.length,1);
});
test('Команда видна после принятия приглашения, отказ и выход сохраняют выбор автора',async()=>{
  const a=await setup();a.act(0,{action:'create',name:'Север'});
  const id=a.read(0).studios[0].id;
  const invite=()=>a.act(0,{action:'invite',id,nick:'Artist1'});
  assert.throws(()=>a.act(1,{action:'join',id}));
  invite();assert.equal(a.show(1).teams.length,0);assert.equal(a.read(1).studios[0].invited,true);
  a.act(1,{action:'decline',id});assert.equal(a.read(1).studios.length,0);
  invite();a.act(1,{action:'join',id});assert.deepEqual(a.show(0).teams[0].members,['Artist0','Artist1']);
  a.act(1,{action:'leave',id});assert.equal(a.show(1).teams.length,0);
});
test('Доработка, 100 ₽ → 125 ₽, отказ, согласование всех участников и спор',async()=>{
  const a=await setup(),original=a.work(0,'p01');
  a.work(1,'p02','Доработка','p01');a.review(a.claim(0,'support'));
  const propose=()=>a.act(1,{action:'propose',pid:'p02',net:10000,parts:[{nick:'Artist0',pid:'p01',percent:10}]});
  assert.throws(()=>a.act(1,{action:'propose',pid:'p02',net:10000,parts:[]}));
  propose();
  let deal=a.read(0).deals[0];assert.equal(deal.status,'pending');
  assert.equal(deal.total,12500);assert.equal(deal.net,10000);assert.equal(deal.platform,1250);
  assert.equal(deal.parts.find(p=>p.nick==='Artist0').amount,1250);
  assert.equal(deal.parts.reduce((n,p)=>n+p.amount,deal.platform),deal.total);
  a.act(0,{action:'refuse',id:deal.id});assert.equal(a.read(1).deals[0].status,'refused');
  propose();deal=a.read(0).deals.find(d=>d.status==='pending');
  a.act(0,{action:'agree',id:deal.id});assert.equal(a.read(1).deals[0].status,'agreed');
  a.review(original,'disputed');
  assert.equal(a.read(1).deals[0].status,'blocked');assert.equal(a.show(0).support,undefined);
  assert.throws(propose);
});
test('Версия обновляется, устаревшие изменения не перезаписывают новые',async()=>{
  const a=await setup();a.work(0);await a.api.studioCommit('',a.s);
  const saved=await a.api.studioRead();assert.equal(saved.s.version,1);
  assert.throws(()=>a.act(1,{action:'create',name:'Город',version:0}),e=>e.authorStatus===409);
  await assert.rejects(a.api.studioCommit('',saved.s),e=>e.authorStatus===409);
  assert.equal((await a.api.studioRead()).s.version,1);
});
test('Временный ID, HTTPS с параметрами релиза, прежние ограничения канала и поддержки',async()=>{
  const a=await setup();
  const url='https://www.example.org/?release=v1.4&platform=linux#download';
  a.act(0,{action:'claim',kind:'work',pid:'t9ewx41',role:'Автор',url,note:'Релиз приложения'});
  const c=a.read(0).claims[0];
  assert.equal(c.url,url);a.review(c.id);
  a.work(1,'t10','Доработка','t9ewx41');
  assert.equal(a.show(1).projects[0].parent,'t9ewx41');
  assert.equal(a.show(1).projects[0].blocked,false);
  for(const [kind,url] of [['channel','https://t.me/artist0?foo=1'],['support','https://boosty.to/artist0#sub']]){
    assert.throws(()=>a.act(0,{action:'claim',kind,url}),e=>e.authorStatus===400);
  }
});
test('Основа обязательна, уникальна и проверяется повторно при модерации',async()=>{
  const a=await setup();
  for(const parent of ['', 'p02', 'bad id']){
    assert.throws(()=>a.claim(1,'work','p02','Доработка',parent),e=>e.authorStatus===400);
  }
  const c=a.claim(1,'work','p02','Доработка','p01');
  assert.throws(()=>a.review(c));
  const original=a.claim(0,'work','p01');
  assert.throws(()=>a.review(c));a.review(original);
  a.review(original,'disputed');assert.throws(()=>a.review(c));
  a.review(original);a.review(c);
  const replacement=a.claim(2,'work','p02','Автор');assert.throws(()=>a.review(replacement));
  assert.throws(()=>a.claim(3,'work','p01','Доработка','p02'));
});
test('Цепочка версий, обязательные голоса, участники только из своей цепочки и спор на основе',async()=>{
  const a=await setup();
  a.work(0,'a');const mid=a.work(1,'b','Доработка','a');
  a.work(2,'c','Доработка','b');a.work(3,'unrelated');a.work(4,'b','Перевод');
  a.review(a.claim(2,'support'));
  const part=(i,pid,percent=10)=>({nick:'Artist'+i,pid,percent});
  const root=part(0,'a'),middle=part(1,'b'),other=part(3,'unrelated'),contributor=part(4,'b',2);
  const propose=parts=>a.act(2,{action:'propose',pid:'c',net:10000,parts});
  for(const parts of [[other,middle],[root],[middle],[root,middle,other],[part(0,'a',9),middle]])assert.throws(()=>propose(parts));
  propose([root,middle,contributor]);
  const id=a.read(2).deals[0].id;
  for(const i of [0,4])a.act(i,{action:'agree',id});
  assert.equal(a.read(2).deals[0].status,'pending');
  a.act(1,{action:'agree',id});assert.equal(a.read(2).deals[0].status,'agreed');
  a.review(mid,'disputed');
  assert.equal(a.read(2).deals[0].status,'blocked');
  assert.equal(a.show(2).projects[0].blocked,true);
  assert.equal(a.show(2).support,undefined);
  assert.throws(()=>propose([root,middle]));
});
test('Разные версии одного автора объединяют согласие, спор замораживает и его собственную цепочку',async()=>{
  const a=await setup(),root=a.work(0,'a');
  a.work(0,'b','Доработка','a');
  a.act(0,{action:'propose',pid:'b',net:10000,parts:[]});
  assert.equal(a.read(0).deals[0].status,'agreed');
  a.work(1,'c','Доработка','b');
  const owner={nick:'Artist0',pid:'a',percent:20};
  assert.throws(()=>a.act(1,{action:'propose',pid:'c',net:10000,parts:[owner,{...owner,pid:'b'}]}));
  a.act(1,{action:'propose',pid:'c',net:10000,parts:[owner]});
  const id=a.read(1).deals[0].id;a.act(0,{action:'agree',id});
  assert.equal(a.read(1).deals[0].status,'agreed');
  a.review(root,'disputed');
  assert.ok(a.read(0).deals.every(d=>d.status==='blocked'));
});

test("Сверка распределения и полного возврата в изолированном контуре",async()=>{
 const split=require("./split-sandbox.cjs");
 const a=await setup();
 const orig=a.work(0,"o");a.work(1,"v","Доработка","o");
 const merchants=new Map([["u0","111"],["u1","222"]]);
 a.act(1,{action:"propose",pid:"v",net:10000,parts:[{nick:"Artist0",pid:"o",percent:10}]});
 const d=a.s.contracts[0],model=a.api.studioModel(a.s,users,jan);
 assert.throws(()=>split.sale(model,a.s,d.id));
 a.act(0,{action:"agree",id:d.id});
 const order=split.sale(model,a.s,d.id);
 assert.throws(()=>split.draft(order,new Map()));
 const draft=split.draft(order,merchants);
 assert.equal(draft.amount.value,"125.00");
 const sum=(k)=>draft.transfers.reduce((n,t)=>n+Math.round(Number(t[k].value)*100),0);
 assert.equal(sum("amount"),12500);assert.equal(sum("platform_fee_amount"),1250);
 assert.equal(split.donation(model,"u1",10000).fee,0);
 const after=a.api.studioModel(a.s,users,july);
 const tip=split.donation(after,"u1",10000);
 assert.deepEqual(tip.parts,[{uid:"u1",amount:9900}]);
 assert.equal(split.draft(tip,merchants).transfers[0].platform_fee_amount.value,"1.00");
 const receipt={providerId:"test-pay",order:"t1",draft};
 const p={id:"test-pay",test:true,metadata:{order:"t1"},paid:true,status:"succeeded",...structuredClone(draft)};
 p.transfers.forEach(x=>x.status="succeeded");
 for(const bad of [{status:"canceled"},{test:false},{paid:false},{transfers:[]},{metadata:{order:"t2"}}])assert.throws(()=>split.reconcile(receipt,{...p,...bad}));
 assert.equal(split.refundPlan(split.reconcile(receipt,p),draft).sources.length,2);
 p.transfers[0].amount.value="1.00";assert.throws(()=>split.reconcile(receipt,p));
 a.review(orig,"disputed");assert.throws(()=>split.sale(model,a.s,d.id));assert.throws(()=>split.donation(model,"u1",10000))
});
