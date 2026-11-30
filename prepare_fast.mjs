// Index the exact source bars for small watchlists and common whole-market screens.
import fs from 'node:fs/promises';
import {Portfolio,screens} from './portfolio.mjs';
const dir=new URL('./public/private/panels/',import.meta.url),file=s=>new URL(s,dir);
const meta=JSON.parse(await fs.readFile(file('index.json')));
const ids=Object.keys(screens),scans=ids.map(k=>new Portfolio({...screens[k],slots:20},meta));
const eligible=ids.map(()=>new Set()),indices=ids.map(()=>[]);
const groups=Array.from({length:Math.ceil(meta.codes.length/48)},(_,i)=>'group-'+i+'.bin');
for(const group of groups)await fs.writeFile(file(group),Buffer.alloc(0));
let dateIndex=0;
for(const panel of meta.panels){
 const buf=await fs.readFile(file(panel.name+'.bin')),view=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
 let off=0;const lists=groups.map(()=>[]),fast=ids.map(()=>[]),counts=ids.map(()=>[]);
 for(const [day,n] of panel.days){
  const end=off+n*44;
  scans.forEach((scan,i)=>scan.select(view,off,end).forEach(id=>eligible[i].add(id)));
  const sizes=ids.map(()=>0);
  for(let a=off;a<end;a+=44){
   const id=view.getUint32(a,true)&65535;view.setUint32(a+24,dateIndex,true);
   const record=buf.subarray(a,a+44);lists[Math.floor(id/48)].push(record);
   for(let i=0;i<ids.length;i++)if(eligible[i].has(id)){fast[i].push(record);sizes[i]++;}
  }
  sizes.forEach((size,i)=>counts[i].push([day,size]));dateIndex++;off=end;
 }
 for(let i=0;i<groups.length;i++)await fs.appendFile(file(groups[i]),Buffer.concat(lists[i]));
 for(let i=0;i<ids.length;i++){
  const name=ids[i]+'-'+panel.name;await fs.writeFile(file(name+'.bin'),Buffer.concat(fast[i]));
  indices[i].push({name,days:counts[i]});
 }
}
meta.fast=Object.fromEntries(ids.map((k,i)=>[k,indices[i]]));
await fs.writeFile(file('index.json'),JSON.stringify(meta));
