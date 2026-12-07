# Plano: login e sincronização com a nuvem

Objetivo: os dados do agrônomo deixam de existir só no celular. O app **continua 100% offline**;
a nuvem é cópia e ponte entre aparelhos, nunca requisito para trabalhar na lavoura.

## 1. Decisão: Cloudflare ou VPS

**Recomendação: Cloudflare** (Workers + D1 + R2), no mesmo Worker que já publica o app.

| | Cloudflare (Workers + D1 + R2) | VPS (ex.: Node/Go + Postgres + disco/S3) |
| --- | --- | --- |
| Manutenção | Nenhuma: sem SO, patches, certificado ou processo caído | Atualizar SO, Postgres, TLS, monitorar, backups por sua conta |
| Mesma origem do app | Sim: `/api/*` no mesmo Worker, sem CORS | Precisa de domínio/subdomínio e CORS |
| Custo inicial | Plano gratuito deve cobrir poucos usuários (conferir limites atuais) | Mensalidade fixa desde o primeiro dia |
| Fotos | R2, sem taxa de saída | Disco da VPS (cresce e precisa de backup) ou S3 à parte |
| Backup do banco | D1 tem restauração para um ponto no tempo (conferir a janela) | Montar `pg_dump` + cópia externa |
| Quando a VPS vence | Consultas geoespaciais pesadas (PostGIS), processos longos (gerar PDF no servidor), sair de fornecedor | |

Nada no plano abaixo prende a Cloudflare: a API é HTTP + JSON e o banco é SQL simples. Se um
dia for para VPS, troca-se a camada do servidor; o app e o protocolo de sincronização ficam iguais.

## 2. O que precisa mudar no app antes de sincronizar

O banco local (Dexie, `app.js` linha 7) foi feito para um aparelho só. Três pontos impedem sincronizar:

1. **IDs numéricos automáticos (`++id`).** Dois celulares criariam a "fazenda 3" ao mesmo tempo.
   → Cada registro ganha um `uid` (UUID gerado no celular, `crypto.randomUUID()`); as ligações
   (`fazendaId`, `visitaId`, `talhaoId`) passam a usar o `uid`.
2. **Exclusão definitiva** (`db.talhoes.delete`, `db.visitas.delete`). A nuvem nunca ficaria
   sabendo que algo foi apagado. → Exclusão vira marca: `excluido: true` (o app esconde).
3. **Fotos dentro da ocorrência** (`fotos: [dataURL...]`). Cada ocorrência pesa megabytes e
   iria inteira a cada alteração. → Fotos vão para uma tabela própria (`fotos`: `uid`,
   `ocorrenciaUid`, `blob`, `enviada`) e sobem separadas.

Campos novos em todas as tabelas sincronizadas: `uid`, `alteradoEm` (ms), `excluido`, `pendente`
(1 = ainda não subiu). Migração com `db.version(2).upgrade(...)`, convertendo os dados existentes
sem perder nada (gerar `uid`, reescrever as ligações, mover fotos). **Fazer backup antes.**

## 3. Login

- **Código de 6 dígitos por e-mail** (sem senha). Não usar link mágico: no iPhone o link abre no
  Safari, que tem armazenamento separado do app instalado, e o login cairia no lugar errado.
- Envio do e-mail por um serviço transacional (ex.: Resend, Postmark, Amazon SES). Código vale
  10 min, no máximo 5 tentativas, limite de envios por e-mail/IP.
- Após validar, o servidor devolve uma **sessão longa** (token aleatório, ~180 dias, renovada a
  cada uso). No banco fica só o hash do token. O agrônomo pode ficar semanas sem sinal sem ser
  deslogado.
- O token fica no IndexedDB e vai no cabeçalho `Authorization` só nas chamadas `/api/*`.
- **Sem internet o app não pede login**: login só é necessário para sincronizar. Quem nunca
  entrou continua usando o app como hoje (modo só neste aparelho).
- Ajustes ganha: "Entrar para guardar na nuvem", e-mail conectado, última sincronização, "Sair".
  Ao sair, perguntar se apaga os dados deste aparelho (celular emprestado).

## 4. Sincronização

Modelo: **o celular é a fonte de verdade enquanto offline; a nuvem guarda tudo e distribui.**

- **Envio (push)** — `POST /api/sync/enviar` com os registros `pendente = 1` (em lotes).
  O servidor grava, carimba um número de sequência crescente e responde com os `uid` aceitos;
  o app zera `pendente`.
- **Fotos** — `PUT /api/fotos/:uid` (binário, uma por vez, retomável). O Worker grava no R2 em
  `usuarios/<id>/fotos/<uid>.jpg` e registra no D1.
