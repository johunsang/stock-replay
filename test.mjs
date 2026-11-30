import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {research,signals,simulate,formulas} from './public/engine.mjs';
const realBars=new URL('./public/private/005930.json',import.meta.url);
const rows=existsSync(realBars)?JSON.parse(readFileSync(realBars)):Array.from({length:400},(_,i)=>{
 const day=new Date(Date.UTC(2021,0,i+1)).toISOString().slice(0,10);
 const close=100+Math.round(10*Math.sin(i/11))+Math.floor(i/15);
 return [day,close-1,close+2,close-2,close,10000+(i%13)*400];
});
const cfg={symbol:'005930',keys:['volume','trend','momentum'],join:'all',mode:'search',goal:'balance',start:rows[0][0],end:rows.at(-1)[0],capital:1e7,n:20,weight:100,fee:.015,slip:.05,tax:.2,train:70,stop:0,take:0,maxDays:0,filters:[]};
test('holdout changes never affect training winner or scores',()=>{
 const a=research(rows,cfg);const modified=rows.map((r,i)=>i<a.cut?r:[r[0],...r.slice(1,5).map(p=>p*1.25),...r.slice(5)]);
 const b=research(modified,cfg);assert.deepEqual(a.ranking,b.ranking);assert.equal(a.valid.curve.length,a.last-a.cut+1);assert.equal(a.valid.ledger.length,a.valid.trades);
});
test('only prior close can trigger open fill, fees charged at buy and sell',()=>{
 const bars=[['2024-01-01',100,100,100,100,1],['2024-01-02',100,110,100,110,1],['2024-01-03',120,130,120,130,1]];
 const r=simulate(bars,1,2,{keys:['trend'],join:'all'},{trend:[0,1,1]},{...cfg,capital:1000,fee:1,tax:1,slip:0},true);
 assert.deepEqual(r.ledger.map(t=>t.day),['2024-01-03','2024-01-03']);assert.equal(r.ledger[0].size,8);assert.ok(Math.abs(r.cash-(1000-120*8*1.01+130*8*.98))<1e-8);
});
test('ranking covers all selected formula combinations',()=>{
 assert.equal(formulas(cfg).length,21);assert.equal(research(rows,cfg).ranking.length,21);
 const series=signals(rows,20);assert.equal(series.breakout[10],0);assert.throws(()=>research(rows,{...cfg,end:rows[10][0]}));
});
test('custom volume and price constraints compose and enforce units',()=>{
 const f={...cfg,mode:'fixed',filters:[{left:'vol',op:'>',right:'vavg',mult:100}]};
 assert.equal(research(rows,f).valid.trades,0);assert.throws(()=>research(rows,{...f,filters:[{...f.filters[0],right:'close'}]}));
});
test('adjusted series buys whole raw shares',()=>{
 const bars=[['2020-01-01',200,200,200,200,1,2],['2020-01-02',200,200,200,200,1,2]];
 const r=simulate(bars,0,1,null,null,{...cfg,capital:350,fee:0,slip:0,tax:0},true);
 assert.equal(r.ledger[0].size,3);assert.equal(r.ledger[0].price,100);assert.equal(r.cash,350);
});

