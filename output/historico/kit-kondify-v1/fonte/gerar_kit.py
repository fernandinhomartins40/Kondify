"""Exporta uma única geometria de marca para SVG e PNG. Não chama IA nem rede."""
from pathlib import Path
from html import escape
import hashlib
import json
import math
import shutil
import xml.etree.ElementTree as ET
import cv2
import numpy as np
import pymupdf as fitz

KIT = Path(__file__).resolve().parents[1]
OUTPUT = KIT.parent
PETROLEO, DOURADO = '#173F46', '#C39443'
FONTE = OUTPUT / 'logos/kondify-b-paleta-01-petroleo-dourado-v1.png'
for pasta in ['logos/svg', 'logos/png/2048', 'logos/png/4096', 'icones-app', 'assets/svg', 'assets/png', 'fotos', 'referencias', 'controle']:
    (KIT / pasta).mkdir(parents=True, exist_ok=True)


def svg(w, h, body, titulo='Kondify'):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w:.3f}" height="{h:.3f}" '
            f'viewBox="0 0 {w:.3f} {h:.3f}"><title>{escape(titulo)}</title>{body}</svg>')


def png(texto, destino, largura):
    doc = fitz.open(stream=texto.encode(), filetype='svg')
    pagina = doc[0]
    fator = largura / pagina.rect.width
    pix = pagina.get_pixmap(matrix=fitz.Matrix(fator, fator), alpha=True)
    pix.save(str(destino))
    doc.close()


def salvar_asset(nome, texto, largura=2048):
    (KIT / f'assets/svg/{nome}.svg').write_text(texto, encoding='utf-8')
    png(texto, KIT / f'assets/png/{nome}.png', largura)


