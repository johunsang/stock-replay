import {measures,conditionsOf,checkConditions,screenSignature} from './public/buy-conditions.mjs';
// Each 44-byte bar is encoded by prepare_portfolio.py, sorted by date then stock code.
const STRIDE=44;
export const defaults={kind:'portfolio',market:'ALL',symbols:[],excluded:[],minPrice:10000,maxPrice:0,minGain:-100,
  minRatio:0,minTurnover:0,rank:'turnover',slots:5,capital:10000000,invest:100,
  take:10,stop:0,days:0,fee:.015,tax:.2,slip:.05};
export function validate(input,meta){
  if(!input || input.kind!=='portfolio')throw Error('포트폴리오 공식을 선택하세요.');
  const c={...defaults,...input};
  const bounds={minPrice:[0,1e8],maxPrice:[0,1e8],minGain:[-100,1000],minRatio:[0,100],minTurnover:[0,1e6],
    slots:[1,20],capital:[1,1e12],invest:[1,100],take:[0,1000],stop:[0,99],days:[0,1250],fee:[0,5],tax:[0,5],slip:[0,5]};
  for(const [key,[min,max]] of Object.entries(bounds)){
    if(!Number.isFinite(c[key])||c[key]<min||c[key]>max)throw Error('수치 조건의 범위를 확인하세요.');
  }
  if(![c.slots,c.capital,c.days].every(Number.isInteger))throw Error('종목 수, 보유일, 시작 자금은 정수로 입력하세요.');
  if(c.maxPrice && c.maxPrice<c.minPrice)throw Error('최대 종가는 최소 종가 이상이어야 합니다.');
  if(!['ALL','KOSPI','KOSDAQ'].includes(c.market)||!['turnover','volume','gain','ratio','losers'].includes(c.rank))throw Error('시장과 순위 기준을 확인하세요.');
  if(!Array.isArray(c.symbols)||c.symbols.length>100||!c.symbols.every(s=>meta.codes.includes(s)))throw Error('데이터에 있는 국내 종목을 최대 100개까지 선택하세요.');
  if(!Array.isArray(c.excluded)||c.excluded.length>200||!c.excluded.every(s=>meta.codes.includes(s))||c.symbols.some(s=>c.excluded.includes(s)))throw Error('관심 종목과 제외 종목을 확인하세요.');
  checkConditions(c);
  const first=meta.panels[0].days[0][0],last=meta.panels.at(-1).days.at(-1)[0];
  for(const d of [c.start,c.end]){
    if(typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d))||new Date(d).toISOString().slice(0,10)!==d||d<first||d>last)throw Error('보관된 기간 안에서 날짜를 선택하세요.');
  }
  if(c.start>c.end)throw Error('종료일을 시작일 이후로 설정하세요.');
  return c;
}

