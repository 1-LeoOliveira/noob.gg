import { CSSProperties, ReactNode, useEffect } from "react";

// Pagina do app para PC: download e o passo a passo para parear o celular.
// O exe fica nas Releases do GitHub com nome fixo, entao o link sempre baixa
// a versao mais nova.
export const DESKTOP_VERSION = "0.2.3";
const DESKTOP_SIZE = "106 MB";
const DOWNLOAD_URL = "https://github.com/1-LeoOliveira/noob.gg/releases/latest/download/noobgg.exe";

function stagger(i: number) {
  return { "--i": i } as CSSProperties;
}

const STEPS: { title: string; body: ReactNode }[] = [
  {
    title: "Baixe e abra o noob.gg",
    body: (
      <>
        <p>O arquivo abre direto, sem instalar.</p>
        <p>
          Na primeira vez o Windows pode mostrar “O Windows protegeu o computador”. Clique em <b>Mais informações</b> e
          depois em <b>Executar assim mesmo</b>. O aviso aparece porque o app ainda não tem assinatura digital.
        </p>
      </>
    ),
  },
  {
    title: "Libere o acesso à rede",
    body: (
      <p>
        O Firewall do Windows pergunta se o noob.gg pode usar a rede. Marque <b>Redes privadas</b> e clique em{" "}
        <b>Permitir</b>. É por aí que o celular fala com o PC.
      </p>
    ),
  },
  {
    title: "Abra o League of Legends",
    body: (
      <p>
        O noob.gg fica no ícone perto do relógio e mostra <b>LoL aberto</b> com o nome da sua conta quando encontra o
        cliente. Pode abrir os dois em qualquer ordem.
      </p>
    ),
  },
  {
    title: "Leia o QR code com o celular",
    body: (
      <p>
        Com o celular na <b>mesma Wi-Fi</b> do PC, aponte a câmera para o código da janela do noob.gg. A página abre no
        navegador do celular. Deixe ela aberta para receber o aviso da partida.
      </p>
    ),
  },
  {
    title: "Jogue pelo celular",
    body: (
      <p>
        Entre na fila pelo PC. Quando a partida aparecer, toque em <b>Aceitar</b> no celular. Na seleção de campeões dá
        para banir, escolher e confirmar o campeão, aplicar as runas dos Desafiantes ou editar as suas, e trocar os
        feitiços.
      </p>
    ),
  },
];

const EXTRAS: { title: string; body: string }[] = [
  {
    title: "Aceitar sozinho",
    body: "Ligue “Aceitar a partida automaticamente” na janela ou no celular e o app aceita 1,5 s depois do aviso.",
  },
  {
    title: "Abrir com o Windows",
    body: "No ícone perto do relógio, marque “Abrir com o Windows” para o app já estar pronto quando você ligar o PC.",
  },
  {
    title: "Novo código",
    body: "“Gerar novo código” desconecta os celulares pareados. Use se alguém mais leu o seu QR code.",
  },
];

const HELP: { q: string; a: string }[] = [
  {
    q: "O celular não abre a página",
    a: "Confira se o celular está na mesma Wi-Fi do PC, e não nos dados móveis. Redes de visitantes costumam isolar os aparelhos. No Windows, a rede precisa estar como Privada e o noob.gg liberado no Firewall.",
  },
  {
    q: "As runas foram para outra página",
    a: "Quando todas as páginas de runas estão ocupadas, o app grava na página atual e passa a usá-la como a página do noob.gg. Apague uma página no cliente para o app criar a dele.",
  },
  {
    q: "Como fecho o app?",
    a: "Clique com o botão direito no ícone perto do relógio e escolha Sair. Fechar a janela só esconde o app.",
  },
  {
    q: "O que o app acessa?",
    a: "Só a API local do próprio cliente do LoL, a mesma que os botões do cliente usam. Ele não lê nem altera arquivos do jogo. Fora da sua rede, ele só busca as sugestões de build do noob.gg e as imagens dos campeões.",
  },
];

export function AppPage() {
  useEffect(() => {
    document.title = "noob.gg · App para PC";
  }, []);

  return (
    <div className="app-page">
      <header className="ranking-head">
        <p className="eyebrow reveal" style={stagger(0)}>
          App para PC · Windows
        </p>
        <h1 className="ranking-title reveal" style={stagger(1)}>
          Aceite a partida e escolha o campeão pelo celular
        </h1>
        <p className="muted ranking-lede reveal" style={stagger(2)}>
          Foi pegar água e a fila estourou? O noob.gg roda no PC ao lado do cliente do LoL e manda a partida para o seu
          celular, na mesma Wi-Fi.
        </p>
        <div className="app-download reveal" style={stagger(3)}>
          <a className="btn btn--primary btn--lg" href={DOWNLOAD_URL}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13.5h10" />
            </svg>
            Baixar para Windows
          </a>
          <span className="muted small">
            Versão {DESKTOP_VERSION} · {DESKTOP_SIZE} · Windows 10 ou 11
          </span>
        </div>
      </header>

      {/* Video de 46 s gravado com as telas reais do app, com efeitos sonoros (desktop/video). */}
      <video
        className="app-video reveal"
        style={stagger(4)}
        src="/app-demo.mp4"
        poster="/app-demo.jpg"
        controls
        playsInline
        preload="metadata"
        width={1920}
        height={1080}
        aria-label="Vídeo: como parear o celular, aceitar a partida, banir, escolher o campeão e ajustar runas e feitiços"
      />

      <section className="app-section" aria-labelledby="app-passos">
        <h2 id="app-passos" className="app-h2 reveal" style={stagger(4)}>
          Como usar
        </h2>
        <ol className="app-steps">
          {STEPS.map((s, i) => (
            <li key={s.title} className="app-step panel reveal" style={stagger(5 + i)}>
              <span className="app-step-n" aria-hidden="true">
                {i + 1}
              </span>
              <div className="app-step-body">
                <h3>{s.title}</h3>
                {s.body}
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="app-section" aria-labelledby="app-extras">
        <h2 id="app-extras" className="app-h2">
          Opções
        </h2>
        <ul className="app-extras">
          {EXTRAS.map((e) => (
            <li key={e.title} className="panel">
              <h3>{e.title}</h3>
              <p className="muted">{e.body}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="app-section" aria-labelledby="app-ajuda">
        <h2 id="app-ajuda" className="app-h2">
          Problemas comuns
        </h2>
        <div className="app-help">
          {HELP.map((h) => (
            <details key={h.q} className="app-faq">
              <summary>
                {h.q}
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M4 6l4 4 4-4" />
                </svg>
              </summary>
              <p className="muted">{h.a}</p>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}
