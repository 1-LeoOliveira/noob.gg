# FlowTrack

Acompanhamento de seguidores do Instagram, com relatorios detalhados
(grafico de linha, colunas e tabela) e estatisticas (tendencia, projecao,
volatilidade).

## Arquitetura: worker local + site na nuvem

O Instagram bloqueia com facilidade requisicoes vindas de IPs de datacenter
(Vercel, AWS etc.), mas e bem mais tolerante com IPs residenciais. Por isso
o projeto roda em duas partes, conectadas pelo mesmo banco Postgres (Neon):

- **Worker local** (`npm run dev`, na sua maquina): e o unico lugar que
  realmente acessa o Instagram. Faz a coleta a cada 30 min (`CRON_SCHEDULE`)
  para os perfis de **todos os usuarios cadastrados**, e tambem serve um
  dashboard completo em `http://localhost:3000`.
- **Site na nuvem** (Vercel): login/cadastro de usuarios, cadastro de
  perfis para acompanhar, visualizacao de graficos e estatisticas. **Nunca**
  acessa o Instagram diretamente - quando alguem cadastra um perfil novo ou
  pede "Atualizar agora" pelo site, isso so marca um pedido
  (`refreshRequested`) que o worker local atende no proximo ciclo.

Isso significa que **o worker local precisa estar rodando** para que
perfis cadastrados pelo site tenham dados coletados. Sem ele, o site
continua funcionando normalmente para login/visualizacao, so nao chegam
coletas novas.

## Como rodar localmente

```bash
npm install
cp .env.example .env    # preencha DATABASE_URL, DIRECT_URL e JWT_SECRET
npm run prisma:migrate  # cria as tabelas (primeira vez)
npm run dev              # sobe o worker + dashboard em http://localhost:3000
```

`DATABASE_URL`/`DIRECT_URL` devem apontar para o **mesmo banco Postgres**
que o deploy na Vercel vai usar (ex.: Neon) - e esse banco compartilhado que
liga as duas partes.

## Deploy na Vercel

1. Importe o repositorio em [vercel.com/new](https://vercel.com/new).
2. Configure as variaveis de ambiente do projeto (**Settings → Environment
   Variables**):
   - `DATABASE_URL` / `DIRECT_URL` - o mesmo banco Postgres usado localmente.
   - `JWT_SECRET` - qualquer valor aleatorio (pode ser diferente do usado
     localmente).
3. Rode as migrations contra o banco (uma vez, a partir da sua maquina, com
   o `.env` apontando pro banco de producao):
   ```bash
   npm run prisma:deploy
   ```
4. Deploy (push no Git). **Nao ha Cron Job configurado na Vercel** - de
   proposito, ja que toda coleta acontece no worker local.

## Endpoints

Autenticacao (cookie httpOnly com JWT, 30 dias):

- `POST /api/auth/register` - `{ username, password }`
- `POST /api/auth/login` - `{ username, password }`
- `POST /api/auth/logout`
- `GET /api/auth/me`

Perfis (exigem login; cada usuario ve so os proprios perfis):

- `POST /api/profiles` - `{ username }` - local: coleta na hora. Nuvem: so
  marca o pedido.
- `GET /api/profiles` - lista com contagem, variacao, mini-grafico.
- `GET /api/profiles/:username/history?range=30m|1h|24h|7d` - historico,
  estatisticas e velas (OHLC) agregadas.
- `POST /api/profiles/:username/refresh` - idem ao cadastro: local coleta
  na hora, nuvem so marca o pedido.
- `DELETE /api/profiles/:username`

## Interface

- Resumo: total de perfis e soma de seguidores dos **selecionados**
  (marque a caixinha no card para incluir na soma).
- Busca por perfil.
- Cada card: seguidores, variacao, mini-grafico, seguindo/posts, e um
  aviso quando esta com falhas consecutivas de coleta.
- Historico com 3 visualizacoes (Linha / Colunas / Tabela) e estatisticas
  (variacao, min/max, tendencia, projecao em 24h e 7 dias).

## Testes

```bash
npm test
```

Cobre o parsing do scraper e os calculos de estatisticas/velas (regressao
linear, agregacao OHLC) - logica pura, sem depender de banco de dados.

## Aviso importante

Este projeto obtem os dados fazendo scraping da pagina publica do
Instagram (nao ha API oficial para seguidores de perfis de terceiros). Isso
viola os Termos de Servico do Instagram e pode levar a bloqueio temporario
do IP que faz as requisicoes. Use por sua conta e risco, com poucos perfis
e a frequencia padrao. Se comecar a dar bloqueio, configure
`IG_SESSION_COOKIE` com o cookie de sessao de uma conta logada - requisicoes
autenticadas sao bloqueadas com bem menos frequencia.
