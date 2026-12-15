import { ReactNode, useState } from "react";
import type { Player, Rank } from "../api";
import { championName, DDragon, img } from "../ddragon";
import { compactNumber, percent, platformLabel, QUEUE_LABELS, tierLabel } from "../format";
import { Icon } from "./Icon";

export function ProfileHeader({
  player,
  dd,
  onRefresh,
  refreshing,
  live,
}: {
  player: Player;
  dd: DDragon | null;
  onRefresh: () => void;
  refreshing: boolean;
  // Indicador "Em partida agora" (leva ate o painel da partida ao vivo).
  live?: ReactNode;
}) {
  // Fundo: arte do campeao com mais pontos de maestria.
  const top = player.masteries?.[0];
  const splash = dd && top ? img.splash(dd, top.championId) : null;
  const topName = top ? championName(dd, top.championId, "") : "";
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);

  return (
    <header className={`profile reveal ${splash ? "profile--splash" : ""}`}>
      {splash && (
        <div className="profile-bg" aria-hidden="true">
          <img
            key={splash}
            src={splash}
            alt=""
            className={loadedSrc === splash ? "is-loaded" : ""}
            onLoad={() => setLoadedSrc(splash)}
            onError={(e) => (e.currentTarget.style.display = "none")}
          />
        </div>
      )}
      <div className="profile-avatar">
        <Icon src={dd ? img.profileIcon(dd, player.profileIconId) : null} size={72} />
        <span className="profile-level">{player.summonerLevel}</span>
      </div>
      <div className="profile-id">
        <h1 className="profile-name">
          {player.gameName}
          <span className="profile-tag">#{player.tagLine}</span>
        </h1>
        <p className="profile-meta">Servidor {platformLabel(player.platform)}</p>
        {top && topName && (
          <p className="profile-main" title="Campeão com mais pontos de maestria">
            <Icon src={dd ? img.champion(dd, top.championId, topName) : null} size={20} rounded />
            <span>
              <strong>{topName}</strong> · maestria {top.level} · {compactNumber(top.points)} pts
            </span>
          </p>
        )}
      </div>
      <div className="profile-actions">
        {live}
        <button className="btn btn--ghost profile-refresh" onClick={onRefresh} disabled={refreshing}>
          <svg viewBox="0 0 16 16" aria-hidden="true" className={refreshing ? "spin" : ""}>
            <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3" />
          </svg>
          {refreshing ? "Atualizando" : "Atualizar"}
        </button>
      </div>
    </header>
  );
}

const RANK_ORDER = ["RANKED_SOLO_5x5", "RANKED_FLEX_SR"];

export function RankCards({ ranks }: { ranks: Rank[] }) {
  return (
    <section className="panel ranks reveal" aria-label="Elo">
      {RANK_ORDER.map((queueType) => {
        const r = ranks.find((x) => x.queueType === queueType);
        const games = r ? r.wins + r.losses : 0;
        return (
          <div className="rank" key={queueType}>
            <p className="panel-label">{QUEUE_LABELS[queueType]}</p>
            {r ? (
              <div className="rank-body">
                <Icon src={img.crest(r.tier)} size={48} className="rank-crest" />
                <div className="rank-text">
                  <p className="rank-tier">{tierLabel(r.tier, r.rank)}</p>
                  <p className="rank-lp">{r.leaguePoints} PDL</p>
                </div>
                <div className="rank-record">
                  <p>
                    {r.wins}V {r.losses}D
                  </p>
                  <p className="muted">{percent((r.wins / games) * 100)} de vitórias</p>
                </div>
              </div>
            ) : (
              <p className="rank-empty">Sem ranque nesta temporada</p>
            )}
          </div>
        );
      })}
    </section>
  );
}
