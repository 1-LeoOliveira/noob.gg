const API_BASE = "/api/profiles";
const AUTH_BASE = "/api/auth";

const authGate = document.getElementById("auth-gate");
const appRoot = document.getElementById("app-root");
const authError = document.getElementById("auth-error");
const authTabs = document.querySelectorAll(".auth-tab");
const loginForm = document.getElementById("login-form");
const registerForm = document.getElementById("register-form");
const logoutButton = document.getElementById("logout-button");

const form = document.getElementById("add-form");
const usernameInput = document.getElementById("username-input");
const addButton = document.getElementById("add-button");
const profilesContainer = document.getElementById("profiles");
const emptyState = document.getElementById("empty-state");
const errorBanner = document.getElementById("error-banner");
const toastStack = document.getElementById("toast-stack");

const toolbar = document.getElementById("toolbar");
const searchInput = document.getElementById("search-input");

const summaryBar = document.getElementById("summary-bar");
const summaryProfiles = document.getElementById("summary-profiles");
const summaryFollowers = document.getElementById("summary-followers");
const summaryFollowersLabel = document.getElementById("summary-followers-label");

const historyModal = document.getElementById("history-modal");
const historyTitle = document.getElementById("history-title");
const historyCount = document.getElementById("history-count");
const historyCanvas = document.getElementById("history-chart");
const chartEmptyState = document.getElementById("chart-empty-state");
const tableWrap = document.getElementById("table-wrap");
const historyTableBody = document.getElementById("history-table-body");
const statsGrid = document.getElementById("stats-grid");
const closeModalBtn = document.getElementById("close-modal");
const rangeSelect = document.getElementById("range-select");
const chartTypeButtons = document.querySelectorAll(".chart-type-btn");

let chartInstance = null;
let currentHistoryUsername = null;
let currentChartType = "line";
let lastHistoryData = null;
let allProfiles = [];
const selectedUsernames = new Set();
const sparklineCharts = new Map();

const numberFormatter = new Intl.NumberFormat("pt-BR");
const percentFormatter = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
const signedFormatter = (n) => (n > 0 ? "+" : "") + formatNumber(Math.round(n));
const signedPercent = (n) => (n > 0 ? "+" : "") + percentFormatter.format(n) + "%";

function formatNumber(n) {
  return numberFormatter.format(n);
}

