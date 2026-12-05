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

# Sem aumentar VERSAO, quem já instalou continua com a versão antiga (README).
# Compara com o que está NO AR: se algum arquivo do app mudou e VERSAO é a mesma, recusa.
URL="https://agro-visitas.kauemoreiraalternativo.workers.dev"
versao() { grep -o "const VERSAO = '[^']*'" | head -1; }
NO_AR="$(curl -fsS "$URL/sw.js" | versao || true)"
LOCAL="$(versao < sw.js)"
if [ -n "$NO_AR" ] && [ "$NO_AR" = "$LOCAL" ]; then
  for f in index.html styles.css app.js mapimage.js relatorio.js manifest.webmanifest; do
    if ! curl -fsS "$URL/$f" | cmp -s - "$f"; then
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
