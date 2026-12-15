import { useLayoutEffect, useRef, useState } from "react";
import { percent } from "../format";

export const WEEKDAY_SHORT = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
export const WEEKDAY_LONG = ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"];

// Escala sequencial (uma cor, claro -> escuro) em 5 degraus; zero fica no
// cinza da superficie. Validada no script do guia de graficos (modo claro e
// escuro): monotona, degraus visiveis, um so tom.
const LEVELS = 5;

function level(value: number, max: number) {
  if (value <= 0 || max <= 0) return 0;
  return Math.min(LEVELS, Math.max(1, Math.ceil((value / max) * LEVELS)));
}

interface Tip {
  x: number;
  y: number;
  value: string;
  label: string;
}

// Um tooltip so por grafico: valor em destaque, rotulo em seguida.
function Tooltip({ tip }: { tip: Tip | null }) {
  if (!tip) return null;
  return (
    <div className="chart-tip" style={{ left: tip.x, top: tip.y }} role="presentation">
      <strong>{tip.value}</strong>
      <span>{tip.label}</span>
    </div>
  );
}

// -------------------------------------------------- Mapa de calor

export function Heatmap({
  games,
  wins,
  timeZoneLabel,
}: {
  games: number[][];
  wins: number[][];
  timeZoneLabel: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const max = Math.max(0, ...games.flat());

  function show(e: React.PointerEvent<HTMLSpanElement>, day: number, hour: number) {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const cell = e.currentTarget.getBoundingClientRect();
    const box = wrap.getBoundingClientRect();
    const g = games[day][hour];
    const w = wins[day][hour];
    setTip({
      x: cell.left - box.left + cell.width / 2,
      y: cell.top - box.top,
      value: g === 0 ? "Nenhuma partida" : `${g} ${g === 1 ? "partida" : "partidas"}`,
      label: `${WEEKDAY_LONG[day]}, ${hour}h–${hour + 1}h${g > 0 ? ` · ${percent((w / g) * 100)} de vitórias` : ""}`,
    });
  }

  return (
    <div className="heat" ref={wrapRef} onPointerLeave={() => setTip(null)}>
      <div className="heat-grid" role="img" aria-label={`Partidas por dia da semana e hora (${timeZoneLabel})`}>
        <span />
        {Array.from({ length: 24 }, (_, h) => (
          <span key={h} className="heat-hour" aria-hidden="true">
            {h % 3 === 0 ? `${h}h` : ""}
          </span>
        ))}
        {games.map((row, day) => (
          <Row key={day} day={day} row={row} max={max} onHover={show} />
        ))}
      </div>
      <div className="heat-foot">
        <span className="muted">Horários no {timeZoneLabel}</span>
        <span className="heat-scale" aria-hidden="true">
          <span className="muted">Menos</span>
          {Array.from({ length: LEVELS }, (_, i) => (
            <span key={i} className={`heat-cell heat-cell--${i + 1}`} />
          ))}
          <span className="muted">Mais</span>
        </span>
      </div>
      <Tooltip tip={tip} />

      {/* A mesma informacao em tabela, para leitores de tela. */}
      <table className="sr-only">
        <caption>Partidas por dia e período ({timeZoneLabel})</caption>
        <thead>
          <tr>
            <th scope="col">Dia</th>
            {[0, 6, 12, 18].map((h) => (
              <th key={h} scope="col">
                {h}h–{h + 6}h
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {games.map((row, day) => (
            <tr key={day}>
              <th scope="row">{WEEKDAY_LONG[day]}</th>
              {[0, 6, 12, 18].map((h) => (
                <td key={h}>{row.slice(h, h + 6).reduce((a, b) => a + b, 0)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Row({
  day,
  row,
  max,
  onHover,
}: {
  day: number;
  row: number[];
  max: number;
  onHover: (e: React.PointerEvent<HTMLSpanElement>, day: number, hour: number) => void;
}) {
  return (
    <>
      <span className="heat-day" aria-hidden="true">
        {WEEKDAY_SHORT[day]}
      </span>
      {row.map((g, hour) => (
        <span
          key={hour}
          className={`heat-cell heat-cell--${level(g, max)}`}
          onPointerEnter={(e) => onHover(e, day, hour)}
        />
      ))}
    </>
  );
}

// --------------------------------------------------- Forma recente

const PAD = { top: 12, right: 40, bottom: 24, left: 34 };
const HEIGHT = 180;

export function TrendChart({
  points,
  window,
}: {
  points: { at: string; winRate: number }[];
  window: number;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(240, entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const innerW = width - PAD.left - PAD.right;
  const innerH = HEIGHT - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (points.length > 1 ? (i / (points.length - 1)) * innerW : innerW / 2);
  const y = (v: number) => PAD.top + (1 - v / 100) * innerH;
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.winRate).toFixed(1)}`).join("");
  const area = `${path}L${x(points.length - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z`;
  const last = points[points.length - 1];
  const date = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });

  function onMove(e: React.PointerEvent<SVGRectElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const rel = (e.clientX - box.left) / box.width;
    setHover(Math.round(rel * (points.length - 1)));
  }

  const h = hover != null ? points[hover] : null;

  return (
    <div className="trend" ref={wrapRef}>
      <svg width={width} height={HEIGHT} role="img" aria-label={`Taxa de vitória nas últimas ${window} partidas, ao longo do tempo. Agora: ${percent(last.winRate)}`}>
        {[0, 100].map((v) => (
          <g key={v}>
            <line className="trend-grid" x1={PAD.left} x2={PAD.left + innerW} y1={y(v)} y2={y(v)} />
            <text className="trend-axis" x={PAD.left - 6} y={y(v) + 4} textAnchor="end">
              {v}%
            </text>
          </g>
        ))}
        <path className="trend-area" d={area} />
        <line className="trend-ref" x1={PAD.left} x2={PAD.left + innerW} y1={y(50)} y2={y(50)} />
        <text className="trend-axis" x={PAD.left - 6} y={y(50) + 4} textAnchor="end">
          50%
        </text>
        <path className="trend-line" d={path} />
        <circle className="trend-dot" cx={x(points.length - 1)} cy={y(last.winRate)} r={4} />
        <text className="trend-end" x={x(points.length - 1) + 8} y={y(last.winRate) + 4}>
          {percent(last.winRate)}
        </text>
        <text className="trend-axis" x={PAD.left} y={HEIGHT - 6}>
          {date(points[0].at)}
        </text>
        <text className="trend-axis" x={PAD.left + innerW} y={HEIGHT - 6} textAnchor="end">
          {date(last.at)}
        </text>
        {h && hover != null && (
          <g>
            <line className="trend-cross" x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + innerH} />
            <circle className="trend-dot" cx={x(hover)} cy={y(h.winRate)} r={4} />
          </g>
        )}
        <rect
          x={PAD.left}
          y={0}
          width={innerW}
          height={HEIGHT}
          fill="transparent"
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        />
      </svg>
      {h && hover != null && (
        <Tooltip
          tip={{
            x: x(hover),
            y: y(h.winRate),
            value: `${percent(h.winRate)} de vitórias`,
            label: `nas ${window} partidas até ${date(h.at)}`,
          }}
        />
      )}
    </div>
  );
}

// --------------------------------------------------- Lista com barras

export interface MeterRow {
  key: string;
  label: string;
  games: number;
  winRate: number;
}

// Linha por categoria: nome, barra e numero. mode "games": a barra e a
// quantidade de partidas (a taxa de vitoria vem ao lado, em texto).
// mode "winRate": a barra e a taxa de vitoria, com a marca de 50%.
export function MeterList({
  rows,
  mode,
  minGames = 0,
  label,
}: {
  rows: MeterRow[];
  mode: "games" | "winRate";
  minGames?: number;
  label: string;
}) {
  const maxGames = Math.max(1, ...rows.map((r) => r.games));
  return (
    <ul className={`meters meters--${mode}`} aria-label={label}>
      {rows.map((r) => {
        const few = r.games < minGames;
        const pct = mode === "games" ? (r.games / maxGames) * 100 : r.games ? r.winRate : 0;
        return (
          <li key={r.key} className={few ? "is-few" : ""}>
            <span className="meter-label">{r.label}</span>
            <span className="meter-track">
              <span className="meter-fill" style={{ width: `${pct}%` }} />
              {mode === "winRate" && <span className="meter-ref" aria-hidden="true" />}
            </span>
            {mode === "games" ? (
              <>
                <span className="meter-value">{r.games}</span>
                <span className="meter-side muted">{r.games ? `${percent(r.winRate)} V` : "—"}</span>
              </>
            ) : (
              <>
                <span className="meter-value">{r.games ? percent(r.winRate) : "—"}</span>
                <span className="meter-side muted">
                  {r.games} {r.games === 1 ? "jogo" : "jogos"}
                </span>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}
