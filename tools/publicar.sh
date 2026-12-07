#!/usr/bin/env bash
# © 2026 Kauê Moreira · (65) 99251-2476 — todos os direitos reservados.
# Publica uma marca do app no Cloudflare (um Worker por marca, só arquivos estáticos).
# Monta a pasta com tools/montar.py (app + marca + imagens de satélite de tools/mosaico/mosaico.py)
# e envia com o wrangler (precisa estar logado: `wrangler login`).
#
# Uso (na pasta agro-visitas):  bash tools/publicar.sh [marca] [pasta-do-mosaico]
#   marca: uma pasta de marcas/ (padrão visita-tecnica)
#   pasta-do-mosaico: padrão tools/mosaico/saida/municipios/sat
set -euo pipefail
cd "$(dirname "$0")/.."

MARCA="${1:-visita-tecnica}"
SAT="${2:-tools/mosaico/saida/municipios/sat}"
[ -f "$SAT/info.json" ] || { echo "Mosaico não encontrado em $SAT (rode tools/mosaico/mosaico.py antes)"; exit 1; }

DIST="$(mktemp -d)"
trap 'rm -rf "$DIST"' EXIT
python tools/montar.py "$MARCA" "$DIST" "$SAT"
WORKER="$(python -c "import json,sys; print(json.load(open(sys.argv[1], encoding='utf-8'))['worker'])" "marcas/$MARCA/marca.json")"

# Sem aumentar VERSAO, quem já instalou continua com a versão antiga (README).
# Compara com o que está NO AR: se algum arquivo do app mudou e VERSAO é a mesma, recusa.
# subdomínio da conta Cloudflare (Workers & Pages → Subdomain); vale para todas as marcas
CONTA="agro-visitas"
URL="https://$WORKER.$CONTA.workers.dev"
versao() { grep -o "const VERSAO = '[^']*'" | head -1; }
# python em vez de curl: o curl do Windows (schannel) falha com o TLS da Cloudflare
baixar() { python -c "import sys,urllib.request; sys.stdout.buffer.write(urllib.request.urlopen(urllib.request.Request(sys.argv[1], headers={'User-Agent': 'agro-visitas-publicar'}), timeout=30).read())" "$1"; }
NO_AR="$(baixar "$URL/sw.js" | versao || true)"
LOCAL="$(versao < "$DIST/sw.js")"
[ -n "$NO_AR" ] || echo "Aviso: não consegui ler a versão no ar; checagem de VERSAO pulada."
if [ -n "$NO_AR" ] && [ "$NO_AR" = "$LOCAL" ]; then
  for f in index.html styles.css app.js mapimage.js relatorio.js marca.js manifest.webmanifest; do
    if ! baixar "$URL/$f" | cmp -s - "$DIST/$f"; then
      echo "$f mudou desde a última publicação, mas VERSAO em sw.js continua $LOCAL. Aumente VERSAO antes de publicar."; exit 1
    fi
  done
fi

echo "Publicando $MARCA em $URL: $(find "$DIST" -type f | wc -l) arquivos (limite do plano gratuito: 20.000)..."
wrangler deploy --name "$WORKER" --assets "$DIST" --compatibility-date 2026-10-19
