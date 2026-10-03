import { prisma } from "../db";
import { fetchInstagramProfile, isValidInstagramUsername } from "../scraper/instagram";
import { computeCandles, computeProfileStats } from "./statsService";
import { log } from "../utils/logger";

export class InvalidUsernameError extends Error {
  constructor(username: string) {
    super(
      `Nome de usuario "${username}" invalido. Use apenas letras, numeros, pontos e underline (ate 30 caracteres).`
    );
    this.name = "InvalidUsernameError";
  }
}

function cleanUsername(username: string) {
  return username.trim().replace(/^@/, "");
}

// Na Vercel (nuvem), ninguem deve acessar o Instagram diretamente - o IP de
// datacenter leva bloqueio facil. So o worker local (processo rodando na
// maquina de quem mantem o projeto) realmente faz scraping; a nuvem apenas
// registra pedidos de coleta, que o worker local atende no proximo ciclo.
function isCloudDeployment() {
  return process.env.VERCEL === "1";
}

export async function addProfile(userId: string, username: string) {
  const clean = cleanUsername(username);
  if (!isValidInstagramUsername(clean)) {
    throw new InvalidUsernameError(clean);
  }

  const existing = await prisma.profile.findUnique({
    where: { userId_username: { userId, username: clean } },
  });
  if (existing) {
    if (!existing.isActive) {
      // Perfil ja existia mas tinha sido removido (soft-delete) - reativa
      // e pede uma coleta nova, em vez de deixar o cadastro parecer
      // bem-sucedido sem aparecer na lista.
      return prisma.profile.update({
        where: { id: existing.id },
        data: { isActive: true, refreshRequested: true },
      });
    }
    return existing;
  }

  if (isCloudDeployment()) {
    return prisma.profile.create({
      data: { userId, username: clean, refreshRequested: true },
    });
  }

  const stats = await fetchInstagramProfile(clean);

  return prisma.profile.create({
    data: {
      userId,
      username: stats.username,
      fullName: stats.fullName,
      profilePicUrl: stats.profilePicUrl,
      snapshots: {
        create: {
          followers: stats.followers,
          following: stats.following,
          posts: stats.posts,
        },
      },
    },
  });
}

type ProfileRow = {
  id: string;
  username: string;
  fullName: string | null;
  profilePicUrl: string | null;
};

// Faz a coleta de verdade no Instagram para um perfil ja existente. So deve
// ser chamada pelo worker local (scheduler) ou, localmente, por uma acao
// direta do usuario - nunca a partir da nuvem.
async function refreshProfileById(profile: ProfileRow) {
  let stats;
  try {
    stats = await fetchInstagramProfile(profile.username);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.profile.update({
      where: { id: profile.id },
      data: {
        consecutiveFailures: { increment: 1 },
        lastError: message,
        lastErrorAt: new Date(),
      },
    });
    log.error("Falha ao coletar perfil", { username: profile.username, error: message });
    throw err;
  }

  const snapshot = await prisma.snapshot.create({
    data: {
      profileId: profile.id,
      followers: stats.followers,
      following: stats.following,
      posts: stats.posts,
    },
  });

  await prisma.profile.update({
    where: { id: profile.id },
    data: {
      fullName: stats.fullName ?? profile.fullName,
      profilePicUrl: stats.profilePicUrl ?? profile.profilePicUrl,
      consecutiveFailures: 0,
      lastError: null,
      lastErrorAt: null,
      refreshRequested: false,
    },
  });

  return snapshot;
}

// Chamada pela rota de "atualizar agora". Na nuvem so marca o pedido; local
// faz a coleta na hora, como sempre.
export async function requestRefresh(userId: string, username: string) {
  const profile = await prisma.profile.findUnique({
    where: { userId_username: { userId, username } },
  });
  if (!profile) {
    throw new Error(`Perfil "${username}" nao esta cadastrado.`);
  }

  if (isCloudDeployment()) {
    await prisma.profile.update({ where: { id: profile.id }, data: { refreshRequested: true } });
    return { requested: true, snapshot: null };
  }

  const snapshot = await refreshProfileById(profile);
  return { requested: false, snapshot };
}

function computeGrowth(latest?: { followers: number }, previous?: { followers: number }) {
  if (!latest || !previous) return { delta: null, deltaPercent: null };
  const delta = latest.followers - previous.followers;
  const deltaPercent = previous.followers > 0 ? (delta / previous.followers) * 100 : null;
  return { delta, deltaPercent };
}

export async function listProfiles(userId: string) {
  const profiles = await prisma.profile.findMany({
    where: { userId, isActive: true },
    include: {
      snapshots: {
        orderBy: { fetchedAt: "desc" },
        take: 20,
      },
    },
    orderBy: { createdAt: "asc" },
  });

  return profiles.map((p) => {
    const [latest, previous] = p.snapshots;
    const { delta, deltaPercent } = computeGrowth(latest, previous);
    return {
      username: p.username,
      fullName: p.fullName,
      profilePicUrl: p.profilePicUrl,
      createdAt: p.createdAt,
      latest: latest ?? null,
      delta,
      deltaPercent,
      sparkline: p.snapshots.map((s) => s.followers).reverse(),
      consecutiveFailures: p.consecutiveFailures,
      lastError: p.lastError,
      lastErrorAt: p.lastErrorAt,
      refreshRequested: p.refreshRequested,
    };
  });
}

export async function getProfileHistory(
  userId: string,
  username: string,
  minutes: number,
  bucketMinutes: number
) {
  const profile = await prisma.profile.findUnique({
    where: { userId_username: { userId, username } },
  });
  if (!profile) {
    return null;
  }

  const since = new Date(Date.now() - minutes * 60 * 1000);

  const snapshots = await prisma.snapshot.findMany({
    where: { profileId: profile.id, fetchedAt: { gte: since } },
    orderBy: { fetchedAt: "asc" },
  });

  const stats = computeProfileStats(snapshots);
  const candles = computeCandles(snapshots, bucketMinutes);

  return { profile, snapshots, stats, candles };
}

export async function removeProfile(userId: string, username: string) {
  const profile = await prisma.profile.findUnique({
    where: { userId_username: { userId, username } },
  });
  if (!profile) {
    return false;
  }
  await prisma.profile.update({ where: { id: profile.id }, data: { isActive: false } });
  return true;
}

// So o worker local chama isso - percorre TODOS os perfis ativos de TODOS os
// usuarios (nao e por usuario, e um processo de fundo global) e faz a coleta
// de verdade de cada um.
export async function refreshAllProfiles() {
  if (isCloudDeployment()) {
    log.warn("refreshAllProfiles chamado na nuvem - ignorado (so o worker local faz scraping).");
    return [];
  }

  const profiles = await prisma.profile.findMany({ where: { isActive: true } });
  const results: { username: string; ok: boolean; error?: string }[] = [];

  for (const profile of profiles) {
    try {
      await refreshProfileById(profile);
      results.push({ username: profile.username, ok: true });
    } catch (err) {
      results.push({
        username: profile.username,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    // Espaca as requisicoes para reduzir a chance de rate-limit do Instagram.
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }

  return results;
}
