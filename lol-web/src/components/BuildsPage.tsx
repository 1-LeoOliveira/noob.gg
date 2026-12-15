import { CSSProperties, MouseEvent, useEffect, useMemo, useState } from "react";
import {
  ApiError,
  BuildGameRow,
  BuildsOverview,
  BuildTally,
  ChampionBuilds,
  fetchBuildsOverview,
  fetchChampionBuilds,
  RunePage,
} from "../api";
import { championName, DDragon, img } from "../ddragon";
import { kdaRatio, percent, platformLabel, ROLES, timeAgo } from "../format";
import {
  ChangeMark,
  changesByChampion,
  JungleCard,
  MatchupsCard,
  PatchBadge,
  patchName,
  PatchNotesStrip,
  PurchaseCard,
  SkillsCard,
  usePatchNotes,
} from "./BuildsInsights";
import { Icon } from "./Icon";
import { SearchStatus } from "./Loader";
import { SlidingTabs } from "./QueueTabs";

// Builds dos Desafiantes (BR, KR, EUW e NA), a partir das partidas Solo/Duo
// coletadas no patch atual.

export const BUILD_REGIONS = [
  { id: "all", label: "Todas" },
  { id: "br1", label: "BR" },
  { id: "kr", label: "KR" },
  { id: "euw1", label: "EUW" },
  { id: "na1", label: "NA" },
];

export const ROLE_TABS = [{ id: "all", label: "Todas" }, ...ROLES.map((r) => ({ id: r.id as string, label: r.label }))];

// Rotas que aparecem no cartao do campeao: as que somam pelo menos 15% das
// partidas dele (no maximo duas).
function mainRoles(positions: { position: string; games: number }[]) {
  const total = positions.reduce((n, p) => n + p.games, 0);
  return positions
    .filter((p) => p.games / Math.max(total, 1) >= 0.15)
    .slice(0, 2)
    .map((p) => roleLabel(p.position));
}

// Com menos partidas que isso, a pagina avisa que a amostra e pequena.
const SMALL_SAMPLE = 20;

const SHARDS: Record<number, string> = {
  5001: "Vida por nível",
  5005: "Velocidade de Ataque",
  5007: "Aceleração de Habilidade",
  5008: "Força Adaptativa",
  5010: "Velocidade de Movimento",
  5011: "Vida",
  5013: "Tenacidade e Resistência a Lentidão",
};

function stagger(i: number) {
  return { "--i": i } as CSSProperties;
}

function rate(t: { games: number; wins: number }) {
  return t.games > 0 ? (t.wins / t.games) * 100 : 0;
}

function regionLabel(platform: string) {
  return platform === "all" ? "BR, KR, EUW e NA" : platformLabel(platform);
}

function roleLabel(position: string | null) {
  return ROLES.find((r) => r.id === position)?.label ?? "Todas as rotas";
}

// Link interno: com clique normal troca a pagina sem recarregar; com Ctrl ou
// o botao do meio abre numa aba nova.
function navClick(go: () => void) {
  return (ev: MouseEvent) => {
    if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button !== 0) return;
    ev.preventDefault();
    go();
  };
}

export function buildsHref(platform: string, championId?: number, position?: string) {
  const sp = new URLSearchParams({ pagina: "builds", servidor: platform });
  if (championId) sp.set("campeao", String(championId));
  if (position) sp.set("rota", position);
  return `?${sp}`;
}

function useFetch<T>(key: string, load: (signal: AbortSignal) => Promise<T>) {
  const [state, setState] = useState<{ key: string; data?: T; error?: ApiError } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal)
      .then((data) => setState({ key, data }))
      .catch((err) => {
        if ((err as Error).name === "AbortError") return;
        setState({ key, error: err instanceof ApiError ? err : new ApiError(String(err), 0) });
      });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);
  const current = state?.key === key ? state : null;
  return { data: current?.data ?? null, error: current?.error ?? null, retry: () => setAttempt((n) => n + 1) };
}

