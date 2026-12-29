"""Generate the dated ANAC fallback for FICO TUNE before publishing."""
import json, requests, datetime, pathlib, re, html
data = {}
for code in ['AER','EZE','FDO','-EF']:
    res = requests.post('https://ais.anac.gob.ar/notam/pib', data={'indicador':code}, headers={'X-Requested-With':'XMLHttpRequest'}, timeout=25)
    res.raise_for_status()
    rows = []
    for tr in re.findall(r'<tr>(.*?)</tr>',res.content.decode(),re.S):
        fields = [html.unescape(re.sub('<[^>]*>', '', x)).strip() for x in re.findall('<p>(.*?)</p>',tr,re.S)]
        if len(fields)>=6:
            rows.append('\n'.join([fields[0],*fields[3:]]))
    assert rows, code
    print(code,len(rows),rows[0][:65])
    data[code] = dict(rows=rows,checked=datetime.datetime.now(datetime.timezone.utc).isoformat())
pathlib.Path('app/map/anac.json').write_text(json.dumps(data,ensure_ascii=False,indent=2), encoding='utf8')
