"""Prepare quarterly day-major panels from the same pinned KRX archive as prepare_kr."""
import json
import struct
from itertools import groupby
from pathlib import Path
import duckdb

ROOT = Path(__file__).resolve().parent
DEST = ROOT / 'public/private/panels'
DEST.mkdir(exist_ok=True, parents=True)
catalog = json.loads((ROOT/'public/market/kr.json').read_text())
codes = sorted(catalog['stocks'])
indices = {code:i for i,code in enumerate(codes)}
meta = dict(codes=codes, seen=[catalog['stocks'][code]['seen'] for code in codes],
            revision=catalog['info']['revision'], panels=[])
db = duckdb.connect()
db.read_parquet(str(ROOT/'data/raw/*.parquet')).create_view('bars')
bars = db.execute("""
with eligible as (
 select Date,Code,Market,Open,High,Low,Close,Volume,Amount,Changes,
  avg(Volume) over (partition by Code order by Date rows between 20 preceding and 1 preceding) as avgvol,
  count(*) over (partition by Code order by Date rows between 20 preceding and 1 preceding) as samples
 from bars
 where Market in ('KOSPI','KOSDAQ','KOSDAQ GLOBAL') and least(Open,Low,High,Close,Volume)>0
 and Low<=least(Open,Close) and High>=greatest(Open,Close)
)
select Date::date, Code, Market, Open, High, Low, Close, Volume, Amount, Close-Changes,
 case when samples=20 then Volume/avgvol else 0 end
from eligible where Date between ? and ? order by Date,Code
""",[catalog['info']['start'],catalog['info']['end']])
def records():
    while batch:=bars.fetchmany(30000):
        yield from batch
# Unsigned integer prices/volume, Float64 turnover in won, reference close and Float32 volume ratio.
record = struct.Struct('<7IdIf')
assert record.size == 44
def quarter(row):
    day = row[0]
    return f'{day.year}Q{(day.month-1)//3+1}'
count = 0
for name, panel in groupby(records(),quarter):
    days = []
    with (DEST/(name+'.bin')).open('wb') as out:
        for day, group in groupby(panel,key=lambda r:r[0]):
            n=0
            for _,code,mkt,op,hi,lo,close,volume,amount,reference,ratio in group:
                ident=indices[code] + (65536 if mkt!='KOSPI' else 0)
                out.write(record.pack(ident,int(op),int(hi),int(lo),int(close),int(volume),0,float(amount or 0),
                                      max(0,int(reference or 0)),ratio or 0))
                n+=1
            days.append([day.isoformat(),n]); count+=n
    meta['panels'].append(dict(name=name,days=days))
assert count == catalog['info']['bars'], (count,catalog['info']['bars'])
(DEST/'index.json').write_text(json.dumps(meta,separators=(',',':')))
print(len(meta['panels']),count)
