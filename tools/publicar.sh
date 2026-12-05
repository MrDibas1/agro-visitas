#!/usr/bin/env bash
# Publica o app no Cloudflare (Worker "agro-visitas", só arquivos estáticos).
# Junta os arquivos do app com as imagens de satélite geradas por tools/mosaico/mosaico.py
# numa pasta temporária e envia com o wrangler (precisa estar logado: `wrangler login`).
#
# Uso (na pasta agro-visitas):  bash tools/publicar.sh [pasta-do-mosaico]
#   pasta-do-mosaico: padrão tools/mosaico/saida/completo/sat
set -euo pipefail
cd "$(dirname "$0")/.."

SAT="${1:-tools/mosaico/saida/completo/sat}"
[ -f "$SAT/info.json" ] || { echo "Mosaico não encontrado em $SAT (rode tools/mosaico/mosaico.py antes)"; exit 1; }

# lembrete do README: sem aumentar VERSAO, quem já instalou continua com a versão antiga
if ! git diff --quiet HEAD -- index.html styles.css app.js mapimage.js relatorio.js; then
  if git diff --quiet HEAD -- sw.js; then
    echo "Arquivos do app mudaram mas sw.js não: aumente VERSAO em sw.js antes de publicar."; exit 1
  fi
fi

DIST="$(mktemp -d)"
trap 'rm -rf "$DIST"' EXIT
cp -r index.html styles.css app.js mapimage.js relatorio.js sw.js manifest.webmanifest icons vendor "$DIST/"
cp -r "$SAT" "$DIST/sat"
echo "Publicando $(find "$DIST" -type f | wc -l) arquivos (limite do plano gratuito: 20.000)..."
wrangler deploy --name agro-visitas --assets "$DIST" --compatibility-date 2026-10-19
