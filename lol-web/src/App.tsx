import { CSSProperties, useCallback, useEffect, useState } from "react";
import {
  ApiError,
  EncountersResult,
  fetchEncounters,
  MAX_HISTORY,
  PAGE_SIZE,
  searchPlayer,
  SearchResult,
} from "./api";
import { useDDragon } from "./ddragon";
import { platformLabel } from "./format";
import { BrandLogo, HomeBackdrop, RiotNotice, useHomeSplash } from "./components/Brand";
import { HistoryPanel } from "./components/HistoryPanel";
import { LiveGamePanel } from "./components/LiveGamePanel";
import { MatrixLoader, SearchStatus } from "./components/Loader";
import { Toast, ToastData } from "./components/Toast";
import { RankingPage, RankingQueue } from "./components/RankingPage";
import { BuildsHome, ChampionBuildPage } from "./components/BuildsPage";
import { AppPage } from "./components/AppPage";
import { showSystemNotification, useLiveWatch } from "./useLiveWatch";
import { MasteryPanel } from "./components/MasteryPanel";
import { MatchRow } from "./components/MatchRow";
import { SharedMatchesModal, SharedTarget } from "./components/SharedMatchesModal";
import { ProfileHeader, RankCards } from "./components/ProfileHeader";
import { QueueTabs, SlidingTabs } from "./components/QueueTabs";
import { StatsView } from "./components/StatsView";
import { normalizeRiotId, SearchForm, SearchTarget } from "./components/SearchForm";
import { Summary } from "./components/Summary";

type View = "matches" | "stats";

interface Query extends SearchTarget {
  queue?: number;
  view?: View;
}

const VIEWS: { id: View; label: string }[] = [
  { id: "matches", label: "Partidas" },
  { id: "stats", label: "Estatísticas" },
];

// ------------------------------------------------------- Estado na URL
// ?id=zero%20respect-0000&servidor=br1&fila=420 - assim o Voltar do navegador
// funciona e da para mandar o link de um perfil.

function readUrl(): Query | null {
  const sp = new URLSearchParams(window.location.search);
  const riotId = normalizeRiotId(sp.get("id") ?? "");
  if (!riotId) return null;
  const fila = Number(sp.get("fila"));
  return {
    riotId,
    platform: sp.get("servidor") ?? "br1",
    queue: Number.isInteger(fila) && fila > 0 ? fila : undefined,
    view: sp.get("aba") === "estatisticas" ? "stats" : "matches",
  };
}

function writeUrl(q: Query | null) {
  const sp = new URLSearchParams();
  if (q) {
    sp.set("id", q.riotId.replace("#", "-"));
    sp.set("servidor", q.platform);
    if (q.queue !== undefined) sp.set("fila", String(q.queue));
    if (q.view === "stats") sp.set("aba", "estatisticas");
  }
  const url = sp.toString() ? `?${sp}` : window.location.pathname;
  window.history.pushState(null, "", url);
}

// ?pagina=ranking&servidor=br1&fila=flex - ranking dos Desafiantes.
interface RankingView {
  platform: string;
  queue: RankingQueue;
}

function readRanking(): RankingView | null {
  const sp = new URLSearchParams(window.location.search);
  if (sp.get("pagina") !== "ranking") return null;
  return { platform: sp.get("servidor") ?? "br1", queue: sp.get("fila") === "flex" ? "flex" : "solo" };
}

function writeRankingUrl(r: RankingView, replace = false) {
  const sp = new URLSearchParams({ pagina: "ranking", servidor: r.platform });
  if (r.queue === "flex") sp.set("fila", "flex");
  if (replace) window.history.replaceState(null, "", `?${sp}`);
  else window.history.pushState(null, "", `?${sp}`);
}

// ?pagina=builds&servidor=all&campeao=64&rota=JUNGLE - builds dos Desafiantes.
interface BuildsView {
  platform: string;
  championId?: number;
  position?: string;
}

function readBuilds(): BuildsView | null {
  const sp = new URLSearchParams(window.location.search);
  if (sp.get("pagina") !== "builds") return null;
  const champ = Number(sp.get("campeao"));
  return {
    platform: sp.get("servidor") ?? "all",
    championId: Number.isInteger(champ) && champ > 0 ? champ : undefined,
    position: sp.get("rota") ?? undefined,
  };
}

