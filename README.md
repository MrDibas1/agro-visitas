# Visita Técnica — protótipo PWA

© 2026 Kauê Moreira · (65) 99251-2476 — todos os direitos reservados. Veja [LICENSE](LICENSE).

App para o engenheiro agrônomo registrar visitas a produtores rurais com GPS, fotos e ocorrências no mapa, e gerar um relatório em PDF georreferenciado. Funciona offline depois do primeiro acesso.

## O que já funciona

- **Fazendas**: cadastro de produtor, fazenda e município.
- **Talhões**: desenho no mapa (toque nos cantos) ou importação de **KML do CAR** / GeoJSON, com área em hectares calculada pelo Turf.js.
- **Visita**: GPS em tempo real, trajeto gravado (ponto a cada 5 m com precisão abaixo de 50 m), tela sempre ligada (Wake Lock).
- **Ocorrências**: tipo, gravidade, descrição e fotos. Cada foto é reduzida e carimbada com data, hora e coordenadas. O talhão é detectado automaticamente.
- **Visita**: painel com precisão do GPS, talhões vistos e ocorrências; mostra em que talhão você está.
- **Finalizar**: resumo da visita (duração, talhões vistos, ocorrências por gravidade), observações e recomendações. A assinatura na tela foi retirada; o PDF mantém as linhas para assinar no papel.
- **PDF**: mapa com satélite, talhões, trajeto e pins numerados; resumo por talhão comparando com a visita anterior; ocorrências com fotos; recomendações; assinaturas. No celular abre o menu de compartilhar (WhatsApp).
- **Offline**: dados no IndexedDB (Dexie); service worker guarda app, bibliotecas e mapas; botão "Baixar mapa offline" pré-carrega a área da fazenda.
- **Ajustes**: nome, CREA, telefone e logo do agrônomo no PDF; backup/restauração em JSON; dados de exemplo; **modo teste** (posição pelo toque no mapa, para testar sem sair do escritório).

## Rodar localmente

Precisa ser servido por HTTP (não abre com duplo clique no arquivo). Na pasta do projeto:

```bash
npx serve .
# ou
python3 -m http.server 8080
```

Abra `http://localhost:3000` (ou 8080). Em **Ajustes**, clique em **Carregar dados de exemplo** e depois em **PDF** numa visita para ver o relatório.

O satélite vem da pasta `sat/`, que não fica no git (é gerada, ver *Mosaico de satélite* abaixo). Para ver o satélite localmente, copie a saída do mosaico para `sat/` na raiz do app.

## Testar no celular

GPS, câmera e instalação como app exigem **HTTPS**. O caminho mais simples é publicar a pasta como site estático:

O app está publicado como Worker de arquivos estáticos na Cloudflare: https://agro-visitas.kauemoreiraalternativo.workers.dev

Para publicar de novo (precisa do `wrangler` logado): `bash tools/publicar.sh`. O script junta o app com as imagens de satélite e recusa publicar se algum arquivo do app difere do que está no ar e `VERSAO` em `sw.js` não mudou.

No celular, abra o link e use "Adicionar à tela inicial".

## Estrutura

| Arquivo | Função |
| --- | --- |
| `index.html` | Telas e diálogos |
| `styles.css` | Visual mobile-first, botões grandes para uso em campo |
| `app.js` | Banco local, mapa, GPS, talhões, ocorrências, ajustes, backup |
| `mapimage.js` | Gera a imagem estática do mapa para o PDF |
| `relatorio.js` | Monta o PDF com pdfmake |
| `sw.js` | Service worker (offline e cache de mapas) |
| `vendor/` | Bibliotecas (Leaflet, Dexie, Turf, pdfmake) e a fonte Manrope (`vendor/fonts/`, licença SIL OFL) |
| `tools/mosaico/` | Gera o mosaico de satélite próprio |
| `tools/publicar.sh` | Publica na Cloudflare |
| `manifest.webmanifest`, `icons/` | Instalação como app |

Modelo de dados (Dexie): `fazendas` → `talhoes` → `visitas` → `ocorrencias`, mais `kv` para os ajustes.

## Bibliotecas (todas open source)

Leaflet 1.9.4 · Dexie 4.0.8 · Turf 7.1.0 · pdfmake 0.2.10, hospedadas junto com o app em `vendor/` e guardadas pelo service worker. A fonte Manrope também fica em `vendor/fonts/`. Não use CDN externo: se a rede do celular bloquear o CDN, o `app.js` quebra na primeira linha e nenhum botão responde (aconteceu num iPhone).

