// Roteiro do video: legendas, posicao das telas, a partida de mentira e os
// toques no celular. Tudo em funcao do tempo t (segundos), para o gravador
// (render.mjs) pedir quadro a quadro: __stage.frame(t).

const D = window.__DATA;
const DURATION = 46;
const $ = (id) => document.getElementById(id);
const desk = $("desk");
const mobile = $("mobile");
mobile.src = `/#k=${D.token}`;
$("cam-qr").src = D.qr;
$("cam-url").textContent = D.address;

// ------------------------------------------------------------- Legendas

const CAPS = [
  {
    from: 4.2,
    to: 11,
    n: 1,
    title: "Abra o noob.gg no PC",
    lines: [
      "Baixe o <b>noobgg.exe</b> e abra.",
      "Se o Windows avisar, clique em <b>Mais informações → Executar assim mesmo</b> e libere o acesso em <b>Redes privadas</b>.",
    ],
  },
  {
    from: 11,
    to: 17,
    n: 2,
    title: "Leia o QR code com o celular",
    lines: [
      "Aponte a câmera do celular para o código. Os dois precisam estar na <b>mesma Wi-Fi</b>.",
      "A página abre no navegador, sem instalar nada.",
    ],
  },
  {
    from: 17,
    to: 24.2,
    n: 3,
    title: "Aceite a partida pelo celular",
    lines: ["Quando a partida aparecer, o celular toca e vibra.", "Um toque em <b>Aceitar</b> e pronto."],
  },
  {
    from: 24.2,
    to: 32.8,
    n: 4,
    title: "Bana e escolha o campeão",
    lines: ["Procure pelo nome, toque no campeão e confirme.", "Vale para o banimento e para a escolha."],
  },
  {
    from: 32.8,
    to: 40.5,
    n: 5,
    title: "Ajuste runas e feitiços",
    lines: [
      "As opções mais usadas pelos Desafiantes já aparecem prontas.",
      "Aplique com um toque ou edite do seu jeito.",
    ],
  },
  {
    from: 40.5,
    to: DURATION + 1,
    n: null,
    title: "Baixe grátis",
    lines: ["Página <b>App para PC</b> · Windows 10 ou 11"],
    url: "noobgg.vercel.app",
  },
];

const capsEl = $("captions");
CAPS.forEach((c) => {
  const el = document.createElement("div");
  el.className = "cap";
  el.innerHTML =
    (c.n ? `<span class="cap-n">${c.n}</span>` : "") +
    `<h2>${c.title}</h2>` +
    c.lines.map((l) => `<p>${l}</p>`).join("") +
    (c.url ? `<span class="url">${c.url}</span>` : "");
  capsEl.appendChild(el);
  c.el = el;
});
const STEPS = CAPS.filter((c) => c.n);
STEPS.forEach((c) => {
  const i = document.createElement("i");
  i.appendChild(document.createElement("b"));
  $("steps").appendChild(i);
  c.bar = i.firstChild;
});

// --------------------------------------------------------------- Tempo

const clamp = (x) => Math.max(0, Math.min(1, x));
const ease = (x) => 1 - Math.pow(1 - clamp(x), 3);
const smooth = (x) => {
  x = clamp(x);
  return x * x * (3 - 2 * x);
};
const span = (t, a, b) => ease((t - a) / (b - a));
const lerp = (a, b, k) => a + (b - a) * k;
const at = (sec, fn) => window.setTimeout(fn, sec * 1000);

// ------------------------------------------------- A partida de mentira

