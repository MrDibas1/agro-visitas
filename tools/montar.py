# © 2026 Kauê Moreira · (65) 99251-2476 — todos os direitos reservados.
"""Monta a pasta de publicação de uma marca (ver marcas/<id>/marca.json).

Uso (na pasta agro-visitas):  python tools/montar.py <marca> <pasta-saida> [pasta-do-mosaico]

Copia os arquivos do app e aplica a marca: gera marca.js, troca <title> e theme-color do
index.html e name/short_name/theme_color do manifest. Se existir marcas/<id>/icons/,
os arquivos de lá substituem os de icons/. Com pasta-do-mosaico, copia o satélite para sat/.
"""
import json
import re
import shutil
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
ARQUIVOS = ['index.html', 'styles.css', 'app.js', 'mapimage.js', 'relatorio.js', 'sw.js', 'manifest.webmanifest']
PASTAS = ['icons', 'vendor']


def carregar_marca(id_marca):
    arq = RAIZ / 'marcas' / id_marca / 'marca.json'
    if not arq.is_file():
        existentes = ', '.join(sorted(p.name for p in (RAIZ / 'marcas').iterdir() if p.is_dir()))
        sys.exit(f'Marca "{id_marca}" não existe. Marcas: {existentes}')
    marca = json.loads(arq.read_text(encoding='utf-8'))
    for campo in ('id', 'nome', 'nomeCurto', 'worker', 'corTema', 'recursos'):
        if campo not in marca:
            sys.exit(f'{arq}: falta o campo "{campo}"')
    return marca


def texto_marca_js(marca):
    publico = {k: marca[k] for k in ('id', 'nome', 'nomeCurto', 'recursos')}
    return (
        '/* Marca deste app. Gerado por tools/montar.py a partir de marcas/<id>/marca.json; não edite à mão.\n'
        '   O arquivo do repositório é o da Visita Técnica, para o app rodar localmente sem build. */\n'
        f'window.MARCA = {json.dumps(publico, ensure_ascii=False)};\n'
        "// Feature só de algumas marcas: if (temRecurso('nome')) { ... } e \"recursos\": {\"nome\": true} no marca.json\n"
        'window.temRecurso = id => !!(window.MARCA.recursos || {})[id];\n'
    )


def trocar(texto, padrao, novo, arquivo):
    resultado, n = re.subn(padrao, novo, texto, count=1)
    if n != 1:
        sys.exit(f'{arquivo}: não achei {padrao!r} para aplicar a marca')
    return resultado


def escrever(caminho, texto):
    caminho.write_text(texto, encoding='utf-8', newline='\n')


def montar(id_marca, saida, mosaico=None):
    marca = carregar_marca(id_marca)
    saida = Path(saida)
    saida.mkdir(parents=True, exist_ok=True)
    for nome in ARQUIVOS:
        shutil.copy2(RAIZ / nome, saida / nome)
    for nome in PASTAS:
        shutil.copytree(RAIZ / nome, saida / nome, dirs_exist_ok=True)
    icones = RAIZ / 'marcas' / id_marca / 'icons'
    if icones.is_dir():
        shutil.copytree(icones, saida / 'icons', dirs_exist_ok=True)
    if mosaico:
        shutil.copytree(mosaico, saida / 'sat', dirs_exist_ok=True)

    escrever(saida / 'marca.js', texto_marca_js(marca))

    nome_html = marca['nome'].replace('&', '&amp;').replace('<', '&lt;')
    html = (saida / 'index.html').read_text(encoding='utf-8')
    html = trocar(html, r'<title>[^<]*</title>', f'<title>{nome_html}</title>', 'index.html')
    html = trocar(html, r'(<meta name="theme-color" content=")[^"]*', rf'\g<1>{marca["corTema"]}', 'index.html')
    html = trocar(html, r'<!-- [^·\n]+ ·', f'<!-- {nome_html} ·', 'index.html')
    escrever(saida / 'index.html', html)

    manifesto = json.loads((saida / 'manifest.webmanifest').read_text(encoding='utf-8'))
    manifesto.update(name=marca['nome'], short_name=marca['nomeCurto'], theme_color=marca['corTema'])
    escrever(saida / 'manifest.webmanifest', json.dumps(manifesto, ensure_ascii=False, indent=2) + '\n')
    return marca


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    if len(sys.argv) not in (3, 4):
        sys.exit(__doc__)
    m = montar(*sys.argv[1:])
    print(f'{m["nome"]} montado em {sys.argv[2]} (worker {m["worker"]})')
