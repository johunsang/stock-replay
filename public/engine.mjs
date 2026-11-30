export const rules = {
  trend: ['이동평균', '종가가 이동평균 위면 매수, 아래면 매도'],
  momentum: ['모멘텀', '종가가 N일 전보다 높으면 매수, 낮으면 매도'],
  breakout: ['가격 돌파', '종가가 직전 N일 최고가를 넘으면 매수, 최저가를 밑돌면 매도'],
  rsi: ['RSI 반전', '단순평균 RSI가 35 미만이면 매수, 65 초과면 매도'],
  volume: ['거래량 추세', '거래량이 직전 N일 평균의 1.5배 이상이고 양봉이면 매수, 음봉이면 매도'],
  band: ['볼린저 밴드', '종가가 평균 − 2표준편차 아래면 매수, 평균 이상이면 매도']
};
export function signals(rows, n) {
  const series = Object.fromEntries(Object.keys(rules).map(k => [k, new Int8Array(rows.length)]));
  for (let i = n; i < rows.length; i++) {
    let volume = 0, sum = 0, up = 0, down = 0, hi = -Infinity, lo = Infinity;
    const close = rows[i][4];
    for (let j = i-n+1; j <= i; j++) {
      const delta = rows[j][4] - rows[j-1][4];
      sum += rows[j][4];
      volume += rows[j-1][5];
      up += Math.max(0, delta);
      down += Math.max(0, -delta);
      hi = Math.max(hi, rows[j-1][2]);
      lo = Math.min(lo, rows[j-1][3]);
    }
    const mean = sum / n;
    let variance = 0;
    for (let j = i-n+1; j <= i; j++) variance += (rows[j][4] - mean) ** 2;
    const rsi = up + down ? 100 * up / (up + down) : 50;
    series.volume[i] = rows[i][5] >= 1.5*volume/n ? Math.sign(close-rows[i][1]) : 0;
    series.trend[i] = Math.sign(close - mean);
    series.momentum[i] = Math.sign(close - rows[i-n][4]);
    series.breakout[i] = close > hi ? 1 : close < lo ? -1 : 0;
    series.rsi[i] = rsi < 35 ? 1 : rsi > 65 ? -1 : 0;
    series.band[i] = close < mean - 2 * Math.sqrt(variance/n) ? 1 : close >= mean ? -1 : 0;
  }
  return series;
}

export function simulate(rows, first, last, formula, series, cfg, details=false) {
  let entry = 0, entered = 0;
  let cash = cfg.capital, qty = 0, peak = cash, mdd = 0, prev = cash, trades = 0, sum = 0, squares = 0;
  const curve = [], ledger = [];
  const fee = cfg.fee / 100, slip = cfg.slip / 100, tax = cfg.tax / 100;
  function order(buy, quote, i) {
    const price = quote * (buy ? 1 + slip : 1-slip);
    const unit = rows[i][6] || 1;
    const size = buy ? Math.floor(cash * cfg.weight / 100 / (price/unit * (1+fee))) / unit : qty;
    if (!size) return;
    const gross = size * price;
    cash += buy ? -gross * (1+fee) : gross * (1-fee-tax);
    qty += buy ? size : -size;
    if (buy) { entry = price; entered = i; }
    trades++;
    if (details) ledger.push({day: rows[i][0], side: buy ? '매수' : '매도', size: size*unit, price: price/unit, cost: gross * (buy ? fee : fee+tax)});
  }
  for (let i = first; i <= last; i++) {
    const [day, open,,,close] = rows[i];
    if (formula === null) {
      if (i === first) order(true, open, i);
    } else if (i > 0) {
      const votes = formula.keys.map(k => series[k][i-1]);
      const target = qty ? -1 : 1;
      const pass = formula.join === 'all' ? votes.every(v => v === target) : votes.some(v => v === target);
      const previous = rows[i-1][4];
      const riskExit = qty && ((cfg.stop && previous <= entry*(1-cfg.stop/100)) ||
        (cfg.take && previous >= entry*(1+cfg.take/100)) || (cfg.maxDays && i-entered >= cfg.maxDays));
      if (riskExit || (qty && cfg.exitMask?.[i-1]) || (pass && (qty || !cfg.filterMask || cfg.filterMask[i-1]))) order(!qty, open, i);
    }
    if (i === last && qty) order(false, close, i);
    const value = cash + qty * close;
    peak = Math.max(peak, value);
    mdd = Math.max(mdd, 1 - value/peak);
    const daily = value / prev - 1;
    sum += daily;
    squares += daily ** 2;
    prev = value;
    if (details) curve.push(value);
  }
  const days = last-first+1;
  const std = Math.sqrt(Math.max(0, (squares-sum*sum/days)/(days-1)));
  const years = Math.max(1,(Date.parse(rows[last][0])-Date.parse(rows[first][0]))/86400000)/365.25;
  return {ret: cash/cfg.capital-1, cagr: (cash/cfg.capital)**(1/years)-1, mdd,
    sharpe: std > 1e-12 ? Math.sqrt(252)*sum/days/std : 0, trades, cash, curve, ledger};
}