const server = {
  sockets: new Set(),
  state: { client: "searching", summoner: null, phase: "None", readyCheck: null, champSelect: null, autoAccept: false },
  attach(s) {
    this.sockets.add(s);
    this.push(s);
  },
  detach(s) {
    this.sockets.delete(s);
  },
  push(s) {
    s.deliver({ type: "state", state: structuredClone(this.state), now: Date.now() });
  },
  set(patch) {
    Object.assign(this.state, patch);
    this.sockets.forEach((s) => this.push(s));
  },
  cs(fn) {
    const cs = structuredClone(this.state.champSelect);
    fn(cs);
    this.set({ champSelect: cs });
  },
  receive(sock, msg) {
    if (msg.type !== "action") return;
    let reply;
    try {
      reply = { ok: true, data: this.act(msg.name, msg.args ?? {}) ?? null };
    } catch (e) {
      reply = { ok: false, error: e.message };
    }
    window.setTimeout(() => sock.deliver({ type: "result", id: msg.id, ...reply }), 180);
  },
  act(name, args) {
    switch (name) {
      case "setAutoAccept":
        this.set({ autoAccept: Boolean(args.on) });
        return null;
      case "accept":
        this.set({ readyCheck: { ...this.state.readyCheck, response: "Accepted" } });
        window.setTimeout(enterChampSelect, 2600);
        return null;
      case "champions":
        return { pick: [], ban: [] };
      case "hover":
        this.cs((cs) => {
          cs.myAction.championId = args.championId;
          if (cs.myAction.type === "pick") cs.myTeam.find((p) => p.isMe).intentId = args.championId;
        });
        return null;
      case "lock":
        if (this.state.champSelect.myAction.type === "ban") {
          this.cs((cs) => {
            cs.bans.ally.push(args.championId);
            cs.myAction = { id: 11, type: "pick", championId: 0, inProgress: false };
            cs.endsAt = Date.now() + 27_000;
          });
          window.setTimeout(() => this.cs((cs) => cs.bans.enemy.push(91)), 500);
          window.setTimeout(() => this.cs((cs) => (cs.theirTeam[1].championId = 157)), 900);
          window.setTimeout(
            () =>
              this.cs((cs) => {
                cs.myAction.inProgress = true;
                cs.endsAt = Date.now() + 30_000;
              }),
            1400
          );
        } else {
          this.cs((cs) => {
            const me = cs.myTeam.find((p) => p.isMe);
            me.championId = args.championId;
            me.intentId = 0;
            cs.pickLocked = true;
            cs.myAction = null;
            cs.phase = "FINALIZATION";
            cs.endsAt = Date.now() + 32_000;
          });
        }
        return null;
      case "suggestion":
        return D.suggestion;
      case "applyRunes":
        return { replaced: null };
      case "setSpells":
        this.cs((cs) => (cs.spells = [args.spell1Id, args.spell2Id]));
        return null;
      default:
        return null;
    }
  },
};
window.__server = server;

function enterChampSelect() {
  server.set({
    phase: "ChampSelect",
    readyCheck: null,
    champSelect: {
      phase: "BAN_PICK",
      endsAt: Date.now() + 30_000,
      myTeam: [
        { cellId: 0, championId: 0, intentId: 86, position: "TOP", isMe: false, name: null },
        { cellId: 1, championId: 64, intentId: 0, position: "JUNGLE", isMe: false, name: null },
        { cellId: 2, championId: 0, intentId: 0, position: "MIDDLE", isMe: true, name: null },
        { cellId: 3, championId: 0, intentId: 222, position: "BOTTOM", isMe: false, name: null },
        { cellId: 4, championId: 0, intentId: 0, position: "UTILITY", isMe: false, name: null },
      ],
      theirTeam: [5, 6, 7, 8, 9].map((cellId) => ({
        cellId,
        championId: cellId === 5 ? 121 : 0,
        intentId: 0,
        position: null,
        isMe: false,
        name: null,
      })),
      bans: { ally: [], enemy: [] },
      myAction: { id: 10, type: "ban", championId: 0, inProgress: true },
      pickLocked: false,
      spells: [4, 12],
      position: "MIDDLE",
    },
  });
}

at(7, () => server.set({ client: "connected", summoner: "noob#BR1", phase: "Lobby" }));
at(15.4, () => server.set({ phase: "Matchmaking" }));
at(18, () =>
  server.set({
    phase: "ReadyCheck",
    readyCheck: { state: "InProgress", response: "None", endsAt: Date.now() + 12_000 },
  })
);

// ------------------------------------------------------ Toques no celular

const mdoc = () => mobile.contentDocument;
const q = (sel) => mdoc()?.querySelector(sel) ?? null;
const byText = (sel, text) => [...(mdoc()?.querySelectorAll(sel) ?? [])].find((e) => e.textContent.trim().startsWith(text)) ?? null;

