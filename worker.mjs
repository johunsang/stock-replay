import {runPortfolio,optimizePortfolio,comparePortfolios} from './portfolio.mjs';
import {research} from './public/engine.mjs';

function json(value,status=200) {
  return Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
function bad(text,status=400) { return json({error:text},status); }

export class Notebook {
  constructor(ctx) { this.store = ctx.storage; this.id=ctx.id.toString(); }
  async fetch(request) {
    const path=new URL(request.url).pathname;
    if (path==='/api/notebook/key' && request.method==='POST') {
      const secret=crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
      await this.store.put('apiDigest',await digest(secret));
      return json({key:this.id+'.'+secret},201);
    }
    if (path.startsWith('/api/v1/')) {
      const secret=request.headers.get('Authorization').split('.')[1];
      if (await digest(secret)!==await this.store.get('apiDigest')) return bad('읽기 키가 유효하지 않습니다.',401);
      const item=await this.store.get('f:'+path.split('/')[4]);
      if (!item) return bad('이 보관함에서 공식을 찾을 수 없습니다.',404);
      const day=new Date().toISOString().slice(0,10);
      const allowed=await this.store.transaction(async txn=>{
        const prev=await txn.get('usage');
        const n=(prev?.day===day?prev.count:0)+1;
        if (n>100) return false;
        await txn.put('usage',{day,count:n}); return true;
      });
      if(item.cfg?.kind==='portfolio')delete item.cfg.growth;
      return allowed?json(item):bad('UTC 기준 일일 100회 한도에 도달했습니다.',429);
    }
    const list = Array.from((await this.store.list({prefix:'f:'})).values());
    if (request.method==='GET') {
      for(const item of list)if(item.cfg?.kind==='portfolio')delete item.cfg.growth;
      return json(list);
    }
    if (request.method==='POST') {
      if (list.length>=40) return bad('보관함에는 공식 40개까지 저장할 수 있습니다.');
      const {name,cfg} = await request.json();
      if (typeof name!=='string' || !name.trim() || name.length>60 || !cfg || typeof cfg!=='object') return bad('공식 이름과 설정을 확인하세요.');
      if(cfg.kind==='portfolio')delete cfg.growth;
      const id=crypto.randomUUID();
      await this.store.put('f:'+id,{id,name:name.trim(),cfg,at:new Date().toISOString()});
      return json({id},201);
    }
    if (request.method==='DELETE') {
      const id = new URL(request.url).searchParams.get('id');
      return json({deleted:await this.store.delete('f:'+id)});
    }
    return bad('지원하지 않는 요청입니다.',405);
  }
}
async function digest(s) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));
  return [...new Uint8Array(bytes)].map(n=>n.toString(16).padStart(2,'0')).join('');
}
async function asset(env,request,path) {
  return env.ASSETS.fetch(new Request(new URL(path,request.url),{method:'GET'}));
}
const publicPath = /^\/(?:|index\.html|style\.css|terminal\.jpg|app\.mjs|portfolio-ui\.mjs|catalog-ui\.mjs|market\/index-list\.mjs|amount\.mjs|buy-conditions\.mjs|portfolio-ui\.css|replay\.mjs|engine\.mjs|market\/(?:kr|catalog)\.json|fonts\/(?:(?:Galmuri11|PretendardVariable)\.woff2|(?:Galmuri|Pretendard)-LICENSE\.txt))$/;
export default {
  async fetch(request,env) {
    const {pathname,origin} = new URL(request.url);
    if (!pathname.startsWith('/api/')) {
      if (!publicPath.test(pathname)) return bad('페이지를 찾을 수 없습니다.',404);
      return env.ASSETS.fetch(request);
    }
    if (request.headers.get('Origin') && request.headers.get('Origin')!==origin) return bad('요청 출처를 확인하세요.',403);
    if (env.LIMITER && !(await env.LIMITER.limit({key:request.headers.get('CF-Connecting-IP')||'local'})).success)
      return bad('잠시 후 다시 실행하세요.',429);
    if (request.method==='POST') {
      if (!request.headers.get('content-type')?.includes('application/json')) return bad('JSON 요청이 필요합니다.',415);
      const size = Number(request.headers.get('content-length'));
      if (!size || size>(pathname==='/api/compare'?65536:8192)) return bad('요청 크기를 확인하세요.',413);
    }
    if (pathname==='/api/notebook' || pathname==='/api/notebook/key') {
      if (pathname.endsWith('/key') && request.method!=='POST') return bad('POST 요청이 필요합니다.',405);
      const key = request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
      if (!key) return bad('보관함 연결 키를 확인하세요.',401);
      return env.BOOKS.get(env.BOOKS.idFromName(key)).fetch(request);
    }
    const external=/^\/api\/v1\/formulas\/[0-9a-f-]{36}\/backtest$/.test(pathname) && request.method==='GET';
    if (!external && (!['/api/research','/api/portfolio','/api/optimize','/api/compare'].includes(pathname) || request.method!=='POST')) return bad('지원하지 않는 요청입니다.',404);
    try {
      let cfg, item;
      if (external) {
        const token=request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})\.[a-f0-9]{64}$/);
        if (!token) return bad('전용 읽기 키가 필요합니다.',401);
        let id;
        try { id=env.BOOKS.idFromString(token[1]); } catch { return bad('키가 유효하지 않습니다.',401); }
        const stored=await env.BOOKS.get(id).fetch(request);
        if (!stored.ok) return stored;
        item=await stored.json();
        cfg=item.cfg;
      } else cfg = await request.json();
      if (pathname==='/api/compare')return json(await comparePortfolios(cfg,name=>asset(env,request,'/private/panels/'+name)));
      if (pathname==='/api/optimize')return json(await optimizePortfolio(cfg,name=>asset(env,request,'/private/panels/'+name)));
      if (pathname==='/api/portfolio' || (external && cfg.kind==='portfolio')) {
        const report=await runPortfolio(cfg,name=>asset(env,request,'/private/panels/'+name),true);
        return external?json({version:1,id:item.id,name:item.name,formula:cfg,summary:report.summary,
          period:[report.timeline[0].day,report.timeline.at(-1).day]}):json(report);
      }
      const symbol = cfg.symbol;
      if (typeof symbol!=='string' || !/^[A-Z0-9]{1,6}$/.test(symbol)) return bad('종목을 선택하세요.');
      const kr = /^[A-Z0-9]{6}$/.test(symbol);
      const res = await asset(env,request,(kr?'/private/':'/market/')+symbol+'.json');
      if (!res.ok) return bad('해당 종목의 거래 가능한 일봉이 없습니다.',404);
      const rows=await res.json();
      const {first,cut,last,...report}=research(rows,cfg);
      if (external) {
        const summary=({ret,cagr,mdd,sharpe,trades,cash})=>({totalReturn:ret,annualizedReturn:cagr,maxDrawdown:mdd,sharpe,trades,endingCapital:cash});
        return json({version:1,id:item.id,name:item.name,symbol,formula:report.best,settings:cfg,
          training:[rows[first][0],rows[cut-1][0]],validation:[rows[cut][0],rows[last][0]],
          strategy:summary(report.valid),buyAndHold:summary(report.hold)});
      }
      return json({...report,trainStart:rows[first][0],trainEnd:rows[cut-1][0],dates:rows.slice(cut,last+1).map(r=>r[0])});
    } catch(e) {
      return bad(e instanceof SyntaxError ? '데이터 형식을 확인하세요.' : e.message);
    }
  }
};