rgb = cv2.cvtColor(cv2.imread(str(FONTE)), cv2.COLOR_BGR2RGB)[280:580, 170:1400].astype(float)
ocupado = (255-rgb).max(2) > 100
mascaras = {
    'primaria': ocupado & (rgb[:, :, 0] < rgb[:, :, 1]*.9),
    'destaque': ocupado & (rgb[:, :, 0] > rgb[:, :, 1]*1.1),
}
partes = []
for cor, mask in mascaras.items():
    total, labels, stats, _ = cv2.connectedComponentsWithStats(mask.astype('uint8'))
    for i in range(1, total):
        x, y, w, h, area = stats[i]
        if area < 30:
            continue
        # Segmentação usada somente para converter contornos em paths vetoriais.
        componente = (labels == i).astype('uint8') * 255
        grande = cv2.resize(componente, None, fx=4, fy=4, interpolation=cv2.INTER_CUBIC)
        grande = cv2.GaussianBlur(grande, (5, 5), .65)
        contornos, _ = cv2.findContours((grande > 127).astype('uint8'), cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
        comandos = []
        for contorno in contornos:
            if cv2.contourArea(contorno) < 20:
                continue
            pontos = cv2.approxPolyDP(contorno, 2.8, True).reshape(-1, 2) / 4
            pontos -= np.array([14, 23])
            # Curvas suaves; cantos estruturais continuam exatos. Evita ampliar
            # a escadinha de antialiasing da imagem original nos PNGs de 4096px.
            def controle(indice, destino, comprimento):
                anterior = pontos[(indice-1) % len(pontos)]
                atual = pontos[indice]
                seguinte = pontos[(indice+1) % len(pontos)]
                u, v = atual-anterior, seguinte-atual
                cos = float(np.dot(u, v)/(np.linalg.norm(u)*np.linalg.norm(v)+1e-12))
                if cos < .72:
                    return atual+(destino-atual)/3
                tangente = seguinte-anterior
                tangente /= np.linalg.norm(tangente)+1e-12
                sinal = 1 if np.dot(destino-atual, tangente) >= 0 else -1
                distancia = min(comprimento, np.linalg.norm(u), np.linalg.norm(v))/3
                return atual+sinal*tangente*distancia
            path = f'M{pontos[0,0]:.2f},{pontos[0,1]:.2f}'
            for j in range(len(pontos)):
                a, b = pontos[j], pontos[(j+1) % len(pontos)]
                comprimento = np.linalg.norm(b-a)
                c1 = controle(j, b, comprimento)
                c2 = controle((j+1) % len(pontos), a, comprimento)
                path += f' C{c1[0]:.2f},{c1[1]:.2f} {c2[0]:.2f},{c2[1]:.2f} {b[0]:.2f},{b[1]:.2f}'
            comandos.append(path+' Z')
        grupo = 'simbolo' if x < 280 else 'nome'
        partes.append({'cor': cor, 'grupo': grupo, 'k': bool(grupo == 'nome' and x < 499),
                       'd': ' '.join(comandos), 'bounds': [int(x-14), int(y-23), int(w), int(h)]})

(KIT / 'fonte/geometria-mestra.json').write_text(json.dumps({
    'origem': FONTE.name, 'sha256_origem': hashlib.sha256(FONTE.read_bytes()).hexdigest(),
    'metodo': 'Contornos da marca principal da prancha, sem substituição tipográfica; cores uniformizadas.',
    'regiao_origem': [170, 280, 1400, 580], 'partes': partes,
}, ensure_ascii=False, indent=2), encoding='utf-8')


def desenho(grupo, cores):
    selecionadas = [p for p in partes if grupo == 'tudo' or p['grupo'] == grupo or (grupo == 'monograma' and p['k'])]
    return ''.join(f'<path fill="{cores[p["cor"]]}" fill-rule="evenodd" d="{p["d"]}"/>' for p in selecionadas)


def marca(composicao, cores):
    if composicao == 'horizontal':
        return 1257, 320, f'<g transform="translate(32 32)">{desenho("tudo", cores)}</g>'
    if composicao == 'vertical':
        return 943, 674, (f'<g transform="translate(299 32) scale(1.4)">{desenho("simbolo", cores)}</g>'
                          f'<g transform="translate(-290 387)">{desenho("nome", cores)}</g>')
    if composicao == 'simbolo':
        return 309, 294, f'<g transform="translate(32 32)">{desenho("simbolo", cores)}</g>'
    if composicao == 'nome':
        return 927, 308, f'<g transform="translate(-298 20)">{desenho("nome", cores)}</g>'
    if composicao == 'monograma-k':
        return 231, 237, f'<g transform="translate(-298 6)">{desenho("monograma", cores)}</g>'
    raise ValueError(composicao)


CORES = {
    'principal': {'primaria': PETROLEO, 'destaque': DOURADO},
    'inversa': {'primaria': '#FFFFFF', 'destaque': DOURADO},
    'mono-petroleo': {'primaria': PETROLEO, 'destaque': PETROLEO},
    'mono-branca': {'primaria': '#FFFFFF', 'destaque': '#FFFFFF'},
    'mono-dourada': {'primaria': DOURADO, 'destaque': DOURADO},
}
COMPOSICOES = ['horizontal', 'vertical', 'simbolo', 'nome', 'monograma-k']
for composicao in COMPOSICOES:
    for variacao, cores in CORES.items():
        w, h, body = marca(composicao, cores)
        texto = svg(w, h, body, f'Kondify — {composicao} — {variacao}')
        nome = f'kondify-{composicao}-{variacao}'
        (KIT / f'logos/svg/{nome}.svg').write_text(texto, encoding='utf-8')
        for largura in [2048, 4096]:
            png(texto, KIT / f'logos/png/{largura}/{nome}.png', largura)

# Ícones de app: símbolo derivado das MESMAS peças, com área de proteção.
for estilo in ['quadrado', 'arredondado', 'maskable']:
    escala = 1.14 if estilo == 'maskable' else 1.42
    dx, dy = (512 - 245*escala)/2, (512 - 230*escala)/2
    raio = 108 if estilo == 'arredondado' else 0
    body = (f'<rect width="512" height="512" rx="{raio}" fill="{PETROLEO}"/>'
            f'<g transform="translate({dx:.3f} {dy:.3f}) scale({escala})">{desenho("simbolo", CORES["inversa"])}</g>')
    texto = svg(512, 512, body)
    (KIT / f'icones-app/kondify-app-{estilo}.svg').write_text(texto, encoding='utf-8')
    for largura in [16, 32, 48, 64, 128, 180, 192, 256, 384, 512, 1024]:
        png(texto, KIT / f'icones-app/kondify-app-{estilo}-{largura}.png', largura)

# Elementos de interface nativos em SVG; não são screenshots do produto em produção.
FONT = 'Arial, sans-serif'


def txt(x, y, texto, size=18, fill=PETROLEO, weight=400):
    return f'<text x="{x}" y="{y}" font-family="{FONT}" font-size="{size}" font-weight="{weight}" fill="{fill}">{escape(texto)}</text>'


def rect(x, y, w, h, fill='#FFFFFF', rx=12, stroke='#E0E8E7'):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}" stroke="{stroke}"/>'


