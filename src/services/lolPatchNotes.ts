import axios from "axios";
import { prisma } from "../db";
import overrides from "../data/patchNoteOverrides.json";

// Nota de atualizacao da Riot, resumida: que campeoes mudaram no patch e se
// foi buff, nerf ou ajuste. A Riot nao tem API para isso; a pagina oficial e
// lida e guardada no banco. Nada do texto da Riot e repetido no site alem do
// nome do campeao e das habilidades alteradas; o link leva a nota completa.
//
// A pagina nao marca buff e nerf. A classificacao vem das mudancas de numeros
// ("antigo => novo": dano subindo e buff, recarga subindo e nerf) e, quando
// elas se dividem, do texto dos designers. Erros se
// corrigem em src/data/patchNoteOverrides.json: { "26.24": { "Darius": "nerf" } }.

export type ChangeKind = "buff" | "nerf" | "adjust";

export interface ChampionChange {
  id: string; // id do Data Dragon, ex.: "MonkeyKing"
  name: string;
  change: ChangeKind;
  abilities: string[]; // ex.: "Q - Head Rush", "Base Stats"
}

const SITE = "https://www.leagueoflegends.com";
const CHECK_EVERY_MS = 3 * 60 * 60_000;
const HTTP = { timeout: 8000, headers: { "User-Agent": "Mozilla/5.0 (compatible; noob.gg)" } };

// ------------------------------------------------------------------ Leitura

function text(html: string) {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

// Numeros de um lado da mudanca: "8 / 16 (+25% AD) x (1 + .3 ...)".
function numbers(s: string) {
  return (s.match(/\d*\.?\d+/g) ?? []).map(Number);
}

// Atributos em que menos e melhor.
const LOWER_IS_BETTER = /cooldown|cost|mana|energy|cast time|windup|delay|recharge|lockout|channel|refund time|\bcd\b/i;

// +1 = ficou melhor para o campeao, -1 = pior, 0 = nao da para saber.
export function lineDirection(line: string) {
  const [left, right] = line.split(/⇒|=>/);
  if (right === undefined) return 0;
  const colon = left.indexOf(":");
  const label = colon >= 0 ? left.slice(0, colon) : "";
  const before = numbers(colon >= 0 ? left.slice(colon + 1) : left);
  const after = numbers(right);
  if (before.length === 0 || before.length !== after.length) return 0;
  let delta = 0;
  before.forEach((b, i) => (delta += Math.sign(after[i] - b)));
  const sign = Math.sign(delta);
  return LOWER_IS_BETTER.test(label) ? -sign : sign;
}

// Numeros todos para o mesmo lado decidem. Se nao, vale o texto dos
// designers quando fala so em buff ou so em nerf; se nao, a maioria clara.
export function classify(blurb: string, lines: string[]): ChangeKind {
  let up = 0;
  let down = 0;
  for (const l of lines) {
    const d = lineDirection(l);
    if (d > 0) up++;
    if (d < 0) down++;
  }
  if (up > 0 && down === 0) return "buff";
  if (down > 0 && up === 0) return "nerf";
  const buff = /\bbuff(s|ed|ing)?\b/i.test(blurb);
  const nerf = /\bnerf(s|ed|ing)?\b/i.test(blurb);
  if (buff !== nerf) return buff ? "buff" : "nerf";
  if (up >= down * 2) return "buff";
  if (down >= up * 2) return "nerf";
  return "adjust";
}

// Secao "Champions" da nota: um bloco por campeao.
export function parseChampionChanges(html: string): ChampionChange[] {
  const start = html.indexOf('id="patch-champions"');
  if (start < 0) return [];
  const end = html.indexOf("<h2", start + 1);
  const section = html.slice(start, end < 0 ? undefined : end);
  return section
    .split('class="patch-change-block')
    .slice(1)
    .map((block) => {
      const name = text(block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/)?.[1] ?? "");
      const id = block.match(/\/img\/champion\/([A-Za-z0-9]+)\.png/)?.[1] ?? name.replace(/[^A-Za-z0-9]/g, "");
      const blurb = text(block.match(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/)?.[1] ?? "");
      const abilities = [...block.matchAll(/<h4[^>]*>([\s\S]*?)<\/h4>/g)].map((m) => text(m[1])).filter(Boolean);
      const lines = [...block.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => text(m[1]));
      return { id, name, change: classify(blurb, lines), abilities };
    })
    .filter((c) => c.name !== "");
}

// Patch mais recente na lista de notas: "league-of-legends-patch-26-24-notes".
export function latestPatchSlug(indexHtml: string) {
  let best: { slug: string; major: number; minor: number } | null = null;
  for (const m of indexHtml.matchAll(/league-of-legends-patch-(\d+)-(\d+)-notes/g)) {
    const major = Number(m[1]);
    const minor = Number(m[2]);
    if (!best || major > best.major || (major === best.major && minor > best.minor)) {
      best = { slug: m[0], major, minor };
    }
  }
  return best;
}

// -------------------------------------------------------------------- Cache

function withOverrides(patch: string, champions: ChampionChange[]) {
  const fix = (overrides as Record<string, Record<string, ChangeKind>>)[patch] ?? {};
  return champions.map((c) => ({ ...c, change: fix[c.name] ?? fix[c.id] ?? c.change }));
}

function view(row: { patch: string; url: string; champions: unknown; fetchedAt: Date }) {
  return {
    patch: row.patch,
    url: row.url,
    fetchedAt: row.fetchedAt.toISOString(),
    champions: withOverrides(row.patch, row.champions as ChampionChange[]),
  };
}

export async function getPatchNotes(now = Date.now()) {
  const cached = await prisma.lolPatchNotes.findFirst({ orderBy: { order: "desc" } });
  if (cached && now - cached.fetchedAt.getTime() < CHECK_EVERY_MS) return view(cached);
  try {
    const { data: index } = await axios.get<string>(`${SITE}/en-us/news/game-updates/`, HTTP);
    const latest = latestPatchSlug(index);
    if (!latest) throw new Error("Nenhuma nota de atualizacao na lista da Riot.");
    const patch = `${latest.major}.${latest.minor}`;
    if (cached?.patch === patch) {
      const row = await prisma.lolPatchNotes.update({ where: { patch }, data: { fetchedAt: new Date(now) } });
      return view(row);
    }
    const { data: page } = await axios.get<string>(`${SITE}/en-us/news/game-updates/${latest.slug}/`, HTTP);
    const champions = parseChampionChanges(page);
    const data = {
      order: latest.major * 100 + latest.minor,
      url: `${SITE}/pt-br/news/game-updates/${latest.slug}/`,
      champions: champions as unknown as object,
      fetchedAt: new Date(now),
    };
    const row = await prisma.lolPatchNotes.upsert({ where: { patch }, create: { patch, ...data }, update: data });
    return view(row);
  } catch (err) {
    // Site da Riot fora do ar ou mudou: fica a ultima nota guardada.
    if (cached) return view(cached);
    throw err;
  }
}
