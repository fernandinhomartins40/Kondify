"""Inventário auditável e pacote local, sem chamadas externas."""
from pathlib import Path
from collections import Counter
import hashlib
import json
import zipfile
import xml.etree.ElementTree as ET
from PIL import Image

KIT = Path(__file__).resolve().parents[1]
for origem in (KIT / 'fotos').glob('*.png'):
    with Image.open(origem) as im:
        im.save(origem.with_suffix('.webp'), format='WEBP', quality=92, method=6)

arquivos = []
for path in sorted(KIT.rglob('*')):
    if not path.is_file() or path.name == 'inventario.json':
        continue
    registro = {'arquivo': path.relative_to(KIT).as_posix(), 'bytes': path.stat().st_size,
                'sha256': hashlib.sha256(path.read_bytes()).hexdigest()}
    if path.suffix.lower() in {'.png', '.webp'}:
        with Image.open(path) as im:
            im.verify()
        with Image.open(path) as im:
            registro.update(largura=im.width, altura=im.height, modo=im.mode)
            registro['transparencia_real'] = 'A' in im.getbands() and im.getchannel('A').getextrema()[0] < 255
    if path.suffix == '.svg':
        tree = ET.fromstring(path.read_bytes())
        assert tree.tag == '{http://www.w3.org/2000/svg}svg'
        assert not tree.findall('.//{http://www.w3.org/2000/svg}script')
        assert not tree.findall('.//{http://www.w3.org/2000/svg}foreignObject')
        assert all(not key.lower().startswith('on') for node in tree.iter() for key in node.attrib)
        assert all(not key.endswith('href') for node in tree.iter() for key in node.attrib)
        registro['viewbox'] = tree.attrib.get('viewBox')
    arquivos.append(registro)

contagem = Counter(p['arquivo'].split('/')[0] for p in arquivos)
logos = [p for p in arquivos if p['arquivo'].startswith('logos/')]
assert len([p for p in logos if p['arquivo'].endswith('.svg')]) == 25
assert len([p for p in logos if p['arquivo'].endswith('.png')]) == 50
assert all(p['transparencia_real'] for p in logos if p['arquivo'].endswith('.png'))
assert len(list((KIT/'icones-app').glob('*.png'))) == 33
inventario = {'marca': 'Kondify', 'paleta': {'petroleo': '#173F46', 'dourado': '#C39443'},
              'total_arquivos_sem_inventario': len(arquivos), 'por_pasta': dict(contagem), 'arquivos': arquivos}
(KIT / 'inventario.json').write_text(json.dumps(inventario, ensure_ascii=False, indent=2), encoding='utf-8')

zip_path = KIT.parent / 'kit-kondify-petroleo-dourado-v1.zip'
with zipfile.ZipFile(zip_path, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    for path in sorted(KIT.rglob('*')):
        if path.is_file():
            z.write(path, path.relative_to(KIT.parent).as_posix())
with zipfile.ZipFile(zip_path) as z:
    assert z.testzip() is None
print(json.dumps({'arquivos': len(arquivos)+1, 'por_pasta': dict(contagem),
                  'zip': str(zip_path), 'zip_bytes': zip_path.stat().st_size}, ensure_ascii=False))