export class Portfolio {
  constructor(cfg,meta,compact=false){
    this.filters=conditionsOf(cfg);this.any=cfg.conditionJoin==='any';this.compact=compact;this.count=0;this.lastEquity=cfg.capital;
    this.cfg=cfg;this.meta=meta;this.picks=new Set(cfg.symbols.map(s=>meta.codes.indexOf(s)));this.exclude=new Set((cfg.excluded||[]).map(s=>meta.codes.indexOf(s)));
    this.offset=new Int32Array(meta.codes.length);this.positions=new Map();this.next=[];
    this.cash=cfg.capital;this.peak=cfg.capital;this.mdd=0;this.timeline=[];this.volume=0;this.buys=0;this.sells=0;this.totalCosts=0;
  }
  matches(rules,any,day,view,a,id){
    for(const rule of rules){
      const m=measures[rule.field];
      let pass;
      if(m.event){
        const flags=this.meta.signalDays[day][id];
        pass=Boolean(flags & this.meta.signalBits[rule.field]);
      }else{
        let v;
        switch(rule.field){
          case 'close': v=view.getUint32(a+16,true);break;
          case 'gain': {
            const ref=view.getUint32(a+36,true);
            v=ref?100*(view.getUint32(a+16,true)-ref)/ref:NaN;break;
          }
          case 'ratio': v=view.getFloat32(a+40,true)||NaN;break;
          case 'turnover': v=view.getFloat64(a+28,true)/1e8;break;
          case 'volume': v=view.getUint32(a+20,true);break;
          case 'open': v=view.getUint32(a+4,true);break;
          case 'high': v=view.getUint32(a+8,true);break;
          case 'low': v=view.getUint32(a+12,true);break;
          default: v=this.meta.indices[m.index][day]?.[m.column]??NaN;
        }
        const n=rule.value;
        pass=rule.op==='gte'?v>=n:rule.op==='lte'?v<=n:rule.op==='gt'?v>n:v<n;
      }
      if(pass===any)return pass;
    }
    return !any||!rules.length;
  }
  select(view,first,end,day){
    const c=this.cfg,top=[];
    for(let a=first;a<end;a+=STRIDE){
      const packed=view.getUint32(a,true),id=packed&65535;
      if(this.exclude.has(id)||(this.picks.size&&!this.picks.has(id)))continue;
      if(c.market!=='ALL'&&c.market!==(packed>=65536?'KOSDAQ':'KOSPI'))continue;
      const close=view.getUint32(a+16,true),reference=view.getUint32(a+36,true);
      if(!reference||!this.matches(this.filters,this.any,day,view,a,id))continue;
      const gain=100*(close-reference)/reference,ratio=view.getFloat32(a+40,true),amount=view.getFloat64(a+28,true);
      if(c.rank==='ratio'&&!ratio)continue;
      const score=c.rank==='losers'?-gain:c.rank==='gain'?gain:c.rank==='ratio'?ratio:c.rank==='volume'?view.getUint32(a+20,true):amount;
      if(top.length===c.slots&&score<=top.at(-1).score)continue;
      let pos=top.length;while(pos && top[pos-1].score<score)pos--;
      top.splice(pos,0,{id,score});if(top.length>c.slots)top.pop();
    }
    return top.map(t=>t.id);
  }
  day(day,view,first,end,ranking,offsets){
    const c=this.cfg;
    if(day<c.start){this.next=ranking?.slice(0,c.slots)??this.select(view,first,end,day);return;}
    if(offsets)this.offset=offsets;
    else{this.offset.fill(-1);for(let a=first;a<end;a+=STRIDE)this.offset[view.getUint32(a,true)&65535]=a;}
    const events=[],closed=new Set(),idx=this.count++;
    const sell=(id,quote,why,limit=false)=>{
      const p=this.positions.get(id),price=quote*(limit?1:1-c.slip/100),gross=p.qty*price,cost=gross*(c.fee+c.tax)/100;
      this.cash+=gross-cost;this.totalCosts+=cost;this.volume+=gross;this.sells++;
      events.push([this.meta.codes[id],-1,p.qty,price,why]);this.positions.delete(id);closed.add(id);
    };
    // Process only information available at the open before sizing new orders.
    for(const [id,p] of this.positions){
      const a=this.offset[id];
      if(a<0){if(this.meta.seen[id]<day)sell(id,0,'자료 종료 · 회수액 0원 가정');continue;}
      const reference=view.getUint32(a+36,true);
      if(reference && p.mark!==reference){
        const ratio=p.mark/reference;p.qty*=ratio;p.entry/=ratio;
      }
      const open=view.getUint32(a+4,true);p.mark=open;
      if(p.exitSignal)sell(id,open,'전일 매도 공식 충족');
      else if(c.days && idx-p.day>=c.days)sell(id,open,'보유 기간 만료');
      else if(c.stop && open<=p.entry*(100-c.stop)/100)sell(id,open,'시가 손절');
      else if(c.take && open>=p.entry*(100+c.take)/100)sell(id,open,'시가 목표 도달',true);
    }
    let equity=this.cash;
    for(const p of this.positions.values())equity+=p.qty*p.mark;
    const budget=equity*c.invest/100/c.slots;
    for(const [rank,id] of this.next.entries()){
      if(this.positions.size>=c.slots)break;
      const a=this.offset[id];
      if(a<0||closed.has(id)||this.positions.has(id))continue;
      const price=view.getUint32(a+4,true)*(1+c.slip/100);
      const qty=Math.floor(Math.min(budget,this.cash)/(price*(1+c.fee/100)));
      if(qty<1)continue;
      const gross=price*qty,cost=gross*c.fee/100;
      this.cash-=gross+cost;this.volume+=gross;this.totalCosts+=cost;this.buys++;
      this.positions.set(id,{qty,entry:price,mark:price,day:idx});
      events.push([this.meta.codes[id],1,qty,price,'전일 '+(rank+1)+'위']);
    }
    for(const [id,p] of this.positions){
      const a=this.offset[id];if(a<0)continue;
      const hi=view.getUint32(a+8,true),lo=view.getUint32(a+12,true);
      const stop=p.entry*(100-c.stop)/100,target=p.entry*(100+c.take)/100;
      if(c.stop&&lo<=stop)sell(id,stop,'장중 손절');
      else if(c.take&&hi>=target)sell(id,target,'목표가 도달',true);
      else{
        p.mark=view.getUint32(a+16,true);
        if(c.exitConditions?.length)p.exitSignal=this.matches(c.exitConditions,c.exitJoin==='any',day,view,a,id);
      }
    }
    this.next=ranking?.slice(0,c.slots)??this.select(view,first,end,day);
    equity=this.cash;for(const p of this.positions.values())equity+=p.qty*p.mark;
    this.peak=Math.max(this.peak,equity);this.mdd=Math.max(this.mdd,1-equity/this.peak);
    this.lastEquity=Math.round(equity);if(this.compact)return;
    const holdings=Array.from(this.positions,([id,p])=>[this.meta.codes[id],Math.round(p.mark*p.qty)]);
    this.timeline.push({day,equity:Math.round(equity),cash:Math.round(this.cash),holdings,
      next:this.next.map(id=>this.meta.codes[id]),events});
  }
  result(){
    if(!this.count)throw Error('선택한 범위에 거래일이 없습니다.');
    const end={equity:this.lastEquity,cash:Math.round(this.cash)};
    return {timeline:this.timeline,summary:{capital:this.cfg.capital,equity:end.equity,cash:end.cash,
      profit:end.equity-this.cfg.capital,ret:end.equity/this.cfg.capital-1,mdd:this.mdd,
      buys:this.buys,sells:this.sells,costs:Math.round(this.totalCosts)}};
  }
}
export const screens={
  liquid:{...defaults},surge:{...defaults,minPrice:3000,minGain:3,minRatio:2,minTurnover:10,rank:'ratio'},
  dip:{...defaults,minPrice:5000,minTurnover:30,rank:'losers'}
};

