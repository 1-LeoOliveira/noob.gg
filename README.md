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

## Deploy na Vercel (noob.gg)

O `vercel.json` publica num projeto so a interface `lol-web/` (Vite, servida
pela CDN na raiz do site) e a API Express (funcao `api/index.ts`, em `/api`).
No projeto da Vercel, deixe **Root Directory = `./`** e o preset em
**Other**: o `vercel.json` ja define instalacao, build e pasta de saida.

Na nuvem a pesquisa do LoL e publica, sem login, com um limite de chamadas por
IP (`LOL_IP_LIMIT_PER_MIN`, padrao 60). "Analisar mais 100 partidas" anda em
etapas curtas pedidas pelo navegador (cada funcao da Vercel tem no maximo
30s), entao a pagina precisa ficar aberta ate terminar.

Variaveis do projeto na Vercel: `DATABASE_URL`, `DIRECT_URL`,
`RIOT_API_KEY` e `JWT_SECRET` (so para as rotas com login). A chave de
desenvolvimento da Riot expira a cada 24h e nao e permitida em site aberto ao
publico: para manter o noob.gg no ar, registre o produto no portal da Riot e
use a chave de produto (ajuste `RIOT_RATE_LIMIT` aos limites dela).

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

League of Legends (exigem login). Usa a API oficial da Riot
(Account-V1, Summoner-V4, League-V4 e Match-V5), com a chave em
`RIOT_API_KEY` no `.env` do worker local. Nas URLs, o Riot ID vai no
formato `nome-tag` (ex.: `zero%20respect-0000`):

- `POST /api/lol/accounts` - `{ riotId: "nome#tag", platform: "br1" }` -
  local: confere o jogador na Riot e ja baixa as ultimas partidas. Nuvem: so
  marca o pedido.
- `GET /api/lol/accounts` - contas acompanhadas, com nivel, icone e elo.
- `GET /api/lol/accounts/:riotId/matches?start=0&count=20&queue=420` -
  partidas salvas no banco (mais recentes primeiro), com os 10 jogadores
  de cada uma e um resumo (vitorias, KDA, campeoes mais jogados).
- `POST /api/lol/accounts/:riotId/refresh` - busca so as partidas novas.
- `DELETE /api/lol/accounts/:riotId`

Cada partida e salva uma vez so (tabelas `LolMatch` e `LolParticipant`).
A cada ciclo, o worker pede a Riot a lista das ultimas
`RIOT_MATCHES_PER_SYNC` partidas (padrao 20) e baixa apenas as que faltam. O
cliente respeita os limites da chave (`RIOT_RATE_LIMIT`, padrao da chave de
desenvolvimento) e espera o `Retry-After` quando a Riot responde 429. A
chave de desenvolvimento expira a cada 24h; o worker rele o `.env` a cada
ciclo, entao basta colar a nova chave no arquivo, sem reiniciar.

### Pesquisa de jogadores (lol-web/)

Interface em Vite + React para pesquisar qualquer jogador pelo Riot ID, no
estilo do op.gg: elo, campeoes mais jogados e as ultimas partidas com os dez
jogadores (clique num nome para abrir o perfil dele). Usa a rota
`GET /api/lol/search/:riotId?platform=br1&start=0&count=10&queue=420`, que
consulta a Riot na hora e guarda as partidas no banco como cache. Rodando
local, essa rota nao exige login; na nuvem, exige.

```bash
npm run dev               # na raiz: a API (porta 3000), com a RIOT_API_KEY no .env
cd lol-web
npm install               # so na primeira vez
npm run dev               # abre em http://localhost:5173
```

**Ja jogou junto?** Nos detalhes de cada partida, quem ja apareceu em outra
partida salva do jogador pesquisado ganha um selo "2× no time" / "1× contra";
clicando, aparecem as partidas anteriores (campeao, fila, quando e o
resultado). A linha fechada mostra "N conhecidos", e o painel lateral lista
quem mais jogou junto. A comparacao usa so as partidas salvas no banco: o
botao "Analisar mais 100 partidas" baixa o historico mais antigo em segundo
plano (~2 min a cada 100 com a chave de desenvolvimento, usando so 70% do
limite para as pesquisas continuarem rapidas). Rotas:
`POST /api/lol/encounters` `{ puuid, others }`, `POST /api/lol/scan`
`{ puuid, platform, depth }` e `GET /api/lol/scan/:puuid`.

Para ver as partidas em comum, clique nos selos de um jogador no painel
"Jogou junto com frequencia" ou em um encontro da lista: abre uma janela
"Partidas com fulano" com as partidas completas (a pessoa destacada em verde
quando estava no seu time, em ambar quando estava contra). Elas vem do banco,
sem gastar a chave: `POST /api/lol/matches` `{ puuid, ids }` (ate 100 ids).

**Perfil.** O topo mostra a arte (splash do Data Dragon) do campeao com mais
pontos de maestria, e o painel "Maestria" lista os 5 primeiros
(Champion-Mastery-V4, buscada junto com a pesquisa). O resumo traz a funcao
preferida e o P/Kill (participacao em abates) das partidas carregadas, e cada
partida mostra o seu P/Kill.

**Partida ao vivo.** Ao abrir um perfil (e no "Atualizar"), a interface
pergunta a Riot se o jogador esta em partida (Spectator-V5). Se estiver,
aparece "Em partida agora" com os dois times, bans, feiticos, runas, o relogio
da partida e o selo "ja jogou com" para cada um dos 10 jogadores. Rota:
`GET /api/lol/live/:puuid?platform=br1` (`{ game: null }` fora de partida).

**Estatisticas.** A aba "Estatisticas" do perfil calcula tudo sobre as
partidas salvas do jogador (respeitando o filtro de fila), sem gastar a chave:
destaques automaticos (melhor periodo, dia da semana, tilt, duracao), numeros
gerais (taxa de vitoria, KDA, P/Kill, parte do dano do time, CS/dano/visao por
minuto, duracao media), mapa de calor de dia da semana x hora no fuso do
servidor (Brasilia no BR), partidas por dia e periodo, forma recente (taxa de
vitoria nas 20 partidas anteriores), sessoes de jogo (taxa pela ordem da
partida na sessao, depois de vitoria/derrota), duracao da partida, sequencias,
funcao e tabela de campeoes. Quanto mais partidas analisadas, melhor a
amostra. Rota: `GET /api/lol/stats/:puuid?platform=br1&queue=420`.

O Vite repassa as chamadas `/api` para `http://localhost:3000` (outra porta:
`API_URL=http://localhost:3001 npm run dev`). Icones de campeoes, itens,
feiticos e runas vem do Data Dragon, o CDN publico da Riot. Para subir so a
API sem a coleta agendada, use `SCHEDULER=off`.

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
