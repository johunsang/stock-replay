const digits='영일이삼사오육칠팔구',small=['','십','백','천'],large=['','만','억','조','경'];
function groupText(n){
 let part='';
 for(let i=3;i>=0;i--){
  const digit=Math.floor(n/(10**i))%10;if(!digit)continue;
  part+=(digit===1&&i?'':digits[digit])+small[i];
 }
 return part;
}
function integerText(n){
 if(!n)return '영';
 let text='',i=0;
 while(n){const group=n%10000;if(group)text=(group===1&&i===1?'':groupText(group))+large[i]+(text?' ':'')+text;n=Math.floor(n/10000);i++;}
 return text;
}
export function amountWords(value,currency='KRW'){
 if(!Number.isFinite(value))return '';
 const scale=currency==='USD'?100:1,units=Math.round((Math.abs(value)+Number.EPSILON)*scale);
 if(!Number.isSafeInteger(units))return '';
 const sign=value<0&&units?'마이너스 ':'';
 const whole=Math.floor(units/scale),cents=units%scale;
 return sign+integerText(whole)+(currency==='USD'?' 달러':' 원')+(cents?' '+integerText(cents)+' 센트':'');
}
const formatter=new Intl.NumberFormat('ko-KR',{maximumFractionDigits:2});
export function amountLabel(n,currency='KRW'){
 const v=currency==='USD'?Math.round(n*100)/100:Math.round(n);
 return formatter.format(v)+(currency==='USD'?'달러':'원')+' ('+amountWords(v,currency)+')';
}
export function numericValue(input){
 if(!input.dataset.amount)return input.valueAsNumber;
 const s=input.value.replaceAll(',','');return /^-?\d+(?:\.\d*)?$/.test(s)?Number(s):NaN;
}
export function installAmount(input,currency=()=>'KRW',scale=1){
 if(input.dataset.amount)return;
 const formatted=node=>node.replace(/\B(?=(\d{3})+(?!\d))/g,',');
 input.dataset.amount='true';input.type='text';input.inputMode=input.step&&input.step!=='1'?'decimal':'numeric';
 const help=document.createElement('small');help.className='amountWords';input.after(help);
 function sync(){
  const before=input.value,raw=before.replaceAll(',',''),valid=/^\d+(?:\.\d*)?$/.test(raw);
  if(valid){
   const pos=input.selectionStart??before.length,beforeCount=before.slice(0,pos).replaceAll(',','').length;
   const [int,fraction]=raw.split('.');const next=formatted(int)+(fraction===undefined?'':'.'+fraction);
   if(next!==before){input.value=next;let j=0,count=0;while(j<next.length&&count<beforeCount){if(next[j++]!==',')count++;}input.setSelectionRange(j,j);}
  }
  const value=numericValue(input),step=Number(input.step)||1,min=input.min===''?0:Number(input.min);
  const bad=!valid||value<min||(input.max!==''&&value>Number(input.max))||Math.abs(value/step-Math.round(value/step))>1e-6;
  input.setCustomValidity(bad?'허용 범위 안에서 금액을 숫자로 입력하세요.':'');
  help.textContent=bad?'':amountWords(value*scale,currency());
 }
 input.syncAmount=sync;input.addEventListener('input',sync);sync();
}