async function loadSignals(meta,configs,read){
 const metrics=configs.flatMap(c=>[...conditionsOf(c),...(c.exitConditions||[])]).map(r=>measures[r.field]);
 if(!metrics.some(m=>m.event||m.index))return;
 const res=await read('technical.json');
 if(!res.ok)throw Error('기술지표 자료를 읽을 수 없습니다.');
 const data=await res.json();
 if(data.revision!==meta.revision)throw Error('시세와 지표 자료의 버전이 다릅니다.');
 meta.indices=data.indices;
 const ids=[...new Set(metrics.filter(m=>m.krx).map(m=>m.index))];
 if(ids.length>6){
  const dates=meta.panels.flatMap(p=>p.days.map(d=>d[0]));
  const positions=new Map(metrics.filter(m=>m.krx).map(m=>[m.index,m.position]));
  for(const group of new Set([...positions.values()].map(i=>Math.floor(i/64)))){
   const response=await read('indices-pack-'+group+'.bin');
   if(!response.ok)throw Error('시장지수 묶음 자료를 불러올 수 없습니다.');
   const values=new Float64Array(await response.arrayBuffer());
   for(const [code,i] of positions){
    if(Math.floor(i/64)!==group)continue;
    const series={},offset=(i%64)*dates.length;
    for(let j=0;j<dates.length;j++)series[dates[j]]=values.subarray((offset+j)*4,(offset+j+1)*4);
    meta.indices[code]=series;
   }
  }
 }else for(let i=0;i<ids.length;i+=4){
  await Promise.all(ids.slice(i,i+4).map(async code=>{
   const series=await read('index-'+code+'.json');
   if(!series.ok)throw Error('선택한 KRX 지수의 자료를 불러올 수 없습니다.');
   meta.indices[code]=await series.json();
  }));
 }
 if(!metrics.some(m=>m.event))return;
 meta.signalBits=Object.fromEntries(data.fields.map((f,i)=>[f,1<<i]));
 meta.signalDays={};
 const {start,end}=configs[0];
 const dates=meta.panels.flatMap(p=>p.days.map(d=>d[0]));
 const prior=dates.findLast(d=>d<start)||start;
 for(const panel of meta.panels){
  if(panel.days.at(-1)[0]<prior||panel.days[0][0]>end)continue;
  const res=await read('signals-'+panel.name+'.bin');
  if(!res.ok)throw Error('종목 신호 자료를 읽을 수 없습니다.');
  const words=new Uint32Array(await res.arrayBuffer()),width=meta.codes.length;
  if(words.length!==width*panel.days.length)throw Error('종목 신호 일자가 일치하지 않습니다.');
  panel.days.forEach(([day],i)=>{meta.signalDays[day]=words.subarray(i*width,(i+1)*width);});
 }
}