function formatDate(iso) {
  return new Date(iso).toLocaleString("pt-BR");
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

// ---------- Avisos ----------

function showToast(message, type) {
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  toastStack.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function showSuccess(message) {
  showToast(message, "success");
}

function showError(message) {
  errorBanner.textContent = message;
  errorBanner.hidden = false;
  clearTimeout(showError._timer);
  showError._timer = setTimeout(() => {
    errorBanner.hidden = true;
  }, 5000);
}

function clearError() {
  clearTimeout(showError._timer);
  errorBanner.hidden = true;
}

// ---------- Carregamento ----------

async function loadProfiles() {
  try {
    const res = await fetch(API_BASE);
    if (!res.ok) throw new Error("Falha ao carregar perfis.");
    allProfiles = await res.json();

    // Mantem selecionados so os que ainda existem (ex.: apos remover um).
    const stillValid = new Set(allProfiles.map((p) => p.username));
    for (const u of [...selectedUsernames]) {
      if (!stillValid.has(u)) selectedUsernames.delete(u);
    }

    toolbar.hidden = allProfiles.length === 0;
    renderProfiles(filteredProfiles());
    renderSummary();
    clearError();
  } catch (err) {
    showError(err.message);
  }
}

function filteredProfiles() {
  const q = searchInput.value.trim().toLowerCase();
  if (!q) return allProfiles;
  return allProfiles.filter(
    (p) => p.username.toLowerCase().includes(q) || (p.fullName || "").toLowerCase().includes(q)
  );
}

searchInput.addEventListener("input", () => {
  renderProfiles(filteredProfiles());
});

// ---------- Resumo / selecao ----------

function renderSummary() {
  if (allProfiles.length === 0) {
    summaryBar.hidden = true;
    return;
  }

  summaryBar.hidden = false;
  summaryProfiles.textContent = formatNumber(allProfiles.length);

  if (selectedUsernames.size === 0) {
    summaryFollowers.textContent = "—";
    summaryFollowersLabel.textContent = "selecione p/ somar";
    return;
  }

  const sum = allProfiles
    .filter((p) => selectedUsernames.has(p.username))
    .reduce((acc, p) => acc + (p.latest?.followers ?? 0), 0);

  summaryFollowers.textContent = formatNumber(sum);
  summaryFollowersLabel.textContent = `seguidores (${selectedUsernames.size} selecionado${
    selectedUsernames.size > 1 ? "s" : ""
  })`;
}

// ---------- Cards ----------

function renderProfiles(profiles) {
  for (const chart of sparklineCharts.values()) chart.destroy();
  sparklineCharts.clear();

  profilesContainer.innerHTML = "";

  if (allProfiles.length === 0) {
    emptyState.hidden = false;
    emptyState.textContent = "Nenhum perfil cadastrado ainda. Adicione um usuario do Instagram acima.";
  } else if (profiles.length === 0) {
    emptyState.hidden = false;
    emptyState.textContent = "Nenhum perfil encontrado para essa busca.";
  } else {
    emptyState.hidden = true;
  }

  for (const p of profiles) {
    const card = document.createElement("div");
    card.className = "card";

    const followers = p.latest ? formatNumber(p.latest.followers) : "—";
    const updated = p.latest
      ? `Atualizado em ${formatDate(p.latest.fetchedAt)}`
      : p.refreshRequested
        ? "Aguardando a primeira coleta do seu computador local..."
        : "Ainda nao coletado";

    let deltaHtml = "";
    if (typeof p.delta === "number") {
      const sign = p.delta > 0 ? "+" : "";
      const cls = p.delta > 0 ? "positive" : p.delta < 0 ? "negative" : "neutral";
      deltaHtml = `<span class="delta ${cls}">${sign}${formatNumber(p.delta)}</span>`;
    }

    const secondaryHtml = p.latest
      ? `<div class="secondary-stats">
           <span>Seguindo ${formatNumber(p.latest.following)}</span>
           <span>Posts ${formatNumber(p.latest.posts)}</span>
         </div>`
      : "";

    const failureHtml =
      p.consecutiveFailures > 0
        ? `<div class="failure-note">${p.consecutiveFailures} falha(s) seguida(s) na coleta</div>`
        : "";

    const avatarHtml = p.profilePicUrl
      ? `<img class="avatar" src="${p.profilePicUrl}" alt="" onerror="this.outerHTML='&lt;div class=&quot;avatar&quot;&gt;&lt;/div&gt;'" />`
      : `<div class="avatar"></div>`;

    card.innerHTML = `
      <div class="card-header">
        <input type="checkbox" class="card-select" data-username="${p.username}" title="Selecionar para somar" ${
      selectedUsernames.has(p.username) ? "checked" : ""
    } />
        ${avatarHtml}
        <div>
          <div class="username">@${escapeHtml(p.username)}</div>
          <div class="fullname">${escapeHtml(p.fullName || "")}</div>
        </div>
      </div>
      <div class="followers-row">
        <span class="followers-count">${followers}</span>
        ${deltaHtml}
      </div>
      ${secondaryHtml}
      <div class="sparkline-wrap"><canvas></canvas></div>
      <div class="updated">${updated}</div>
      ${failureHtml}
      <div class="card-actions">
        <button type="button" data-action="refresh" data-username="${p.username}">Atualizar agora</button>
        <button type="button" data-action="history" data-username="${p.username}">Historico</button>
        <button type="button" data-action="remove" data-username="${p.username}" class="danger">Remover</button>
      </div>
    `;
    profilesContainer.appendChild(card);

    if (p.sparkline && p.sparkline.length > 1) {
      renderSparkline(card.querySelector(".sparkline-wrap canvas"), p.username, p.sparkline);
    } else {
      card.querySelector(".sparkline-wrap").style.visibility = "hidden";
    }
  }
}

function renderSparkline(canvas, username, data) {
  const chart = new Chart(canvas, {
    type: "line",
    data: {
      labels: data.map((_, i) => i),
      datasets: [
        {
          data,
          borderColor: "#4f46e5",
          borderWidth: 1.5,
          pointRadius: 0,
          fill: false,
          tension: 0.3,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      scales: { x: { display: false }, y: { display: false } },
      plugins: { legend: { display: false }, tooltip: { enabled: false } },
    },
  });
  sparklineCharts.set(username, chart);
}

profilesContainer.addEventListener("change", (e) => {
  const checkbox = e.target.closest(".card-select");
  if (!checkbox) return;
  const { username } = checkbox.dataset;
  if (checkbox.checked) {
    selectedUsernames.add(username);
  } else {
    selectedUsernames.delete(username);
  }
  renderSummary();
});

profilesContainer.addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-action]");
  if (!btn) return;
  const { action, username } = btn.dataset;

  if (action === "refresh") {
    const original = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Atualizando...";
    try {
      const res = await fetch(`${API_BASE}/${encodeURIComponent(username)}/refresh`, { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body.error || "Falha ao atualizar.");
      }
      showSuccess(
        body.requested
          ? `Coleta de @${username} pedida - seu computador local vai buscar no proximo ciclo.`
          : `@${username} atualizado.`
      );
      await loadProfiles();
    } catch (err) {
      showError(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  }

  if (action === "remove") {
    if (!confirm(`Parar de monitorar @${username}?`)) return;
    try {
      const res = await fetch(`${API_BASE}/${encodeURIComponent(username)}`, { method: "DELETE" });
      if (!res.ok && res.status !== 204) throw new Error("Falha ao remover.");
      selectedUsernames.delete(username);
      showSuccess(`@${username} removido.`);
      await loadProfiles();
    } catch (err) {
      showError(err.message);
    }
  }

  if (action === "history") {
    openHistory(username);
  }
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const username = usernameInput.value.trim().replace(/^@/, "");
  if (!username) return;

  addButton.disabled = true;
  addButton.textContent = "Adicionando...";
  try {
    const res = await fetch(API_BASE, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.error || "Falha ao adicionar perfil.");
    }
    usernameInput.value = "";
    showSuccess(
      body.refreshRequested
        ? `@${username} adicionado - seu computador local vai buscar os dados no proximo ciclo.`
        : `@${username} adicionado.`
    );
    await loadProfiles();
  } catch (err) {
    showError(err.message);
  } finally {
    addButton.disabled = false;
    addButton.textContent = "Adicionar";
  }
});

// ---------- Historico ----------

async function openHistory(username) {
  currentHistoryUsername = username;
  historyTitle.textContent = `Historico de @${username}`;
  currentChartType = "line";
  chartTypeButtons.forEach((b) => b.classList.toggle("active", b.dataset.chartType === "line"));
  historyModal.hidden = false;
  await loadHistory();
}

async function loadHistory() {
  if (!currentHistoryUsername) return;
  const range = rangeSelect.value;
  try {
    const res = await fetch(
      `${API_BASE}/${encodeURIComponent(currentHistoryUsername)}/history?range=${range}`
    );
    if (!res.ok) throw new Error("Falha ao carregar historico.");
    lastHistoryData = await res.json();
    const n = lastHistoryData.snapshots.length;
    historyCount.textContent =
      n === 0 ? "Nenhuma coleta nesse periodo." : `${n} coleta${n > 1 ? "s" : ""} nesse periodo.`;
    renderActiveChart();
    renderStats(lastHistoryData.stats);
  } catch (err) {
    showError(err.message);
  }
}

function renderActiveChart() {
  if (!lastHistoryData) return;
  destroyChart();
  tableWrap.hidden = true;
  historyCanvas.hidden = false;
  chartEmptyState.hidden = true;

  if (currentChartType === "table") {
    historyCanvas.hidden = true;
    tableWrap.hidden = false;
    renderTable(lastHistoryData.snapshots);
    return;
  }

  if (currentChartType === "bar") {
    renderBarChart(lastHistoryData.candles);
  } else {
    renderLineChart(lastHistoryData.snapshots, lastHistoryData.stats);
  }
}

chartTypeButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    currentChartType = btn.dataset.chartType;
    chartTypeButtons.forEach((b) => b.classList.toggle("active", b === btn));
    renderActiveChart();
  });
});