export function formulas(cfg) {
  if (cfg.mode === 'fixed') return [{keys: cfg.keys, n: cfg.n, join: cfg.join}];
  const spans = [...new Set([Math.max(2, Math.round(cfg.n/2)), cfg.n, Math.min(240, cfg.n*2)])];
  const all = [];
  for (const n of spans) {
    for (let mask = 1; mask < 2 ** cfg.keys.length; mask++) {
      all.push({n, keys: cfg.keys.filter((_, i) => mask & (1 << i)), join: cfg.join});
    }
  }
  return all;
}

export function research(rows, cfg) {
  if (!Array.isArray(cfg.keys) || !cfg.keys.length || !cfg.keys.every(k=>Object.hasOwn(rules,k))) throw Error('기법을 하나 이상 선택하세요.');
  for (const [key,min,max] of [['n',2,cfg.mode==='fixed'?240:120],['weight',1,100],['capital',1,1e12],['fee',0,5],['tax',0,5],['slip',0,5],['train',50,85],['stop',0,95],['take',0,500],['maxDays',0,500]]) {
    if (!Number.isFinite(cfg[key]) || cfg[key]<min || cfg[key]>max) throw Error('실험 조건의 숫자 범위를 확인하세요.');
  }
  if (!Number.isInteger(cfg.n)) throw Error('기준 기간은 정수로 입력하세요.');
  if (cfg.keys.length>6 || new Set(cfg.keys).size!==cfg.keys.length ||
      !['all','any'].includes(cfg.join) || !['fixed','search'].includes(cfg.mode) ||
      !['growth','defense','balance'].includes(cfg.goal)) throw Error('공식 설정을 확인하세요.');
  const filters = cfg.filters || [];
  if (!Array.isArray(filters) || filters.length>4) throw Error('추가 조건은 최대 4개입니다.');
  const entries=filters.filter(f=>f.side!=='exit'), exits=filters.filter(f=>f.side==='exit');
  cfg = {...cfg, filterMask: entries.length ? makeMask(rows, entries) : null,
    exitMask: exits.length ? makeMask(rows, exits) : null};
  const choices = formulas(cfg);
  // Every candidate starts after the longest warm-up, on exactly the same dates.
  const first = Math.max(rows.findIndex(r => r[0]>=cfg.start), filters.length ? 21 : 0, ...choices.map(f=>f.n+1));
  const last = rows.findLastIndex(r=>r[0]<=cfg.end);
  if (cfg.start > cfg.end || !rows.some(r=>r[0]>=cfg.start) || last-first+1<160) throw Error('가장 긴 지표의 준비 기간을 제외하고 160거래일 이상을 선택하세요.');
  const cut = first+Math.floor((last-first+1)*cfg.train/100);
  const cache = new Map();
  for (const n of new Set(choices.map(f=>f.n))) cache.set(n, signals(rows,n));
  const ranking = choices.map(f=>({f, fit:simulate(rows, first, cut-1, f, cache.get(f.n), cfg)}));
  const score = m => cfg.goal==='growth' ? m.cagr : cfg.goal==='defense' ? -m.mdd : m.sharpe;
  ranking.sort((a,b)=> Number(!a.fit.trades)-Number(!b.fit.trades) || score(b.fit)-score(a.fit) || b.fit.ret-a.fit.ret || a.f.keys.length-b.f.keys.length);
  const f = ranking[0].f;
  return {first,cut,last, ranking, best:f,
    valid:simulate(rows,cut,last,f,cache.get(f.n),cfg,true),
    hold:simulate(rows,cut,last,null,null,cfg,true)};
}

export const fields = {open:'시가', high:'고가', low:'저가', close:'종가', prev:'전일 종가',
  sma:'20일 평균 종가', high20:'직전 20일 최고가', low20:'직전 20일 최저가', vol:'거래량', vavg:'직전 20일 평균 거래량'};
function makeMask(rows, filters) {
  const isVolume = k => ['vol','vavg'].includes(k);
  for (const {left,right,op,mult} of filters) {
    if (!Object.hasOwn(fields,left) || !Object.hasOwn(fields,right) || isVolume(left)!==isVolume(right) ||
      !['>','<'].includes(op) || !Number.isFinite(mult) || mult<=0 || mult>100)
      throw Error('같은 단위의 값과 0 초과 100 이하 배수를 선택하세요.');
  }
  return rows.map((row,i) => {
    if (i<20) return false;
    const prior=rows.slice(i-20,i);
    const v={open:row[1],high:row[2],low:row[3],close:row[4],prev:rows[i-1][4],vol:row[5],
      sma:(prior.slice(1).reduce((s,r)=>s+r[4],0)+row[4])/20, high20:Math.max(...prior.map(r=>r[2])),
      low20:Math.min(...prior.map(r=>r[3])),vavg:prior.reduce((s,r)=>s+r[5],0)/20};
    return filters.every(f=>f.op==='>' ? v[f.left]>v[f.right]*f.mult : v[f.left]<v[f.right]*f.mult);
  });
}
