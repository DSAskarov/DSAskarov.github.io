/* Offline Russian reading aids. Pure normalization works with Node and browsers. */
(function(root){
"use strict";
const words="ноль один два три четыре пять шесть семь восемь девять десять одиннадцать двенадцать тринадцать четырнадцать пятнадцать шестнадцать семнадцать восемнадцать девятнадцать".split(" ");
const tens="_ _ двадцать тридцать сорок пятьдесят шестьдесят семьдесят восемьдесят девяносто".split(" ");
const hundreds="_ сто двести триста четыреста пятьсот шестьсот семьсот восемьсот девятьсот".split(" ");
const scales=["","тысяча тысячи тысяч","миллион миллиона миллионов","миллиард миллиарда миллиардов"];
function form(n){
 const d=n%10;
 return n%100>=11&&n%100<=14?2:d===1?0:d>1&&d<5?1:2
}
function number(n,female=false){
 if(!n)return words[0];
 const parts=[];
 for(let i=0;n;n=Math.floor(n/1000),i++){
  const group=n%1000;if(!group)continue;
  const bits=[],f=i===1||(!i&&female),rest=group%100,last=rest%10;
  if(group>=100)bits.push(hundreds[Math.floor(group/100)]);
  if(rest>=10&&rest<20)bits.push(words[rest]);
  else{
   if(rest>=20)bits.push(tens[Math.floor(rest/10)]);
   if(last)bits.push(f&&last===1?"одна":f&&last===2?"две":words[last])
  }
  if(i)bits.push(scales[i].split(" ")[form(group)]);
  parts.unshift(bits.join(" "))
 }
 return parts.join(" ")
}
const phrase=(n,forms,female=false)=>number(n,female)+" "+forms.split(" ")[form(n)];
const month="_ января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split(" ");
const ord="_ первого второго третьего четвёртого пятого шестого седьмого восьмого девятого десятого одиннадцатого двенадцатого тринадцатого четырнадцатого пятнадцатого шестнадцатого семнадцатого восемнадцатого девятнадцатого".split(" ");
const tensOrd="_ _ двадцатого тридцатого сорокового пятидесятого шестидесятого семидесятого восьмидесятого девяностого".split(" ");
const century="_ сотого двухсотого трёхсотого четырёхсотого пятисотого шестисотого семисотого восьмисотого девятисотого".split(" ");
function ordinal(n){
 if(n%100===0){
  if(n%1000===0)return n===2000?"двухтысячного":"тысячного";
  return (n>=1000?number(n-n%1000)+" ":"")+century[n/100%10]
 }
 const last=n%100<20?n%100:n%10||n%100;
 return (n>last?number(n-last)+" ":"")+(last<20?ord[last]:tensOrd[last/10])
}
function calendar(raw,ctx){
 const parts=raw.split(/[./-]/).map(Number);
 const [d,m,y]=raw.includes("-")?parts.reverse():parts;
 if(y<1000||y>2999||m<1||m>12||d<1||d>new Date(Date.UTC(y,m,0)).getUTCDate())return raw;
 const prep=ctx.toLowerCase().trim().split(/\s+/).pop();
 let day=ordinal(d);
 if(prep==="к"||prep==="ко")day=day.replace(/го$/,"му");
 else if(!["с","со","до","после","от","около","ранее","позднее","начало","конец","утром","днём","вечером","встреча","состоится","назначена","назначено","запуск","начнётся","будет","дата","сегодня","завтра","вчера"].includes(prep))
  day=day.replace(/третьего$/,"третье").replace(/ого$/,"ое");
 return [day,month[m],ordinal(y).replace(/^одна тысяча/,"тысяча"),"года"].join(" ")
}
function clock(raw){
 const [hr,min,sec]=raw.split(":").map(Number);
 if(hr>23||min>59||sec>59)return raw;
 const pieces=[phrase(hr,"час часа часов")];
 if(min||sec!==undefined)pieces.push(phrase(min,"минута минуты минут",true));
 if(sec!==undefined)pieces.push(phrase(sec,"секунда секунды секунд",true));
 return pieces.join(" ")
}
const units={
 "₽":"рубль рубля рублей", "руб":"рубль рубля рублей", "коп":"копейка копейки копеек",
 "$":"доллар доллара долларов", "€":"евро евро евро", "%":"процент процента процентов",
 "км":"километр километра километров", "м":"метр метра метров", "см":"сантиметр сантиметра сантиметров", "мм":"миллиметр миллиметра миллиметров",
 "кг":"килограмм килограмма килограммов", "г":"грамм грамма граммов", "мг":"миллиграмм миллиграмма миллиграммов",
 "л":"литр литра литров", "мл":"миллилитр миллилитра миллилитров",
 "ч":"час часа часов", "мин":"минута минуты минут","сек":"секунда секунды секунд",
 "°c":"градус градуса градусов", "°с":"градус градуса градусов","км/ч":"километр километра километров",
 "м/с":"метр метра метров","м²":"квадратный-метр квадратных-метра квадратных-метров",
 "м³":"кубический-метр кубических-метра кубических-метров"
};
function measure(raw){
 const r=raw.replace(/\.$/,"").replace(/[ \u00a0\u202f]/g,"").toLowerCase();
 const found=/^([−-]?)(\d+)(?:[,.](\d+))?(.+)$/.exec(r);
 if(!found)return raw;
 const [,sign,v,fraction="",unit]=found;
 const forms=units[unit],n=Number(v);
 if(!forms||v.length>12||unit==="г"&&v.length===4&&n>=1000&&n<=2999)return raw;
 const prefix=sign?"минус ":"",suf=unit.startsWith("°")?" по Цельсию":unit==="км/ч"?" в час":unit==="м/с"?" в секунду":"";
 if(["руб","₽","$","€"].includes(unit)){
  if(fraction.length>2)return raw;
  const cents=Number(fraction.padEnd(2,"0")),rub=unit==="руб"||unit==="₽";
  return prefix+phrase(n,forms)+(cents?" "+phrase(cents,rub?"копейка копейки копеек":"цент цента центов",rub):"")
 }
 if(!fraction||!Number(fraction))return prefix+phrase(n,forms,["мин","сек","коп"].includes(unit)).replace("-"," ")+suf;
 const denom=["","десятая десятых десятых","сотая сотых сотых","тысячная тысячных тысячных"][fraction.length];
 if(!denom)return raw;
 const u=unit==="м²"?"квадратного метра":unit==="м³"?"кубического метра":forms.split(" ")[1];
 return prefix+phrase(n,"целая целых целых",true)+" "+phrase(Number(fraction),denom,true)+" "+u+suf
}
function normalize(input){
 const token=/(?<![\p{L}\d.,:/−-])(?:(\d{1,2}\.\d{1,2}\.\d{4}|\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})(?:[ \u00a0\u202f]*(?:г\.|года(?!\p{L})))?|(\d{1,2}:\d\d(?::\d\d)?)|[−-]?(?:\d{1,3}(?:[ \u00a0\u202f]\d{3}){1,3}|\d{1,12})(?:[,.]\d{1,3})?[ \u00a0\u202f]*(?:₽|%|(?:руб|коп|мин|сек)(?:\.(?=[ \t]+\p{Ll}|[,;]))?|\$|€|км\/ч|м\/с|км|мм|см|м²|м³|кг|мг|г|мл|л|ч|м|°[cс]))(?![\p{L}\d/]|[.:,-]\d)/giu;
 return input.split(/((?:https?:\/\/|www\.)[^\s]+)/gi).map((part,i)=>{
  if(i%2)return part;
  return part.replace(token,(raw,date,time,at,text)=>{
   if(!date)return time?clock(raw):measure(raw);
   const expanded=calendar(date,text.slice(Math.max(0,at-20),at));
   if(expanded===date)return raw;
   const period=raw.endsWith(".")&&/^\s*(?:$|\p{Lu})/u.test(text.slice(at+raw.length));
   return expanded+(period?".":"")
  })
   .replace(/(?<![\p{L}\d])т\.\s*е\./giu,"то есть")
   .replace(/(?<!\p{L})и\s+т\.\s*д\./giu,"и так далее")
   .replace(/(?<!\p{L})и\s+т\.\s*п\./giu,"и тому подобное")
   .replace(/(?<!\p{L})т\.\s*о\./giu,"таким образом")
   .replace(/(?<!\p{L})т\.\s*д\./giu,"так далее")
   .replace(/(?<!\p{L})т\.\s*к\./giu,"так как")
   .replace(/(?<!\p{L})т\.\s*п\./giu,"тому подобное")
 }).join("")
}
const accents={
 "замок":[["за́мок","крепость"],["замо́к","на двери"]],
 "мука":[["му́ка","страдание"],["мука́","для выпечки"]],
 "атлас":[["а́тлас","сборник карт"],["атла́с","ткань"]],
 "орган":[["о́рган","часть тела или учреждение"],["орга́н","музыкальный инструмент"]],
 "стоит":[["сто́ит","цена или совет"],["стои́т","в вертикальном положении"]],
 "плачу":[["пла́чу","слёзы"],["плачу́","оплата"]],
 "белки":[["бе́лки","зверьки"],["белки́","питательные вещества"]],
 "дорога":[["доро́га","путь"],["дорога́","ценна"]],
 "начала":[["нача́ла","основы"],["начала́","приступила"]],
 "потом":[["по́том","от слова «пот»"],["пото́м","позже"]],
 "города":[["го́рода","одного города"],["города́","несколько городов"]],
 "стрелки":[["стре́лки","на часах"],["стрелки́","спортсмены"]],
 "вина":[["ви́на","напитки"],["вина́","ответственность"]],
 "кружки":[["кру́жки","для чая"],["кружки́","секции по интересам"]],
 "числа":[["чи́сла","несколько чисел"],["числа́","одного числа"]],
 "пропасть":[["про́пасть","обрыв"],["пропа́сть","исчезнуть"]],
 "уже":[["у́же","меньше по ширине"],["уже́","к этому времени"]],
 "духи":[["ду́хи","призраки"],["духи́","аромат"]],
 "села":[["се́ла","присела"],["села́","из села"]]
};
function choices(text){
 const result=[];
 for(const m of text.matchAll(/(?:https?:\/\/|www\.)[^\s]+|[\p{L}\p{M}\d_]+/giu)){
  const word=m[0],key=word.toLowerCase();
  if(Object.hasOwn(accents,key))result.push({at:m.index,word,key,options:accents[key]})
 }
 return result
}
function choose(input,item,variant){
 if(input.slice(item.at,item.at+item.word.length)!==item.word)throw Error("Текст изменился. Обновите список.");
 const [stressed]=accents[item.key][variant],n=stressed.indexOf("\u0301");
 const i=item.at+n;
 return input.slice(0,i)+"\u0301"+input.slice(i)
}
const api=Object.freeze({normalize,choices,choose});
if(typeof module==="object"&&module.exports)module.exports=api;
else root.DSARussianSpeech=api
})(globalThis);
