from pathlib import Path
from io import BytesIO
import json
import sys
import xml.etree.ElementTree as ET
import cv2
import numpy as np
from PIL import Image
import pymupdf as fitz

sys.path.insert(0, 'C:/Users/fusea/.codex/tmp/kondify-vetor')
import vtracer

ROOT = Path(__file__).resolve().parents[1]
DEST = Path(__file__).resolve().parent
rgb = cv2.cvtColor(cv2.imread(str(ROOT/'logos/kondify-b-paleta-01-petroleo-dourado-v1.png')), cv2.COLOR_BGR2RGB)[280:580,170:1400].astype(float)
base = (255-rgb).max(2)>100
cores = {'primaria': base&(rgb[:,:,0]<rgb[:,:,1]*.9), 'destaque': base&(rgb[:,:,0]>rgb[:,:,1]*1.1)}
for sigma in [.8, 1.25, 1.8]:
    partes = []
    for cor, mask in cores.items():
        count, labels, stats, _ = cv2.connectedComponentsWithStats(mask.astype('uint8'))
        for i in range(1,count):
            x,y,w,h,area = stats[i]
            if area<30: continue
            component = (labels==i).astype('uint8')*255
            smooth = cv2.GaussianBlur(component, (0,0), sigma)>127
            mem=BytesIO()
            Image.fromarray(np.where(smooth,0,255).astype('uint8')).save(mem, format='PNG')
            result=vtracer.convert_raw_image_to_svg(mem.getvalue(), img_format='png', colormode='binary', mode='spline', filter_speckle=4, corner_threshold=75, length_threshold=6., max_iterations=15, splice_threshold=45, path_precision=4)
            tree=ET.fromstring(result)
            for node in tree.findall('{http://www.w3.org/2000/svg}path'):
                partes.append({'cor':cor,'grupo':'simbolo' if x<280 else 'nome','k':bool(x>=280 and x<499),'d':node.attrib['d'],'transform':node.attrib.get('transform',''),'bounds':[int(x),int(y),int(w),int(h)]})
    body=''.join(f'<g transform="translate(-14 -23) {p["transform"]}"><path fill="{("#173F46" if p["cor"]=="primaria" else "#C39443")}" fill-rule="evenodd" d="{p["d"]}"/></g>' for p in partes)
    svg=f'<svg xmlns="http://www.w3.org/2000/svg" width="1257" height="320" viewBox="0 0 1257 320"><g transform="translate(32 32)">{body}</g></svg>'
    name=f'candidato-{sigma}'
    (DEST/(name+'.svg')).write_text(svg, encoding='utf-8')
    (DEST/(name+'.json')).write_text(json.dumps(partes),encoding='utf-8')
    print(name, 'paths',len(partes), 'curvas',body.count('C'),'linhas',body.count('L'))
