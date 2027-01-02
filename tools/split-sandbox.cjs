"use strict";
// Offline test adapter only. No HTTP, no keys, no account lookup or settlement.
const assert=require("node:assert/strict");
const money=n=>({value:(n/100).toFixed(2),currency:"RUB"});
const positive=n=>Number.isSafeInteger(n)&&n>=1&&n<=10000000;
function sale(model,s,id){
 const d=s.contracts.find(d=>d.id===id);
 assert(d&&d.status==="agreed"&&d.parts.every(x=>d.yes.includes(x.uid)));
 assert.equal(model.price(d.pid),d.total);
 assert.equal(d.platform,Math.round(d.total/10));
 return {type:"sale",id,total:d.total,fee:d.platform,parts:d.parts.map(({uid,amount})=>({uid,amount}))}
}
function donation(model,uid,total){
 assert(positive(total)&&total>=100);
 const profile=model.summary(uid);
 assert(!profile.blocked&&profile.projects.some(x=>!x.blocked));
 const fee=Math.round(total*profile.fee/100);
 return {type:"tip",total,fee,parts:[{uid,amount:total-fee}]}
}
function draft(order,merchants){
 const {total,fee,parts}=order;
 assert(positive(total)&&Number.isSafeInteger(fee)&&fee>=0&&fee<total&&parts.length>0);
 assert.equal(parts.reduce((a,x)=>a+x.amount,fee),total);
 const used=new Set();let charged=0,net=0;
 const transfers=parts.map(({uid,amount})=>{
  const account_id=merchants.get(uid);
  assert(positive(amount)&&typeof account_id==="string"&&/^[1-9][0-9]{0,15}$/.test(account_id)&&!used.has(account_id));
  used.add(account_id);net+=amount;
  const target=Math.round(fee*net/(total-fee)),share=target-charged;
  charged=target;
  return {account_id,amount:money(amount+share),platform_fee_amount:money(share)}
 });
 assert.equal(charged,fee);
 return {amount:money(total),transfers}
}
function reconcile(expected,verified){
 // Caller must supply a server-side provider response. Live payments rejected.
 const p=verified,req=expected.draft;
 assert(p&&p.test===true&&p.id===expected.providerId&&p.metadata?.order===expected.order);
 assert.equal(p.status,"succeeded");assert.equal(p.paid,true);
 assert.deepEqual(p.amount,req.amount);assert.equal(p.transfers.length,req.transfers.length);
 for(const t of req.transfers){
  const found=p.transfers.find(r=>r.account_id===t.account_id);
  assert(found&&found.status==="succeeded");
  assert.deepEqual(found.amount,t.amount);assert.deepEqual(found.platform_fee_amount,t.platform_fee_amount)
 }
 return {id:p.id,order:expected.order,status:"matched-test"}
}
function refundPlan(confirmed,draft){
 assert(confirmed?.status==="matched-test"&&confirmed.id);
 return {payment_id:confirmed.id,amount:structuredClone(draft.amount),sources:structuredClone(draft.transfers)}
}
module.exports={sale,donation,draft,reconcile,refundPlan};
