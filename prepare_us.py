"""Convert the published Zenodo archive to compact, per-symbol OHLCV JSON."""
import csv
import io
import json
import sys
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parent / 'public' / 'market'
with zipfile.ZipFile(sys.argv[1]) as source:
    def records(name):
        return csv.DictReader(io.StringIO(source.read(name).decode()))
    catalog = {}
    for entry in records('manifest.csv'):
        symbol = entry['ticker']
        if symbol == '^VIX':
            continue
        rows = []
        for bar in records(entry['file']):
            if bar['Date'] >= '2020-03-29' and int(bar['Volume']) > 0:
                rows.append([bar['Date'], *[float(bar[k]) for k in ('Open','High','Low','Close')], int(bar['Volume'])])
        (root / (symbol + '.json')).write_text(json.dumps(rows, separators=(',', ':')))
        catalog[symbol] = dict(name=entry['name'], currency='USD', count=len(rows), start=rows[0][0], end=rows[-1][0])
    (root / 'catalog.json').write_text(json.dumps(catalog))
