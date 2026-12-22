from pathlib import Path
from html import escape
from collections import Counter
import hashlib
import json
import shutil
from PIL import Image

ROOT=Path(__file__).resolve().parents[1]
KIT=ROOT/'kit-kondify-v2'
auditoria=[]
for path in sorted(ROOT.rglob('*')):
    if path.suffix.lower() not in {'.png','.webp','.ico'}: continue
    try:
        with Image.open(path) as im:
            im.verify()
        with Image.open(path) as im:
            item={'arquivo':path.relative_to(ROOT).as_posix(),'largura':im.width,'altura':im.height,'modo':im.mode}
            if 'A' in im.getbands():
                alpha=im.getchannel('A')
                item.update(alpha=alpha.getextrema(),limites_visiveis=alpha.getbbox())
                b=alpha.getbbox()
                item['toca_borda']=b is not None and (b[0]==0 or b[1]==0 or b[2]==im.width or b[3]==im.height)
            auditoria.append(item)
    except Exception as e:
        auditoria.append({'arquivo':str(path),'erro':str(e)})
(KIT/'controle/auditoria-output.json').write_text(json.dumps({'momento':'Antes da organização do histórico','observacao':'Fundos de fotografias, mockups, pranchas e ícones de app são opacos por projeto. Pranchas de conceito não são logos recortadas.','imagens':auditoria},ensure_ascii=False,indent=2),encoding='utf-8')

cards=[]
for path in sorted((KIT/'logos/svg').glob('*.svg')):
    nome=path.stem
    escura='inversa' in nome or 'branca' in nome
    rotulo=nome.removeprefix('kondify-').replace('-',' ')
    cards.append(f'''<article><h2>{escape(rotulo)}</h2><div class="amostra {'escura' if escura else ''}"><img src="logos/svg/{nome}.svg" alt="{escape(rotulo)}"></div><nav aria-label="Downloads {escape(rotulo)}"><a href="logos/svg/{nome}.svg" download>SVG vetorial</a><a href="logos/png/2048/{nome}.png" download>PNG 2048</a><a href="logos/png/4096/{nome}.png" download>PNG 4096</a></nav></article>''')
pagina='''<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Kondify · logos corrigidas</title><style>
*{box-sizing:border-box}body{margin:0;background:#f4f7f6;color:#173f46;font-family:system-ui,sans-serif;line-height:1.5}header,main,footer{max-width:1400px;margin:auto;padding:32px}h1{font-size:clamp(28px,4vw,48px);margin:0 0 12px}p{max-width:780px}.grade{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,380px),1fr));gap:24px}article{background:white;border:1px solid #dce5e3;border-radius:16px;overflow:hidden}h2{font-size:16px;padding:18px 22px;margin:0;text-transform:capitalize}.amostra{height:245px;padding:28px;background:repeating-conic-gradient(#f4f5f4 0% 25%,#fff 0% 50%) 0 0/20px 20px;display:flex;align-items:center;justify-content:center}.amostra.escura{background:#173f46}.amostra img{display:block;width:100%;height:100%;object-fit:contain}nav{display:flex;gap:18px;flex-wrap:wrap;padding:20px 22px;font-size:14px}a{color:#173f46;text-underline-offset:4px}a:focus-visible{outline:3px solid #c39443;outline-offset:4px}.paleta{display:flex;gap:20px}.paleta span{border-radius:8px;padding:8px 14px;color:white;background:#173f46}.paleta span+span{background:#c39443;color:#173f46}footer{font-size:14px}@media(max-width:600px){header,main,footer{padding:22px}.amostra{height:220px}}
</style></head><body><header><h1>Kondify · marca corrigida</h1><p>Uma única matriz de curvas Bézier, com retas regulares, respiro e exportações sem recortes. Estas são as versões de produção. O quadriculado representa transparência somente na visualização; ele não faz parte dos PNGs.</p><div class="paleta"><span>Petróleo #173F46</span><span>Dourado #C39443</span></div><p>Para qualquer tamanho, prefira SVG. Os PNGs têm 2048 ou 4096 pixels de largura, com altura proporcional. Para conferir o arquivo completo no visualizador de imagens, use “Ajustar à janela”.</p></header><main class="grade">'''+''.join(cards)+'''</main><footer>25 versões vetoriais e 50 PNGs transparentes. As fotografias e referências estão em pastas separadas. Consulte LEIA-ME.txt para detalhes de resolução e uso.</footer></body></html>'''
(KIT/'CATALOGO.html').write_text(pagina,encoding='utf-8')
palette=json.loads((KIT/'paleta.json').read_text(encoding='utf-8'))
palette['versao']='petroleo-dourado-v2-corrigida'
(KIT/'paleta.json').write_text(json.dumps(palette,ensure_ascii=False,indent=2),encoding='utf-8')

render=(ROOT/'revisao-assets/exportar-corrigido.mjs').read_text(encoding='utf-8').replace("../../apps/web/package.json","../../../apps/web/package.json").replace("../kit-kondify-v2/","../")
(KIT/'fonte/renderizar.mjs').write_text(render,encoding='utf-8')
validar=(ROOT/'revisao-assets/conferir-corrigido.mjs').read_text(encoding='utf-8').replace("../../apps/web/package.json","../../../apps/web/package.json").replace("../kit-kondify-v2/","../")
(KIT/'fonte/verificar.mjs').write_text(validar,encoding='utf-8')
with Image.open(KIT/'icones-app/kondify-app-quadrado-256.png') as im:
    im.save(KIT/'icones-app/favicon.ico',sizes=[(16,16),(32,32),(48,48),(64,64)])
print('Imagens auditadas:',len(auditoria),'— catálogo pronto.')
