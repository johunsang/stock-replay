import {readFile,writeFile} from 'node:fs/promises';
import {runPortfolio,defaults} from './portfolio.mjs';
const dir=new URL('./public/private/panels/',import.meta.url);
const index=JSON.parse(await readFile(new URL('index.json',dir)));
const cfg={...defaults,start:index.panels[0].days[0][0],end:index.panels.at(-1).days.at(-1)[0]};
const result=await runPortfolio(cfg,async name=>new Response(await readFile(new URL(name,dir))));
await writeFile(new URL('default.json',dir),JSON.stringify(result));
