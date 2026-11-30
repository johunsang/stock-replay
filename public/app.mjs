import {amountLabel,installAmount,numericValue} from './amount.mjs';
import {initPortfolio,openPortfolio,addComparison} from './portfolio-ui.mjs';
import {attachReplay} from './replay.mjs';
import {rules,fields} from './engine.mjs';
const $=id=>document.getElementById(id);
const el=(tag,text)=>Object.assign(document.createElement(tag),{textContent:text??''});
const pct=x=>(x*100).toFixed(2)+'%';
const num=x=>x.toLocaleString('ko-KR',{maximumFractionDigits:2});
const money=amountLabel;
const presets={balanced:{keys:['trend','momentum','volume'],n:20,filters:[]},break:{keys:['breakout'],n:20,filters:[{left:'vol',op:'>',right:'vavg',mult:1.5}]},revert:{keys:['band','rsi'],n:14,filters:[]},swing:{keys:['momentum','trend'],n:10,filters:[{left:'close',op:'>',right:'prev',mult:1.01}]}};
const numbers=['n','capital','weight','fee','tax','slip','train','stop','take','maxDays'];
const allControls=[...numbers,'join','mode','goal','start','end'];
let stocks={}, archive, resultCfg, lastReport, requestId=0, bookKey=localStorage.getItem('replay.book')||'';
function option(parent,value,label){ const o=el('option',label); o.value=value;parent.append(o); }
for (const [key,[title,help]] of Object.entries(rules)){
  const l=el('label');const input=el('input');input.type='checkbox';input.value=key;
  l.append(input,el('span',title));l.title=help;$('methods').append(l);
  $('methodHelp').append(el('p',title+' · '+help));
}
function filters(){return [...$('filters').children].map(row=>({left:row.children[0].value,op:row.children[1].value,right:row.children[2].value,mult:row.children[3].valueAsNumber,side:row.children[5].value}));}
function addFilter(f={left:'close',right:'sma',op:'>',mult:1}){
  if ($('filters').children.length>=4)return;
  const row=el('div');row.className='filterrow';
  for(const k of ['left','op','right']){
    const s=el('select');s.setAttribute('aria-label',({left:'왼쪽 주식값',right:'오른쪽 주식값',op:'비교 연산자'})[k]);
    for(const [v,t] of Object.entries(k==='op'?{'>':'>','<':'<'}:fields))option(s,v,t);
    s.value=f[k];row.append(s);
  }
  const x=el('input');Object.assign(x,{type:'number',min:'.001',max:'100',step:'.001',value:f.mult,required:true});x.setAttribute('aria-label','오른쪽 값에 곱할 배수');row.append(x);
  const remove=el('button','삭제'); remove.type='button';remove.onclick=()=>{row.remove();$('preset').value='custom';dirty()};row.append(remove);
  const side=el('select');option(side,'entry','매수 필터');option(side,'exit','매도 신호');side.value=f.side||'entry';side.setAttribute('aria-label','진입 또는 청산 조건');row.append(side);
  $('filters').append(row);
}
function setFormula(f){
  for(const box of $('methods').querySelectorAll('input'))box.checked=f.keys.includes(box.value);
  $('n').value=f.n;$('filters').replaceChildren();(f.filters||[]).forEach(addFilter);
  $('customFilters').open=!!f.filters?.length;
}
function chooseSymbol(reset=true){
  const st=stocks[$('symbol').value];
  if(!st){$('coverage').textContent='검색 결과 없음';return;}
  for(const id of ['start','end']){$(id).min=st.start||'';$(id).max=st.end||'';}
  if(reset){$('start').value=st.start||'';$('end').value=st.end||'';}
  $('coverage').textContent=(st.count?st.start+' ~ '+st.end+' · '+num(st.count)+'거래일':'거래 가능한 일봉 없음')+(st.currency==='KRW' && st.seen<archive.end?' · 기준일 명단에서 빠진 종목':'');
}
function populate(preferred){
  const market=$('market').value, query=$('query').value.trim().toLowerCase();
  const list=Object.entries(stocks).filter(([code,s])=>s.market===market && (code+' '+s.name).toLowerCase().includes(query))
    .sort((a,b)=>a[1].name.localeCompare(b[1].name,'ko'));
  $('symbol').replaceChildren();
  for(const [k,s] of list)option($('symbol'),k,s.name+' · '+k);
  const key=preferred || ({KOSPI:'005930',KOSDAQ:'196170',US:'AAPL'})[market];
  if(list.some(([k])=>k===key))$('symbol').value=key;
  chooseSymbol();
}
function config(){
  const c={symbol:$('symbol').value,keys:[...$('methods').querySelectorAll(':checked')].map(x=>x.value),filters:filters()};
  for(const id of allControls)c[id]=numbers.includes(id)?numericValue($(id)):$(id).value;
  return c;
}
installAmount($('capital'),()=>$('market').value==='US'?'USD':'KRW');
function apply(c){
  $('market').value=stocks[c.symbol].market;$('query').value='';populate(c.symbol);
  setFormula(c);for(const id of allControls)$(id).value=c[id];$('capital').syncAmount();$('n').max=c.mode==='fixed'?240:120;
  $('preset').value='custom';
}
let timer=0, lastSent=0, pending=0, lastRendered=0;
const dayMs=86400000;
const hero=document.querySelector('.intro');
hero.addEventListener('pointermove',e=>{if(e.pointerType==='mouse'){const box=hero.getBoundingClientRect();hero.style.setProperty('--drift',(7*((e.clientX-box.left)/box.width-.5))+'px');}});
hero.addEventListener('pointerleave',()=>hero.style.removeProperty('--drift'));
function pulse(button){
 if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
 const box=button.getBoundingClientRect(), x=box.left+box.width/2,y=box.top+box.height/2;
 for(let i=0;i<8;i++){
  const spark=el('i');spark.className='arcSpark';spark.setAttribute('aria-hidden','true');
  const angle=i*Math.PI/4; spark.style.left=x+'px';spark.style.top=y+'px';
  document.body.append(spark);
  const animation=spark.animate([{opacity:1,transform:'scale(1)'},{opacity:0,transform:'translate('+Math.cos(angle)*42+'px,'+Math.sin(angle)*27+'px) scale(.35)'}],{duration:420,easing:'ease-out'});
  animation.onfinish=()=>spark.remove();
 }
}
$('deck').addEventListener('click',e=>{const b=e.target.closest('button');if(b)pulse(b);});
function state(msg,busy=false){$('liveState').textContent=msg;$('liveState').dataset.busy=busy;}
function deck(){
 const st=stocks[$('symbol').value];if(!st?.start)return;
 const from=Date.parse(st.start),span=Math.max(1,Math.round((Date.parse(st.end)-from)/dayMs));
 for(const [slider,k] of [['fromSlider','start'],['toSlider','end']]){
   $(slider).max=span;$(slider).value=Math.round((Date.parse($(k).value)-from)/dayMs);
 }
 $('rangeTrack').style.left=100*$('fromSlider').value/span+'%';$('rangeTrack').style.right=(100-100*$('toSlider').value/span)+'%';
 $('rangeText').textContent=$('start').value+' ~ '+$('end').value;
 for(const [slider,id,out,suffix] of [['lookDial','n','nOut','일'],['weightDial','weight','weightOut','%'],['stopDial','stop','stopOut','%']]){
   const ctrl=$(slider);if(id==='n')ctrl.max=$('mode').value==='fixed'?240:120;
   ctrl.value=$(id).value;$(out).textContent=id==='stop' && +ctrl.value===0?'해제':ctrl.value+suffix;
   ctrl.style.setProperty('--fill',100*(ctrl.value-ctrl.min)/(ctrl.max-ctrl.min)+'%');
 }
 for(const b of document.querySelectorAll('[data-preset]'))b.setAttribute('aria-pressed',String(b.dataset.preset===$('preset').value));
}
function schedule(){
 clearTimeout(timer);if(pending)return;
 timer=setTimeout(()=>{if($('config').checkValidity())run();else{state('입력값 확인');$('status').textContent='날짜와 숫자 입력 범위를 확인하세요.';}},Math.max(180,700-(performance.now()-lastSent)));
}
function dirty(){
 requestId++;$('save').disabled=true;deck();state('조건 반영 중',true);
 $('status').textContent='변경한 조건을 비교하고 있습니다.';schedule();
}
for(const [slider,k] of [['fromSlider','start'],['toSlider','end']]){
 $(slider).oninput=()=>{
  const st=stocks[$('symbol').value];if(!st?.start)return;
  const value=k==='start'?Math.min(+$(slider).value,+$('toSlider').value-1):Math.max(+$(slider).value,+$('fromSlider').value+1);
  $(k).value=new Date(Date.parse(st.start)+Math.max(0,Math.min(+$(slider).max,value))*dayMs).toISOString().slice(0,10);dirty();
 };
}
for(const [slider,k] of [['lookDial','n'],['weightDial','weight'],['stopDial','stop']]){
 $(slider).oninput=()=>{$(k).value=$(slider).value;if(k==='n')$('preset').value='custom';dirty();};
}
for(const b of document.querySelectorAll('[data-years]')){
 b.onclick=()=>{const st=stocks[$('symbol').value];if(!st?.start)return;
  const end=new Date(st.end+'T00:00:00Z'),from=new Date(end);from.setUTCFullYear(from.getUTCFullYear()-Number(b.dataset.years));from.setUTCDate(from.getUTCDate()+1);
  $('start').value=new Date(Math.max(Date.parse(st.start),from.getTime())).toISOString().slice(0,10);$('end').value=st.end;dirty();};
}
for(const b of document.querySelectorAll('[data-preset]'))b.onclick=()=>{$('preset').value=b.dataset.preset;setFormula(presets[b.dataset.preset]);dirty();};