async function visitMarket(meta,cfg,read,visit,allowFast=true){
 const dates=meta.panels.flatMap(p=>p.days.map(d=>d[0]));
 const prior=dates.findLast(d=>d<cfg.start)||cfg.start;
 const buckets=[...new Set(cfg.symbols.map(s=>Math.floor(meta.codes.indexOf(s)/48)))];
 if(meta.fast && buckets.length && buckets.length<=6){
  const selected=new Set(cfg.symbols.map(s=>meta.codes.indexOf(s))),byDay=dates.map(()=>[]);
  for(const bucket of buckets){
   const buf=await (await read('group-'+bucket+'.bin')).arrayBuffer();
   const view=new DataView(buf);
   for(let a=0;a<buf.byteLength;a+=STRIDE){
    if(selected.has(view.getUint32(a,true)&65535))byDay[view.getUint32(a+24,true)].push(new Uint8Array(buf,a,STRIDE));
   }
  }
  for(let i=0;i<dates.length;i++){
   if(dates[i]<prior||dates[i]>cfg.end)continue;
   const sorted=byDay[i].sort((a,b)=>(new DataView(a.buffer,a.byteOffset).getUint32(0,true)&65535)-(new DataView(b.buffer,b.byteOffset).getUint32(0,true)&65535));
   const data=new Uint8Array(sorted.length*STRIDE);sorted.forEach((row,j)=>data.set(row,j*STRIDE));
   visit(dates[i],new DataView(data.buffer),0,data.length);
  }
  return;
 }
 const signature=screenSignature(cfg);
 const preset=Object.keys(screens).find(k=>allowFast && !cfg.excluded.length && !buckets.length && signature===screenSignature(screens[k]));
 const panels=(meta.fast?.[preset]||meta.panels).filter(p=>p.days.at(-1)[0]>=prior&&p.days[0][0]<=cfg.end);
 for(let i=0;i<panels.length;i+=3){
  const group=panels.slice(i,i+3);
  const buffers=await Promise.all(group.map(async p=>{
   const response=await read(p.name+'.bin');
   if(!response.ok)throw Error('시장 자료를 불러올 수 없습니다.');
   return response.arrayBuffer();
  }));
  for(let j=0;j<group.length;j++){
   const view=new DataView(buffers[j]);let offset=0;
   for(const [day,n] of group[j].days){
    const end=offset+n*STRIDE;if(day>=prior&&day<=cfg.end)visit(day,view,offset,end);offset=end;
   }
  }
 }
}
export async function runPortfolio(input,read,allowSnapshot=false){
 const meta=await (await read('index.json')).json();
 const cfg=validate(input,meta),engine=new Portfolio(cfg,meta);
 if(allowSnapshot && cfg.start===meta.panels[0].days[0][0]&&cfg.end===meta.panels.at(-1).days.at(-1)[0]&&cfg.symbols.length===0&&!cfg.excluded.length&&
    !cfg.exitConditions?.length && screenSignature(cfg)===screenSignature(defaults) && Object.keys(defaults).every(k=>k==='symbols'||k==='excluded'||cfg[k]===defaults[k])){
  const snap=await read('default.json');if(snap.ok)return snap.json();
 }
 await loadSignals(meta,[cfg],read);
 await visitMarket(meta,cfg,read,(...args)=>engine.day(...args));return engine.result();
}
export async function optimizePortfolio(input,read){
 const meta=await (await read('index.json')).json(),cfg=validate(input,meta);
 const dates=meta.panels.flatMap(p=>p.days.map(d=>d[0])).filter(d=>d>=cfg.start&&d<=cfg.end);
 if(dates.length<60)throw Error('최적화는 60거래일 이상 선택하세요.');
 if(!['return','drawdown'].includes(input.objective))throw Error('최적화 목표를 선택하세요.');
 const cut=Math.floor(.7*dates.length),split=dates[cut];
 const slots=[...new Set([Math.max(1,Math.floor(cfg.slots/2)),cfg.slots,Math.min(20,cfg.slots*2)])];
 const targets=[...new Set([cfg.take,+(cfg.take?cfg.take/2:5).toFixed(3),Math.min(1000,cfg.take?cfg.take*2:10)])];
 const candidates=slots.flatMap(slots=>targets.map(take=>new Portfolio({...cfg,slots,take},meta,true)));
 const scanner=new Portfolio({...cfg,slots:Math.max(...slots)},meta,true),offsets=new Int32Array(meta.codes.length);
 let ranks=[],validation,ranking;
 await loadSignals(meta,[cfg],read);
 await visitMarket(meta,cfg,read,(day,view,first,end)=>{
  offsets.fill(-1);for(let a=first;a<end;a+=STRIDE)offsets[view.getUint32(a,true)&65535]=a;
  if(day===split){
   ranking=candidates.map(p=>({slots:p.cfg.slots,take:p.cfg.take,stats:p.result().summary}));
   ranking.sort((a,b)=>Number(!a.stats.buys)-Number(!b.stats.buys)||
    (input.objective==='drawdown'?a.stats.mdd-b.stats.mdd:b.stats.ret-a.stats.ret)||b.stats.ret-a.stats.ret||a.slots-b.slots);
   validation=[cfg,{...cfg,slots:ranking[0].slots,take:ranking[0].take}].map(c=>{
    const p=new Portfolio({...c,start:split},meta,true);p.next=ranks.slice(0,c.slots);return p;
   });
  }
  ranks=scanner.select(view,first,end,day);
  for(const p of validation||candidates)p.day(day,view,first,end,ranks,offsets);
 });
 return {training:[dates[0],dates[cut-1]],validation:[split,dates.at(-1)],ranking,
   original:validation[0].result().summary,winner:validation[1].result().summary};
}