let tapTarget = null; // { el, start, frame }
function tap(sec, find, { click = true } = {}) {
  at(sec - 0.32, () => {
    const el = find();
    if (el) tapTarget = { el, start: sec - 0.32 };
  });
  if (click)
    at(sec, () => {
      const el = tapTarget?.el ?? find();
      if (el && el.ownerDocument !== document) el.click();
    });
}

function typeText(sec, text) {
  [...text].forEach((_, i) =>
    at(sec + i * 0.17, () => {
      const input = q(".search");
      if (!input) return;
      const w = mobile.contentWindow;
      const setter = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value").set;
      setter.call(input, text.slice(0, i + 1));
      input.dispatchEvent(new w.Event("input", { bubbles: true }));
    })
  );
}

// Rolagem suave da tela do celular ate um elemento.
const scrolls = [];
function scrollTo(from, to, find, offset = 14) {
  const s = { from, to, find, offset, y0: null, y1: null };
  scrolls.push(s);
}

tap(13.8, () => $("cam-chip"), { click: false });
tap(21.5, () => q(".rc-accept"));
tap(25, () => q(".search"), { click: false });
at(25, () => q(".search")?.focus());
typeText(25.35, "zed");
tap(26.6, () => byText(".champ", "Zed"));
tap(27.6, () => q(".picker-bar .btn"));
at(28.2, () => q(".search")?.blur());
tap(30.3, () => byText(".champ", "Ahri"));
tap(31.3, () => q(".picker-bar .btn"));
scrollTo(33.1, 34.1, () => q(".loadout"));
tap(34.8, () => q(".loadout .opts .opt:nth-child(2)"));
tap(35.8, () => byText(".loadout .btn", "Aplicar runas"));
scrollTo(37, 37.9, () => mdoc()?.querySelectorAll(".loadout")[1]);
tap(38.7, () => mdoc()?.querySelectorAll(".loadout")[1]?.querySelector(".opts .opt:nth-child(2)"));

// -------------------------------------------------------------- Quadro

function rectIn(frame, el) {
  const f = frame.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const k = f.width / frame.width;
  return { x: f.left + r.left * k, y: f.top + r.top * k, w: r.width * k, h: r.height * k };
}