import {defaults,Portfolio,validate} from './portfolio.mjs';
function portfolioDay(engine,day,bars){
 const view=new DataView(new ArrayBuffer(bars.length*44));
 bars.forEach(([id,op,hi,lo,cl,ref,amount],i)=>{
   const a=i*44;[id,op,hi,lo,cl,100,0].forEach((v,j)=>view.setUint32(a+4*j,v,true));
   view.setFloat64(a+28,amount,true);view.setUint32(a+36,ref,true);view.setFloat32(a+40,1,true);
 });
 engine.day(day,view,0,view.byteLength);
}
const marketMeta={codes:['000001','000002','000003'],seen:Array(3).fill('2026-12-31'),panels:[{days:[['2026-01-02',3],['2026-12-31',3]]}]};
test('전일 상위 2개만 다음 시가에 매수하고 장중 급등 후보를 미리 사지 않는다',()=>{
 const cfg=validate({...defaults,minPrice:90,slots:2,capital:1000,take:10,fee:0,tax:0,slip:0,start:'2026-01-05',end:'2026-01-06'},marketMeta);
 const p=new Portfolio(cfg,marketMeta);
 portfolioDay(p,'2026-01-02',[[0,100,100,100,100,100,100],[1,100,100,100,100,100,80],[2,100,100,100,100,100,40]]);
 portfolioDay(p,'2026-01-05',[[0,100,120,99,112,100,80],[1,200,201,190,200,100,70],[2,100,400,100,400,100,1000]]);
 const day=p.timeline[0];assert.deepEqual(day.events.map(e=>[e[0],e[1],e[2]]),[['000001',1,5],['000002',1,2],['000001',-1,5]]);assert.equal(day.cash,650);assert.equal(day.equity,1050);assert.equal(day.next[0],'000003');
});
test('관심종목 필터·순위 동점·현금 부족·양방향 도달 시 손절 우선',()=>{
 const cfg={...defaults,minPrice:0,slots:1,capital:220,fee:0,tax:0,slip:0,take:10,stop:5,start:'2026-01-05',symbols:['000002','000003']};
 const p=new Portfolio(cfg,marketMeta);
 const bars=[[0,100,120,90,100,100,500],[1,100,120,90,100,100,300],[2,100,120,90,100,100,300]];
 portfolioDay(p,'2026-01-02',bars);portfolioDay(p,'2026-01-05',bars);
 assert.equal(p.timeline[0].events[0][0],'000002');assert.equal(p.timeline[0].events[1][4],'장중 손절');assert.equal(p.cash,210);
 const small=new Portfolio({...cfg,capital:90},marketMeta);portfolioDay(small,'2026-01-02',bars);portfolioDay(small,'2026-01-05',bars);assert.equal(small.buys,0);assert.equal(small.cash,90);
});

import {comparePortfolios,optimizePortfolio,runPortfolio} from './portfolio.mjs';
function portfolioFixture(reverseAfterCut=false){
 const dates=Array.from({length:100},(_,i)=>new Date(Date.UTC(2024,0,i+1)).toISOString().slice(0,10));
 const meta={codes:marketMeta.codes,seen:Array(3).fill(dates.at(-1)),panels:[{name:'sample',days:dates.map(d=>[d,3])}]};
 const data=new ArrayBuffer(100*3*44),v=new DataView(data);
 for(let i=0;i<100;i++)for(let id=0;id<3;id++){
  const a=(i*3+id)*44,cl=100+id*10+(reverseAfterCut&&i>=70?1:0)*20;
  [id,cl,cl+6+(i%10),cl-3,cl,200,0].forEach((n,j)=>v.setUint32(a+j*4,n,true));
  v.setFloat64(a+28,10000+(i+id)%3,true);v.setUint32(a+36,cl,true);
 }
 return {read:async n=>new Response(n==='index.json'?JSON.stringify(meta):data),cfg:{...defaults,start:dates[0],end:dates.at(-1),minPrice:0,take:10,slots:2,fee:0,slip:0,tax:0}};
}
test('공식 비교는 원래 저장값이 달라도 현재 투자금·기간·종목 범위를 공유한다',async()=>{
 const {read,cfg}=portfolioFixture(),base={...cfg,capital:1250,excluded:['000001']};
 const formulas=[{...cfg,capital:99000},{...cfg,slots:1,take:5}];
 const {results}=await comparePortfolios({base,formulas},read);
 for(const [i,f] of formulas.entries()){
  const r=await runPortfolio({...f,capital:base.capital,excluded:base.excluded},read);
  assert.deepEqual(results[i].stats,r.summary);assert.deepEqual(results[i].curve,r.timeline.map(d=>d.equity));assert.ok(r.timeline.every(d=>!d.next.includes('000001')));
 }
});
test('최적화는 검증 구간 시세를 바꿔도 같은 후보를 같은 순위로 고른다',async()=>{
 const a=portfolioFixture(),b=portfolioFixture(true);
 const r=await optimizePortfolio({...a.cfg,objective:'return'},a.read),s=await optimizePortfolio({...a.cfg,objective:'return'},b.read);
 assert.deepEqual(r.ranking,s.ranking);assert.ok(r.training[1]<r.validation[0]);assert.equal(r.ranking.length,9);
 const best=r.ranking[0],independent=await runPortfolio({...a.cfg,slots:best.slots,take:best.take,start:r.validation[0]},a.read);
 assert.deepEqual(r.winner,independent.summary);
});
import {amountWords} from './public/amount.mjs';
test('한글 금액은 만·억 단위와 손실, 영원 및 달러 센트를 표기한다',()=>{
 assert.equal(amountWords(12500000),'천이백오십만 원');
 assert.equal(amountWords(100000000),'일억 원');assert.equal(amountWords(0),'영 원');
 assert.equal(amountWords(-12345),'마이너스 만 이천삼백사십오 원');assert.equal(amountWords(25.15,'USD'),'이십오 달러 십오 센트');
});
test('매수 조건 0개·1개·AND·OR에서 순위 후보가 실제로 달라진다',()=>{
 const base={...defaults,slots:3,start:'2026-01-05',end:'2026-01-06'};
 const bars=[[0,100,100,100,100,100,800],[1,200,200,200,200,200,400],[2,90,90,90,90,75,50]];
 const testCase=(conditions,conditionJoin)=>{const p=new Portfolio(validate({...base,conditions,conditionJoin},marketMeta),marketMeta);portfolioDay(p,'2026-01-02',bars);return p.next;};
 const price={field:'close',op:'gte',value:150},gain={field:'gain',op:'gt',value:10};
 assert.deepEqual(testCase([],'any'),[0,1,2]);assert.deepEqual(testCase([price],'all'),[1]);
 assert.deepEqual(testCase([price,gain],'all'),[]);assert.deepEqual(testCase([price,gain],'any'),[1,2]);
});

