// Injetado em toda pagina e iframe antes dos scripts dela (render.mjs).
// 1. Relogio virtual: Date, performance.now, timers e animacoes CSS andam so
//    quando o gravador manda (__vt.advanceTo), entao cada quadro sai igual.
// 2. WebSocket e /api/local/info falsos: o app conversa com o servidor
//    roteirizado da pagina do video (window.top.__server), sem o LoL.
(() => {
  const RealDate = Date;
  const realSetTimeout = window.setTimeout.bind(window);
  const T0 = RealDate.UTC(2026, 11, 16, 21, 0, 0);
  let vt = 0;
  let nextId = 1;
  const timers = new Map();
  let rafs = [];

  class VDate extends RealDate {
    constructor(...a) {
      if (a.length === 0) super(T0 + vt);
      else super(...a);
    }
    static now() {
      return T0 + vt;
    }
  }
  window.Date = VDate;
  performance.now = () => vt;

  window.setTimeout = (fn, ms = 0, ...args) => {
    const id = nextId++;
    timers.set(id, { at: vt + Math.max(0, Number(ms) || 0), fn, args, every: 0 });
    return id;
  };
  window.setInterval = (fn, ms = 0, ...args) => {
    const id = nextId++;
    const every = Math.max(1, Number(ms) || 0);
    timers.set(id, { at: vt + every, fn, args, every });
    return id;
  };
  window.clearTimeout = window.clearInterval = (id) => timers.delete(id);
  window.requestAnimationFrame = (fn) => {
    const id = nextId++;
    rafs.push({ id, fn });
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    rafs = rafs.filter((r) => r.id !== id);
  };

  const run = (fn, args) => {
    try {
      typeof fn === "function" ? fn(...args) : (0, eval)(String(fn));
    } catch (err) {
      console.error(err);
    }
  };

  // Animacoes e transicoes CSS: paradas e posicionadas no tempo virtual,
  // contando de quando apareceram.
  function seekAnimations() {
    for (const a of document.getAnimations()) {
      if (a.__born === undefined) {
        a.__born = vt;
        a.pause();
      }
      try {
        a.currentTime = vt - a.__born;
      } catch {}
    }
  }

  function frames() {
    return [...document.querySelectorAll("iframe")].map((f) => f.contentWindow).filter((w) => w && w.__vt);
  }

  window.__vt = {
    now: () => vt,
    T0,
    advanceTo(t) {
      for (;;) {
        let next = null;
        for (const [id, tm] of timers) if (tm.at <= t && (!next || tm.at < next[1].at)) next = [id, tm];
        if (!next) break;
        const [id, tm] = next;
        vt = Math.max(vt, tm.at);
        if (tm.every) tm.at += tm.every;
        else timers.delete(id);
        run(tm.fn, tm.args);
      }
      vt = t;
      const now = rafs;
      rafs = [];
      now.forEach((r) => run(r.fn, [vt]));
      seekAnimations();
      frames().forEach((w) => w.__vt.advanceTo(t));
    },
    seekAnimations() {
      seekAnimations();
      frames().forEach((w) => w.__vt.seekAnimations());
    },
    realSetTimeout,
  };

  // Imagens sempre carregadas de uma vez (nada de loading="lazy").
  const setAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    if (name === "loading") return;
    return setAttr.call(this, name, value);
  };

  // Som e vibracao nao existem no video.
  navigator.vibrate = () => true;

  if (window.top === window) return;

  // ------------------------------------------------- Conexao falsa com o PC

  class FakeSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.onopen = this.onmessage = this.onclose = this.onerror = null;
      window.setTimeout(() => {
        this.readyState = 1;
        this.onopen?.({});
        window.top.__server.attach(this);
      }, 120);
    }
    send(data) {
      window.top.__server.receive(this, JSON.parse(data));
    }
    deliver(msg) {
      if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(msg) });
    }
    close() {
      this.readyState = 3;
      window.top.__server.detach(this);
    }
  }
  window.WebSocket = FakeSocket;

  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/api/local/info") || url.includes("/api/local/rotate")) {
      const d = window.top.__DATA;
      const body = { token: d.token, pairUrl: d.pairUrl, addresses: [d.address], qr: d.qr };
      return Promise.resolve(new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }));
    }
    return realFetch(input, init);
  };

  // Sem barra de rolagem dentro das telas.
  document.addEventListener("DOMContentLoaded", () => {
    const s = document.createElement("style");
    s.textContent = "html{scrollbar-width:none}::-webkit-scrollbar{display:none}";
    document.head.appendChild(s);
  });
})();