Se algum erro de JavaScript acontecer, um aviso vermelho aparece no topo da tela com a mensagem, já que no celular não há console.

Mapas: satélite próprio (mosaico Sentinel-2, ver abaixo) e OpenStreetMap (servidor público).

## Mosaico de satélite (próprio, auto-hospedado)

`tools/mosaico/mosaico.py` gera as imagens de satélite do app a partir do Sentinel-2 (programa Copernicus):

- Busca cenas no catálogo público da AWS (Earth Search, coleção `sentinel-2-c1-l2a`, sem conta).
- Usa as mesmas datas em toda a área (as mais limpas da seca), remove nuvem e sombra pixel a pixel (camada SCL) e tira a mediana.
- Grava `sat/{z}/{x}/{y}.jpg` do zoom 8 ao 14 (10 m/pixel = resolução nativa do Sentinel-2; o app amplia nos zooms maiores) e `sat/info.json` com área, datas e cenas usadas.
- Área atual: os municípios de Nova Mutum, Nobres, Santa Rita do Trivelato e Nova Maringá (limites do IBGE em `tools/mosaico/limites/`, com folga de 2 km), seca de 2026 (julho–agosto). Fora dessa área o satélite fica em branco. Também grava `sat/cobertura.geojson` com a área coberta.

```bash
cd tools/mosaico
python -m venv .venv && .venv/Scripts/python -m pip install pystac-client odc-stac numpy pillow dask shapely
.venv/Scripts/python mosaico.py --raio-km 10 --saida saida/amostra     # amostra (~4 min)
.venv/Scripts/python mosaico.py --limites limites/nova-mutum.geojson limites/nobres.geojson \n    limites/santa-rita-do-trivelato.geojson limites/nova-maringa.geojson --saida saida/municipios   # os 4 municípios (~3,5 h com internet de ~1 MB/s)
```

Se o processamento parar no meio (queda de internet), rode o mesmo comando de novo: ele retoma de onde parou. Para atualizar a imagem (ex.: nova safra), mude `--inicio`/`--fim` e publique de novo.

**Licença:** dados Copernicus Sentinel são livres, inclusive para uso comercial, desde que o mapa traga o crédito *"Contains modified Copernicus Sentinel data 2026"* (já está no mapa e no PDF). Ao gerar com outro ano, atualize o texto em `app.js` e `mapimage.js`.

## Pontos de atenção

- **Tiles do OpenStreetMap**: ainda vêm do servidor público, que tem política de uso justo; o "Baixar mapa offline" é limitado a 2.500 imagens por vez. Se o uso crescer, hospede também o mapa de ruas.
- **Limite de arquivos**: o plano gratuito do Workers aceita 20.000 arquivos por versão. O mosaico dos 4 municípios usa ~8.600 (mais ~70 arquivos do app); uma área muito maior precisa do plano pago ou do R2 (PMTiles).
- **iPhone**: o Safari pode apagar dados de sites pouco usados. Instalar na tela inicial reduz o risco; exporte backups.
- **Mosaico novo**: ao publicar outro `sat/`, aumente também `TILES` em `sw.js` (ex.: `tiles-v2` → `tiles-v3`); senão o celular mistura imagens antigas e novas. O mapa offline baixado antes precisa ser baixado de novo.
- **Atualizações**: o service worker serve o app do cache. A cada mudança nos arquivos, aumente `VERSAO` em `sw.js`; senão quem já instalou continua com a versão antiga. A versão nova entra na segunda abertura do app.
- O `window.__debug` em `app.js` existe só para testes automatizados; pode ser removido.

## Próximos passos (depois da reunião com o cliente)

1. Ajustar tipos de ocorrência, campos e o layout do PDF aos relatórios que ele já usa.
2. Sincronização com backend (PocketBase ou Supabase) para backup na nuvem e acesso em mais de um aparelho.
3. Importar shapefile (biblioteca `shpjs`), comparar visitas no mapa, QR code para relatório online, NDVI.

## Autoria

Desenvolvido por **Kauê Moreira** · WhatsApp (65) 99251-2476.

A autoria aparece no app (fim da tela Ajustes), na última página de cada PDF (linha discreta no rodapé e campos "Criador"/"Produtor" do arquivo), na tag `author` do HTML, no console do navegador e no topo dos arquivos de código. Uso e redistribuição seguem o [LICENSE](LICENSE) e o contrato com o cliente.
