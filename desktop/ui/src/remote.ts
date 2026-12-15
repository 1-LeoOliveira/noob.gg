import { useCallback, useEffect, useRef, useState } from "react";

// Conexao com o app do PC (WebSocket na rede local).

export interface ReadyCheck {
  state: string;
  response: "None" | "Accepted" | "Declined";
  endsAt: number;
}

export interface Player {
  cellId: number;
  championId: number;
  intentId: number;
  position: string | null;
  isMe: boolean;
  name: string | null;
}

export interface ChampSelect {
  phase: string;
  endsAt: number | null;
  myTeam: Player[];
  theirTeam: Player[];
  bans: { ally: number[]; enemy: number[] };
  myAction: { id: number; type: "pick" | "ban"; championId: number; inProgress: boolean } | null;
  pickLocked: boolean;
  spells: [number, number];
  position: string | null;
}

export interface State {
  client: "searching" | "connected";
  summoner: string | null;
  phase: string;
  readyCheck: ReadyCheck | null;
  champSelect: ChampSelect | null;
  autoAccept: boolean;
}

// Os prazos vem no relogio do PC; o do celular pode estar alguns segundos
// diferente. Converte para o relogio do celular.
export function toLocalClock(state: State, pcNow: number | undefined, phoneNow = Date.now()): State {
  if (typeof pcNow !== "number") return state;
  const shift = phoneNow - pcNow;
  return {
    ...state,
    readyCheck: state.readyCheck ? { ...state.readyCheck, endsAt: state.readyCheck.endsAt + shift } : null,
    champSelect:
      state.champSelect && state.champSelect.endsAt !== null
        ? { ...state.champSelect, endsAt: state.champSelect.endsAt + shift }
        : state.champSelect,
  };
}

export type Link = "connecting" | "open" | "closed" | "unpaired";

export function useRemote(token: string | null) {
  const [state, setState] = useState<State | null>(null);
  const [link, setLink] = useState<Link>(token ? "connecting" : "unpaired");
  const ws = useRef<WebSocket | null>(null);
  const pending = useRef(new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>());
  const nextId = useRef(1);

  useEffect(() => {
    if (!token) return;
    let alive = true;
    let retry = 0;
    let timer: number | undefined;
    const open = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const socket = new WebSocket(`${proto}://${location.host}/ws?k=${encodeURIComponent(token)}`);
      ws.current = socket;
      setLink("connecting");
      socket.onopen = () => {
        retry = 0;
        setLink("open");
      };
      socket.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === "state") setState(toLocalClock(msg.state, msg.now));
        if (msg.type === "result") {
          const p = pending.current.get(msg.id);
          pending.current.delete(msg.id);
          if (msg.ok) p?.resolve(msg.data);
          else p?.reject(new Error(msg.error));
        }
      };
      socket.onclose = (ev) => {
        ws.current = null;
        for (const p of pending.current.values()) p.reject(new Error("Conexão com o PC caiu."));
        pending.current.clear();
        if (!alive) return;
        // 4001 = codigo trocado no PC; 1006 sem abrir pode ser codigo errado.
        if (ev.code === 4001) {
          setLink("unpaired");
          return;
        }
        setLink("closed");
        retry = Math.min(retry + 1, 5);
        timer = window.setTimeout(open, 1000 * retry);
      };
    };
    open();
    // Ao voltar para a aba (tela desbloqueada), reconecta na hora.
    const onVisible = () => {
      if (document.visibilityState === "visible" && !ws.current) {
        window.clearTimeout(timer);
        open();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      ws.current?.close();
    };
  }, [token]);

  const call = useCallback(<T = unknown,>(name: string, args: Record<string, unknown> = {}) => {
    return new Promise<T>((resolve, reject) => {
      const socket = ws.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        reject(new Error("Sem conexão com o PC."));
        return;
      }
      const id = nextId.current++;
      pending.current.set(id, { resolve: resolve as (v: unknown) => void, reject });
      socket.send(JSON.stringify({ type: "action", id, name, args }));
    });
  }, []);

  return { state, link, call };
}

// Codigo de pareamento: vem no QR (depois do #) e fica guardado no celular.
export function readToken(): string | null {
  const m = location.hash.match(/k=([a-f0-9]{32,})/);
  if (m) {
    localStorage.setItem("noobgg-token", m[1]);
    history.replaceState(null, "", location.pathname);
    return m[1];
  }
  return localStorage.getItem("noobgg-token");
}
