"""Exporta uma única geometria de marca para SVG e PNG. Não chama IA nem rede."""
from pathlib import Path
from html import escape
import json

KIT = Path(__file__).resolve().parents[1]
OUTPUT = KIT.parent
PETROLEO, DOURADO = '#173F46', '#C39443'
for pasta in ['logos/svg', 'logos/png/2048', 'logos/png/4096', 'icones-app', 'assets/svg', 'assets/png', 'fotos', 'referencias', 'controle']:
    (KIT / pasta).mkdir(parents=True, exist_ok=True)


def svg(w, h, body, titulo='Kondify'):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w:.3f}" height="{h:.3f}" '
            f'viewBox="0 0 {w:.3f} {h:.3f}"><title>{escape(titulo)}</title>{body}</svg>')


JOBS = []


def png(texto, destino, largura):
    JOBS.append({'svg': texto, 'destino': str(destino.relative_to(KIT)), 'largura': largura})


def salvar_asset(nome, texto, largura=2048):
    (KIT / f'assets/svg/{nome}.svg').write_text(texto, encoding='utf-8')
    png(texto, KIT / f'assets/png/{nome}.png', largura)


matriz = json.loads((KIT / 'fonte/geometria-mestra.json').read_text(encoding='utf-8'))
partes = matriz['partes']


def desenho(grupo, cores):
    selecionadas = [p for p in partes if grupo == 'tudo' or p['grupo'] == grupo or (grupo == 'monograma' and p['k'])]
    return ''.join(f'<path transform="translate(-14 -23)" fill="{cores[p["cor"]]}" fill-rule="evenodd" d="{p["d"]}"/>' for p in selecionadas)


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

(KIT / 'fonte/exportacoes.json').write_text(json.dumps(JOBS, ensure_ascii=False), encoding='utf-8')
print(f'{len(JOBS)} exportações preparadas a partir da matriz Bézier controlada.')
