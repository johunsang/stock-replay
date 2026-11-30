"""Build five-year KOSPI/KOSDAQ research series. Run with uv run --with duckdb."""
import datetime as dt
import hashlib
import itertools
import json
import re
from pathlib import Path
from urllib.request import urlopen
import duckdb

ROOT = Path(__file__).resolve().parent
RAW = ROOT/'data/raw'
OUT = ROOT/'public/private'
OUT.mkdir(exist_ok=True)
RAW.mkdir(exist_ok=True, parents=True)
meta = json.load(urlopen('https://api.github.com/repos/FinanceData/marcap/commits/master', timeout=30))
revision = meta['sha']
tree = json.load(urlopen(f'https://api.github.com/repos/FinanceData/marcap/git/trees/{revision}?recursive=1', timeout=30))
today = dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).date()
for item in tree['tree']:
    hit = re.fullmatch(r'data/marcap-(\d{4})\.parquet', item['path'])
    if not hit or int(hit[1]) < today.year - 5:
        continue
    path = RAW / (hit[1]+'.parquet')
    def valid(data):
        return hashlib.sha1(f'blob {len(data)}\0'.encode()+data).hexdigest() == item['sha']
    if not path.exists() or not valid(path.read_bytes()):
        data = urlopen(f'https://raw.githubusercontent.com/FinanceData/marcap/{revision}/'+item['path'], timeout=90).read()
        if not valid(data):
            raise ValueError('원본 검사 실패 '+hit[1])
        tmp = path.with_suffix('.tmp')
        tmp.write_bytes(data)
        tmp.replace(path)

db = duckdb.connect()
db.read_parquet(str(RAW/'*.parquet')).create_view('bars')
end = db.execute('select max(Date)::date from bars').fetchone()[0]
start = db.execute("select (?::DATE - interval '5 year' + interval '1 day')::date",[end]).fetchone()[0]
cursor = db.execute("""select Code, Name, Market, Date::date, Open, High, Low, Close, Volume, Changes
    from bars where Market in ('KOSPI','KOSDAQ','KOSDAQ GLOBAL') and Date between ? and ?
    order by Code, Date""",[start,end])
def source():
    while batch := cursor.fetchmany(20000):
        yield from batch
catalog = {}
total = skipped = 0
for code, group in itertools.groupby(source(),key=lambda r:r[0]):
    if not re.fullmatch('[0-9A-Z]{6}',code):
        raise ValueError(code)
    rows = []
    factor = 1
    prev_close = None
    corrections = 0
    for _,name,market,date,op,high,low,close,vol,changes in group:
        if not (op and low and high and close and vol and min(op,low,high,close,vol)>0 and low<=min(op,close)<=max(op,close)<=high):
            skipped += 1
            continue
        if rows and str(date)==rows[-1][0]:
            raise ValueError(f'중복 {code} {date}')
        base = close-changes if changes is not None else None
        if prev_close and base and base>0 and base != prev_close:
            factor *= prev_close/base
            corrections += 1
        prev_close = close
        rows.append([str(date),*[round(v*factor,8) for v in (op,high,low,close)],int(vol),round(factor,12)])
    catalog[code] = dict(name=name,market='KOSPI' if market=='KOSPI' else 'KOSDAQ',currency='KRW',
                        count=len(rows),start=rows[0][0] if rows else None,end=rows[-1][0] if rows else None,
                        seen=str(date),adjustments=corrections)
    if rows:
        (OUT/(code+'.json')).write_text(json.dumps(rows,separators=(',',':')))
    total += len(rows)
info=dict(start=str(start),end=str(end),count=len(catalog),bars=total,skipped=skipped,revision=revision)
print(info)
(ROOT/'public/market/kr.json').write_text(json.dumps(dict(info=info,stocks=catalog),ensure_ascii=False,separators=(',',':')))

# The Korean-only installation has no optional US archive.
us_catalog = ROOT/'public/market/catalog.json'
if not us_catalog.exists():
    us_catalog.write_text('{}')

# Refresh the market-wide replay and its first-load snapshot from this revision.
import subprocess
import sys
subprocess.run([sys.executable, str(ROOT/'prepare_portfolio.py')], check=True)
subprocess.run([sys.executable, str(ROOT/'prepare_signals.py')], check=True)
subprocess.run([sys.executable, str(ROOT/'prepare_indices.py')], check=True)
subprocess.run(['node', str(ROOT/'prepare_fast.mjs')], check=True)
subprocess.run(['node', str(ROOT/'prepare_default.mjs')], check=True)