function destroyChart() {
  if (chartInstance) {
    chartInstance.destroy();
    chartInstance = null;
  }
}

function showEmptyChartState(message) {
  historyCanvas.hidden = true;
  chartEmptyState.hidden = false;
  chartEmptyState.textContent = message;
}

// Formata o rotulo de um ponto/periodo no eixo X dos graficos, de acordo com
// a janela escolhida: buckets diarios (7d) so precisam da data; janelas
// curtas (30min/1h) so precisam da hora, ja que a data seria redundante.
function formatAxisLabel(iso) {
  const d = new Date(iso);
  if (rangeSelect.value === "7d") {
    return d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit" });
  }
  const shortRange = rangeSelect.value === "30m" || rangeSelect.value === "1h";
  return d.toLocaleString("pt-BR", {
    ...(shortRange ? {} : { day: "2-digit", month: "2-digit" }),
    hour: "2-digit",
    minute: "2-digit",
  });
}

function renderLineChart(snapshots, stats) {
  if (snapshots.length < 2) {
    showEmptyChartState(
      snapshots.length === 0
        ? "Sem coletas nesse periodo ainda."
        : "So ha 1 coleta nesse periodo - nao da pra tracar uma linha. Tente uma janela maior (ex.: 24 horas)."
    );
    return;
  }

  const labels = snapshots.map((s) => formatAxisLabel(s.fetchedAt));

  const datasets = [
    {
      label: "Seguidores",
      data: snapshots.map((s) => s.followers),
      borderColor: "#4f46e5",
      backgroundColor: "rgba(79, 70, 229, 0.15)",
      fill: true,
      tension: 0.3,
      pointRadius: 3,
      order: 1,
    },
  ];

  // Linha de tendencia (regressao linear) sobreposta, so quando ha dado
  // suficiente para ela significar algo e nao for so uma reta horizontal.
  if (stats?.trendLine && snapshots.length >= 3) {
    datasets.push({
      label: "Tendencia",
      data: [stats.trendLine.start, ...Array(snapshots.length - 2).fill(null), stats.trendLine.end],
      borderColor: "#9ca3af",
      borderDash: [6, 4],
      borderWidth: 1.5,
      pointRadius: 0,
      fill: false,
      spanGaps: true,
      order: 0,
    });
  }

  chartInstance = new Chart(historyCanvas, {
    type: "line",
    data: { labels, datasets },
    options: {
      responsive: true,
      plugins: { legend: { display: datasets.length > 1 } },
      scales: {
        y: { ticks: { callback: (v) => formatNumber(v) } },
      },
    },
  });
}

