from pathlib import Path
import json
import shutil

ROOT=Path(__file__).resolve().parents[1]
KIT=ROOT/'kit-kondify-v2'
(KIT/'fonte').mkdir(parents=True,exist_ok=True)
shutil.copy2(Path(__file__).with_name('matriz-reconstruida.json'),KIT/'fonte/geometria-mestra.json')
source=(ROOT/'kit-kondify-v1/fonte/gerar_kit.py').read_text(encoding='utf-8')
start=source.index('rgb = cv2.cvtColor')
end=source.index('\n\ndef desenho',start)
source=source[:start]+'''matriz = json.loads((KIT / 'fonte/geometria-mestra.json').read_text(encoding='utf-8'))
partes = matriz['partes']
'''+source[end:]
source=source.replace("f'<path fill=\"{cores[p[\"cor\"]]}\" fill-rule=\"evenodd\" d=\"{p[\"d\"]}\"/>'", "f'<path transform=\"translate(-14 -23)\" fill=\"{cores[p[\"cor\"]]}\" fill-rule=\"evenodd\" d=\"{p[\"d\"]}\"/>'")
start=source.index('def png(')
end=source.index('\n\ndef salvar_asset',start)
source=source[:start]+'''JOBS = []


def png(texto, destino, largura):
    JOBS.append({'svg': texto, 'destino': str(destino.relative_to(KIT)), 'largura': largura})
'''+source[end:]
start=source.index('# Controle de preservação')
source=source[:start]+'''(KIT / 'fonte/exportacoes.json').write_text(json.dumps(JOBS, ensure_ascii=False), encoding='utf-8')
print(f'{len(JOBS)} exportações preparadas a partir da matriz Bézier controlada.')
'''
source=source.replace('import cv2\n','').replace('import numpy as np\n','').replace('import pymupdf as fitz\n','')
source=source.replace('import math\n','').replace('import shutil\n','').replace('import hashlib\n','').replace('import xml.etree.ElementTree as ET\n','')
source=source.replace("FONTE = OUTPUT / 'logos/kondify-b-paleta-01-petroleo-dourado-v1.png'\n",'')
source=source.replace('Retas exatas', 'Retas exatas')
(KIT/'fonte/gerar_kit.py').write_text(source, encoding='utf-8')
for pasta in ['fotos','referencias']:
    shutil.copytree(ROOT/'kit-kondify-v1'/pasta,KIT/pasta,dirs_exist_ok=True)
shutil.copy2(ROOT/'kit-kondify-v1/fonte/prompts-fotos.json',KIT/'fonte/prompts-fotos.json')
shutil.copy2(ROOT/'kit-kondify-v1/paleta.json',KIT/'paleta.json')
shutil.copy2(ROOT/'kit-kondify-v1/paleta.css',KIT/'paleta.css')
print('Matriz controlada e gerador preparados em',KIT)
