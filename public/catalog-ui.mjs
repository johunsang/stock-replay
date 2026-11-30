import {measures,indexMetrics} from './buy-conditions.mjs';
import {marketIndices} from './market/index-list.mjs';
const $=id=>document.getElementById(id);
const norm=s=>s.toLowerCase().replace(/\s/g,'').replaceAll('kospi','코스피').replaceAll('kosdaq','코스닥');
const entries=Object.entries(measures).filter(([,m])=>!m.krx).map(([field,m])=>({field,name:m.name,group:m.group||'가격·거래량'}));
for(const [code,name,group,start,end] of marketIndices)entries.push({code,name,group,start,end});
export function initCatalog(onPick){
 const dlg=$('indicatorDialog'),list=$('indicatorResults'),query=$('indicatorQuery'),cat=$('indicatorCategory'),metric=$('indicatorMetric');
 let target='pf',count=35;
 cat.add(new Option('전체',''));for(const g of new Set(entries.map(e=>e.group)))cat.add(new Option(g,g));
 indexMetrics.forEach((m,i)=>metric.add(new Option(m,String(i))));
 function render(){
  const term=norm(query.value),items=entries.filter(e=>(!cat.value||cat.value===e.group)&&norm([e.name,e.group,e.code||''].join(' ')).includes(term));
  list.replaceChildren();
  for(const e of items.slice(0,count)){
   const b=document.createElement('button');b.type='button';b.className='indicatorItem';const label=document.createElement('b'),sub=document.createElement('small');
   label.textContent=e.name;sub.textContent=e.code?e.group+' · '+e.code+' · '+e.start+' ~ '+e.end:e.group;
   b.append(label,sub);b.onclick=()=>{const field=e.field||'krx'+e.code+'_'+metric.value;onPick(target,field);dlg.close();};list.append(b);
  }
  $('indicatorCount').textContent=items.length+'개 검색 결과 · '+(target==='pf'?'매수':'매도')+' 조건에 추가';
  $('indicatorMore').hidden=count>=items.length;
 }
 for(const id of ['buyCatalog','sellCatalog'])$(id).onclick=()=>{
  target=id==='buyCatalog'?'pf':'exit';query.value='';cat.value='';count=35;render();dlg.showModal();query.focus();
 };
 query.oninput=cat.onchange=()=>{count=35;render();};
 $('indicatorMore').onclick=()=>{count+=50;render();};$('indicatorClose').onclick=()=>dlg.close();
}