function LoadError({ error, onRetry }: { error: ApiError; onRetry: () => void }) {
  return (
    <div className="panel builds-state" role="alert">
      <p>{error.message}</p>
      <button className="btn btn--ghost" onClick={onRetry}>
        Tentar de novo
      </button>
    </div>
  );
}

// ------------------------------------------------------- Lista de campeoes

export function BuildsHome({
  dd,
  platform,
  position,
  onChange,
  onChampion,
}: {
  dd: DDragon | null;
  platform: string;
  position?: string;
  onChange: (platform: string, position?: string) => void;
  onChampion: (championId: number) => void;
}) {
  const [filter, setFilter] = useState("");
  const { data, error, retry } = useFetch<BuildsOverview>(`${platform}:${position ?? ""}`, (s) =>
    fetchBuildsOverview(platform, position, s)
  );
  const notes = usePatchNotes();
  const changes = useMemo(() => changesByChampion(dd, notes), [dd, notes]);

  useEffect(() => {
    document.title = "Builds dos Desafiantes · noob.gg";
  }, []);

  const champions = useMemo(() => {
    if (!data) return [];
    const q = filter.trim().toLowerCase();
    return data.champions.filter((c) => !q || championName(dd, c.championId, "").toLowerCase().includes(q));
  }, [data, dd, filter]);

  return (
    <div className="builds">
      <header className="ranking-head">
        <p className="eyebrow reveal" style={stagger(0)}>
          Builds · Ranqueada Solo/Duo{data?.patch ? ` · atualização ${patchName(data.patch)}` : ""}
        </p>
        <h1 className="ranking-title reveal" style={stagger(1)}>
          O que os Desafiantes estão montando
        </h1>
        <p className="muted ranking-lede reveal" style={stagger(2)}>
          Itens, runas e feitiços das partidas dos jogadores no topo do ranking de {regionLabel(platform)}, no patch
          atual. As partidas novas chegam a cada poucas horas.
        </p>
      </header>

      <PatchNotesStrip
        dd={dd}
        notes={notes}
        hrefOf={(id) => buildsHref(platform, id)}
        onChampion={onChampion}
      />

      <div className="ranking-controls reveal" style={stagger(3)}>
        <SlidingTabs label="Região" options={BUILD_REGIONS} value={platform} onChange={(p) => onChange(p, position)} />
        <SlidingTabs
          label="Rota"
          className="builds-roles"
          options={ROLE_TABS}
          value={position ?? "all"}
          onChange={(r) => onChange(platform, r === "all" ? undefined : r)}
        />
        <label className="ranking-filter builds-filter">
          <span className="sr-only">Procurar campeão</span>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="7" cy="7" r="4.5" />
            <path d="M10.5 10.5L14 14" />
          </svg>
          <input
            type="search"
            placeholder="Procurar campeão"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
      </div>

      {error ? (
        <LoadError error={error} onRetry={retry} />
      ) : !data ? (
        <SearchStatus text="Carregando campeões" />
      ) : data.champions.length === 0 ? (
        <div className="panel builds-state">
          <p>
            {position
              ? `Ainda não há partidas de ${roleLabel(position)} coletadas nesta região.`
              : "Ainda não há partidas coletadas nesta região. Elas chegam com a próxima coleta."}
          </p>
        </div>
      ) : (
        <>
          <p className="muted builds-count">
            {data.games.toLocaleString("pt-BR")} partidas de {data.champions.length} campeões
          </p>
          <ul className="champ-grid">
            {champions.map((c, i) => {
              const name = championName(dd, c.championId, `Campeão ${c.championId}`);
              return (
                <li key={c.championId} className="reveal" style={stagger(Math.min(i, 10))}>
                  <a
                    className="champ-card"
                    href={buildsHref(platform, c.championId, position)}
                    onClick={navClick(() => onChampion(c.championId))}
                  >
                    <Icon src={dd ? img.champion(dd, c.championId, name) : null} size={44} />
                    <span className="champ-card-text">
                      <span className="champ-card-name">
                        {name}
                        {changes.get(c.championId) && <ChangeMark change={changes.get(c.championId)!.change} />}
                      </span>
                      <span className="champ-card-meta">
                        {!position && mainRoles(c.positions).length > 0 && (
                          <span className="champ-card-roles">{mainRoles(c.positions).join(" · ")}</span>
                        )}
                        {c.games} {c.games === 1 ? "partida" : "partidas"} · {percent(rate(c))}
                      </span>
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
          {champions.length === 0 && (
            <p className="muted builds-empty">
              Nenhum campeão com "{filter}" com partidas {position ? `de ${roleLabel(position)} ` : ""}nesta região.
            </p>
          )}
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------- Build do campeao

function Stat({ t, total }: { t: { games: number; wins: number }; total: number }) {
  return (
    <span className="build-stat">
      <span className={rate(t) >= 50 ? "win-text" : "loss-text"}>{percent(rate(t))}</span>
      <span className="muted"> vitórias · {total > 0 ? percent((t.games / total) * 100) : "0%"} das partidas</span>
    </span>
  );
}

function ItemIcon({ dd, id, size = 36 }: { dd: DDragon | null; id: number; size?: number }) {
  return <Icon src={dd && id > 0 ? img.item(dd, id) : null} size={size} title={dd?.items.get(id)} className="item" />;
}

function RuneTree({ dd, page }: { dd: DDragon | null; page: RunePage }) {
  const rune = (id: number | null, size: number, secondary = false) => (
    <Icon
      key={`${id}-${size}`}
      src={dd ? img.rune(dd, id) : null}
      size={size}
      rounded
      title={id != null ? dd?.runes.get(id)?.name : undefined}
      className={`rune ${secondary ? "rune--secondary" : ""}`}
    />
  );
  return (
    <div className="rune-tree">
      <div className="rune-path">
        {rune(page.primaryStyleId, 22)}
        <span className="rune-keystone">{rune(page.runes[0], 40)}</span>
        {page.runes.slice(1, 4).map((id) => rune(id, 28))}
      </div>
      <div className="rune-path">
        {rune(page.secondaryStyleId, 22)}
        {page.runes.slice(4, 6).map((id) => rune(id, 28))}
      </div>
      {page.shards.length > 0 && (
        <ul className="rune-shards">
          {page.shards.map((s, i) => (
            <li key={i}>{SHARDS[s] ?? `Fragmento ${s}`}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function GameRow({
  dd,
  g,
  onPlayer,
}: {
  dd: DDragon | null;
  g: BuildGameRow;
  onPlayer: (riotId: string, platform: string) => void;
}) {
  const spell = (id: number) => (dd ? img.spell(dd, id) : null);
  return (
    <li className={`build-game build-game--${g.win ? "win" : "loss"}`}>
      <div className="build-game-player">
        {g.riotId ? (
          <a
            href={`?${new URLSearchParams({ id: g.riotId.replace("#", "-"), servidor: g.platform })}`}
            onClick={navClick(() => onPlayer(g.riotId as string, g.platform))}
          >
            {g.riotId.split("#")[0]}
          </a>
        ) : (
          <span>Jogador</span>
        )}
        <span className="muted small">
          {platformLabel(g.platform)}
          {g.ladderRank ? ` · ${g.ladderRank}º · ${g.leaguePoints?.toLocaleString("pt-BR")} PDL` : ""}
        </span>
      </div>
      <div className="build-game-kda">
        <strong>
          {g.kills} / <span className="loss-text">{g.deaths}</span> / {g.assists}
        </strong>
        <span className="muted small">
          {kdaRatio(g.kills, g.deaths, g.assists)} KDA · {timeAgo(g.gameStartAt)}
        </span>
      </div>
      <div className="build-game-setup" aria-label="Feitiços e runas">
        <Icon src={spell(g.summonerSpells[0])} size={22} title={dd?.spells.get(g.summonerSpells[0])?.name} />
        <Icon src={spell(g.summonerSpells[1])} size={22} title={dd?.spells.get(g.summonerSpells[1])?.name} />
        <Icon
          src={dd ? img.rune(dd, g.keystoneId) : null}
          size={22}
          rounded
          className="rune"
          title={g.keystoneId != null ? dd?.runes.get(g.keystoneId)?.name : undefined}
        />
      </div>
      <div className="build-game-items" aria-label="Itens">
        {g.items.slice(0, 6).map((id, i) => (
          <ItemIcon key={i} dd={dd} id={id} size={28} />
        ))}
      </div>
      <span className="build-game-result">{g.win ? "Vitória" : "Derrota"}</span>
    </li>
  );
}

export function ChampionBuildPage({
  dd,
  championId,
  platform,
  position,
  onChange,
  onBack,
  onChampion,
  onPlayer,
}: {
  dd: DDragon | null;
  championId: number;
  platform: string;
  position?: string;
  onChange: (platform: string, position?: string) => void;
  onBack: () => void;
  onChampion: (championId: number, position?: string) => void;
  onPlayer: (riotId: string, platform: string) => void;
}) {
  const notes = usePatchNotes();
  const change = changesByChampion(dd, notes).get(championId);
  const key = `${championId}:${platform}:${position ?? ""}`;
  const { data, error, retry } = useFetch<ChampionBuilds>(key, (s) =>
    fetchChampionBuilds(championId, platform, position, s)
  );
  const name = championName(dd, championId, "Campeão");
  const splash = dd ? img.splash(dd, championId) : null;

  useEffect(() => {
    document.title = `Build de ${name} · Desafiantes · noob.gg`;
  }, [name]);

  const total = data?.games ?? 0;
  const roleOptions = (data?.positions ?? []).map((p) => ({
    id: p.position,
    label: `${roleLabel(p.position)} · ${p.games}`,
  }));

  return (
    <div className="builds">
      <header className={`build-hero reveal ${splash ? "build-hero--splash" : ""}`}>
        {splash && <img className="build-hero-bg" src={splash} alt="" aria-hidden="true" />}
        <a className="build-back" href={buildsHref(platform)} onClick={navClick(onBack)}>
          ← Todos os campeões
        </a>
        <div className="build-hero-id">
          <Icon src={dd ? img.champion(dd, championId, name) : null} size={64} />
          <div>
            <h1 className="build-title">Build de {name}</h1>
            <p className="build-meta">
              {data
                ? `${roleLabel(data.position)} · ${total} ${total === 1 ? "partida" : "partidas"} · ${percent(rate(data))} de vitórias · atualização ${data.patches.map(patchName).join(" e ")}`
                : `Desafiantes de ${regionLabel(platform)}`}
            </p>
            {notes && change && <PatchBadge notes={notes} change={change} />}
          </div>
        </div>
      </header>

      <div className="ranking-controls reveal" style={stagger(1)}>
        <SlidingTabs label="Região" options={BUILD_REGIONS} value={platform} onChange={(p) => onChange(p, position)} />
        {roleOptions.length > 0 && data?.position && (
          <SlidingTabs label="Rota" options={roleOptions} value={data.position} onChange={(r) => onChange(platform, r)} />
        )}
      </div>

      {error ? (
        <LoadError error={error} onRetry={retry} />
      ) : !data ? (
        <SearchStatus text={`Carregando a build de ${name}`} />
      ) : total === 0 ? (
        <div className="panel builds-state">
          <p>
            Nenhuma partida de Desafiante com {name} em {regionLabel(platform)} no patch atual.
          </p>
          {platform !== "all" && (
            <button className="btn btn--ghost" onClick={() => onChange("all", position)}>
              Ver todas as regiões
            </button>
          )}
        </div>
      ) : (
        <>
          {total < SMALL_SAMPLE && (
            <p className="build-note reveal" style={stagger(2)}>
              Amostra pequena: só {total} {total === 1 ? "partida" : "partidas"} até agora. Os números ficam mais
              confiáveis conforme a coleta avança.
            </p>
          )}

          <div className="build-grid">
            <section className="panel build-card reveal" style={stagger(2)} aria-labelledby="b-core">
              <h2 className="panel-label" id="b-core">
                Itens principais
              </h2>
              {data.coreBuilds.length === 0 ? (
                <p className="muted">Ninguém terminou três itens completos ainda.</p>
              ) : (
                <ol className="build-list">
                  {data.coreBuilds.map((b: BuildTally<number[]>) => (
                    <li key={b.key.join(",")}>
                      <span className="build-items">
                        {b.key.map((id) => (
                          <ItemIcon key={id} dd={dd} id={id} />
                        ))}
                      </span>
                      <Stat t={b} total={total} />
                    </li>
                  ))}
                </ol>
              )}
              <p className="muted small build-hint">
                Os três itens completos que mais aparecem juntos no fim da partida.
              </p>
            </section>

            <section className="panel build-card reveal" style={stagger(3)} aria-labelledby="b-runes">
              <h2 className="panel-label" id="b-runes">
                Runas
              </h2>
              {data.runePages.length === 0 ? (
                <p className="muted">Sem páginas de runas completas ainda.</p>
              ) : (
                <>
                  <RuneTree dd={dd} page={data.runePages[0].key} />
                  <Stat t={data.runePages[0]} total={total} />
                </>
              )}
            </section>

            <section className="panel build-card reveal" style={stagger(4)} aria-labelledby="b-boots">
              <h2 className="panel-label" id="b-boots">
                Botas
              </h2>
              <ol className="build-list">
                {data.boots.map((b) => (
                  <li key={b.key}>
                    <span className="build-items">
                      <ItemIcon dd={dd} id={b.key} />
                      <span className="build-item-name">
                        {b.key === 0 ? "Sem botas" : (dd?.items.get(b.key) ?? "")}
                      </span>
                    </span>
                    <Stat t={b} total={total} />
                  </li>
                ))}
              </ol>
            </section>

            <section className="panel build-card reveal" style={stagger(5)} aria-labelledby="b-spells">
              <h2 className="panel-label" id="b-spells">
                Feitiços
              </h2>
              <ol className="build-list">
                {data.spells.map((s) => (
                  <li key={s.key.join(",")}>
                    <span className="build-items">
                      {s.key.map((id) => (
                        <Icon
                          key={id}
                          src={dd ? img.spell(dd, id) : null}
                          size={36}
                          title={dd?.spells.get(id)?.name}
                        />
                      ))}
                    </span>
                    <Stat t={s} total={total} />
                  </li>
                ))}
              </ol>
            </section>
          </div>

          <div className="build-grid">
            <SkillsCard dd={dd} championId={championId} timeline={data.timeline} total={total} i={6} />
            <PurchaseCard dd={dd} timeline={data.timeline} i={7} />
          </div>

          <JungleCard dd={dd} timeline={data.timeline} i={8} />

          {data.position && (
            <MatchupsCard
              dd={dd}
              name={name}
              matchups={data.matchups}
              hrefOf={(id) => buildsHref(platform, id, data.position ?? undefined)}
              onChampion={(id) => onChampion(id, data.position ?? undefined)}
              i={9}
            />
          )}

          <section className="panel build-card reveal" style={stagger(10)} aria-labelledby="b-items">
            <h2 className="panel-label" id="b-items">
              Itens mais usados
            </h2>
            <ul className="build-popular">
              {data.items.map((it) => (
                <li key={it.key}>
                  <ItemIcon dd={dd} id={it.key} size={40} />
                  <span className="build-popular-pct">{percent((it.games / total) * 100)}</span>
                  <span className="muted small">{percent(rate(it))} vit.</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="panel build-card reveal" style={stagger(11)} aria-labelledby="b-games">
            <h2 className="panel-label" id="b-games">
              Partidas recentes dos Desafiantes
            </h2>
            <ul className="build-games">
              {data.recent.map((g) => (
                <GameRow key={`${g.matchId}`} dd={dd} g={g} onPlayer={onPlayer} />
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
