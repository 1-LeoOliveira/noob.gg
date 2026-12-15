import { useEffect, useState } from "react";

// Icones e nomes do Data Dragon (CDN publico da Riot).

const DD = "https://ddragon.leagueoflegends.com";

export interface DDragon {
  version: string;
  champions: Map<number, { id: string; name: string }>;
  spells: Map<number, { id: string; name: string }>;
  runes: Map<number, { icon: string; name: string }>;
}

let loading: Promise<DDragon> | null = null;

async function json<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

function load() {
  loading ??= (async () => {
    const [version] = await json<string[]>(`${DD}/api/versions.json`);
    const base = `${DD}/cdn/${version}/data/pt_BR`;
    const [c, s, r] = await Promise.all([
      json<{ data: Record<string, { id: string; key: string; name: string }> }>(`${base}/champion.json`),
      json<{ data: Record<string, { id: string; key: string; name: string }> }>(`${base}/summoner.json`),
      json<{ id: number; icon: string; name: string; slots: { runes: { id: number; icon: string; name: string }[] }[] }[]>(
        `${base}/runesReforged.json`
      ),
    ]);
    const runes = new Map<number, { icon: string; name: string }>();
    for (const style of r) {
      runes.set(style.id, { icon: style.icon, name: style.name });
      for (const slot of style.slots) for (const x of slot.runes) runes.set(x.id, { icon: x.icon, name: x.name });
    }
    return {
      version,
      champions: new Map(Object.values(c.data).map((x) => [Number(x.key), { id: x.id, name: x.name }])),
      spells: new Map(Object.values(s.data).map((x) => [Number(x.key), { id: x.id, name: x.name }])),
      runes,
    };
  })();
  loading.catch(() => (loading = null));
  return loading;
}

export function useDDragon() {
  const [dd, setDd] = useState<DDragon | null>(null);
  useEffect(() => {
    load().then(setDd, () => {});
  }, []);
  return dd;
}

export const champIcon = (dd: DDragon, id: number) => {
  const c = dd.champions.get(id);
  return c ? `${DD}/cdn/${dd.version}/img/champion/${c.id}.png` : null;
};
export const spellIcon = (dd: DDragon, id: number) => {
  const s = dd.spells.get(id);
  return s ? `${DD}/cdn/${dd.version}/img/spell/${s.id}.png` : null;
};
export const runeIcon = (dd: DDragon, id: number | null) => {
  const r = id != null ? dd.runes.get(id) : undefined;
  return r ? `${DD}/cdn/img/${r.icon}` : null;
};
export const champName = (dd: DDragon | null, id: number) => dd?.champions.get(id)?.name ?? "";
