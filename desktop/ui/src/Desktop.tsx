import { useEffect, useState } from "react";
import { useRemote } from "./remote";
import { Logo, Toggle } from "./ui";

// Janela do app no PC: QR code para parear o celular, status e opcoes.

interface Info {
  token: string;
  pairUrl: string | null;
  addresses: string[];
  qr: string | null;
}

const PHASE: Record<string, string> = {
  None: "No cliente",
  Lobby: "No lobby",
  Matchmaking: "Procurando partida",
  ReadyCheck: "Partida encontrada",
  ChampSelect: "Seleção de campeões",
  GameStart: "Carregando a partida",
  InProgress: "Em partida",
  WaitingForStats: "Fim de partida",
  PreEndOfGame: "Fim de partida",
  EndOfGame: "Fim de partida",
};

export function DesktopView() {
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { state, link, call } = useRemote(info?.token ?? null);

  const load = () =>
    fetch("/api/local/info")
      .then((r) => r.json())
      .then(setInfo)
      .catch(() => setError("Não foi possível ler o código de pareamento."));

  useEffect(() => {
    void load();
  }, []);
  // Novo codigo: os celulares pareados precisam ler o QR de novo.
  const rotate = () =>
    fetch("/api/local/rotate", { method: "POST" })
      .then((r) => r.json())
      .then(setInfo);

  const connected = state?.client === "connected";
  return (
    <main className="desk">
      <header className="desk-head">
        <Logo />
        <span className={`pill ${connected ? "pill--ok" : ""}`}>
          {link !== "open" ? "Iniciando…" : connected ? `LoL aberto${state?.summoner ? ` · ${state.summoner}` : ""}` : "Esperando o LoL abrir"}
        </span>
      </header>

      <section className="card desk-pair">
        <h1>Controle pelo celular</h1>
        <p className="muted">
          Com o celular na mesma Wi-Fi deste PC, aponte a câmera para o código. A página abre no navegador do celular; deixe-a
          aberta para receber o aviso da partida.
        </p>
        {error && <p className="error">{error}</p>}
        {info?.qr ? (
          <img className="qr" src={info.qr} alt="QR code para parear o celular" width={220} height={220} />
        ) : (
          info && <p className="error">Este PC não está numa rede local. Conecte-o à Wi-Fi ou ao cabo de rede.</p>
        )}
        {info?.addresses[0] && <p className="muted small mono">{info.addresses[0]}</p>}
      </section>

      <section className="card">
        <Toggle
          label="Aceitar a partida automaticamente"
          hint="Aceita sozinho 1,5 s depois do aviso. Dá para ligar e desligar também pelo celular."
          on={state?.autoAccept ?? false}
          onChange={(on) => void call("setAutoAccept", { on })}
        />
      </section>

      {connected && (
        <p className="muted small desk-phase">Agora: {PHASE[state!.phase] ?? state!.phase}</p>
      )}

      <footer className="desk-foot">
        <button className="btn btn--ghost" onClick={() => void rotate()}>
          Gerar novo código
        </button>
        <span className="muted small">Desconecta os celulares pareados.</span>
      </footer>
    </main>
  );
}
