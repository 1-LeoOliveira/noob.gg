import { useCallback, useEffect, useRef, useState } from "react";
import { EncountersResult, fetchEncounters, fetchLiveGame, LiveGame } from "./api";

// Com o perfil aberto, verifica sozinho se o jogador entrou em partida:
// a cada minuto fora de partida, a cada 2 minutos durante (so para saber
// quando terminou). Cada verificacao gasta 1 requisicao da chave da Riot.
const IDLE_EVERY_MS = 60_000;
const IN_GAME_EVERY_MS = 120_000;
// Voltou para a aba depois de um tempo: verifica na hora.
const STALE_AFTER_MS = 30_000;

const NOTIFY_KEY = "noobgg:avisar";

export type LiveEvent =
  | { kind: "started"; game: LiveGame; at: number }
  | { kind: "ended"; at: number };

interface LiveState {
  puuid: string;
  game: LiveGame | null;
  enc: EncountersResult | null;
}

function notifySupported() {
  return typeof window !== "undefined" && "Notification" in window;
}

export function useLiveWatch(
  puuid: string | undefined,
  platform: string | undefined,
  // Muda no "Atualizar" do perfil: verifica de novo junto.
  refreshKey: number,
) {
  const [live, setLive] = useState<LiveState | null>(null);
  const [checking, setChecking] = useState(false);
  const [version, setVersion] = useState(0);
  const [event, setEvent] = useState<LiveEvent | null>(null);
  const [notify, setNotify] = useState(
    () => notifySupported() && Notification.permission === "granted" && localStorage.getItem(NOTIFY_KEY) === "1",
  );
  const lastCheck = useRef(0);
  // Ultimo estado conhecido (de qual jogador e se estava em partida), para
  // perceber a troca "fora -> em partida" e "em partida -> fora".
  const known = useRef<{ puuid: string; gameId: number | null } | null>(null);

  const recheck = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!puuid || !platform) return;
    const ctrl = new AbortController();
    setChecking(true);
    fetchLiveGame(puuid, platform, ctrl.signal)
      .then(async ({ game }) => {
        let enc: EncountersResult | null = null;
        if (game) {
          const others = game.teams.flatMap((t) => t.participants.map((p) => p.puuid)).filter(Boolean) as string[];
          enc = await fetchEncounters(puuid, others, ctrl.signal).catch(() => null);
        }
        if (ctrl.signal.aborted) return;
        const prev = known.current?.puuid === puuid ? known.current : null;
        if (prev && prev.gameId === null && game) setEvent({ kind: "started", game, at: Date.now() });
        if (prev && prev.gameId !== null && !game) setEvent({ kind: "ended", at: Date.now() });
        known.current = { puuid, gameId: game?.gameId ?? null };
        setLive({ puuid, game, enc });
      })
      .catch(() => {
        // Erro (limite da Riot, rede): mantem o que ja se sabia. So na
        // primeira verificacao de um jogador fica "fora de partida".
        if (ctrl.signal.aborted) return;
        if (known.current?.puuid !== puuid) setLive({ puuid, game: null, enc: null });
      })
      .finally(() => {
        lastCheck.current = Date.now();
        if (!ctrl.signal.aborted) setChecking(false);
      });
    return () => ctrl.abort();
  }, [puuid, platform, refreshKey, version]);

  const current = live && live.puuid === puuid ? live : null;
  const inGame = Boolean(current?.game);

  // Verificacao periodica. Com a aba escondida so continua se o aviso do
  // navegador estiver ligado (senao nao ha para quem avisar).
  useEffect(() => {
    if (!puuid) return;
    const tick = () => {
      if (document.visibilityState === "visible" || notify) recheck();
    };
    const id = window.setInterval(tick, inGame ? IN_GAME_EVERY_MS : IDLE_EVERY_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastCheck.current > STALE_AFTER_MS) recheck();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [puuid, inGame, notify, recheck]);

  // Liga/desliga a notificacao do navegador. Devolve o motivo se nao der.
  const toggleNotify = useCallback(async (): Promise<string | null> => {
    if (notify) {
      setNotify(false);
      localStorage.removeItem(NOTIFY_KEY);
      return null;
    }
    if (!notifySupported()) return "Este navegador não mostra notificações.";
    const permission =
      Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    if (permission !== "granted") {
      return "As notificações estão bloqueadas para este site. Libere nas configurações do navegador.";
    }
    setNotify(true);
    localStorage.setItem(NOTIFY_KEY, "1");
    return null;
  }, [notify]);

  return {
    game: current?.game ?? null,
    enc: current?.enc ?? null,
    checking,
    recheck,
    event,
    notify,
    toggleNotify,
    notifySupported: notifySupported(),
  };
}

// Notificacao do sistema (so com a aba fora de foco: com ela aberta, o aviso
// da propria pagina basta).
export function showSystemNotification(title: string, body: string) {
  if (!notifySupported() || Notification.permission !== "granted" || document.visibilityState === "visible") return;
  try {
    const n = new Notification(title, { body, icon: "/icon-192.png", tag: "noobgg-live" });
    n.onclick = () => {
      window.focus();
      document.getElementById("ao-vivo")?.scrollIntoView({ behavior: "smooth", block: "start" });
      n.close();
    };
  } catch {
    // Alguns navegadores (Android) so aceitam notificacao via service worker.
  }
}
