import {initCatalog} from './catalog-ui.mjs';
import {amountLabel,amountWords,installAmount,numericValue} from './amount.mjs';
import {conditionsOf,measures,operators} from './buy-conditions.mjs';
const $=id=>document.getElementById(id);
const node=(tag,value)=>Object.assign(document.createElement(tag),{textContent:value??''});
const fmt=new Intl.NumberFormat('ko-KR',{maximumFractionDigits:0});
const won=v=>fmt.format(v)+'원';
const percent=v=>(v>0?'+':'')+(100*v).toFixed(2)+'%';
const keys=['slots','invest','capital','take','stop','days','fee','tax','slip'];
const input=k=>$('pf'+k[0].toUpperCase()+k.slice(1));
const selected=new Set(),excluded=new Set();
const presets={
 liquid:{minPrice:10000,maxPrice:0,minGain:-100,minRatio:0,minTurnover:0,rank:'turnover',slots:5,take:10,stop:0,days:0},
 surge:{minPrice:3000,maxPrice:0,minGain:3,minRatio:2,minTurnover:10,rank:'ratio',slots:3,take:12,stop:6,days:15},
 cross:{conditions:[{field:'gold5_20'}],exitConditions:[{field:'dead5_20'}],rank:'turnover',slots:5,take:0,stop:0,days:0},
 breakout:{conditions:[{field:'highBreak'},{field:'KOSPI2',op:'gt',value:0}],exitConditions:[{field:'below20'}],rank:'turnover',slots:5,take:0,stop:0,days:0},
 bands:{conditions:[{field:'bollDown'}],exitConditions:[{field:'above20'}],rank:'turnover',slots:3,take:0,stop:0,days:0},
 dip:{minPrice:5000,maxPrice:0,minGain:-100,minRatio:0,minTurnover:30,rank:'losers',slots:5,take:6,stop:4,days:10}
};
let stocks={}, hooks, report, finished, cursor=0, playing=false, frame=0, timer=0, generation=0, running=false;
let ready=false, wanted=false, lastFinish=null;
const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
const name=code=>stocks[code]?.name||code;
function config(){
 const c={kind:'portfolio',conditions:readRules('pf'),exitConditions:readRules('exit'),exitJoin:$('exitJoin').value,conditionJoin:$('pfJoin').value,symbols:[...selected],excluded:[...excluded],market:$('pfMarket').value,rank:$('pfRank').value,start:$('pfStart').value,end:$('pfEnd').value};
 for(const k of keys)c[k]=numericValue(input(k));
 return c;
}
function explain(c){
 const describe=r=>{const m=measures[r.field];return m.event?m.name:m.name+' '+fmtDecimal(r.value)+m.unit+' '+operators[r.op];};
 const conditions=c.conditions.map(describe);
 const exits=[];
 if(c.exitConditions.length)exits.push('종가 기준으로 ['+c.exitConditions.map(describe).join(c.exitJoin==='any'?' 또는 ':' 그리고 ')+'] 충족 시 다음 거래 가능 시가에 매도');
 if(c.take)exits.push('매수가에서 '+c.take+'% 오르면 익절');
 if(c.stop)exits.push(c.stop+'% 내리면 손절');
 if(c.days)exits.push(c.days+'거래일 후 시가에 청산');
 const pool=(c.market==='ALL'?'코스피·코스닥':c.market)+(selected.size?' 중 선택한 '+selected.size+'종목':' 전체');
 $('pfExplain').textContent=pool+(excluded.size?' (제외 '+excluded.size+'종목)':'')+'에서 '+(conditions.length?conditions.join(c.conditionJoin==='any'?' 또는 ':' 그리고 ')+' 조건을 충족한 종목을 ':'별도 매수 필터 없이 종목을 ')+$('pfRank').selectedOptions[0].text+'으로 '+c.slots+'위까지 고릅니다. 시작 자금 '+amountLabel(c.capital)+'으로 다음 시가에 매수하며, 첫날 종목당 예산은 '+won(c.capital*c.invest/100/c.slots)+'입니다. '+(exits.length?exits.join('하거나 ' )+'합니다.':'매도 조건이 없어 마지막 날까지 보유합니다.');
}
const fmtDecimal=v=>Number(v).toLocaleString('ko-KR',{maximumFractionDigits:5});
function readRules(prefix){
 return [...$(prefix+'Rules').children].map(row=>{
  const field=row.querySelector('.field').value;
  return measures[field].event?{field}:{field,op:row.querySelector('.op').value,value:numericValue(row.querySelector('input'))};
 });
}
function addRule(prefix,rule){
 if($(prefix+'Rules').children.length>=12)return;
 const title=prefix==='pf'?'매수':'매도',row=node('div');row.className='pfRule';
 const field=node('select'),op=node('select');field.className='field';op.className='op';
 field.setAttribute('aria-label',title+' 조건 지표');op.setAttribute('aria-label',title+' 비교 방식');
 const groups=new Map();
 for(const [key,m] of Object.entries(measures)){
  if(m.krx&&key!==rule.field)continue;
  const name=m.group||'가격·거래량';
  if(!groups.has(name)){const g=node('optgroup');g.label=name;groups.set(name,g);field.append(g);}
  groups.get(name).append(new Option(m.name,key));
 }
 for(const [key,text] of Object.entries(operators))op.add(new Option(text,key));
 field.value=rule.field;op.value=rule.op||'gte';
 const group=node('label'),del=node('button','삭제');del.type='button';del.className='minor';del.setAttribute('aria-label','이 '+title+' 조건 삭제');
 function threshold(v){
  const m=measures[field.value];
  group.replaceChildren();op.hidden=group.hidden=Boolean(m.event);
  if(m.event)return;
  const inp=node('input');Object.assign(inp,{type:'number',min:m.min,max:m.max,step:m.step,required:true,value:v});
  group.append(node('span','기준값 ('+m.unit+')'),inp);
  if(['원','억 원'].includes(m.unit))installAmount(inp,()=>'KRW',m.unit==='억 원'?1e8:1);
 }
 field.onchange=()=>threshold(measures[field.value].initial);
 del.onclick=()=>{row.remove();ruleCount(prefix);$('pfPreset').value='custom';changed();};
 row.append(field,op,group,del);$(prefix+'Rules').append(row);threshold(rule.value);ruleCount(prefix);
}
function ruleCount(prefix){
 const count=$(prefix+'Rules').children.length;
 $(prefix+'RuleHint').textContent=count?count+'개 조건 · 최대 12개':prefix==='pf'?'매수 조건 없음 · 순위 기준만 적용합니다.':'종가 매도 신호 없음';
 $(prefix==='pf'?'buyCatalog':'sellCatalog').disabled=count>=12;$(prefix+'AddRule').disabled=count>=12;$(prefix+'Join').disabled=count<2;
}
function setRules(c){
 for(const [prefix,rows,join] of [['pf',conditionsOf(c),c.conditionJoin],['exit',c.exitConditions||[],c.exitJoin]]){
  $(prefix+'Rules').replaceChildren();rows.forEach(r=>addRule(prefix,r));
  $(prefix+'Join').value=join||'all';ruleCount(prefix);
 }
}
function showMoney(id,value){
 const box=$(id);box.replaceChildren(node('span',won(value)),node('small',amountWords(value)));
 box.lastChild.className='amountWords';
}
function updatePicks(){
 for(const [bucket,id,prefix] of [[selected,'pfPicked','관심'],[excluded,'pfExcluded','제외']]){
  const parent=$(id);parent.replaceChildren();
  for(const code of bucket){
   const action=bucket===selected?'목록에서 삭제':'제외 해제',button=node('button',prefix+' · '+name(code)+' ×');
   button.type='button';button.title=action;button.setAttribute('aria-label',name(code)+' '+action);
   button.onclick=()=>{bucket.delete(code);updatePicks();changed();};parent.append(button);
  }
 }
 $('pfPickCount').textContent=(selected.size?selected.size+'종목':'시장 전체')+(excluded.size?' · 제외 '+excluded.size:'');
 const term=$('pfQuery').value.trim().toLowerCase();$('pfMatches').replaceChildren();if(!term)return;
 const matches=Object.entries(stocks).filter(([code,s])=>!selected.has(code)&&!excluded.has(code)&&(code+s.name).toLowerCase().includes(term)).slice(0,8);
 if(!matches.length)$('pfMatches').textContent='검색 결과 없음';
 for(const [code,s] of matches){
  const row=node('div');row.className='pickRow';row.append(node('span',s.name+' · '+code));
  for(const [bucket,action,limit] of [[selected,'관심 추가',100],[excluded,'제외',200]]){
   const b=node('button',action);b.type='button';b.disabled=bucket.size>=limit;b.setAttribute('aria-label',s.name+' '+action);
   b.onclick=()=>{bucket.add(code);$('pfQuery').value='';updatePicks();changed();};row.append(b);
  }
  $('pfMatches').append(row);
 }
}
function stop(){
 playing=false;cancelAnimationFrame(frame);$('pfPlay').textContent='▶ 재생';$('pfPlay').setAttribute('aria-pressed','false');
}
function chart(){
 if(!report||$('portfolio').hidden)return;
 const canvas=$('pfChart'),rect=canvas.getBoundingClientRect();if(!rect.width)return;
 const scale=Math.min(devicePixelRatio||1,2),w=rect.width,h=rect.height;
 if(canvas.width!==Math.round(w*scale)||canvas.height!==Math.round(h*scale)){canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);}
 const ctx=canvas.getContext('2d');ctx.setTransform(scale,0,0,scale,0,0);ctx.clearRect(0,0,w,h);
 const data=report.timeline,cap=report.summary.capital,lo=report.lo,hi=report.hi;
 const x=i=>50+(w-65)*(i+1)/data.length,y=v=>h-24-(h-42)*(v-lo)/(hi-lo||1);
 ctx.font='12px Pretendard, sans-serif';ctx.textAlign='right';
 for(let i=0;i<4;i++){const v=lo+(hi-lo)*i/3,Y=y(v);ctx.fillStyle='#aaa0c5';ctx.fillText(Math.round(100*(v/cap-1))+'%',45,Y+4);ctx.strokeStyle='#40334f';ctx.beginPath();ctx.moveTo(50,Y);ctx.lineTo(w-12,Y);ctx.stroke();}
 const drawLine=end=>{ctx.beginPath();ctx.moveTo(50,y(cap));for(let i=0;i<=end;i++)ctx.lineTo(x(i),y(data[i].equity));};
 drawLine(data.length-1);ctx.strokeStyle='#60526e';ctx.lineWidth=1;ctx.stroke();
 drawLine(cursor);ctx.strokeStyle='#84ffd2';ctx.lineWidth=2.4;ctx.shadowColor='#49ddb4';ctx.shadowBlur=6;ctx.stroke();ctx.shadowBlur=0;
 const X=x(cursor),Y=y(data[cursor].equity);ctx.lineTo(X,h-24);ctx.lineTo(50,h-24);ctx.closePath();const grad=ctx.createLinearGradient(0,8,0,h);grad.addColorStop(0,'#59e2b74d');grad.addColorStop(1,'#59e2b703');ctx.fillStyle=grad;ctx.fill();
 ctx.beginPath();ctx.moveTo(X,8);ctx.lineTo(X,h-24);ctx.strokeStyle='#a484db';ctx.lineWidth=1;ctx.setLineDash([3,4]);ctx.stroke();ctx.setLineDash([]);
 ctx.beginPath();ctx.arc(X,Y,5,0,2*Math.PI);ctx.fillStyle='#d1ffeb';ctx.shadowColor='#66f7cd';ctx.shadowBlur=14;ctx.fill();ctx.shadowBlur=0;
 ctx.textAlign='left';ctx.fillStyle='#c2b2d4';ctx.fillText(data[0].day,50,h-4);ctx.textAlign='right';ctx.fillText(data.at(-1).day,w-12,h-4);
}
function lane(id,items){
 const list=$(id),old=new Map([...list.children].map(e=>[e.dataset.code,{el:e,top:e.getBoundingClientRect().top}]));
 const keep=new Set();
 for(const [code,label,value] of items){
  keep.add(code);let li=old.get(code)?.el;
  if(!li){li=node('li');li.dataset.code=code;li.append(node('span'),node('b'));}
  li.children[0].textContent=label;li.children[1].textContent=value;list.append(li);
 }
 for(const [code,{el}] of old)if(!keep.has(code))el.remove();
 if(!items.length){const empty=node('li','해당 종목 없음');empty.dataset.code='';list.append(empty);return;}
 if(!reduced())for(const li of list.children){
  const prev=old.get(li.dataset.code),delta=prev?prev.top-li.getBoundingClientRect().top:10;
  if(delta)li.animate([{transform:'translateY('+delta+'px)',opacity:prev?1:.25},{transform:'none',opacity:1}],{duration:210,easing:'ease-out'});
 }
}
function tradePulse(events){
 if(!events.length||reduced())return;
 const box=$('pfEvents'), track=$('fundFill').parentElement;
 const width=track.clientWidth;
 for(const [i,event] of events.slice(0,4).entries()){
  const buy=event[1]===1, pixel=node('i');pixel.className='tradePixel '+(buy?'in':'out');pixel.setAttribute('aria-hidden','true');track.append(pixel);
  const path=[{transform:'translateX('+(buy?0:width-12)+'px) scale(.5)',opacity:0},{opacity:1,offset:.18},{transform:'translateX('+(buy?width-12:0)+'px) scale(1.35)',opacity:0}];
  pixel.animate(path,{duration:570,delay:35*i,easing:'cubic-bezier(.2,.7,.3,1)'}).onfinish=()=>pixel.remove();
 }
 box.animate([{transform:'translateY(5px)',opacity:.25},{transform:'none',opacity:1}],{duration:230});
 $('pfDayEquity').animate([{textShadow:'0 0 18px #87ffd3'},{textShadow:'none'}],{duration:450});
}
function scene(index,animate=false){
 cursor=index;const d=report.timeline[cursor];$('pfSeek').value=cursor;$('pfDay').textContent=d.day;
 showMoney('pfDayEquity',d.equity);showMoney('pfCash',d.cash);const active=d.equity-d.cash;showMoney('pfStocks',active);
 $('fundFill').style.width=(d.equity?100*active/d.equity:0)+'%';
 lane('pfRanked',d.next.map((code,i)=>[code,name(code),(i+1)+'위']));
 lane('pfHeld',d.holdings.map(([code,value])=>[code,name(code),amountLabel(value)]));
 $('pfEvents').replaceChildren();
 if(!d.events.length)$('pfEvents').textContent='이날 체결 없음';
 for(const [code,side,qty,price,reason] of d.events){
  const chip=node('span',(side===1?'매수 ↑ ':'매도 ↓ ')+name(code)+' · '+fmt.format(qty)+'주 · '+reason);
  chip.className=side===1?'buy':'sell';chip.title=amountLabel(price);$('pfEvents').append(chip);
 }
 if(animate)tradePulse(d.events);
 chart();
}
function play(){
 if(!report)return;if(playing){stop();return;}
 if(cursor===report.timeline.length-1)scene(0);
 playing=true;$('pfPlay').textContent='Ⅱ 정지';$('pfPlay').setAttribute('aria-pressed','true');let prev=performance.now(),acc=0;
 function tick(now){acc+=(now-prev)*Number($('pfSpeed').value)/180;prev=now;
  if(acc>=1){const n=Math.floor(acc);acc-=n;scene(Math.min(cursor+n,report.timeline.length-1),true);}
  if(cursor>=report.timeline.length-1){stop();return;}frame=requestAnimationFrame(tick);}
 frame=requestAnimationFrame(tick);
}
function openingReplay(){
 if(reduced()||document.hidden||$('portfolio').hidden)return;
 let begin,previous=-200;playing=true;$('pfPlay').textContent='Ⅱ 정지';$('pfPlay').setAttribute('aria-pressed','true');
 function sweep(now){
   if(begin===undefined)begin=now;
   const t=Math.min(1,(now-begin)/1900);
   if(now-previous>=100||t===1){scene(Math.round((report.timeline.length-1)*t),true);previous=now;}
   if(t<1)frame=requestAnimationFrame(sweep);else stop();
 }
 frame=requestAnimationFrame(sweep);
}
function showResult(r){
 stop();report=r;
 const s=r.summary,values=[s.capital,...r.timeline.map(d=>d.equity)];
 report.lo=Math.min(...values)*.98;report.hi=Math.max(...values)*1.02;
 showMoney('pfValue',s.equity);showMoney('pfProfit',s.profit);$('pfReturn').textContent=percent(s.ret);$('pfMdd').textContent=percent(-s.mdd);
 $('pfTotals').textContent='매수 '+fmt.format(s.buys)+'회 · 매도 '+fmt.format(s.sells)+'회 · 수수료·부과금 '+amountLabel(s.costs)+' · 최근 체결 100건까지 표시';
 const body=$('pfLedger');body.replaceChildren();
 const items=r.timeline.flatMap(d=>d.events.map(e=>[d.day,...e])).reverse().slice(0,100);
 for(const [day,code,side,qty,price,reason] of items){const row=node('tr');for(const v of [day,name(code),side===1?'매수':'매도',amountLabel(price),fmtDecimal(qty),reason])row.append(node('td',v));body.append(row);}
 $('pfSeek').max=r.timeline.length-1;$('pfPlay').disabled=false;scene(r.timeline.length-1);openingReplay();
}
async function run(){
 if(!ready||running)return;
 clearTimeout(timer);wanted=false;
 if(!$('pfForm').checkValidity()){$('pfStatus').textContent='입력한 숫자와 날짜 범위를 확인하세요.';return;}
 const c=config(),id=generation;running=true;$('pfStatus').textContent='거래일별 순위와 계좌를 계산하고 있습니다…';
 try{
  const key=JSON.stringify(c);const r=key===lastFinish?.key?lastFinish.r:await hooks.api('/api/portfolio','POST',c);
  if(id!==generation)return;
  try{localStorage.setItem('replay.lastPortfolio',JSON.stringify(c));}catch{}
  lastFinish={key,r};finished=c;showResult(r);$('pfSave').disabled=false;
  $('pfStatus').textContent=r.timeline[0].day+' ~ '+r.timeline.at(-1).day+' · '+fmt.format(r.timeline.length)+'거래일 검증 완료';
 }catch(e){if(id===generation)$('pfStatus').textContent=e.message+' · 이전 계산 결과는 갱신되지 않았습니다.';}
 finally{running=false;if(wanted)timer=setTimeout(run,120);}
}
function changed(){
 generation++;invalidateTools();wanted=true;stop();$('pfSave').disabled=true;clearTimeout(timer);
 if($('pfForm').checkValidity()){explain(config());$('pfStatus').textContent='변경한 공식을 반영하고 있습니다…';}else $('pfStatus').textContent='입력 범위를 확인하세요.';
 if(!running)timer=setTimeout(run,380);
}
function tab(portfolio){
 document.querySelectorAll('#pfMenu [data-section]').forEach(b=>b.setAttribute('aria-pressed','false'));
 $('portfolio').hidden=!portfolio;$('singleLab').hidden=portfolio;
 $('tabPortfolio').setAttribute('aria-pressed',String(portfolio));$('tabSingle').setAttribute('aria-pressed',String(!portfolio));
 if(portfolio)chart();else stop();
}
function applyConfig(cfg){
 setRules(cfg);for(const key of [...keys,'market','rank','start','end'])input(key).value=cfg[key];$('pfCapital').syncAmount();
 selected.clear();excluded.clear();cfg.symbols.forEach(s=>selected.add(s));(cfg.excluded||[]).forEach(s=>excluded.add(s));$('pfPreset').value='custom';updatePicks();
}
export function openPortfolio(cfg){
 tab(true);applyConfig(cfg);changed();$('portfolio').scrollIntoView();
}
export function initPortfolio(kr,callbacks){
 hooks=callbacks;stocks=kr.stocks;ready=true;
 initCatalog((prefix,field)=>{
  const m=measures[field];addRule(prefix,m.event?{field}:{field,op:'gte',value:m.initial});
  $('pfPreset').value='custom';changed();
 });
 const first=Object.values(stocks).reduce((min,s)=>s.start&&s.start<min?s.start:min,kr.info.end);
 for(const key of ['start','end']){input(key).min=first;input(key).max=kr.info.end;}
 $('pfStart').value=first;$('pfEnd').value=kr.info.end;$('pfStop').value=0;installAmount($('pfCapital'));setRules(presets.liquid);
 for(const prefix of ['pf','exit'])$(prefix+'AddRule').onclick=()=>{addRule(prefix,prefix==='pf'?{field:'gain',op:'gte',value:3}:{field:'dead5_20'});$('pfPreset').value='custom';changed();};
 $('pfQuery').oninput=updatePicks;
 $('pfForm').oninput=e=>{if(e.target.id==='pfQuery'||e.target.tagName==='SELECT')return;$('pfPreset').value='custom';changed();};
 $('pfForm').onchange=e=>{if(e.target.tagName!=='SELECT')return;if(e.target.id==='pfPreset'){
   const p=presets[e.target.value];if(p){setRules(p);for(const k of ['rank','slots','take','stop','days'])input(k).value=p[k];}
  }else $('pfPreset').value='custom';changed();};
 $('pfForm').onsubmit=e=>{e.preventDefault();run();};
 for(const b of document.querySelectorAll('[data-amount]'))b.onclick=()=>{$('pfCapital').value=b.dataset.amount;$('pfCapital').syncAmount();changed();};
 $('pfPlay').onclick=play;$('pfSeek').oninput=()=>{if(report){stop();scene(+$('pfSeek').value,true);}};
 $('pfSave').onclick=()=>{if(finished)callbacks.save(structuredClone(finished));};
 $('tabSingle').onclick=()=>{tab(false);callbacks.single();};$('tabPortfolio').onclick=()=>{tab(true);$('portfolio').scrollIntoView();};
 for(const b of document.querySelectorAll('[data-section]'))b.onclick=()=>{tab(true);document.querySelectorAll('#pfMenu button').forEach(k=>k.setAttribute('aria-pressed',String(k===b)));$(b.dataset.section).scrollIntoView();};
 initResearchTools();
 const initial=config();
 try{
  const draft=JSON.parse(localStorage.getItem('replay.lastPortfolio'));
  if(draft?.kind==='portfolio'&&draft.start>=first&&draft.end<=kr.info.end)applyConfig(draft);
 }catch{applyConfig(initial);}


 document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
 new ResizeObserver(chart).observe($('pfChart'));
 explain(config());run();
}