test('지수와 골든크로스로 매수한 종목은 데드크로스 확정 뒤 첫 거래 가능 시가에 청산한다',()=>{
 const dates=['2026-01-02','2026-01-05','2026-01-06','2026-01-07'];
 const meta={...marketMeta,signalBits:{gold5_20:1,dead5_20:2},signalDays:Object.fromEntries(dates.map((d,i)=>[d,[i===0?1:i===1?2:0,0,0]])),
  indices:{KOSPI:Object.fromEntries(dates.map(d=>[d,[3000,1,3,1]]))}};
 const cfg=validate({...defaults,start:dates[1],end:dates[3],slots:1,capital:1000,take:0,fee:0,slip:0,tax:0,
  conditions:[{field:'gold5_20'},{field:'KOSPI2',op:'gt',value:0}],exitConditions:[{field:'dead5_20'}]},meta);
 const p=new Portfolio(cfg,meta);
 const bars=[[0,100,101,99,100,100,500],[1,100,101,99,100,100,900]];
 portfolioDay(p,dates[0],bars);assert.deepEqual(p.next,[0]);
 portfolioDay(p,dates[1],bars);assert.equal(p.sells,0);
 portfolioDay(p,dates[2],bars.slice(1));assert.equal(p.sells,0);
 portfolioDay(p,dates[3],[[0,90,95,88,91,100,100]]);
 assert.deepEqual(p.timeline.at(-1).events,[['000001',-1,10,90,'전일 매도 공식 충족']]);
 const strict=new Portfolio({...cfg,conditions:[{field:'gold5_20'},{field:'KOSPI2',op:'gt',value:3}]},meta);
 portfolioDay(strict,dates[0],bars);assert.deepEqual(strict.next,[]);
 assert.throws(()=>validate({...cfg,exitConditions:[{field:'KOSDAQ2',op:'gte',value:null}]},meta));
});

test('저장된 기본 결과가 매도 신호를 가진 공식에 사용되지 않는다',async()=>{
 const {cfg,read}=portfolioFixture();
 const result=await runPortfolio({...defaults,start:cfg.start,end:cfg.end,exitConditions:[{field:'gain',op:'gte',value:0}]},async n=>{
  assert.notEqual(n,'default.json');return read(n);
 },true);
 assert.equal(result.timeline.length,100);
});

test('이전 포트폴리오의 자산 배분 설정은 주식 거래와 계좌 평가에 영향을 주지 않는다',async()=>{
 const {cfg,read}=portfolioFixture();
 const baseline=await runPortfolio(cfg,read);
 const legacy=await runPortfolio({...cfg,growth:{bank:25,stock:25,land:50}},read);
 assert.deepEqual(legacy,baseline);
 assert.ok(legacy.timeline.every(d=>!('growth' in d)));
});
test('코스피200 데이터 시작 전 결측과 빈 이동평균은 0% 이하 신호가 아니다',()=>{
 const field='krx1028_2',meta={...marketMeta,indices:{'1028':{'2026-01-02':[100,0,null,null]}}};
 const cfg=validate({...defaults,start:'2026-01-05',end:'2026-01-06',conditions:[{field,op:'lte',value:0}]},meta);
 const p=new Portfolio(cfg,meta),bars=[[0,100,105,95,100,100,500]];
 portfolioDay(p,'2026-01-02',bars);assert.deepEqual(p.next,[]);portfolioDay(p,'2026-01-05',bars);assert.deepEqual(p.next,[]);
});