function render(t) {
  // Abertura
  const introIn = span(t, 0.1, 1.0);
  const introOut = smooth((t - 3.5) / 0.6);
  const intro = $("intro");
  intro.style.opacity = String(introIn * (1 - introOut));
  intro.style.transform = `translateY(${(1 - introIn) * 24 - introOut * 16}px)`;
  $("brand").style.opacity = String(span(t, 4.0, 4.7));

  // Legendas e barra dos passos
  for (const c of CAPS) {
    const k = span(t, c.from, c.from + 0.6) * (1 - smooth((t - (c.to - 0.35)) / 0.35));
    c.el.style.opacity = String(k);
    c.el.style.transform = `translateY(calc(-50% + ${(1 - span(t, c.from, c.from + 0.6)) * 28}px))`;
  }
  $("steps").style.opacity = String(span(t, 4.2, 4.8) * (1 - smooth((t - 40.2) / 0.4)));
  for (const c of STEPS) c.bar.style.transform = `scaleX(${clamp((t - c.from) / (c.to - c.from))})`;

  // Janela do PC: entra no centro, depois abre espaco para o celular.
  const win = $("win");
  const winIn = span(t, 4.1, 5.0);
  const winX = lerp(1100, 860, span(t, 10.8, 11.8));
  win.style.opacity = String(winIn * lerp(1, 0.5, span(t, 17, 17.8)));
  win.style.transform = `translate(${winX + (1 - winIn) * 60}px, 200px) scale(0.9)`;

  // Celular
  const phone = $("phone");
  const phIn = span(t, 11.0, 11.9);
  phone.style.opacity = String(phIn);
  phone.style.transform = `translate(1330px, ${140 + (1 - phIn) * 50}px) scale(0.92)`;

  // Camera lendo o QR
  const cam = $("cam");
  cam.style.opacity = String(1 - smooth((t - 14.0) / 0.45));
  cam.style.display = t > 14.6 ? "none" : "";
  $("cam-line").style.top = `${22 + 204 * (0.5 - 0.5 * Math.cos((t * Math.PI) / 0.9))}px`;
  const chip = $("cam-chip");
  const chipIn = span(t, 13.0, 13.4);
  chip.style.opacity = String(chipIn);
  chip.style.transform = `translate(-50%, ${(1 - chipIn) * 16}px)`;

  // Destaque no QR do PC
  const ring = $("qr-ring");
  const qr = desk.contentDocument?.querySelector(".qr");
  if (qr && t > 11.4 && t < 14.6) {
    const r = rectIn(desk, qr);
    const pulse = 0.5 + 0.5 * Math.sin(t * 5);
    ring.style.left = `${r.x - 10}px`;
    ring.style.top = `${r.y - 10}px`;
    ring.style.width = `${r.w + 20}px`;
    ring.style.height = `${r.h + 20}px`;
    ring.style.opacity = String(span(t, 11.6, 12.0) * (1 - smooth((t - 14.1) / 0.4)) * (0.6 + 0.4 * pulse));
  } else ring.style.opacity = "0";

  // Rolagem do celular
  const w = mobile.contentWindow;
  for (const s of scrolls) {
    if (t < s.from || !w) continue;
    if (s.y0 === null) {
      const el = s.find();
      s.y0 = w.scrollY;
      const max = mdoc().documentElement.scrollHeight - w.innerHeight;
      s.y1 = el ? Math.min(max, Math.max(0, el.getBoundingClientRect().top + w.scrollY - s.offset)) : s.y0;
    }
    if (t <= s.to + 0.05) w.scrollTo(0, lerp(s.y0, s.y1, smooth((t - s.from) / (s.to - s.from))));
  }

  // Dedo tocando
  const tapEl = $("tap");
  if (tapTarget && t >= tapTarget.start && t < tapTarget.start + 1.0 && tapTarget.el.isConnected) {
    const el = tapTarget.el;
    const r = el.ownerDocument === document ? el.getBoundingClientRect() : rectIn(mobile, el);
    const x = (r.x ?? r.left) + (r.w ?? r.width) / 2;
    const y = (r.y ?? r.top) + (r.h ?? r.height) / 2;
    const p = t - tapTarget.start; // 0.32 = toque
    const appear = ease(p / 0.25);
    const press = p < 0.32 ? 1 : p < 0.46 ? 0.82 : lerp(0.82, 1.6, ease((p - 0.46) / 0.5));
    const fade = p < 0.46 ? 1 : 1 - ease((p - 0.46) / 0.5);
    tapEl.style.opacity = String(appear * fade);
    tapEl.style.left = `${x}px`;
    tapEl.style.top = `${y}px`;
    tapEl.firstChild.style.transform = `scale(${(p < 0.25 ? lerp(1.4, 1, appear) : 1) * press})`;
  } else tapEl.style.opacity = "0";
}

// Espera o React desenhar e as imagens carregarem (tempo real).
const tick = () =>
  new Promise((r) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => r();
    c.port2.postMessage(0);
  });
const realWait = (ms) => new Promise((r) => window.__vt.realSetTimeout(r, ms));

async function settle() {
  for (let i = 0; i < 4; i++) await tick();
  const imgs = [desk, mobile]
    .flatMap((f) => [...(f.contentDocument?.images ?? [])])
    .concat([...document.images])
    .filter((im) => im.src && !im.complete);
  if (imgs.length) {
    await Promise.race([
      Promise.all(imgs.map((im) => new Promise((r) => ((im.onload = r), (im.onerror = r))))),
      realWait(8000),
    ]);
    for (let i = 0; i < 2; i++) await tick();
  }
}

window.__stage = {
  duration: DURATION,
  async ready() {
    await document.fonts.ready;
    for (let i = 0; i < 200; i++) {
      if (desk.contentDocument?.querySelector(".desk") && mobile.contentDocument?.querySelector(".phone")) break;
      await realWait(100);
    }
    await realWait(1500);
    return true;
  },
  async frame(t) {
    window.__vt.advanceTo(t * 1000);
    await settle();
    window.__vt.seekAnimations();
    render(t);
    await tick();
    return true;
  },
};
