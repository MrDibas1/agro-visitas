# Visita Técnica — protótipo PWA

App para o engenheiro agrônomo registrar visitas a produtores rurais com GPS, fotos e ocorrências no mapa, e gerar um relatório em PDF georreferenciado. Funciona offline depois do primeiro acesso.

## O que já funciona

- **Fazendas**: cadastro de produtor, fazenda e município.
- **Talhões**: desenho no mapa (toque nos cantos) ou importação de **KML do CAR** / GeoJSON, com área em hectares calculada pelo Turf.js.
- **Visita**: GPS em tempo real, trajeto gravado (ponto a cada 5 m com precisão abaixo de 50 m), tela sempre ligada (Wake Lock).
- **Ocorrências**: tipo, gravidade, descrição e fotos. Cada foto é reduzida e carimbada com data, hora e coordenadas. O talhão é detectado automaticamente.
- **Finalizar**: observações, recomendações e assinatura do produtor na tela.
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

## Testar no celular

GPS, câmera e instalação como app exigem **HTTPS**. O caminho mais simples é publicar a pasta como site estático:

- **Cloudflare Pages**: arrastar a pasta em *Workers & Pages → Create → Pages → Upload assets*.
- **Vercel**: `npx vercel` dentro da pasta.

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
| `manifest.webmanifest`, `icons/` | Instalação como app |

Modelo de dados (Dexie): `fazendas` → `talhoes` → `visitas` → `ocorrencias`, mais `kv` para os ajustes.

## Bibliotecas (todas open source)

Leaflet 1.9.4 · Dexie 4.0.8 · Turf 7.1.0 · pdfmake 0.2.10, hospedadas junto com o app em `vendor/` e guardadas pelo service worker. Não use CDN externo: se a rede do celular bloquear o CDN, o `app.js` quebra na primeira linha e nenhum botão responde (aconteceu num iPhone).

Se algum erro de JavaScript acontecer, um aviso vermelho aparece no topo da tela com a mensagem, já que no celular não há console.

Mapas: OpenStreetMap e Sentinel-2 cloudless 2020 (EOX).

## Pontos de atenção

- **Licença do satélite**: o mosaico Sentinel-2 cloudless 2020 da EOX é CC BY-NC-SA 4.0 (uso **não comercial**). Serve para o protótipo; para produção, troque por uma fonte com licença adequada.
- **Tiles do OpenStreetMap**: o servidor público tem política de uso justo; o "Baixar mapa offline" é limitado a 2.500 imagens por vez. Em produção, considere hospedar os mapas (PMTiles).
- **iPhone**: o Safari pode apagar dados de sites pouco usados. Instalar na tela inicial reduz o risco; exporte backups.
- **Atualizações**: o service worker serve o app do cache. A cada mudança nos arquivos, aumente `VERSAO` em `sw.js`; senão quem já instalou continua com a versão antiga. A versão nova entra na segunda abertura do app.
- O `window.__debug` em `app.js` existe só para testes automatizados; pode ser removido.

## Próximos passos (depois da reunião com o cliente)

1. Ajustar tipos de ocorrência, campos e o layout do PDF aos relatórios que ele já usa.
2. Sincronização com backend (PocketBase ou Supabase) para backup na nuvem e acesso em mais de um aparelho.
3. Importar shapefile (biblioteca `shpjs`), comparar visitas no mapa, QR code para relatório online, NDVI.
