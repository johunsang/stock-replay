const $=id=>document.getElementById(id);
const ns='http://www.w3.org/2000/svg';
function node(tag,attrs,parent){
 const e=document.createElementNS(ns,tag);
 for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);
 parent.append(e);return e;
}
let frame=0, step=0, total=0, update=()=>{}, playing=false, intro=0;
const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
function stop(){
 cancelAnimationFrame(frame);cancelAnimationFrame(intro);frame=intro=0;playing=false;
 $('play').textContent='▶ 재생';$('play').setAttribute('aria-pressed','false');
}
function position(value){
 step=Math.max(0,Math.min(total,Math.round(value)));$('seek').value=step;
 $('seek').style.setProperty('--fill',(100*step/Math.max(1,total))+'%');update(step);
}
function start(){
 stop();if(step>=total)position(0);
 let time=performance.now(),fraction=step;playing=true;$('play').textContent='Ⅱ 정지';$('play').setAttribute('aria-pressed','true');
 function advance(now){
   fraction+=(now-time)/1000*Math.max(10,total/16)*Number($('speed').value);time=now;
   position(fraction);if(step>=total){stop();return;}frame=requestAnimationFrame(advance);
 }
 frame=requestAnimationFrame(advance);
}
$('play').onclick=()=>playing?stop():start();
$('seek').oninput=()=>{stop();position(+$('seek').value);};
document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});

export function attachReplay(svg,r,c,X,Y,series,format){
 const resume=playing;const ratio=total?step/total:1;stop();
 total=r.dates.length;$('seek').max=total;
 const defs=node('defs',{},svg), clip=node('clipPath',{id:'daysShown'},defs);
 const rect=node('rect',{x:50,y:0,height:215,width:660},clip);
 const group=node('g',{'clip-path':'url(#daysShown)'},svg);
 const [hold,strategy]=svg.querySelectorAll('polyline');
 const gradient=node('linearGradient',{id:'equityFill',x1:0,y1:0,x2:0,y2:1,gradientUnits:'objectBoundingBox'},defs);
 node('stop',{offset:'0%','stop-color':'#53f4ba','stop-opacity':'.34'},gradient);
 node('stop',{offset:'100%','stop-color':'#53f4ba','stop-opacity':'0'},gradient);
 node('polygon',{points:strategy.getAttribute('points')+' '+X(total)+',208 '+X(0)+',208',fill:'url(#equityFill)'},group);
 group.append(hold,strategy);
 const trades=new Map();
 for(const t of r.valid.ledger){if(!trades.has(t.day))trades.set(t.day,[]);trades.get(t.day).push(t);}
 const markers=node('g',{},group);
 for(let i=1;i<=total;i++){
   const event=trades.get(r.dates[i-1]);if(!event)continue;
   const x=X(i), y=Y(series[0][i]), buy=event[0].side==='매수';
   const marker=node('path',{d:buy?'M -3 5 L 0 0 L 3 5 Z':'M -3 -5 L 0 0 L 3 -5 Z',transform:'translate('+x+' '+y+')',fill:buy?'#65f6b1':'#ffa875'},markers);
   node('title',{},marker).textContent=r.dates[i-1]+' '+event.map(t=>t.side).join('·');
 }
 const cursor=node('line',{y1:15,y2:209,stroke:'#a473ef','stroke-dasharray':'3 4'},svg);
 const dot=node('circle',{r:4.5,fill:'#3be7ac',stroke:'white','stroke-width':2,class:'plot-dot'},svg);
 update=i=>{
   const x=X(i),day=r.dates[Math.max(0,i-1)],events=i?trades.get(day):null;
   rect.setAttribute('width',x-50+1);cursor.setAttribute('x1',x);cursor.setAttribute('x2',x);
   dot.setAttribute('cx',x);dot.setAttribute('cy',Y(series[0][i]));
   $('playDate').textContent=i?day:'검증 시작 전';$('playMoney').textContent=format(i?r.valid.curve[i-1]:c.capital);
   $('playEvent').textContent=events?events.map(t=>t.side+' '+Number(t.size.toFixed(2)).toLocaleString()+'주').join(' · '):i+' / '+total+' 거래일';
 };
 if(resume){position(ratio*total);start();return;}
 if(reduced()){position(total);return;}
 const begin=performance.now();
 function reveal(now){
   const progress=Math.min(1,(now-begin)/700);
   position(total*(1-(1-progress)**2));
   if(progress<1)intro=requestAnimationFrame(reveal);
 }
 position(0);intro=requestAnimationFrame(reveal);
}
