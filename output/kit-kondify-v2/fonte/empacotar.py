from pathlib import Path
import hashlib
import json
import xml.etree.ElementTree as ET
import zipfile
from PIL import Image

KIT=Path(__file__).resolve().parents[1]
arquivos=[]
for p in sorted(KIT.rglob('*')):
    if not p.is_file() or p.name=='inventario.json':continue
    item={'arquivo':p.relative_to(KIT).as_posix(),'bytes':p.stat().st_size,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()}
    if p.suffix in {'.png','.webp'}:
        with Image.open(p) as im:im.verify()
        with Image.open(p) as im:
            item.update(largura=im.width,altura=im.height,modo=im.mode)
            item['transparencia_real']='A' in im.getbands() and im.getchannel('A').getextrema()[0]<255
    if p.suffix=='.svg':
        tree=ET.fromstring(p.read_bytes())
        for node in tree.iter():
            assert not node.tag.endswith(('script','foreignObject','image'))
            assert all(not k.lower().startswith('on') and not k.endswith('href') for k in node.attrib)
    arquivos.append(item)
logos=[p for p in arquivos if p['arquivo'].startswith('logos/')]
assert len([p for p in logos if p['arquivo'].endswith('.svg')])==25
assert len([p for p in logos if p['arquivo'].endswith('.png')])==50
assert all(p['transparencia_real'] for p in logos if p['arquivo'].endswith('.png'))
(KIT/'inventario.json').write_text(json.dumps({'versao':2,'total':len(arquivos)+1,'arquivos':arquivos},ensure_ascii=False,indent=2),encoding='utf-8')
destino=KIT.parent/'kit-kondify-petroleo-dourado-v2-corrigido.zip'
with zipfile.ZipFile(destino,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as z:
    for p in sorted(KIT.rglob('*')):
        if p.is_file():z.write(p,p.relative_to(KIT.parent).as_posix())
with zipfile.ZipFile(destino) as z:assert z.testzip() is None
print(json.dumps({'arquivos':len(arquivos)+1,'zip':str(destino),'bytes':destino.stat().st_size},ensure_ascii=False))