- **Recebimento (pull)** — `GET /api/sync/receber?desde=<seq>` devolve o que mudou depois da última
  sequência vista (inclusive exclusões). Fotos de outros aparelhos são baixadas sob demanda
  (ao abrir a ocorrência ou gerar o PDF), não todas de uma vez.
- **Conflito** — o registro com `alteradoEm` mais recente vence, campo a campo não é necessário:
  cada agrônomo edita os próprios dados e raramente em dois aparelhos ao mesmo tempo.
  Exceção: a **trilha** de uma visita aberta só é gravada pelo aparelho que a abriu.
- **Quando sincroniza** — ao abrir o app, ao finalizar visita, ao voltar a ter internet (`online`),
  e pelo botão "Sincronizar agora". Nunca durante a gravação do trajeto, para não disputar bateria.
- **Indicador** — no topo: "Sincronizado", "3 itens aguardando internet", "Erro: toque para tentar".
- O service worker **não** guarda `/api/*` no cache.

## 5. Servidor (no Worker atual)

Rotas novas em `/api/*`; o resto continua servindo os arquivos estáticos.

```
POST /api/login/codigo      { email }            → envia o código
POST /api/login/validar     { email, codigo }    → { token, usuario }
POST /api/sair
POST /api/sync/enviar       { registros: [...] } → { aceitos: [uid], seq }
GET  /api/sync/receber?desde=seq                 → { registros: [...], seq }
PUT  /api/fotos/:uid        (image/jpeg)
GET  /api/fotos/:uid
GET  /api/exportar          → todos os dados do usuário (LGPD / portabilidade)
DELETE /api/conta           → apaga conta, dados e fotos
```

Tabelas no D1 (todas com `usuario_id`, e **toda consulta filtra por ele**):

```
usuarios(id, email, criado_em)
codigos_login(email, hash_codigo, expira_em, tentativas)
sessoes(hash_token, usuario_id, expira_em, ultimo_uso, aparelho)
registros(usuario_id, tabela, uid, dados_json, alterado_em, excluido, seq)   -- fazendas, talhões, visitas, ocorrências, ajustes
fotos(usuario_id, uid, ocorrencia_uid, chave_r2, bytes, criado_em)
```

Guardar cada registro como JSON em uma tabela genérica mantém servidor e app desacoplados: um
campo novo no app não exige migração no servidor. Se um dia precisar de relatórios na web,
cria-se tabelas próprias a partir dela.

## 6. Segurança e LGPD

O app guarda nome de produtor, localização exata das fazendas e fotos de propriedades.

- Acesso só aos próprios dados (`usuario_id` vindo da sessão, nunca do corpo da requisição).
- HTTPS (já é), tokens e códigos guardados só como hash, limites de tentativa no login.
- Fotos no R2 sem acesso público: só pelo Worker, com sessão válida.
- Política de privacidade curta no app (o que é guardado, onde, por quê, como apagar) e as rotas
  de exportar e apagar conta.
- Logs sem dados pessoais (sem e-mail completo, sem coordenadas).

## 7. Etapas

| # | Etapa | Entrega | Pronto quando |
| --- | --- | --- | --- |
| 0 | Proteção local | `navigator.storage.persist()` + lembrete de backup | Já faz sentido antes do teste na lavoura |
| 1 | Migração do banco local | `uid`, `alteradoEm`, `excluido`, `pendente`, tabela `fotos` | Dados antigos convertidos, PDF igual ao de antes, backup/restauração funcionando |
| 2 | Login | Rotas de login, tabela de sessões, tela em Ajustes | Entrar com código no Android e no iPhone instalado, ficar offline 1 semana e seguir logado |
| 3 | Envio para a nuvem | `sync/enviar` + fotos no R2 | Visita feita offline sobe sozinha ao voltar o sinal, sem duplicar |
| 4 | Recebimento | `sync/receber` + fotos sob demanda | Celular novo: entrar e ver todas as fazendas e visitas; PDF com comparação da visita anterior |
| 5 | Acabamento | Indicador de sincronização, exportar/apagar conta, política de privacidade | Teste com 2 aparelhos e sinal intermitente sem perder nem duplicar dados |

As etapas 1 a 3 já entregam a proteção principal (cópia segura na nuvem). A 4 é para trocar ou
usar dois aparelhos.

## 8. Testes que valem mais que qualquer outro

- Visita inteira offline, fechar o app à força no meio, reabrir, finalizar, voltar o sinal.
- Sinal caindo no meio do envio de fotos (precisa retomar sem duplicar).
- Mesmo usuário em dois aparelhos, editando a mesma fazenda.
- Migração da etapa 1 rodando sobre um backup real tirado do teste na lavoura.
- iPhone com o app instalado na tela inicial (armazenamento e login próprios).