// Desenha o valor de cada coluna acima (crescimento) ou abaixo (queda) dela,
// direto no canvas - assim um print da tela ja mostra os numeros, sem
// precisar passar o mouse em cima (tooltip nao aparece em screenshot).
const barValueLabelsPlugin = {
  id: "barValueLabels",
  afterDatasetsDraw(chart) {
    const meta = chart.getDatasetMeta(0);
    if (!meta) return;
    const { ctx } = chart;
    const values = chart.data.datasets[0].data;

    ctx.save();
    ctx.font = "bold 11px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ctx.textAlign = "center";

    meta.data.forEach((bar, index) => {
      const value = values[index];
      ctx.fillStyle = value > 0 ? "#16a34a" : value < 0 ? "#dc2626" : "#6b7280";
      ctx.fillText(signedFormatter(value), bar.x, value >= 0 ? bar.y - 8 : bar.y + 16);
    });

    ctx.restore();
  },
};

function renderBarChart(candles) {
  if (!candles || candles.length < 2) {
    showEmptyChartState(
      !candles || candles.length === 0
        ? "Sem coletas nesse periodo ainda."
        : "So ha 1 ponto nesse periodo - nao da pra calcular variacao entre dois momentos. Tente uma janela maior (ex.: 24 horas)."
    );
    return;
  }

  // Cada coluna mostra a variacao de um periodo para o seguinte (fechamento
  // contra o fechamento anterior) - nao a variacao dentro do proprio bucket,
  // que fica sempre zero quando so ha 1 coleta por hora/dia (ex.: janelas de
  // 30min/1h, onde a coleta roda a cada 30 min e cada bucket tem 1 ponto so).
  const changes = [];
  const labels = [];
  for (let i = 1; i < candles.length; i++) {
    changes.push(candles[i].close - candles[i - 1].close);
    labels.push(formatAxisLabel(candles[i].periodStart));
  }

  chartInstance = new Chart(historyCanvas, {
    type: "bar",
    data: {
      labels,
      datasets: [
        {
          label: "Variacao no periodo",
          data: changes,
          backgroundColor: changes.map((v) => (v > 0 ? "rgba(22, 163, 74, 0.75)" : v < 0 ? "rgba(220, 38, 38, 0.75)" : "rgba(107, 114, 128, 0.5)")),
          borderRadius: 4,
        },
      ],
    },
    options: {
      responsive: true,
      layout: { padding: { top: 26, bottom: 16 } },
      plugins: { legend: { display: false } },
      scales: {
        y: { beginAtZero: true, ticks: { callback: (v) => signedFormatter(v) } },
      },
    },
    plugins: [barValueLabelsPlugin],
  });
}

function renderTable(snapshots) {
  if (snapshots.length === 0) {
    historyTableBody.innerHTML = `<tr><td colspan="3">Sem coletas nesse periodo ainda.</td></tr>`;
    return;
  }

  // Mais recente primeiro, com a variacao em relacao a coleta anterior.
  const rows = [...snapshots].reverse();
  historyTableBody.innerHTML = rows
    .map((s, i) => {
      const previous = rows[i + 1];
      const delta = previous ? s.followers - previous.followers : null;
      const deltaHtml =
        delta === null
          ? "—"
          : `<span style="color:${delta > 0 ? "#16a34a" : delta < 0 ? "#dc2626" : "inherit"}">${signedFormatter(delta)}</span>`;
      return `
        <tr>
          <td>${formatDate(s.fetchedAt)}</td>
          <td>${formatNumber(s.followers)}</td>
          <td>${deltaHtml}</td>
        </tr>
      `;
    })
    .join("");
}