export async function comparePortfolios(input,read){
 const meta=await (await read('index.json')).json(),base=validate(input.base,meta);
 if(!Array.isArray(input.formulas)||input.formulas.length<2||input.formulas.length>6)throw Error('비교할 공식 2~6개를 선택하세요.');
 const shared={};for(const k of ['start','end','market','symbols','excluded','capital','tax','fee','slip'])shared[k]=base[k];
 const configs=input.formulas.map(f=>validate({...f,...shared},meta));
 const engines=configs.map(c=>new Portfolio(c,meta,true)),curves=engines.map(()=>[]),dates=[];
 const sameScreen=configs.every(c=>screenSignature(c)===screenSignature(configs[0]));
 const offsets=new Int32Array(meta.codes.length);
 await loadSignals(meta,configs,read);
 await visitMarket(meta,configs[0],read,(day,view,first,end)=>{
  offsets.fill(-1);for(let a=first;a<end;a+=STRIDE)offsets[view.getUint32(a,true)&65535]=a;
  engines.forEach((p,i)=>{p.day(day,view,first,end,null,offsets);if(day>=base.start)curves[i].push(p.lastEquity);});
  if(day>=base.start)dates.push(day);
 },sameScreen);
 return {dates,results:engines.map((p,i)=>({stats:p.result().summary,curve:curves[i]}))};
}
