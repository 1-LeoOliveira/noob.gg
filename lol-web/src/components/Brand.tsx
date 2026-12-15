import { useState } from "react";

// Logo noob.gg (mascote + nome), recortada do fundo em public/logo.png
// (480x360). A altura define o tamanho; a largura segue a proporcao 4:3.
export function BrandLogo({ height, className = "", alt = "" }: { height: number; className?: string; alt?: string }) {
  return (
    <img
      className={`brand-logo ${className}`}
      src="/logo.png"
      width={Math.round((height * 4) / 3)}
      height={height}
      alt={alt}
      decoding="async"
    />
  );
}

// Artes (splash) do Data Dragon para o fundo da tela inicial. Uma por visita.
const HOME_SPLASHES = [
  { id: "LeeSin", name: "Lee Sin" },
  { id: "Garen", name: "Garen" },
  { id: "Jinx", name: "Jinx" },
  { id: "Thresh", name: "Thresh" },
  { id: "Yasuo", name: "Yasuo" },
  { id: "Ezreal", name: "Ezreal" },
  { id: "Akali", name: "Akali" },
  { id: "Viego", name: "Viego" },
  { id: "Jhin", name: "Jhin" },
  { id: "Pantheon", name: "Pantheon" },
];

export function useHomeSplash() {
  const [pick] = useState(() => HOME_SPLASHES[Math.floor(Math.random() * HOME_SPLASHES.length)]);
  return {
    ...pick,
    src: `https://ddragon.leagueoflegends.com/cdn/img/champion/splash/${pick.id}_0.jpg`,
  };
}

// Fundo da tela inicial: a arte do campeao, escurecida para o texto ficar
// legivel, entrando com um fade suave quando carrega.
export function HomeBackdrop({ src }: { src: string }) {
  const [loaded, setLoaded] = useState(false);
  return (
    <div className="home-bg" aria-hidden="true">
      <img
        src={src}
        alt=""
        className={loaded ? "is-loaded" : ""}
        onLoad={() => setLoaded(true)}
        onError={(e) => (e.currentTarget.style.display = "none")}
      />
    </div>
  );
}

// Aviso exigido pela Riot para projetos de fas que usam os dados e as artes do jogo.
export function RiotNotice({ art }: { art?: string }) {
  return (
    <footer className="site-foot">
      {art && <span>Arte: {art} · Riot Games. </span>}
      <span>
        noob.gg não é endossado pela Riot Games e não reflete as opiniões da Riot Games nem de ninguém envolvido
        oficialmente na produção ou gestão das propriedades da Riot Games. Riot Games e todas as propriedades
        associadas são marcas comerciais ou registradas da Riot Games, Inc.
      </span>
    </footer>
  );
}
