import {marketIndices} from './market/index-list.mjs';
export const measures={
 close:{name:'전일 종가',unit:'원',min:0,max:1e8,step:1,initial:10000},
 gain:{name:'전일 등락률',unit:'%',min:-100,max:1000,step:.01,initial:3},
 volume:{name:'전일 거래량',unit:'주',min:0,max:5e9,step:1,initial:100000},
 turnover:{name:'전일 거래대금',unit:'억 원',min:0,max:1e6,step:.01,initial:10},
 ratio:{name:'직전 20일 평균 대비 거래량',unit:'배',min:0,max:100,step:.01,initial:2},
 open:{name:'전일 시가',unit:'원',min:0,max:1e8,step:1,initial:10000},
 high:{name:'전일 고가',unit:'원',min:0,max:1e8,step:1,initial:10000},
 low:{name:'전일 저가',unit:'원',min:0,max:1e8,step:1,initial:10000}
};
function event(field,name,group){
 measures[field]={name,group,event:true};
}
event('limitUp','전일 상한가 마감','가격제한폭');
event('limitDown','전일 하한가 마감','가격제한폭');
for(const n of [5,20,60,120]){
 event('above'+n,'종가가 '+n+'일선 위','이동평균선');
 event('below'+n,'종가가 '+n+'일선 아래','이동평균선');
}
for(const [a,b] of [[5,20],[20,60],[60,120]]){
 event('gold'+a+'_'+b,a+'일선이 '+b+'일선을 상향 돌파 (골든크로스)','이동평균선');
 event('dead'+a+'_'+b,a+'일선이 '+b+'일선을 하향 돌파 (데드크로스)','이동평균선');
}
event('highBreak','종가가 직전 20거래일 최고가 돌파','돌파·볼린저밴드');
event('lowBreak','종가가 직전 20거래일 최저가 이탈','돌파·볼린저밴드');
event('bollUp','종가가 볼린저 상단 위 (20일, 2σ)','돌파·볼린저밴드');
event('bollDown','종가가 볼린저 하단 아래 (20일, 2σ)','돌파·볼린저밴드');
for(const [symbol,name] of [['KOSPI','코스피'],['KOSDAQ','코스닥']]){
 for(const [i,metric] of ['종가','등락률','20일선 대비 괴리율','60일선 대비 괴리율'].entries()){
  measures[symbol+i]={name:name+' 지수 '+metric,group:'시장지수',index:symbol,column:i,
   unit:i?'%':'pt',min:i?-100:0,max:i?1000:1000000,step:.01,initial:i?0:symbol==='KOSPI'?2500:800};
 }
}
for(const n of [10,20]){
 event('momentumUp'+n,n+'일 모멘텀 양수','모멘텀');
 event('momentumDown'+n,n+'일 모멘텀 음수','모멘텀');
}
for(const n of [14,20]){
 event('rsiLow'+n,n+'일 RSI 35 미만 · 과매도','RSI 반전');
 event('rsiHigh'+n,n+'일 RSI 65 초과 · 과매수','RSI 반전');
}
event('volumeBull','직전 20일 평균 거래량 1.5배 이상 · 양봉','거래량 추세');
event('volumeBear','직전 20일 평균 거래량 1.5배 이상 · 음봉','거래량 추세');
event('bandMean','종가가 볼린저 중심선 이상 (20일)','돌파·볼린저밴드');
export const indexMetrics=['종가','등락률','20일선 대비 괴리율','60일선 대비 괴리율'];
for(const [position,[code,name,category,start,end,count]] of marketIndices.entries()){
 indexMetrics.forEach((metric,i)=>{
  measures['krx'+code+'_'+i]={name:name+' · '+metric,group:category,index:code,column:i,position,krx:true,start,end,count,
   unit:i?'%':'pt',min:i?-100:-1e7,max:i?10000:1e7,step:.01,initial:i?0:1000};
 });
}
export const operators={gte:'이상',lte:'이하',gt:'초과',lt:'미만'};
export function conditionsOf(c){
 if(c.conditions!==undefined)return c.conditions;
 const rows=[];
 for(const [field,op,value,enabled] of [
  ['close','gte',c.minPrice,c.minPrice>0],['close','lte',c.maxPrice,c.maxPrice>0],
  ['gain','gte',c.minGain,c.minGain>-100],['ratio','gte',c.minRatio,c.minRatio>0],
  ['turnover','gte',c.minTurnover,c.minTurnover>0]]){
  if(enabled)rows.push({field,op,value});
 }
 return rows;
}
export function checkConditions(c){
 for(const [title,rows,join] of [['매수',conditionsOf(c),c.conditionJoin],['매도',c.exitConditions===undefined?[]:c.exitConditions,c.exitJoin]]){
  if(!Array.isArray(rows)||rows.length>12||!['all','any'].includes(join??'all'))throw Error(title+' 조건은 최대 12개이며 결합 방식을 선택해야 합니다.');
  for(const r of rows){
   if(!r||!Object.hasOwn(measures,r.field))throw Error('조건 지표를 확인하세요.');
   const m=measures[r.field];
   if(m.event)continue;
   if(!Object.hasOwn(operators,r.op)||!Number.isFinite(r.value)||r.value<m.min||r.value>m.max)throw Error(m.name+' 비교 방식과 범위를 확인하세요.');
  }
 }
 return conditionsOf(c);
}
export function screenSignature(c){
 const parts=conditionsOf(c).map(r=>[r.field,r.op,r.value].join('/')).sort();
 return JSON.stringify([c.market,c.rank,parts.length>1?c.conditionJoin??'all':'all',parts]);
}