function renderStats(stats) {
  if (!stats || stats.dataPoints < 2) {
    statsGrid.innerHTML = "";
    return;
  }

  const changeClass = stats.absoluteChange > 0 ? "positive" : stats.absoluteChange < 0 ? "negative" : "";
  const trendClass = stats.trendPerHour > 0 ? "positive" : stats.trendPerHour < 0 ? "negative" : "";

  const tiles = [
    { label: "Variacao no periodo", value: signedFormatter(stats.absoluteChange), cls: changeClass },
    {
      label: "Variacao %",
      value: stats.percentChange === null ? "—" : signedPercent(stats.percentChange),
      cls: changeClass,
    },
    { label: "Minimo", value: formatNumber(stats.min) },
    { label: "Maximo", value: formatNumber(stats.max) },
    { label: "Melhor intervalo", value: signedFormatter(stats.bestChange), cls: "positive" },
    { label: "Pior intervalo", value: signedFormatter(stats.worstChange), cls: stats.worstChange < 0 ? "negative" : "" },
    { label: "Tendencia /hora", value: signedFormatter(stats.trendPerHour), cls: trendClass },
    { label: "Projecao em 24h", value: formatNumber(Math.round(stats.projection24h)) },
    { label: "Projecao em 7 dias", value: formatNumber(Math.round(stats.projection7d)) },
  ];

  statsGrid.innerHTML = tiles
    .map(
      (t) => `
      <div class="stat-tile">
        <div class="stat-label">${t.label}</div>
        <div class="stat-value ${t.cls || ""}">${t.value}</div>
      </div>
    `
    )
    .join("");
}

rangeSelect.addEventListener("change", loadHistory);

closeModalBtn.addEventListener("click", () => {
  historyModal.hidden = true;
  currentHistoryUsername = null;
});

historyModal.addEventListener("click", (e) => {
  if (e.target === historyModal) {
    historyModal.hidden = true;
    currentHistoryUsername = null;
  }
});

// ---------- Autenticacao ----------

let pollingStarted = false;

authTabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    authTabs.forEach((t) => t.classList.toggle("active", t === tab));
    const isLogin = tab.dataset.authTab === "login";
    loginForm.hidden = !isLogin;
    registerForm.hidden = isLogin;
    authError.hidden = true;
  });
});

function showAuthError(message) {
  authError.textContent = message;
  authError.hidden = false;
}

function showApp() {
  authGate.hidden = true;
  appRoot.hidden = false;
  loadProfiles();
  if (!pollingStarted) {
    pollingStarted = true;
    setInterval(loadProfiles, 60000);
  }
}

function showAuthGate() {
  appRoot.hidden = true;
  authGate.hidden = false;
  authError.hidden = true;
  // Sempre volta pra aba de login, independente de qual estava ativa antes
  // (ex.: depois de um logout, ou se a pessoa tinha ficado na aba de cadastro).
  authTabs.forEach((t) => t.classList.toggle("active", t.dataset.authTab === "login"));
  loginForm.hidden = false;
  registerForm.hidden = true;
}

async function checkAuth() {
  try {
    const res = await fetch(`${AUTH_BASE}/me`);
    if (res.ok) {
      showApp();
    } else {
      showAuthGate();
    }
  } catch {
    showAuthGate();
  }
}

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const username = document.getElementById("login-username").value.trim();
  const password = document.getElementById("login-password").value;
  const btn = document.getElementById("login-button");
  btn.disabled = true;
  try {
    const res = await fetch(`${AUTH_BASE}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || "Falha ao entrar.");
    showApp();
  } catch (err) {
    showAuthError(err.message);
  } finally {
    btn.disabled = false;
  }
});

registerForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const username = document.getElementById("register-username").value.trim();
  const password = document.getElementById("register-password").value;
  const btn = document.getElementById("register-button");
  btn.disabled = true;
  try {
    const res = await fetch(`${AUTH_BASE}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || "Falha ao criar conta.");
    showApp();
  } catch (err) {
    showAuthError(err.message);
  } finally {
    btn.disabled = false;
  }
});

logoutButton.addEventListener("click", async () => {
  await fetch(`${AUTH_BASE}/logout`, { method: "POST" });
  allProfiles = [];
  selectedUsernames.clear();
  showAuthGate();
});

checkAuth();