function title(f){return f.keys.map(k=>rules[k][0]).join(f.join==='all'?' ∧ ':' ∨ ')+' · '+f.n+'일';}
let hudFrame=0,hudNumber=0;
function hud(r){
 cancelAnimationFrame(hudFrame);const begin=performance.now(),from=hudNumber,to=r.valid.ret;
 $('hudFormula').textContent=title(r.best);
 const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
 function draw(now){
   const t=reduced?1:Math.min(1,(now-begin)/360);
   hudNumber=from+(to-from)*(1-(1-t)**3);
   $('hudRet').textContent=(hudNumber>0?'+':'')+pct(hudNumber);
   $('hudRet').dataset.loss=hudNumber<0;
   if(t<1)hudFrame=requestAnimationFrame(draw);
 }
 hudFrame=requestAnimationFrame(draw);
}
function tr(parent,values){const row=el('tr');for(const v of values)row.append(el('td',v));parent.append(row);}
function chart(r,c){
  const svg=$('chart');svg.replaceChildren();
  const draw=(name,attrs,text)=>{const e=document.createElementNS('http://www.w3.org/2000/svg',name);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);if(text)e.textContent=text;svg.append(e);return e;};
  const series=[r.valid.curve,r.hold.curve].map(arr=>[0,...arr.map(x=>100*(x/c.capital-1))]);
  let lo=Math.min(0,...series.flat()),hi=Math.max(1,...series.flat());const pad=Math.max(1,(hi-lo)*.07);lo-=pad;hi+=pad;
  const X=i=>55+650*i/(series[0].length-1),Y=v=>208-188*(v-lo)/(hi-lo);
  for(let i=0;i<5;i++){const v=lo+(hi-lo)*i/4;draw('line',{x1:55,y1:Y(v),x2:705,y2:Y(v),stroke:'#38314b'});draw('text',{x:49,y:Y(v)+4,'text-anchor':'end',fill:'#bcafce','font-size':12},v.toFixed(0)+'%');}
  for(const j of [1,0])draw('polyline',{points:series[j].map((v,i)=>X(i).toFixed(1)+','+Y(v).toFixed(1)).join(' '),fill:'none',stroke:j?'#f3ae72':'#61f3bc','stroke-width':j?2:3,'stroke-linejoin':'round'});
  for(const [i,day,anchor] of [[0,r.dates[0],'start'],[series[0].length-1,r.dates.at(-1),'end']])draw('text',{x:X(i),y:237,'text-anchor':anchor,fill:'#bcafce','font-size':13},day);
  attachReplay(svg,r,c,X,Y,series,x=>money(x,stocks[c.symbol].currency));
}
function render(r,c){
  const st=stocks[c.symbol];hud(r);$('reportTitle').textContent=st.name+' 검증 리포트';
  $('formulaText').textContent=title(r.best);
  const describe=f=>fields[f.left]+' '+f.op+' '+fields[f.right]+' × '+f.mult;
  const parts=r.best.keys.map(k=>rules[k][1].replaceAll('N일',r.best.n+'일').replace('이동평균 위면',r.best.n+'일 이동평균 위면'));
  const extra=(c.filters||[]).map(f=>(f.side==='exit'?'추가 매도':'매수 필터')+' '+describe(f));
  const risk=[c.stop?'손절 '+c.stop+'%':'',c.take?'익절 '+c.take+'%':'',c.maxDays?'최대 '+c.maxDays+'거래일':''].filter(Boolean);
  $('singleExplanation').textContent=parts.join('. ')+'. '+(parts.length>1?(r.best.join==='all'?'각 방향의 신호가 모두 맞을 때':'각 방향의 신호가 하나라도 맞을 때')+' 거래합니다. ':'')+[...extra,...risk].join(' · ')+' 종가 신호는 다음 거래 가능한 날 시가에 체결합니다.';
  $('validation').textContent='별도 검증 '+r.dates[0]+' ~ '+r.dates.at(-1)+' · '+r.dates.length+'거래일';
  $('ret').textContent=pct(r.valid.ret);$('holdret').textContent=pct(r.hold.ret);$('dd').textContent=pct(-r.valid.mdd);$('sharpe').textContent=r.valid.sharpe.toFixed(2);
  const panel=document.querySelector('.results');panel.classList.remove('reveal');requestAnimationFrame(()=>panel.classList.add('reveal'));
  chart(r,c);$('chartInfo').textContent='시작 '+money(c.capital,st.currency)+' → 최종 '+money(r.valid.cash,st.currency)+' · 단순 보유 대비 '+((r.valid.ret-r.hold.ret)*100).toFixed(2)+'%p';
  $('training').textContent='탐색 '+r.trainStart+' ~ '+r.trainEnd+' · 체결이 있는 후보를 우선하며, 상위 5개를 표시합니다.';
  $('candidateCount').textContent=r.ranking.length+'개 비교';$('ranks').replaceChildren();
  for(const {f,fit} of r.ranking.slice(0,5))tr($('ranks'),[title(f),pct(fit.ret),pct(-fit.mdd),fit.sharpe.toFixed(2)]);
  $('tradeCount').textContent=r.valid.trades+'건';$('trades').replaceChildren();
  for(const t of r.valid.ledger)tr($('trades'),[t.day,t.side,num(t.size),money(t.price,st.currency),money(t.cost,st.currency)]);
  if(!r.valid.trades)tr($('trades'),['검증 기간 체결 없음','—','—','—','—']);
}
async function api(path,method='GET',body,key){
 const headers={};if(body)headers['content-type']='application/json';if(key)headers.authorization='Bearer '+key;
 const resp=await fetch(path,{method,headers,body:body?JSON.stringify(body):undefined});
 const value=await resp.json().catch(()=>({error:'서버 응답을 읽을 수 없습니다.'}));if(!resp.ok)throw Error(value.error||'요청 실패');return value;
}
async function run(event){
  event?.preventDefault();clearTimeout(timer);pending++;lastSent=performance.now();deck();state('계산 중',true);const id=++requestId, c=config();$('run').disabled=true;$('save').disabled=true;$('status').textContent='공식을 비교하고 있습니다…';
  try{const r=await api('/api/research','POST',c);if(id!==requestId){if(id>lastRendered && c.symbol===$('symbol').value){render(r,c);lastRendered=id;}return;}lastRendered=id;
    resultCfg=c;lastReport=r;render(r,c);$('save').disabled=false;$('status').textContent='현재 조건의 검증이 끝났습니다.';state('● 실시간 반영');}
  catch(e){if(id===requestId){$('status').textContent=e.message;state('조건 확인');$('validation').textContent='현재 조건 계산 실패 · '+e.message+' (이전 결과 표시)';}}
  finally{pending--;$('run').disabled=false;if(id!==requestId && lastRendered<requestId)schedule();}
}
function ask(heading,text,value='',action='확인'){
 $('boxTitle').textContent=heading;$('boxText').textContent=text;$('boxValue').value=value;$('boxOk').textContent=action;$('box').returnValue='';
 $('box').showModal();return new Promise(resolve=>$('box').addEventListener('close',()=>resolve($('box').returnValue==='ok'?$('boxValue').value.trim():null),{once:true}));
}
function newKey(){return [...crypto.getRandomValues(new Uint8Array(32))].map(n=>n.toString(16).padStart(2,'0')).join('');}
async function loadBook(list){
  list=list??(bookKey?await api('/api/notebook','GET',null,bookKey):[]);
  $('saved').replaceChildren();if(!list.length)$('saved').append(el('p','아직 저장한 공식이 없습니다.'));
  for(const item of list.sort((a,b)=>b.at.localeCompare(a.at))){
    const row=el('div');row.className='row';row.append(el('strong',item.name),el('small',(item.cfg.kind==='portfolio'?'포트폴리오':item.cfg.symbol)+' · '+item.at.slice(0,10)));
    const open=el('button','다시 실험');open.className='minor';open.onclick=()=>{if(item.cfg.kind==='portfolio'){openPortfolio(item.cfg);return;} $('tabSingle').click();apply(item.cfg);run();$('lab').scrollIntoView();};row.append(open);
    if(item.cfg.kind==='portfolio'){
     const compare=el('button','비교에 담기');compare.className='minor';compare.onclick=()=>{addComparison(item.name,item.cfg);document.querySelector('[data-section="pfCompare"]').click();};row.append(compare);
    }
    const endpoint=el('button','API 주소');endpoint.className='minor';endpoint.onclick=()=>ask('공식 실행 API','요청 헤더에 전용 읽기 키를 넣습니다. API 안내에서 발급하세요.',location.origin+'/api/v1/formulas/'+item.id+'/backtest');row.append(endpoint);$('saved').append(row);
  }
}
$('save').onclick=async()=>{
  const c={...structuredClone(resultCfg),...lastReport.best,start:lastReport.trainStart,mode:'fixed'};const name=await ask('공식 저장','선택된 공식과 실제 탐색·검증 기간을 고정해 저장합니다.',stocks[c.symbol].name+' '+title(lastReport.best),'저장');if(!name)return;
  try{if(!bookKey){bookKey=newKey();localStorage.setItem('replay.book',bookKey);}
    await api('/api/notebook','POST',{name,cfg:c},bookKey);await loadBook();$('status').textContent='내 공식함에 저장했습니다.';}
  catch(e){$('status').textContent=e.message;}
};
$('connect').onclick=async()=>{
  const key=await ask('보관함 연결','현재 키를 안전하게 보관하세요. 다른 기기에서 이 키를 입력하면 같은 공식함이 열립니다.',bookKey,'연결');
  if(!key)return;
  try{if(!/^[a-f0-9]{64}$/.test(key))throw Error('64자리 연결 키를 입력하세요.');
    const list=await api('/api/notebook','GET',null,key);if(!list.length && key!==bookKey)throw Error('저장된 공식이 있는 보관함 키를 확인하세요.');
    bookKey=key;localStorage.setItem('replay.book',key);await loadBook(list);}
  catch(e){$('saved').prepend(el('p',e.message));}
};
$('apiKey').onclick=async()=>{
  try{if(!bookKey)throw Error('먼저 실험 결과를 공식함에 저장하세요.');
    const {key}=await api('/api/notebook/key','POST',{},bookKey);
    await ask('읽기 전용 API 키','안전하게 복사해 보관하세요. 재발급하면 기존 키는 만료됩니다.',key);}
  catch(e){$('apiStatus').textContent=e.message;}
};
$('config').addEventListener('input',e=>{if(e.target.tagName!=='SELECT' && e.target.id!=='query')dirty();});
$('config').addEventListener('change',e=>{if(e.target.tagName==='SELECT')dirty();});
$('mode').onchange=()=>{$('n').max=$('mode').value==='fixed'?240:120;};
$('config').onsubmit=run;$('market').onchange=()=>{populate();$('capital').value=$('market').value==='US'?10000:10000000;$('capital').syncAmount();$('tax').value=$('market').value==='US'?0:.2;};
$('query').oninput=()=>{populate();dirty();};$('symbol').onchange=()=>chooseSymbol();
$('preset').onchange=()=>{if(presets[$('preset').value])setFormula(presets[$('preset').value]);};
$('addFilter').onclick=()=>{addFilter();dirty();};
for(const id of ['methods','n','join','filters'])$(id).addEventListener('input',()=>{$('preset').value='custom';});
try{
 const [kr,us]=await Promise.all(['/market/kr.json','/market/catalog.json'].map(url=>api(url)));
 if(!Object.keys(us).length)$('market').querySelector('option[value="US"]').disabled=true;
 archive=kr.info;stocks={...Object.fromEntries(Object.entries(us).map(([k,s])=>[k,{...s,market:'US'}])),...kr.stocks};
 $('asof').textContent='국내 '+archive.end;$('coverageAll').textContent='국내 '+num(archive.count)+'종목 · 유효 일봉 '+num(archive.bars)+'건 · '+archive.start+' ~ '+archive.end+'. 거래 불가·가격 누락 등 '+num(archive.skipped)+'행 제외. 신규 상장·자료 종료 종목은 기간이 짧습니다.';
 setFormula(presets.balanced);populate();
 initPortfolio(kr,{api,ask,single:()=>{if(!lastReport&&!pending)run();},save:async cfg=>{
   const name=await ask('포트폴리오 공식 저장','종목 범위와 순위, 금액, 매수·매도 규칙을 함께 저장합니다.','전일 종가 · 상위 '+cfg.slots+'종목','저장');
   if(!name)return;
   try{if(!bookKey){bookKey=newKey();localStorage.setItem('replay.book',bookKey);}
    await api('/api/notebook','POST',{name,cfg},bookKey);await loadBook();$('pfStatus').textContent='내 공식함에 저장했습니다.';}
   catch(e){$('pfStatus').textContent=e.message;}
 }});
 if(location.hash==='#lab'||location.hash==='#deck')$('tabSingle').click();
 await loadBook();
}catch(e){$('status').textContent=e.message;}