logo = desenho('tudo', CORES['inversa'])
dashboard = rect(1, 1, 1198, 718, '#FFFFFF', 24)
dashboard += '<path d="M25 1H240V719H25Q1 719 1 695V25Q1 1 25 1Z" fill="'+PETROLEO+'"/>'
dashboard += f'<g transform="translate(24 29) scale(.158)">{logo}</g>'
for j, label in enumerate(['Visão geral', 'Financeiro', 'Cobranças', 'Reservas', 'Assembleias', 'Comunidade']):
    y = 128+j*64
    if j == 0:
        dashboard += rect(18, y-29, 204, 46, '#2F5B61', 8, '#2F5B61')
    dashboard += txt(36, y, label, 18, '#FFFFFF', 600 if j == 0 else 400)
dashboard += txt(280, 69, 'Visão geral', 30, weight=700) + txt(1010, 64, 'Dados ilustrativos', 13, '#536A6B')
for x, label, valor in [(280, 'Saldo do condomínio', 'R$ 86.430,00'), (577, 'A receber', 'R$ 12.600,00'), (874, 'Despesas do mês', 'R$ 37.890,00')]:
    dashboard += rect(x, 105, 277, 115, '#F7FAF9', 12)
    dashboard += txt(x+18, 138, label, 16, '#536A6B') + txt(x+18, 186, valor, 27, weight=700)
dashboard += rect(280, 246, 573, 430) + txt(302, 284, 'Despesas por categoria', 21, weight=700)
for y, label in [(342, '16.000'), (412, '12.000'), (482, '8.000'), (552, '4.000'), (622, '0')]:
    dashboard += f'<path d="M362 {y}H829" stroke="#E4EBE9"/>' + txt(304, y+4, label, 12, '#536A6B')
dados = [('Pessoal', 15000), ('Manutenção', 9800), ('Serviços', 7200), ('Consumo', 4200), ('Outros', 1690)]
for j, (label, valor) in enumerate(dados):
    x, altura = 377+j*88, valor/16000*280
    dashboard += rect(x, 622-altura, 51, altura, DOURADO if j == 2 else PETROLEO, 3, 'none') + txt(x-4, 650, label, 12)
dashboard += rect(877, 246, 274, 430) + txt(898, 284, 'Despesas do mês', 21, weight=700)
for j, (label, valor) in enumerate(dados):
    dashboard += txt(897, 340+j*56, label, 16) + txt(1036, 340+j*56, f'{valor:,.2f}'.replace(',', '_').replace('.', ',').replace('_', '.'), 15, weight=600)
salvar_asset('painel-financeiro-desktop', svg(1200, 720, dashboard, 'Painel conceitual — dados ilustrativos'), 3600)

mobile = rect(1, 1, 478, 559, '#FFFFFF', 22) + txt(26, 48, 'Visão geral', 27, weight=700) + txt(335, 44, 'Dados ilustrativos', 12, '#536A6B')
for y, label, valor in [(92, 'Saldo', 'R$ 86.430,00'), (141, 'Despesas', 'R$ 37.890,00')]:
    mobile += rect(24, y-25, 432, 43, '#F7FAF9', 7) + txt(38, y+3, label, 18) + txt(280, y+3, valor, 21, weight=700)
mobile += txt(28, 220, 'Despesas por categoria', 22, weight=700)
for j, (label, valor) in enumerate(dados[:4]):
    x, altura = 43+j*105, valor/15000*210
    mobile += rect(x, 480-altura, 63, altura, DOURADO if j == 2 else PETROLEO, 4, 'none') + txt(x-7, 508, label, 14)
salvar_asset('painel-financeiro-mobile', svg(480, 560, mobile), 1920)

phone = rect(1, 1, 358, 639, '#173F46', 42, '#173F46') + rect(10, 10, 340, 620, '#FFFFFF', 35, '#FFFFFF')
phone += f'<g transform="translate(37 65) scale(.24)">{desenho("tudo", CORES["principal"])}</g>'
phone += txt(34, 194, 'Seu condomínio', 24, weight=700)
for y, label in [(240, 'Cobranças'), (335, 'Reservas'), (430, 'Assembleias')]:
    phone += rect(27, y, 306, 70, '#F6F9F8', 12) + txt(49, y+43, label, 23, weight=600) + txt(303, y+43, '›', 28)
phone += '<path d="M133 603H227" stroke="#173F46" stroke-width="5" stroke-linecap="round"/>'
salvar_asset('aplicativo-morador', svg(360, 640, phone), 1440)

