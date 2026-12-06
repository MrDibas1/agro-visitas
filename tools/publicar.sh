#!/usr/bin/env bash
# © 2026 Kauê Moreira · (65) 99251-2476 — todos os direitos reservados.
# Publica o app no Cloudflare (Worker "agro-visitas", só arquivos estáticos).
# Junta os arquivos do app com as imagens de satélite geradas por tools/mosaico/mosaico.py
# numa pasta temporária e envia com o wrangler (precisa estar logado: `wrangler login`).
#
# Uso (na pasta agro-visitas):  bash tools/publicar.sh [pasta-do-mosaico]
#   pasta-do-mosaico: padrão tools/mosaico/saida/municipios/sat
set -euo pipefail
cd "$(dirname "$0")/.."

SAT="${1:-tools/mosaico/saida/municipios/sat}"
[ -f "$SAT/info.json" ] || { echo "Mosaico não encontrado em $SAT (rode tools/mosaico/mosaico.py antes)"; exit 1; }

# Sem aumentar VERSAO, quem já instalou continua com a versão antiga (README).
# Compara com o que está NO AR: se algum arquivo do app mudou e VERSAO é a mesma, recusa.
URL="https://agro-visitas.kauemoreiraalternativo.workers.dev"
versao() { grep -o "const VERSAO = '[^']*'" | head -1; }
# python em vez de curl: o curl do Windows (schannel) falha com o TLS da Cloudflare
baixar() { python -c "import sys,urllib.request; sys.stdout.buffer.write(urllib.request.urlopen(urllib.request.Request(sys.argv[1], headers={'User-Agent': 'agro-visitas-publicar'}), timeout=30).read())" "$1"; }
NO_AR="$(baixar "$URL/sw.js" | versao || true)"
LOCAL="$(versao < sw.js)"
[ -n "$NO_AR" ] || echo "Aviso: não consegui ler a versão no ar; checagem de VERSAO pulada."
if [ -n "$NO_AR" ] && [ "$NO_AR" = "$LOCAL" ]; then
  for f in index.html styles.css app.js mapimage.js relatorio.js manifest.webmanifest; do
    if ! baixar "$URL/$f" | cmp -s - "$f"; then
      echo "$f mudou desde a última publicação, mas VERSAO em sw.js continua $LOCAL. Aumente VERSAO antes de publicar."; exit 1
    fi
  done
fi

DIST="$(mktemp -d)"
trap 'rm -rf "$DIST"' EXIT
cp -r index.html styles.css app.js mapimage.js relatorio.js sw.js manifest.webmanifest icons vendor "$DIST/"
cp -r "$SAT" "$DIST/sat"
echo "Publicando $(find "$DIST" -type f | wc -l) arquivos (limite do plano gratuito: 20.000)..."
wrangler deploy --name agro-visitas --assets "$DIST" --compatibility-date 2026-10-19
