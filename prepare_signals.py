"""Build point-in-time stock signals and market-index measurements for the replay panels."""
from pathlib import Path
from urllib.request import urlopen
from xml.etree import ElementTree
import datetime
import json
import struct
import duckdb

ROOT = Path(__file__).resolve().parent
PANELS = ROOT / 'public/private/panels'
meta = json.loads((PANELS/'index.json').read_text())
dates = [d for panel in meta['panels'] for d, n in panel['days']]
codes = {c: i for i, c in enumerate(meta['codes'])}

# Keep the exchange movement flags wherever the archive supplies them. From 2026
# the source only records direction. Infer regular-session limits conservatively.
db = duckdb.connect()
db.read_parquet(str(ROOT/'data/raw/*.parquet')).create_view('bars')
db.execute("""create macro tick(p) as case when p<2000 then 1 when p<5000 then 5
 when p<20000 then 10 when p<50000 then 50 when p<200000 then 100 when p<500000 then 500 else 1000 end""")
signals = {
    'limitUp': "ChangeCode='4' or (regular and Close=upperBound and High<=upperBound and Low>=lowerBound)",
    'limitDown': "ChangeCode='5' or (regular and Close=lowerBound and High<=upperBound and Low>=lowerBound)",
}
for length in (5, 20, 60, 120):
    signals[f'above{length}'] = f'price>ma{length}'
    signals[f'below{length}'] = f'price<ma{length}'
for short, long in ((5, 20), (20, 60), (60, 120)):
    signals[f'gold{short}_{long}'] = f'ma{short}>ma{long} and prev{short}<=prev{long}'
    signals[f'dead{short}_{long}'] = f'ma{short}<ma{long} and prev{short}>=prev{long}'
signals.update(highBreak='price>priorHigh and n>20', lowBreak='price<priorLow and n>20',
               bollUp='sd20>0 and price>ma20+2*sd20', bollDown='sd20>0 and price<ma20-2*sd20')
for n in (10,20):
    signals[f'momentumUp{n}']=f'price>lag{n}'
    signals[f'momentumDown{n}']=f'price<lag{n}'
for n in (14,20):
    signals[f'rsiLow{n}']=f'n>{n} and ups{n} < .35*movement{n} and movement{n}>0'
    signals[f'rsiHigh{n}']=f'n>{n} and ups{n} > .65*movement{n} and movement{n}>0'
signals.update(volumeBull='n>20 and Volume>=1.5*priorVol and Close>Open',volumeBear='n>20 and Volume>=1.5*priorVol and Close<Open',
               bandMean='price>=ma20')
rsi_columns=','.join(f'sum({expr}) over (partition by Code order by Date rows {n-1} preceding) {name}{n}' for n in (14,20) for expr,name in [('greatest(change,0)','ups'),('abs(change)','movement')])
averages = ','.join(f'case when n>={k} then round(avg(price) over (partition by Code order by Date rows {k-1} preceding),8) end ma{k}' for k in (5,20,60,120))
previous = ','.join(f'lag(ma{k}) over w prev{k}' for k in (5,20,60,120))
mask = '+'.join(f'(case when ({expr}) then {1<<i} else 0 end)' for i,expr in enumerate(signals.values()))
db.execute(f"""create temp table derived as with eligible as (
 select *,Close-Changes as ref,lag(Close) over w prevClose,row_number() over w n from bars
 where Market in ('KOSPI','KOSDAQ','KOSDAQ GLOBAL') and least(Open,High,Low,Close,Volume)>0
 and Low<=least(Open,Close) and High>=greatest(Open,Close)
 window w as (partition by Code order by Date)
), adjusted as (
 select *,exp(sum(case when prevClose>0 and ref>0 and ref!=prevClose then ln(prevClose::double/ref) else 0 end) over
 (partition by Code order by Date rows unbounded preceding)) factor,
 greatest(1,((ref*3)//(10*tick(ref)))*tick(ref)) delta from eligible
), prices as (
 select *,round(Close*factor,8) price, ((ref+delta)//tick(ref+delta))*tick(ref+delta) upperBound,
 ((ref-delta+tick(ref-delta)-1)//tick(ref-delta))*tick(ref-delta) lowerBound,
 Date>='2026-01-01' and n>1 and ref=prevClose and ref>1 as regular from adjusted
), differences as (
 select *,price-lag(price) over w change,lag(price,10) over w lag10,lag(price,20) over w lag20 from prices window w as (partition by Code order by Date)
), means as (
 select *,{averages},{rsi_columns},avg(Volume) over (partition by Code order by Date rows between 20 preceding and 1 preceding) priorVol,stddev_pop(price) over (partition by Code order by Date rows 19 preceding) sd20,
 max(High*factor) over (partition by Code order by Date rows between 20 preceding and 1 preceding) priorHigh,
 min(Low*factor) over (partition by Code order by Date rows between 20 preceding and 1 preceding) priorLow from differences
), history as (
 select *,{previous} from means window w as (partition by Code order by Date)
)
select Date::date as day,Code,{mask} as flags from history where Date between ? and ?""",[dates[0],dates[-1]])
for panel in meta['panels']:
    offsets = {day:i*len(codes) for i,(day,n) in enumerate(panel['days'])}
    data = bytearray(4*len(codes)*len(offsets))
    rows = db.execute("select day::varchar,code,flags from derived where day between ? and ?",
                      [panel['days'][0][0],panel['days'][-1][0]])
    while batch:=rows.fetchmany(30000):
        for day, code, flags in batch:
            struct.pack_into('<I', data, 4*(offsets[day]+codes[code]), flags)
    (PANELS/('signals-'+panel['name']+'.bin')).write_bytes(data)

indices = {}
for symbol in ('KOSPI','KOSDAQ'):
    url = f'https://fchart.stock.naver.com/sise.nhn?symbol={symbol}&timeframe=day&count=2500&requestType=0'
    with urlopen(url,timeout=30) as response:
        chart = ElementTree.fromstring(response.read().decode('euc-kr'))
    series = sorted((datetime.date.fromisoformat(parts[0]).isoformat(),float(parts[4]))
                    for row in chart.iter('item') if (parts:=row.attrib['data'].split('|')))
    closes = [v for d,v in series]
    values = {day:[close,(close/closes[i-1]-1)*100,(close/(sum(closes[i-19:i+1])/20)-1)*100,
                    (close/(sum(closes[i-59:i+1])/60)-1)*100]
              for i,(day,close) in enumerate(series) if i>=59}
    missing = set(dates)-values.keys()
    if missing:
        raise ValueError(f'{symbol} 지수 누락 {sorted(missing)}')
    indices[symbol] = {day:[round(x,8) for x in values[day]] for day in dates}
(PANELS/'technical.json').write_text(json.dumps(dict(revision=meta['revision'],fields=list(signals),indices=indices),separators=(',',':')))
print(f'{len(dates)}거래일 · {len(signals)}개 종목 신호 · 지수 {len(indices)}개')