ICONES = {
    'calendario': '<rect x="4" y="7" width="24" height="21" rx="3"/><path d="M4 13H28M10 3V10M22 3V10"/>',
    'comunidade': '<circle cx="12" cy="10" r="5"/><path d="M3 29V25Q3 18 12 18Q21 18 21 25V29M23 5Q31 6 27 14M25 19Q31 20 30 28"/>',
    'pix': '<path d="M16 3L29 16L16 29L3 16ZM8 11L12 15Q16 19 20 15L24 11M8 21L12 17Q16 13 20 17L24 21"/>',
    'check': '<path d="M6 16L13 23L27 8"/>',
    'banco': '<path d="M3 11L16 3L29 11ZM3 29H29M6 25H26M8 14V24M16 14V24M24 14V24"/>',
    'documento': '<path d="M7 3H20L27 10V29H7ZM20 3V11H27M11 16H22M11 21H22"/>',
}
for nome, paths in ICONES.items():
    salvar_asset('icone-'+nome, svg(32, 32, f'<g fill="none" stroke="{DOURADO}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{paths}</g>'), 512)

for nome, label, icone in [('contas-organizadas', 'Prestação de contas organizada', 'check'), ('reserva-espaco', 'Reserva de espaço', 'calendario')]:
    body = rect(1, 1, 598, 118, '#FFFFFF', 18)
    body += f'<g transform="translate(24 36) scale(1.5)" fill="none" stroke="{DOURADO}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{ICONES[icone]}</g>'
    body += txt(94, 70, label, 26, weight=700)
    salvar_asset('detalhe-'+nome, svg(600, 120, body), 2400)

outline = desenho('simbolo', {'primaria': 'none', 'destaque': 'none'}).replace('fill-rule="evenodd"', f'fill-rule="evenodd" stroke="{DOURADO}" stroke-width="1"')
salvar_asset('simbolo-contorno', svg(309, 294, f'<g transform="translate(32 32)">{outline}</g>'), 2048)

# Prancha de conferência criada com os próprios paths mestres.
board = '<rect width="1800" height="1830" fill="#F2F5F4"/>' + txt(50, 62, 'Kondify · Kit petróleo e dourado', 32, weight=700)
for linha, composicao in enumerate(COMPOSICOES):
    for col, variacao in enumerate(['principal', 'inversa', 'mono-petroleo']):
        x, y = 35+col*590, 95+linha*338
        fundo = PETROLEO if variacao == 'inversa' else '#FFFFFF'
        board += rect(x, y, 560, 316, fundo, 15, '#DCE5E3')
        board += txt(x+20, y+32, composicao+' / '+variacao, 17, '#FFFFFF' if variacao == 'inversa' else PETROLEO)
        w, h, body = marca(composicao, CORES[variacao])
        scale = min(505/w, 240/h)
        board += f'<g transform="translate({x+(560-w*scale)/2:.3f} {y+60+(240-h*scale)/2:.3f}) scale({scale:.6f})">{body}</g>'
prancha = svg(1800, 1830, board)
(KIT / 'controle/prancha-logos.svg').write_text(prancha, encoding='utf-8')
png(prancha, KIT / 'controle/prancha-logos.png', 1800)

# Controle de preservação geométrica no tamanho da fonte.
text = svg(1230, 300, '<g transform="translate(14 23)">'+desenho('tudo', CORES['principal'])+'</g>')
doc = fitz.open(stream=text.encode(), filetype='svg')
pix = doc[0].get_pixmap(alpha=True)
rendered = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width, 4)[:, :, 3] > 127
original = mascaras['primaria'] | mascaras['destaque']
iou = float(np.logical_and(rendered, original).sum()/np.logical_or(rendered, original).sum())
doc.close()
assert iou > .985, f'Contornos divergiram: {iou}'

checks = {'iou_silhueta_fonte': round(iou, 6), 'cores': {'petroleo': PETROLEO, 'dourado': DOURADO},
          'composicoes': COMPOSICOES, 'variantes': list(CORES), 'geometria_unica': True,
          'logos_png_alpha': True, 'svg_sem_texto_na_marca': True}
for path in (KIT / 'logos/svg').glob('*.svg'):
    tree = ET.fromstring(path.read_text(encoding='utf-8'))
    assert not tree.findall('.//{http://www.w3.org/2000/svg}text')
    assert not tree.findall('.//{http://www.w3.org/2000/svg}image')
for path in (KIT / 'logos/png').rglob('*.png'):
    doc = fitz.open(str(path))
    pix = fitz.Pixmap(str(path))
    assert pix.alpha == 1
    arr = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width, 4)
    assert arr[:, :, 3].min() == 0 and arr[:, :, 3].max() == 255
    for canto in [arr[0, 0, 3], arr[0, -1, 3], arr[-1, 0, 3], arr[-1, -1, 3]]:
        assert canto == 0
    doc.close()
(KIT / 'controle/verificacao.json').write_text(json.dumps(checks, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(checks, ensure_ascii=False))
