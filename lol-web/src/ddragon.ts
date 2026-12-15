import { useEffect, useState } from "react";

// Data Dragon: o CDN oficial e publico da Riot com os icones e nomes de
// campeoes, itens, feiticos e runas. Tudo e carregado uma vez por sessao.

const DD = "https://ddragon.leagueoflegends.com";
const CDRAGON_CRESTS =
  "https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests";

export interface DDragon {
  version: string;
  champions: Map<number, { id: string; name: string }>;
  spells: Map<number, { id: string; name: string }>;
  runes: Map<number, { icon: string; name: string }>;
  items: Map<number, string>; // id -> nome (carrega depois, em segundo plano)
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Data Dragon respondeu ${res.status}`);
  return res.json() as Promise<T>;
}

type ChampionFile = { data: Record<string, { id: string; key: string; name: string }> };
type SpellFile = { data: Record<string, { id: string; key: string; name: string }> };
type RuneFile = {
  id: number;
  icon: string;
  name: string;
  slots: { runes: { id: number; icon: string; name: string }[] }[];
}[];
type ItemFile = { data: Record<string, { name: string }> };

let loading: Promise<DDragon> | null = null;

function load(): Promise<DDragon> {
  if (loading) return loading;
  loading = (async () => {
    const [version] = await getJson<string[]>(`${DD}/api/versions.json`);
    const base = `${DD}/cdn/${version}/data/pt_BR`;
    const [champFile, spellFile, runeFile] = await Promise.all([
      getJson<ChampionFile>(`${base}/champion.json`),
      getJson<SpellFile>(`${base}/summoner.json`),
      getJson<RuneFile>(`${base}/runesReforged.json`),
    ]);

    const champions = new Map<number, { id: string; name: string }>();
    for (const c of Object.values(champFile.data)) {
      champions.set(Number(c.key), { id: c.id, name: c.name });
    }
    const spells = new Map<number, { id: string; name: string }>();
    for (const s of Object.values(spellFile.data)) {
      spells.set(Number(s.key), { id: s.id, name: s.name });
    }
    const runes = new Map<number, { icon: string; name: string }>();
    for (const style of runeFile) {
      runes.set(style.id, { icon: style.icon, name: style.name });
      for (const slot of style.slots) {
        for (const r of slot.runes) runes.set(r.id, { icon: r.icon, name: r.name });
      }
    }

    const dd: DDragon = { version, champions, spells, runes, items: new Map() };

    // O arquivo de itens e grande (~700 KB) e so serve para o nome no hover.
    getJson<ItemFile>(`${base}/item.json`)
      .then((f) => {
        for (const [id, item] of Object.entries(f.data)) dd.items.set(Number(id), item.name);
      })
      .catch(() => {});

    return dd;
  })();
  loading.catch(() => {
    loading = null;
  });
  return loading;
}

export function useDDragon(): DDragon | null {
  const [dd, setDd] = useState<DDragon | null>(null);
  useEffect(() => {
    let alive = true;
    load()
      .then((d) => alive && setDd(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return dd;
}

export const img = {
  champion(dd: DDragon, championId: number, fallbackName: string) {
    const id = dd.champions.get(championId)?.id ?? fallbackName;
    return `${DD}/cdn/${dd.version}/img/champion/${id}.png`;
  },
  item(dd: DDragon, itemId: number) {
    return `${DD}/cdn/${dd.version}/img/item/${itemId}.png`;
  },
  spell(dd: DDragon, spellKey: number) {
    const id = dd.spells.get(spellKey)?.id;
    return id ? `${DD}/cdn/${dd.version}/img/spell/${id}.png` : null;
  },
  rune(dd: DDragon, runeId: number | null) {
    const icon = runeId != null ? dd.runes.get(runeId)?.icon : undefined;
    return icon ? `${DD}/cdn/img/${icon}` : null;
  },
  profileIcon(dd: DDragon, iconId: number) {
    return `${DD}/cdn/${dd.version}/img/profileicon/${iconId}.png`;
  },
  // Arte completa do campeao (sem versao na URL). Skin 0 = padrao.
  splash(dd: DDragon, championId: number) {
    const id = dd.champions.get(championId)?.id;
    return id ? `${DD}/cdn/img/champion/splash/${id}_0.jpg` : null;
  },
  crest(tier: string) {
    return `${CDRAGON_CRESTS}/${tier.toLowerCase()}.svg`;
  },
};

export interface ChampionSpell {
  key: "Q" | "W" | "E" | "R";
  name: string;
  icon: string;
}

// Habilidades de um campeao (nome e icone), do arquivo do campeao.
const spellFiles = new Map<number, Promise<ChampionSpell[]>>();

export function loadChampionSpells(dd: DDragon, championId: number): Promise<ChampionSpell[]> {
  const id = dd.champions.get(championId)?.id;
  if (!id) return Promise.resolve([]);
  let p = spellFiles.get(championId);
  if (!p) {
    p = getJson<{ data: Record<string, { spells: { name: string; image: { full: string } }[] }> }>(
      `${DD}/cdn/${dd.version}/data/pt_BR/champion/${id}.json`
    ).then((f) =>
      (f.data[id]?.spells ?? []).slice(0, 4).map((s, i) => ({
        key: (["Q", "W", "E", "R"] as const)[i],
        name: s.name,
        icon: `${DD}/cdn/${dd.version}/img/spell/${s.image.full}`,
      }))
    );
    p.catch(() => spellFiles.delete(championId));
    spellFiles.set(championId, p);
  }
  return p;
}

// Chave numerica do campeao pelo id do Data Dragon ("MonkeyKing" -> 62).
export function championKey(dd: DDragon, ddId: string) {
  for (const [key, c] of dd.champions) if (c.id === ddId) return key;
  return null;
}

// Mapa de Summoner's Rift (512 x 512), com a base azul embaixo a esquerda.
export function mapImage(dd: DDragon) {
  return `${DD}/cdn/${dd.version}/img/map/map11.png`;
}

export function championName(dd: DDragon | null, championId: number, fallback: string) {
  return dd?.champions.get(championId)?.name ?? fallback;
}