function writeBuildsUrl(v: BuildsView, replace = false) {
  const sp = new URLSearchParams({ pagina: "builds", servidor: v.platform });
  if (v.championId) sp.set("campeao", String(v.championId));
  if (v.position) sp.set("rota", v.position);
  if (replace) window.history.replaceState(null, "", `?${sp}`);
  else window.history.pushState(null, "", `?${sp}`);
}

// ?pagina=app - download e tutorial do app para PC.
function readApp() {
  return new URLSearchParams(window.location.search).get("pagina") === "app";
}

// ------------------------------------------------- Pesquisas recentes

const RECENT_KEY = "lol-web:recentes";

function readRecent(): SearchTarget[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(list) ? list.slice(0, 6) : [];
  } catch {
    return [];
  }
}

function pushRecent(t: SearchTarget): SearchTarget[] {
  const key = (x: SearchTarget) => `${x.platform}:${x.riotId.toLowerCase()}`;
  const next = [t, ...readRecent().filter((x) => key(x) !== key(t))].slice(0, 6);
  localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  return next;
}

// A Riot ignora maiusculas e espacos no nome: "zerorespect#0000" acha
// "zero respect#0000". A chave compara do mesmo jeito.
function playerKey(t: SearchTarget) {
  return `${t.platform}:${t.riotId.replace(/\s+/g, "").toLowerCase()}`;
}

function samePlayer(a: SearchTarget | null, b: SearchTarget | null) {
  return Boolean(a && b && playerKey(a) === playerKey(b));
}

// ---------------------------------------------------------------- App

