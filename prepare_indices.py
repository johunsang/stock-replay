"""Archive KRX's four '전체지수 시세' tables, then fetch the history of each priced index."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import build_opener, HTTPCookieProcessor
from urllib.parse import urlencode
import json
import re
import struct
import time

ROOT = Path(__file__).resolve().parent
PANELS = ROOT/'public/private/panels'
meta = json.loads((PANELS/'index.json').read_text())
dates = [d for p in meta['panels'] for d, _ in p['days']]
cache = ROOT/'data/index-cache'/dates[-1]
cache.mkdir(parents=True, exist_ok=True)
groups = {'01':'주가지수','02':'파생상품지수','03':'전략형지수','06':'상품지수'}
base = 'https://index.krx.co.kr'

def query(bld, params):
    for attempt in range(4):
        try:
            op = build_opener(HTTPCookieProcessor())
            op.addheaders = [('Referer',base+'/contents/IDX/0101/IDX0101.jsp'),('User-Agent','Mozilla/5.0'),('X-Requested-With','XMLHttpRequest')]
            q = urlencode(dict(name='form', bld=bld, _=time.time_ns()//1000000))
            with op.open(base+'/contents/COM/GenerateOTP.jspx?'+q, timeout=25) as response:
                code = response.read().decode().strip()
            with op.open(base+'/contents/IDX/99/IDX99000001.jspx',urlencode(dict(params,code=code,lang='ko')).encode(),timeout=40) as response:
                return json.load(response)
        except Exception:
            if attempt==3: raise
            time.sleep(2**attempt)

def cached(name, generate):
    path=cache/(name+'.json')
    if path.exists(): return json.loads(path.read_text())
    data=generate()
    tmp=path.with_suffix('.tmp')
    tmp.write_text(json.dumps(data,ensure_ascii=False,separators=(',',':')))
    tmp.replace(path)
    return data

def catalogue(job):
    day,group=job
    def grab():
        rows=query('/IDX/03/0301/03010000/mkd03010000_04',dict(schdate=day.replace('-',''),idx_upclss_cd=group))['block1']
        if not rows: raise ValueError('지수 목록 누락 '+day+' '+group)
        return [[r['ind_tp_cd']+r['idx_ind_cd'],r['idx_nm'],groups[group]] for r in rows if r['clsprc_idx'] not in ('','-')]
    return cached(day+'-'+group,grab)

def number(s):
    try: return float(s.replace(',',''))
    except (AttributeError,ValueError): return None

def history(item):
    code,name,category=item
    def grab():
        rows=query('/IDX/03/0304/03040101/mkd03040101T2_02',dict(idx_cd=code,ind_tp_cd=code[0],idx_ind_cd=code[1:],fromdate=str(int(dates[0][:4])-1)+'0101',todate=dates[-1].replace('-',''),add_data_yn='',bz_dd=''))['output']
        return {r['trd_dd'].replace('/','-'):[number(r['clsprc_idx']),number(r['fluc_rt'])] for r in rows if number(r['clsprc_idx']) is not None}
    rows=cached(code,grab)
    ordered=sorted(rows)
    available=[d for d in dates if d in rows]
    if not available: return None
    values={}
    for i,d in enumerate(ordered):
        if d<dates[0] or d>dates[-1]: continue
        close,gain=rows[d]
        score=[close,gain]
        for n in (20,60):
            avg=sum(rows[k][0] for k in ordered[i-n+1:i+1])/n if i>=n-1 else 0
            score.append(round((close/avg-1)*100,8) if avg>0 else None)
        values[d]=score
    output=json.dumps(values,separators=(',',':')).encode()
    (PANELS/('index-'+code+'.json')).write_bytes(output)
    return [code,re.sub(r'^\(유\)\s*','코스피 ',name).replace('코스피 코스피','코스피').replace('(코) ','코스닥 ').replace('코스닥 코스닥','코스닥'),category,available[0],available[-1],len(available)]

def write_packs(products):
    # Up to 144 distinct indexes can appear in a six-formula comparison.
    # Serve these in a few bounded requests; ordinary formulas fetch a single series.
    for first in range(0,len(products),64):
        packed=bytearray()
        for code,*rest in products[first:first+64]:
            series=json.loads((PANELS/('index-'+code+'.json')).read_text())
            for d in dates:
                row=series.get(d,(None,)*4)
                packed.extend(struct.pack('<4d',*(v if v is not None else float('nan') for v in row)))
        (PANELS/('indices-pack-'+str(first//64)+'.bin')).write_bytes(packed)

if __name__=='__main__':
    # Latest names win. Sample each quarter to retain codes removed from current tables.
    snapshots=sorted({dates[0],*(p['days'][-1][0] for p in meta['panels'])})
    with ThreadPoolExecutor(max_workers=4) as executor:
        entries={}
        for rows in executor.map(catalogue,[(day,g) for day in snapshots for g in groups]):
            for code,name,group in rows:
                if not re.fullmatch('[A-Z0-9]{4}',code): raise ValueError(code)
                entries[code]=(code,name,group)
        print('KRX codes',len(entries),flush=True)
        products=[s for s in executor.map(history,entries.values()) if s]
    if len(products)<100: raise ValueError('KRX 목록이 불완전합니다')
    products.sort(key=lambda r:(r[2],r[1],r[0]))
    write_packs(products)
    (ROOT/'public/market/index-list.mjs').write_text('export const marketIndices='+json.dumps(products,ensure_ascii=False,separators=(',',':'))+';\n')
    print('수록 지수',len(products),flush=True)