let compareItems=[],optId=0,cmpId=0,chosen=null;
const colors=['#86ffd3','#ffb674','#caa0fc','#84caff','#ffa9ce','#cdda82'];
function invalidateTools(){
 optId++;cmpId++;chosen=null;$('optApply').hidden=true;
 if($('optResult').childElementCount||$('optStatus').textContent)$('optStatus').textContent='조건이 바뀌었습니다. 후보 비교를 다시 실행하세요.';
 if($('cmpResult').childElementCount||$('cmpStatus').textContent)$('cmpStatus').textContent='비교 조건이 바뀌었습니다. 다시 실행하세요.';
 $('optResult').replaceChildren();$('cmpResult').replaceChildren();$('optRun').disabled=false;$('cmpRun').disabled=compareItems.length<2;
}
function table(target,headers,rows){
 const wrap=node('div');wrap.className='scroll';const t=node('table'),head=node('thead'),hr=node('tr'),body=node('tbody');
 headers.forEach(h=>hr.append(node('th',h)));head.append(hr);
 for(const row of rows){const tr=node('tr');row.forEach(v=>tr.append(node('td',v)));body.append(tr);}
 t.append(head,body);wrap.append(t);target.append(wrap);
}
function updateCompareItems(){
 const parent=$('cmpItems');parent.replaceChildren();
 compareItems.forEach((item,i)=>{
  const row=node('div'),text=node('span',item.name);row.className='cmpChip';text.style.borderColor=colors[i];
  const b=node('button','삭제');b.className='minor';b.onclick=()=>{compareItems.splice(i,1);updateCompareItems();};row.append(text,b);parent.append(row);
 });
 localStorage.setItem('replay.compare',JSON.stringify(compareItems));cmpId++;$('cmpRun').disabled=compareItems.length<2;
 $('cmpResult').replaceChildren();$('cmpStatus').textContent=compareItems.length+' / 6개';
}
export function addComparison(name,cfg){
 if(compareItems.length>=6){$('cmpStatus').textContent='기존 항목을 삭제하면 새 공식을 담을 수 있습니다.';return;}
 compareItems.push({name:name.slice(0,60),cfg:structuredClone(cfg)});updateCompareItems();
}
function overlay(parent,r,capital){
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 720 172');svg.setAttribute('role','img');svg.setAttribute('aria-label','공식별 계좌 평가액 비교');
 const vals=r.results.flatMap(x=>x.curve),lo=Math.min(capital,...vals),hi=Math.max(capital,...vals),n=r.dates.length;
 for(const [i,row] of r.results.entries()){
  const path=document.createElementNS(svg.namespaceURI,'polyline');
  path.setAttribute('points',[capital,...row.curve].map((v,j)=>(8+704*j/n).toFixed(1)+','+(161-151*(v-lo)/(hi-lo||1)).toFixed(1)).join(' '));
  path.setAttribute('fill','none');path.setAttribute('stroke',colors[i]);path.setAttribute('stroke-width','2.3');svg.append(path);
  if(!reduced())path.animate([{opacity:.05},{opacity:1}],{duration:550});
 }
 parent.append(svg,node('small',r.dates[0]+' ~ '+r.dates.at(-1)+' · 시작 자금 '+amountLabel(capital)));
}
function initResearchTools(){
 try{compareItems=JSON.parse(localStorage.getItem('replay.compare')||'[]').filter(i=>i?.cfg?.kind==='portfolio'&&typeof i.name==='string').slice(0,6);}catch{compareItems=[];}
 updateCompareItems();
 $('cmpAdd').onclick=async()=>{if(!$('pfForm').reportValidity())return;const c=config();const name=await hooks.ask('비교할 공식 이름','현재의 매매 조건을 비교 목록에 담습니다.','상위 '+c.slots+'종목 · 익절 '+c.take+'%','담기');if(name)addComparison(name,c);};
 $('optGoal').onchange=invalidateTools;
 $('optRun').onclick=async()=>{
  if(!$('pfForm').reportValidity())return;const id=++optId,c=config();$('optRun').disabled=true;$('optApply').hidden=true;$('optResult').replaceChildren();$('optStatus').textContent='탐색 기간의 후보와 별도 검증 기간을 계산하고 있습니다…';
  try{
   const r=await hooks.api('/api/optimize','POST',{...c,objective:$('optGoal').value});if(id!==optId)return;
   const best=r.ranking[0];chosen=best;
   $('optStatus').textContent=r.ranking.length+'개 후보 · 탐색 '+r.training.join(' ~ ')+' · 별도 검증 '+r.validation.join(' ~ ');
   table($('optResult'),['별도 검증','최종 평가액','수익률','최대 낙폭'],[['원래 공식',amountLabel(r.original.equity),percent(r.original.ret),percent(-r.original.mdd)],['선택된 조합 · 상위 '+best.slots+' · 익절 '+best.take+'%',amountLabel(r.winner.equity),percent(r.winner.ret),percent(-r.winner.mdd)]]);
   const details=node('details');details.append(node('summary','탐색 기간 후보 전체 보기'));table(details,['상위 종목 수','익절률','탐색 수익률','최대 낙폭'],r.ranking.map(v=>[v.slots,v.take+'%',percent(v.stats.ret),percent(-v.stats.mdd)]));$('optResult').append(details);$('optApply').hidden=false;
  }catch(e){if(id===optId)$('optStatus').textContent=e.message;}finally{if(id===optId)$('optRun').disabled=false;}
 };
 $('optApply').onclick=()=>{if(!chosen)return;$('pfSlots').value=chosen.slots;$('pfTake').value=chosen.take;$('pfPreset').value='custom';changed();$('portfolio').scrollIntoView();};
 $('cmpRun').onclick=async()=>{
  if(!$('pfForm').reportValidity())return;const id=++cmpId,base=config(),items=structuredClone(compareItems);$('cmpRun').disabled=true;$('cmpStatus').textContent='동일한 조건으로 각 공식을 계산하고 있습니다…';$('cmpResult').replaceChildren();
  try{
   // Shared period, capital and universe are transmitted once, even for large watchlists.
   const fs=items.map(({cfg})=>Object.fromEntries(['kind','conditions','conditionJoin','exitConditions','exitJoin','minPrice','maxPrice','minGain','minRatio','minTurnover','rank','slots','invest','take','stop','days'].map(k=>[k,cfg[k]])));
   const r=await hooks.api('/api/compare','POST',{base,formulas:fs});if(id!==cmpId)return;
   overlay($('cmpResult'),r,base.capital);table($('cmpResult'),['공식','최종 평가액','손익','수익률','최대 낙폭','매수 / 매도'],r.results.map(({stats:s},i)=>[items[i].name,amountLabel(s.equity),amountLabel(s.profit),percent(s.ret),percent(-s.mdd),s.buys+' / '+s.sells]));
   $('cmpStatus').textContent=items.length+'개 공식 비교 완료 · 동일 기간 '+r.dates.length+'거래일';
  }catch(e){if(id===cmpId)$('cmpStatus').textContent=e.message;}finally{if(id===cmpId)$('cmpRun').disabled=compareItems.length<2;}
 };
}