export function App() {
  const dd = useDDragon();
  const [query, setQuery] = useState<Query | null>(readUrl);
  const [ranking, setRanking] = useState<RankingView | null>(readRanking);
  const [builds, setBuilds] = useState<BuildsView | null>(readBuilds);
  const [appPage, setAppPage] = useState(readApp);
  const [data, setData] = useState<SearchResult | null>(null);
  // Qual pesquisa (como foi digitada) trouxe `data`. Sem isso, um nome
  // digitado diferente do oficial deixava o esqueleto na tela para sempre.
  const [dataFor, setDataFor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  // Janela "Partidas com fulano".
  const [shared, setShared] = useState<SharedTarget | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [recent, setRecent] = useState<SearchTarget[]>(readRecent);
  // Guarda de qual jogador e o resultado, para nunca mostrar marcacoes de
  // outro perfil enquanto o novo carrega.
  const [encState, setEncState] = useState<{ puuid: string; result: EncountersResult } | null>(null);
  const [encVersion, setEncVersion] = useState(0);

  const go = useCallback((q: Query | null) => {
    writeUrl(q);
    setQuery(q);
    setRanking(null);
    setBuilds(null);
    setAppPage(false);
    window.scrollTo({ top: 0 });
  }, []);

  // Abre o ranking (ou troca servidor/fila dentro dele, sem empilhar historico).
  const openRanking = useCallback((r: RankingView, replace = false) => {
    writeRankingUrl(r, replace);
    setRanking(r);
    setBuilds(null);
    setAppPage(false);
    setQuery(null);
    if (!replace) window.scrollTo({ top: 0 });
  }, []);

  const openBuilds = useCallback((v: BuildsView, replace = false) => {
    writeBuildsUrl(v, replace);
    setBuilds(v);
    setRanking(null);
    setAppPage(false);
    setQuery(null);
    if (!replace) window.scrollTo({ top: 0 });
  }, []);

  const buildsLink = (label: string, className: string) => (
    <a
      className={className}
      href="?pagina=builds&servidor=all"
      aria-current={builds ? "page" : undefined}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        openBuilds({ platform: builds?.platform ?? "all" });
      }}
    >
      {label}
    </a>
  );

  const openApp = useCallback(() => {
    window.history.pushState(null, "", "?pagina=app");
    setAppPage(true);
    setRanking(null);
    setBuilds(null);
    setQuery(null);
    window.scrollTo({ top: 0 });
  }, []);

  const appLink = (label: string, className: string) => (
    <a
      className={className}
      href="?pagina=app"
      aria-current={appPage ? "page" : undefined}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        openApp();
      }}
    >
      {label}
    </a>
  );

  const rankingLink = (label: string, className: string) => (
    <a
      className={className}
      href="?pagina=ranking"
      aria-current={ranking ? "page" : undefined}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        openRanking({ platform: query?.platform ?? ranking?.platform ?? "br1", queue: ranking?.queue ?? "solo" });
      }}
    >
      {label}
    </a>
  );

  useEffect(() => {
    if (!query && !ranking && !builds && !appPage) document.title = "noob.gg · Histórico de partidas de LoL";
  }, [query, ranking, builds, appPage]);

  useEffect(() => {
    const onPop = () => {
      setQuery(readUrl());
      setRanking(readRanking());
      setBuilds(readBuilds());
      setAppPage(readApp());
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    if (!query) {
      setData(null);
      setError(null);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    searchPlayer(query.riotId, query.platform, { queue: query.queue, signal: ctrl.signal })
      .then((result) => {
        setData(result);
        setDataFor(playerKey(query));
        setRecent(pushRecent({ riotId: result.player.riotId, platform: result.player.platform }));
      })
      .catch((err) => {
        if ((err as Error).name === "AbortError") return;
        setError(err instanceof ApiError ? err : new ApiError(String(err), 0));
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [query?.riotId, query?.platform, query?.queue, refreshKey]);

  // "Ja jogou com": cruza os jogadores das partidas carregadas com tudo o que
  // esta salvo do jogador pesquisado. Refaz quando carrega mais partidas ou
  // quando a analise de historico termina.
  const encPuuid = data?.player.puuid;
  const encOthers = data
    ? [...new Set(data.matches.flatMap((m) => m.teams.flatMap((t) => t.participants.map((p) => p.puuid))))]
    : [];
  const encKey = `${encPuuid}:${encOthers.length}:${encVersion}`;

  useEffect(() => {
    if (!encPuuid) return;
    const ctrl = new AbortController();
    fetchEncounters(encPuuid, encOthers, ctrl.signal)
      .then((result) => setEncState({ puuid: encPuuid, result }))
      .catch(() => {});
    return () => ctrl.abort();
    // encKey resume puuid + tamanho da lista + versao
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [encKey]);

  const enc = encState && encState.puuid === encPuuid ? encState.result : null;

  // Trocou de jogador: a janela de partidas em comum deixa de fazer sentido.
  useEffect(() => setShared(null), [encPuuid]);

  // Partida ao vivo: verifica ao abrir o perfil, no "Atualizar", no botao do
  // painel e sozinho enquanto o perfil fica aberto. Os 10 jogadores sao
  // cruzados com o historico salvo ("ja jogou com").
  const encPlatform = data?.player.platform;
  const liveWatch = useLiveWatch(encPuuid, encPlatform, refreshKey);
  const liveGame = liveWatch.game;
  const [toast, setToast] = useState<ToastData | null>(null);
  const showToast = useCallback((t: Omit<ToastData, "id">) => setToast({ ...t, id: Date.now() }), []);
  const shownRiotId = data?.player.riotId;

  // O jogador entrou ou saiu de partida com o perfil aberto: avisa.
  useEffect(() => {
    const ev = liveWatch.event;
    if (!ev || !shownRiotId) return;
    if (ev.kind === "started") {
      const title = `${shownRiotId} entrou em partida`;
      showToast({
        tone: "live",
        title,
        body: ev.game.queueName,
        action: {
          label: "Ver partida",
          onClick: () => document.getElementById("ao-vivo")?.scrollIntoView({ behavior: "smooth", block: "start" }),
        },
      });
      showSystemNotification(title, `${ev.game.queueName} · veja os dois times no noob.gg`);
    } else {
      showToast({
        title: `A partida de ${shownRiotId} terminou`,
        body: "O resultado chega à Riot em alguns minutos.",
        action: { label: "Atualizar partidas", onClick: () => setRefreshKey((k) => k + 1) },
      });
      showSystemNotification(`A partida de ${shownRiotId} terminou`, "Abra o noob.gg para ver o resultado.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveWatch.event]);

  // Aba do navegador mostra quando o jogador esta em partida.
  useEffect(() => {
    if (!shownRiotId) return;
    document.title = liveGame ? `● Em partida · ${shownRiotId} · noob.gg` : `${shownRiotId} · noob.gg`;
  }, [liveGame, shownRiotId]);

  async function toggleNotify() {
    const problem = await liveWatch.toggleNotify();
    if (problem) showToast({ title: "Não foi possível ligar o aviso", body: problem });
    else if (!liveWatch.notify)
      showToast({
        title: "Aviso ligado",
        body: "Com esta aba aberta, o navegador avisa quando o jogador entrar em partida.",
      });
  }

  async function loadMore() {
    if (!query || !data) return;
    setLoadingMore(true);
    try {
      const more = await searchPlayer(query.riotId, query.platform, {
        queue: query.queue,
        start: data.matches.length,
      });
      const known = new Set(data.matches.map((m) => m.id));
      setData({
        ...data,
        matches: [...data.matches, ...more.matches.filter((m) => !known.has(m.id))],
        hasMore: more.hasMore,
      });
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(String(err), 0));
    } finally {
      setLoadingMore(false);
    }
  }

  // Trocar a fila ou atualizar mantem o perfil na tela; outro jogador
  // mostra o esqueleto inteiro.
  const shownPlayer =
    data && query && (dataFor === playerKey(query) || samePlayer(data.player, query)) ? data : null;
  const splash = useHomeSplash();

  const topbar = (
    <header className="topbar">
      <div className="topbar-inner">
        <button className="brand" onClick={() => go(null)} aria-label="noob.gg, voltar ao início">
          <BrandLogo height={56} />
        </button>
        <nav className="topbar-nav" aria-label="Páginas">
          {rankingLink("Ranking", "topbar-link")}
          {buildsLink("Builds", "topbar-link")}
          {appLink("App para PC", "topbar-link")}
        </nav>
        <SearchForm initial={query ?? undefined} busy={loading} onSearch={(t) => go({ ...t })} />
      </div>
      <span className={`top-progress ${loading ? "is-active" : ""}`} aria-hidden="true" />
    </header>
  );

  if (appPage) {
    return (
      <div className="page">
        {topbar}
        <main className="wrap" id="conteudo">
          <AppPage />
        </main>
      </div>
    );
  }

  if (builds) {
    return (
      <div className="page">
        {topbar}
        <main className="wrap" id="conteudo">
          {builds.championId ? (
            <ChampionBuildPage
              key={builds.championId}
              dd={dd}
              championId={builds.championId}
              platform={builds.platform}
              position={builds.position}
              onChange={(platform, position) => openBuilds({ ...builds, platform, position }, true)}
              onBack={() => openBuilds({ platform: builds.platform, position: builds.position })}
              onChampion={(championId, position) => openBuilds({ platform: builds.platform, championId, position })}
              onPlayer={(riotId, platform) => go({ riotId, platform })}
            />
          ) : (
            <BuildsHome
              dd={dd}
              platform={builds.platform}
              position={builds.position}
              onChange={(platform, position) => openBuilds({ platform, position }, true)}
              onChampion={(championId) =>
                openBuilds({ platform: builds.platform, championId, position: builds.position })
              }
            />
          )}
        </main>
      </div>
    );
  }

  if (ranking) {
    return (
      <div className="page">
        {topbar}
        <main className="wrap" id="conteudo">
          <RankingPage
            platform={ranking.platform}
            queue={ranking.queue}
            onChange={(platform, queue) => openRanking({ platform, queue }, true)}
            onPlayer={(riotId, platform) => go({ riotId, platform })}
          />
        </main>
      </div>
    );
  }

  if (!query) {
    return (
      <div className="page page--home">
        <HomeBackdrop src={splash.src} />
        <main className="home" id="conteudo">
          <p className="home-brand reveal" style={stagger(0)}>
            <BrandLogo height={132} alt="noob.gg" />
          </p>
          <p className="eyebrow reveal" style={stagger(1)}>
            League of Legends
          </p>
          <h1 className="home-title reveal" style={stagger(2)}>
            Histórico de partidas de qualquer jogador
          </h1>
          <p className="home-lede reveal" style={stagger(3)}>
            Pesquise pelo Riot ID para ver elo, campeões mais jogados e as últimas partidas com os dez
            jogadores. Os dados vêm da API oficial da Riot.
          </p>
          <div className="home-search reveal" style={stagger(4)}>
            <SearchForm large autoFocus onSearch={(t) => go({ ...t })} />
          </div>
          <p className="home-links reveal" style={stagger(5)}>
            {rankingLink("Ranking dos Desafiantes", "home-link")}
            {buildsLink("Builds dos Desafiantes", "home-link")}
            {appLink("App para PC", "home-link")}
          </p>
          {recent.length > 0 && (
            <div className="recent reveal" style={stagger(6)}>
              <p className="panel-label">Pesquisas recentes</p>
              <ul className="recent-list">
                {recent.map((r) => (
                  <li key={`${r.platform}:${r.riotId}`}>
                    <button className="chip chip--button" onClick={() => go({ ...r })}>
                      <span className="muted">{platformLabel(r.platform)}</span> {r.riotId}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </main>
        <RiotNotice art={splash.name} />
      </div>
    );
  }

  return (
    <div className="page">
      {topbar}

      <main className="wrap" id="conteudo">
        {error && !loading ? (
          <ErrorState error={error} onRetry={() => setRefreshKey((k) => k + 1)} onHome={() => go(null)} />
        ) : !shownPlayer ? (
          <ProfileSkeleton riotId={query.riotId} />
        ) : (
          <>
            <ProfileHeader
              player={shownPlayer.player}
              dd={dd}
              refreshing={loading}
              onRefresh={() => setRefreshKey((k) => k + 1)}
              live={
                <>
                  {liveGame && (
                    <a className="live-pill" href="#ao-vivo">
                      <span className="live-dot" aria-hidden="true" />
                      Em partida agora
                    </a>
                  )}
                  {liveWatch.notifySupported && (
                    <button
                      className={`btn btn--ghost notify-toggle ${liveWatch.notify ? "is-on" : ""}`}
                      onClick={toggleNotify}
                      aria-pressed={liveWatch.notify}
                      title={
                        liveWatch.notify
                          ? "Desligar o aviso do navegador"
                          : "Receber um aviso do navegador quando este jogador entrar em partida"
                      }
                    >
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M4 11.5V7a4 4 0 0 1 8 0v4.5l1 1H3l1-1zM6.5 14a1.5 1.5 0 0 0 3 0" />
                      </svg>
                      {liveWatch.notify ? "Avisando" : "Avisar"}
                    </button>
                  )}
                </>
              }
            />
            <div className="layout">
              <aside className="side">
                <RankCards ranks={shownPlayer.player.ranks} />
                <MasteryPanel masteries={shownPlayer.player.masteries ?? []} dd={dd} />
                {!loading && <Summary matches={shownPlayer.matches} dd={dd} />}
                <HistoryPanel
                  puuid={shownPlayer.player.puuid}
                  platform={shownPlayer.player.platform}
                  enc={enc}
                  onScanFinished={() => setEncVersion((v) => v + 1)}
                  onShowShared={setShared}
                  onPlayerClick={(riotId) => go({ riotId, platform: query.platform })}
                />
              </aside>
              <section className="feed" aria-label={query.view === "stats" ? "Estatísticas" : "Partidas"}>
                {liveGame && (
                  <LiveGamePanel
                    game={liveGame}
                    puuid={shownPlayer.player.puuid}
                    dd={dd}
                    encounters={liveWatch.enc?.encounters ?? {}}
                    checking={liveWatch.checking}
                    onRefresh={liveWatch.recheck}
                    onPlayerClick={(riotId) => go({ riotId, platform: query.platform })}
                  />
                )}
                <div className="feed-bar reveal" style={stagger(1)}>
                  <SlidingTabs
                    label="Visão"
                    className="view-tabs"
                    options={VIEWS}
                    value={query.view ?? "matches"}
                    onChange={(view) => go({ ...query, view })}
                  />
                  <QueueTabs value={query.queue} onChange={(queue) => go({ ...query, queue })} />
                </div>
                {query.view === "stats" ? (
                  <StatsView
                    puuid={shownPlayer.player.puuid}
                    platform={shownPlayer.player.platform}
                    queue={query.queue}
                    // Recalcula quando a analise termina, no "Atualizar" e quando a
                    // pesquisa salva partidas novas.
                    version={`${encVersion}:${refreshKey}:${loading ? "" : shownPlayer.matches[0]?.id ?? ""}`}
                    dd={dd}
                  />
                ) : loading ? (
                  <MatchSkeletons status="Atualizando partidas" />
                ) : shownPlayer.matches.length === 0 ? (
                  <p className="empty">Nenhuma partida desta fila entre as mais recentes.</p>
                ) : (
                  <>
                    <ul className="matches">
                      {shownPlayer.matches.map((m, i) => (
                        <MatchRow
                          key={m.id}
                          index={i % PAGE_SIZE}
                          match={m}
                          dd={dd}
                          encounters={enc?.encounters ?? {}}
                          onShowShared={setShared}
                          onPlayerClick={(riotId) => go({ riotId, platform: query.platform })}
                        />
                      ))}
                    </ul>
                    {shownPlayer.hasMore && (
                      <button
                        className="btn btn--ghost more"
                        onClick={loadMore}
                        disabled={loadingMore}
                        aria-busy={loadingMore}
                      >
                        {loadingMore && <MatrixLoader variant="scan" rounded={false} />}
                        {loadingMore ? "Carregando partidas" : `Carregar mais ${PAGE_SIZE} partidas`}
                      </button>
                    )}
                    {!shownPlayer.hasMore && shownPlayer.matches.length >= MAX_HISTORY && (
                      <p className="muted small history-cap">O histórico mostra as últimas {MAX_HISTORY} partidas.</p>
                    )}
                  </>
                )}
              </section>
            </div>
          </>
        )}
      </main>
      {shared && encPuuid && query && (
        <SharedMatchesModal
          key={shared.puuid}
          target={shared}
          puuid={encPuuid}
          dd={dd}
          onClose={() => setShared(null)}
          onShowShared={setShared}
          onPlayerClick={(riotId) => go({ riotId, platform: query.platform })}
        />
      )}
      <Toast key={toast?.id ?? 0} toast={toast} onDone={() => setToast(null)} />
    </div>
  );
}

function ErrorState({ error, onRetry, onHome }: { error: ApiError; onRetry: () => void; onHome: () => void }) {
  const notFound = error.status === 404;
  return (
    <div className="state reveal" role="alert">
      <h1 className="state-title">{notFound ? "Jogador não encontrado" : "Não foi possível carregar"}</h1>
      <p className="muted">
        {notFound ? "Confira o nome, a tag depois do # e o servidor escolhido." : error.message}
      </p>
      <div className="state-actions">
        {!notFound && (
          <button className="btn btn--primary" onClick={onRetry}>
            Tentar de novo
          </button>
        )}
        <button className="btn btn--ghost" onClick={onHome}>
          Nova pesquisa
        </button>
      </div>
    </div>
  );
}

// Esqueletos com o pulso do transitions.dev (Skeleton loader).
function ProfileSkeleton({ riotId }: { riotId: string }) {
  return (
    <div className="loading-view" aria-busy="true" aria-label="Carregando perfil">
      <SearchStatus text={`Buscando ${riotId}`} />
      <div className="profile t-skel-skeleton is-pulsing skel">
        <span className="skel-block" style={{ width: 72, height: 72, borderRadius: 16 }} />
        <span className="skel-block" style={{ width: 220, height: 28 }} />
      </div>
      <div className="layout">
        <aside className="side">
          <div className="panel t-skel-skeleton is-pulsing skel-panel">
            <span className="skel-block" style={{ width: "60%", height: 14 }} />
            <span className="skel-block" style={{ width: "100%", height: 48 }} />
            <span className="skel-block" style={{ width: "100%", height: 48 }} />
          </div>
        </aside>
        <section className="feed">
          <MatchSkeletons />
        </section>
      </div>
    </div>
  );
}

function MatchSkeletons({ status }: { status?: string }) {
  return (
    <>
      {status && <SearchStatus text={status} />}
      <ul className="matches" aria-busy="true" aria-label="Carregando partidas">
        {Array.from({ length: 5 }, (_, i) => (
          <li key={i} className="match match--skeleton t-skel-skeleton is-pulsing skel-in" style={stagger(i)}>
            <span className="skel-block" style={{ width: 96, height: 44 }} />
            <span className="skel-block" style={{ width: 52, height: 52, borderRadius: 999 }} />
            <span className="skel-block" style={{ width: 110, height: 36 }} />
            <span className="skel-block skel-wide" style={{ height: 26 }} />
          </li>
        ))}
      </ul>
    </>
  );
}

// Atraso escalonado da entrada suave (.reveal le --i).
function stagger(i: number): CSSProperties {
  return { "--i": i } as CSSProperties;
}
