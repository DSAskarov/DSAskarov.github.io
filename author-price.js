/* Quotation only. Inputs in rubles, all amounts returned as integer kopecks.
   No charges, payouts or provider fees. The backend must price every real order. */
(function(root){
  "use strict";
  const limit=10000000;
  function kopecks(value){
    const m=/^(\d{1,6})(?:[.,](\d{1,2}))?$/.exec(String(value).trim());
    if(!m)return null;
    const n=Number(m[1])*100+Number((m[2]||"").padEnd(2,"0"));
    return n<=limit?n:null;
  }
  function money(n){return (n/100).toLocaleString("ru-RU",{minimumFractionDigits:2,maximumFractionDigits:2})+" ₽"}
  function quote({amount,mode="external",base=null,intermediate=0}={}){
    const invalid=error=>({valid:false,error}),input=kopecks(amount),derived=base!==null,min=derived?kopecks(base):0;
    if(input===null)return invalid("Введите сумму от 0 до 100 000 ₽ с точностью до копейки.");
    if(min===null||!["net","external"].includes(mode)||!Number.isInteger(intermediate)||intermediate<0||intermediate>100||(!derived&&intermediate))return invalid("Проверьте основу и число участников.");
    const tenth=g=>Math.floor((g+5)/10);
    let total=input,platform=0,original=0,pool=0;
    if(mode==="net"){
      const units=1+Number(derived)+Number(intermediate>0);
      // A rounded share can jump by 1 kop. Search around the exact rational
      // price to ensure a sum-preserving split and the requested proceeds.
      const ideal=input*10,den=10-units,near=Math.floor(ideal/den);
      let distance=Infinity;
      for(let g=Math.max(min,near-4);g<=Math.min(limit,near+4);g++){
        const d=Math.abs(den*g-ideal);
        if(g-units*tenth(g)===input&&d<distance){total=g;distance=d}
      }
      if(!Number.isFinite(distance))return invalid(near<min?"Цена для покупателя должна быть не ниже "+money(min)+".":"Цена для покупателя не должна превышать 100 000 ₽.");
      platform=tenth(total);original=derived?platform:0;pool=intermediate?platform:0;
    }
    if(total<min)return invalid("Цена для покупателя должна быть не ниже "+money(min)+".");
    const shares=Array.from({length:intermediate},(_,i)=>Math.floor(pool/intermediate)+Number(i<pool%intermediate));
    return {valid:true,error:"",mode,total,net:input,platform,original,pool,shares};
  }
  root.DSAPrice=Object.freeze({quote,money,kopecks});
})(typeof window==="undefined"?globalThis:window);
